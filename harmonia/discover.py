"""Library discovery and user-safe album requests using server defaults."""

import json
import uuid
import hashlib
import time
from .discovery_policy import Rules, mark_requests
from difflib import SequenceMatcher
from fastapi import HTTPException, Query
from pydantic import BaseModel, Field
from .accounts import root_repository, actor, as_user, put
from .lidarr_downloads import Action as DownloadAction
from .saved_views import saved, REQUESTS


def _history_candidates(library, row):
    """Rank existing Harmonia Library albums; no separate service catalogs."""
    candidates = _album_link_candidates(
        library, "", row.get("artist", ""), row.get("album", ""), row.get("tracks") or []
    )
    for candidate in candidates:
        candidate.update(
            _history_match_evidence(
                row,
                candidate.get("title"),
                candidate.get("artist"),
                candidate.pop("_track_records", []),
            )
        )
    return sorted(candidates, key=lambda value: -(value.get("score") or 0))[:100]


def _similarity(left, right):
    from .matching import Matcher

    left, right = (
        Matcher._normalize_match_text(left or ""),
        Matcher._normalize_match_text(right or ""),
    )
    if not left or not right:
        return 0
    return round(SequenceMatcher(None, left, right).ratio() * 100)


def _canonical_album(value):
    """Normalize an album identity while ignoring provider release labels."""
    from .matching import Matcher
    from .lidarr import _discovery_title

    return Matcher._normalize_match_text(_discovery_title(value or ""))


def _album_lookup_title(value):
    canonical = _canonical_album(value)
    return canonical[4:] if canonical.startswith("the ") else canonical


def _artist_similarity(source_artists, candidate):
    """Compare album credits, allowing a named artist inside a group credit."""
    from .matching import Matcher

    right = Matcher._normalize_match_text(candidate or "")
    if not right:
        return 0
    best = 0
    for source in source_artists:
        left = Matcher._normalize_match_text(source or "")
        if not left:
            continue
        if left == right:
            score = 100
        elif min(len(left), len(right)) >= 4 and (left in right or right in left):
            score = 94
        else:
            score = round(SequenceMatcher(None, left, right).ratio() * 100)
        best = max(best, score)
    return best


def _history_match_evidence(row, title, artist, candidate_tracks):
    """Score a library album against source album, artist and track evidence."""
    left, right = _canonical_album(row.get("album")), _canonical_album(title)
    album_score = 100 if left and left == right else _similarity(left, right)
    credits = list(row.get("artists") or [])
    if row.get("artist") and row.get("artist") not in credits:
        credits.append(row["artist"])
    artist_score = _artist_similarity(credits, artist)
    comparison = _track_comparison(row.get("tracks") or [], candidate_tracks)
    matches = sum(1 for item in comparison if item["matched"])
    track_score = (
        round(sum(item["score"] for item in comparison) / len(comparison)) if comparison else 0
    )
    # A leading article is equivalent only with corroborating artist AND song
    # evidence. Never erase it globally or weaken ambiguous-album review.
    without_article = lambda value: value[4:] if value.startswith("the ") else value
    if (
        left
        and without_article(left) == without_article(right)
        and artist_score >= 82
        and matches > 0
    ):
        album_score = 100
    punctuation = lambda value: value.rstrip("!?.,").strip()
    if (
        left
        and punctuation(left)
        and punctuation(left) == punctuation(right)
        and artist_score == 100
        and matches > 0
    ):
        album_score = 100
    # Album title plus a compatible credited artist is enough. Track evidence
    # can resolve compilation and collaboration credits, but requires two
    # recordings so a common album title cannot create a false match.
    accepted = bool(album_score >= 94 and (artist_score >= 82 or matches >= 2))
    score = round(album_score * 0.45 + artist_score * 0.25 + track_score * 0.30)
    return {
        "accepted": accepted,
        "score": score,
        "album_score": album_score,
        "artist_score": artist_score,
        "track_score": track_score,
        "matched_tracks": matches,
        "source_track_count": len(comparison),
        "tracks": comparison,
    }


def _best_history_match(row, candidates, allow_ties=False):
    """Return one strong candidate; close ties stay unresolved for review."""
    ranked = []
    for candidate in candidates:
        evidence = _history_match_evidence(
            row, candidate.get("title"), candidate.get("artist"), candidate.get("tracks") or []
        )
        if evidence["accepted"]:
            ranked.append((evidence["score"], evidence, candidate))
    ranked.sort(key=lambda item: -item[0])
    if not ranked:
        return None
    if not allow_ties and len(ranked) > 1 and ranked[0][0] - ranked[1][0] < 5:
        return None
    return ranked[0][2], ranked[0][1]


def _track_comparison(source_titles, candidate_tracks):
    """Pair source tracks to distinct Lidarr tracks and expose the evidence to the UI."""
    remaining = list(candidate_tracks)
    result = []
    for source in source_titles[:200]:
        choices = [
            (index, _similarity(source, row.get("title", "")))
            for index, row in enumerate(remaining)
        ]
        index, score = max(choices, key=lambda value: value[1], default=(-1, 0))
        candidate = remaining.pop(index) if index >= 0 else None
        result.append(
            {
                "source": source,
                "candidate": candidate.get("title") if candidate else None,
                "score": score,
                "matched": score >= 82,
                "disc_number": candidate.get("disc_number") if candidate else None,
                "track_number": candidate.get("track_number") if candidate else None,
            }
        )
    return result


def _album_link_candidates(library, query="", artist="", album="", source_tracks=None):
    """Use the same album identity, artwork and evidence as Harmonia Library."""
    terms = query.casefold().split()
    candidates = [
        row
        for row in library
        if not terms
        or all(
            term in (str(row.get("artist", "")) + " " + str(row.get("title", ""))).casefold()
            for term in terms
        )
    ]
    if not terms and album:
        canonical = _canonical_album(album)
        lambda value: value[4:] if value.startswith("the ") else value
        # Rank artist and album together before limiting the evidence work. An
        # exact title from a different artist must not hide the correct album.
        candidates = sorted(
            candidates,
            key=lambda row: -(
                _similarity(canonical, _canonical_album(row.get("title"))) * 2
                + _artist_similarity([artist], row.get("artist"))
            ),
        )[:100]
    result = []
    for row in candidates:
        tracks = row.get("tracks") or []
        evidence = _history_match_evidence(
            {"album": album, "artist": artist, "tracks": source_tracks or []},
            row.get("title"),
            row.get("artist"),
            tracks,
        )
        stats = row.get("statistics") or {}
        result.append(
            {
                **{
                    k: row.get(k)
                    for k in (
                        "album_id",
                        "library_album_id",
                        "target_type",
                        "target_id",
                        "plex_target_id",
                        "plex_present",
                        "plex_linked",
                        "title",
                        "artist",
                        "artwork",
                        "year",
                        "type",
                        "monitored",
                        "status",
                    )
                },
                "lidarr_id": row.get("id"),
                "state": row.get("library_state") or row.get("status") or "Unknown",
                "files": int(stats.get("trackFileCount") or 0),
                "track_count": int(stats.get("trackCount") or len(tracks)),
                "selected_release": next(
                    (release for release in row.get("releases", []) if release.get("monitored")),
                    None,
                ),
                **evidence,
                "_track_records": tracks,
                "candidate_tracks": len(tracks),
            }
        )
    return sorted(result, key=lambda row: -(row.get("score") or 0))[:100]


def _library_link_candidates(query="", artist="", album="", source_tracks=None):
    from .library import link_targets

    if not query and artist and album:
        return _history_candidates(
            link_targets(), dict(artist=artist, album=album, tracks=source_tracks or [])
        )
    return [
        {k: v for k, v in row.items() if k != "_track_records"}
        for row in _album_link_candidates(link_targets(), query, artist, album, source_tracks)
    ]


def album_association_key(artist, album):
    from .matching import Matcher

    return hashlib.sha256(
        repr((_canonical_album(album), Matcher._normalize_match_text(artist or ""))).encode()
    ).hexdigest()


def availability(rows, apply_preferences=True, deduplicate=True):
    if apply_preferences and rows:
        rules = Rules()
        rows = [r for r in rows if rules.allows(r)]
    if not rows:
        return []
    from .matching import Matcher
    from .config import Config
    from .library import cached_link_library, link_targets

    Config(read_only=True, namespaces=[])
    model = cached_link_library()
    targets = link_targets(model)
    # All matching catalogs come from the unified Library. Underlying snapshot
    # metadata supplies scan freshness and queue status only.
    plex = {
        **model["_plex"],
        "rows": [track for target in targets for track in target.get("plex_tracks", [])],
    }
    lidarr = {
        **model["_lidarr"],
        "rows": [target for target in targets if target["target_type"] == "lidarr"],
        "tracks": [
            track
            for target in targets
            if target["target_type"] == "lidarr"
            for track in target.get("tracks", [])
        ],
    }
    normalize = Matcher._normalize_match_text

    def key(artist, album):
        return normalize(artist), normalize(album)

    p = {}
    plex_groups = {}
    for track in plex.get("rows", []):
        p.setdefault(
            key(track.get("album_artist") or track.get("artist", ""), track.get("album", "")), []
        ).append(track)
        group = str(track.get("plex_album_id") or "") or repr(
            key(track.get("album_artist") or track.get("artist", ""), track.get("album", ""))
        )
        plex_groups.setdefault(group, []).append(track)
    l = {}
    for t in lidarr.get("rows", []):
        l.setdefault(key(t.get("artist", ""), t.get("title", "")), []).append(t)
    lidarr_tracks = {}
    for track in lidarr.get("tracks", []):
        lidarr_tracks.setdefault(track.get("album_id"), []).append(track)
    plex_titles = {}
    lidarr_titles = {}
    for group_tracks in plex_groups.values():
        first = group_tracks[0]
        plex_titles.setdefault(_album_lookup_title(first.get("album")), []).append(
            {
                "title": first.get("album"),
                "artist": first.get("album_artist") or first.get("artist"),
                "tracks": group_tracks,
            }
        )
    for candidate in lidarr.get("rows", []):
        lidarr_titles.setdefault(_album_lookup_title(candidate.get("title")), []).append(
            {
                "title": candidate.get("title"),
                "artist": candidate.get("artist"),
                "tracks": lidarr_tracks.get(candidate.get("album_id"), []),
                "album": candidate,
            }
        )
    from .lidarr import config as lidarr_config

    base = lidarr_config(root_repository()).get("url", "").rstrip("/")
    from .user_preferences import preferences

    prefs = preferences()
    bridge = model["_ctx"] if "tracks" in lidarr else None
    plex_by_id = {str(t["plex_id"]): t for t in plex.get("rows", [])}
    album_links = (
        root_repository().load_one("plex_album_links", bridge.get("scope", ""), {})
        if bridge
        else {}
    )
    associations = root_repository().load("album_links")
    from .accounts import personal_repository

    saved_links = personal_repository().load("lastfm_album_links")
    by_mbid = {a.get("album_id"): a for a in lidarr.get("rows", []) if a.get("album_id")}
    bridged_by_album = {}
    for track in (bridge or {}).get("tracks", []):
        pid = bridge["links"].get(str(track["id"]), {}).get("plex_id")
        if pid in plex_by_id:
            bridged_by_album.setdefault(track.get("album_id"), {})[pid] = plex_by_id[pid]
    target_by_plex_album = {}
    for target in targets:
        for track in target.get("plex_tracks", []):
            target_by_plex_album.setdefault(str(track.get("plex_album_id")), target)
    seen = set()
    result = []
    lidarr_enabled = bool(lidarr_config(root_repository()).get("enabled"))
    checked_at = (
        min(plex.get("checked_at", 0), lidarr.get("checked_at", 0))
        if lidarr_enabled
        else plex.get("checked_at", 0)
    )
    fresh = bool(checked_at and time.time() - checked_at < 86400)
    for row in rows:
        k = key(row["artist"], row["album"])
        if (deduplicate and k in seen) or not all(k):
            continue
        seen.add(k)
        saved_link = saved_links.get(album_association_key(row["artist"], row["album"]), {})
        association = associations.get(hashlib.sha256(repr(k).encode()).hexdigest(), {})
        linked_id = association.get("album_id")
        if association:
            saved_link = association
        if association.get("target_type") == "plex":
            linked_id = None
        if saved_link.get("target_type") == "lidarr" and saved_link.get("target_id"):
            linked_id = saved_link.get("target_id")
        candidates = l.get(k, [])
        exact = [by_mbid[i] for i in (linked_id or row.get("mbid"),) if i in by_mbid]
        album = exact[0] if len(exact) == 1 else candidates[0] if len(candidates) == 1 else None
        tracks = (
            p.get(key(album.get("artist", ""), album.get("title", "")), [])
            if album
            else p.get(k, [])
        )
        canonical = _album_lookup_title(row.get("album"))
        plex_match = _best_history_match(row, plex_titles.get(canonical, []), allow_ties=True)
        lidarr_match = (
            _best_history_match(row, lidarr_titles.get(canonical, [])) if not album else None
        )
        if plex_match:
            tracks = plex_match[0]["tracks"]
        if saved_link.get("target_type") == "plex" and saved_link.get("target_id") in plex_groups:
            tracks = plex_groups[saved_link["target_id"]]
        if lidarr_match:
            album = lidarr_match[0]["album"]
        if album and bridge is not None:
            bridged = list(bridged_by_album.get(album.get("album_id"), {}).values())
            if bridged:
                tracks = bridged
        if album:
            saved_plex_id = str(
                album_links.get(str(album.get("album_id")), {}).get("plex_album_id") or ""
            )
            if saved_plex_id in plex_groups:
                tracks = plex_groups[saved_plex_id]
        ambiguous = bool(
            (linked_id and linked_id not in by_mbid) or (len(candidates) > 1 and not exact)
        )
        status = "Unknown"
        explanation = "Availability needs a current library scan."
        queue = [
            q
            for q in lidarr.get("queue", [])
            if album
            and (
                q.get("albumId") == album.get("id")
                or q.get("album", {}).get("id") == album.get("id")
            )
        ]
        if fresh:
            if ambiguous:
                status = "Needs Attention"
                explanation = "Multiple Lidarr albums share this artist and title; their association needs review."
            elif tracks and album:
                status = "Available"
                explanation = "Confirmed in Plex and linked to Lidarr."
                total = album.get("statistics", {}).get("trackCount")
                if total and len(tracks) < total:
                    status = "Partially Available"
                    explanation = (
                        f"{len(tracks)}/{total} tracks found in Plex; edition counts may differ."
                    )
            elif tracks:
                status = "Needs Attention" if lidarr_enabled else "Available"
                explanation = (
                    "Available in Plex, but not linked to Lidarr."
                    if lidarr_enabled
                    else "Confirmed in Harmonia Library and playable in Plex."
                )
            elif queue:
                from .lidarr_downloads import describe

                states = [describe(q)["status"] for q in queue]
                status = "Importing" if "Importing" in states else "Downloading"
                explanation = "In the active Lidarr download queue."
                if any(x in ("Blocked", "Import blocked", "Failed") for x in states):
                    status = "Needs Attention"
                    explanation = "Lidarr reports a download or import problem."
            elif album:
                status = (
                    "Awaiting Plex"
                    if album.get("statistics", {}).get("trackFileCount", 0) > 0
                    else "Requested"
                )
                explanation = (
                    "Files found in Lidarr; waiting for Plex."
                    if status == "Awaiting Plex"
                    else "Added to Lidarr; no active download or available files."
                )
            else:
                status = "Not Available"
                explanation = "Not found in the latest Plex and Lidarr scans."
        if apply_preferences and prefs.get("hide_available") and fresh and tracks and not ambiguous:
            continue
        from urllib.parse import quote

        first = tracks[0] if tracks else {}
        item = first.get("plex_album_id") or first.get("plex_id")
        machine = plex.get("machine_identifier")
        plex_url = (
            "https://app.plex.tv/desktop/#!/server/"
            + quote(str(machine), safe="")
            + "/details?key="
            + quote("/library/metadata/" + str(item), safe="")
            if machine and item
            else None
        )
        lidarr_url = (
            base + "/album/" + quote(str(album["album_id"]), safe="")
            if actor() and actor().get("admin") and base and album and album.get("album_id")
            else None
        )
        plex_art = (
            (
                "/api/library/plex-albums/"
                + str(first["plex_album_id"])
                + "/image?v="
                + __import__("hashlib")
                .sha256(str(first.get("plex_album_thumb", "")).encode())
                .hexdigest()[:16]
            )
            if first.get("plex_album_id") and first.get("plex_album_thumb")
            else row.get("artwork", "")
        )
        selected_library = album or target_by_plex_album.get(str(item))
        if selected_library:
            plex_art = selected_library.get("artwork") or plex_art
        result.append(
            {
                **row,
                "artwork": plex_art,
                "history_key": row.get("history_key")
                or album_association_key(row["artist"], row["album"]),
                "plex_url": plex_url,
                "manual_album_link": bool(saved_link and (tracks or album)),
                "plex_present": bool(tracks),
                "lidarr_url": lidarr_url,
                "availability": status,
                "availability_detail": explanation,
                "checked_at": checked_at or None,
                "lidarr_album_id": album.get("album_id") if album else None,
                "monitored": album.get("monitored") if album else None,
                "statistics": album.get("statistics", {}) if album else {},
                "releases": album.get("releases", []) if album else [],
                "any_release_ok": album.get("anyReleaseOk") if album else None,
            }
        )
    return result


def history_present(row):
    """Presence is established by Plex tracks or imported Lidarr files."""
    return bool(
        row.get("plex_present")
        or row.get("availability") == "Available"
        or (
            row.get("lidarr_album_id")
            and int((row.get("statistics") or {}).get("trackFileCount") or 0) > 0
        )
    )


def register(app):
    @app.get("/api/discover/library-albums")
    @app.get("/api/discover/lidarr-albums")
    def link_candidates(q: str = Query(default="", max_length=200)):
        if not actor() or not actor().get("admin"):
            raise HTTPException(403, "Administrator access required.")
        return _library_link_candidates(q)

    class LinkSearch(BaseModel):
        query: str = Field(default="", max_length=200)
        artist: str = Field(default="", max_length=300)
        album: str = Field(default="", max_length=300)
        tracks: list[str] = Field(default_factory=list, max_length=200)

    @app.post("/api/discover/library-albums/search")
    @app.post("/api/discover/lidarr-albums/search")
    def search_link_candidates(body: LinkSearch):
        if not actor() or not actor().get("admin"):
            raise HTTPException(403, "Administrator access required.")
        return _library_link_candidates(body.query, body.artist, body.album, body.tracks)

    class Link(BaseModel):
        artist: str = Field(min_length=1, max_length=300)
        album: str = Field(min_length=1, max_length=300)
        album_id: str | None = Field(default=None, max_length=100)

    @app.put("/api/discover/album-link")
    def link_album(body: Link):
        if not actor() or not actor().get("admin"):
            raise HTTPException(403, "Administrator access required.")
        from .matching import Matcher

        k = tuple(Matcher._normalize_match_text(v) for v in (body.artist, body.album))
        key = hashlib.sha256(repr(k).encode()).hexdigest()
        if body.album_id is None:
            from .accounts import delete

            delete("album_links", key)
        else:
            from .library import link_targets

            selected = next(
                (a for a in link_targets() if a["library_album_id"] == body.album_id), None
            )
            if not selected:
                raise HTTPException(
                    409, "Album not in Harmonia Library. Refresh the library first."
                )
            put(
                "album_links",
                key,
                {
                    "album_id": body.album_id,
                    "target_type": selected["target_type"],
                    "target_id": selected["target_id"],
                    "artist": body.artist,
                    "album": body.album,
                },
            )
        return {"saved": True}

    def endpoint(path):
        return next(r.endpoint for r in app.routes if getattr(r, "path", "") == path)

    def permitted():
        user = actor()
        if not user or not (user.get("can_request") or user.get("admin")):
            raise HTTPException(403, "Album requests are disabled for this account.")
        from .lidarr import config

        if not config(root_repository()).get("enabled"):
            raise HTTPException(409, "Lidarr is disabled. Album requests are unavailable.")
        return user

    from .member_album_search import install as install_member_search

    install_member_search(app)

    class Album(BaseModel):
        album_id: uuid.UUID
        title: str = Field(default="", max_length=500)
        artist: str = Field(default="", max_length=500)

    @app.get("/api/requests-user/album-status/{album_id}")
    def album_status(album_id: uuid.UUID, refresh: bool = False):
        permitted()
        from .album_status import lookup

        return lookup(root_repository(), str(album_id), refresh)

    @app.post("/api/requests-user/add", status_code=202)
    def add(body: Album):
        user = permitted()
        from .accounts import personal_repository
        from .user_preferences import request_allowed

        personal = personal_repository()
        details = dict(artist=body.artist, album=body.title, album_id=str(body.album_id))
        request_allowed(personal, details)
        request_allowed(root_repository(), details)
        if not user.get("admin") and user.get("auto_approve", False) is False:
            key = user["id"] + ":" + str(body.album_id)
            with root_repository().connect() as db:
                db.execute("BEGIN IMMEDIATE")
                existing = db.execute(
                    "SELECT 1 FROM state WHERE namespace='pending_requests' AND key=?", (key,)
                ).fetchone()
                count = db.execute(
                    "SELECT COUNT(*) FROM state WHERE namespace='pending_requests' AND json_extract(value,'$.user_id')=?",
                    (user["id"],),
                ).fetchone()[0]
                if not existing and count >= 25:
                    raise HTTPException(
                        429,
                        "You have 25 requests awaiting approval. Wait for administrator review before requesting more.",
                        headers={"Retry-After": "60"},
                    )
                db.execute(
                    "INSERT OR REPLACE INTO state(namespace,key,value) VALUES('pending_requests',?,?)",
                    (
                        key,
                        json.dumps(
                            {
                                **body.model_dump(mode="json"),
                                "user_id": user["id"],
                                "at": time.time(),
                            }
                        ),
                    ),
                )
            return {
                "queued": False,
                "request_id": str(body.album_id),
                "message": "Request submitted for administrator approval.",
            }
        from .lidarr import Preview, Confirm, config, Defaults

        # The selected release is resolved and reviewed against server defaults.
        # Users cannot override roots, profiles, tags, monitoring or search policy.
        with as_user(None):
            preview = endpoint("/api/lidarr/preview")(
                Preview(
                    album_id=body.album_id, **Defaults(**config(root_repository())).model_dump()
                )
            )
            resolved = preview.get("album") or {}
            request_allowed(
                personal,
                dict(
                    artist=resolved.get("artist"),
                    artist_mbid=resolved.get("artist_id"),
                    album=resolved.get("title"),
                    album_id=str(body.album_id),
                ),
            )
            job = endpoint("/api/lidarr/add")(
                Confirm(
                    preview_id=preview["preview_id"],
                    source_title=body.title,
                    source_artist=body.artist,
                )
            )
        with root_repository().connect() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute(
                "SELECT value FROM state WHERE namespace='lidarr_requests' AND key=?",
                (str(body.album_id),),
            ).fetchone()
            if row:
                record = json.loads(row[0])
                people = record.get("requesters", [])
                if not any(r.get("user_id") == user["id"] for r in people):
                    people.append(
                        {
                            "user_id": user["id"],
                            "name": user.get("name", ""),
                            "requested_at": time.time(),
                        }
                    )
                    record["requesters"] = people
                    db.execute(
                        "UPDATE state SET value=? WHERE namespace='lidarr_requests' AND key=?",
                        (json.dumps(record), str(body.album_id)),
                    )
        put(
            "user_requests",
            user["id"] + ":" + str(body.album_id),
            {"user_id": user["id"], "album_id": str(body.album_id), "at": time.time()},
        )
        return {
            "queued": True,
            "job_id": job.get("id"),
            "request_id": str(body.album_id),
            "message": "Album request queued.",
        }

    def requested_albums(user):
        mine = {
            str(r["album_id"])
            for r in root_repository().load("user_requests").values()
            if r.get("user_id") == user["id"]
        }
        for key, row in root_repository().load("lidarr_requests").items():
            if any(
                r.get("user_id") == user["id"]
                for r in row.get("requesters", [])
                if isinstance(r, dict)
            ):
                mine.add(str(key))
        return mine

    def safe_requests(downloads=False):
        user = actor()
        from .lidarr import config

        if not config(root_repository()).get("enabled"):
            return []
        if downloads and not (
            user.get("admin") or user.get("can_downloads") or user.get("can_manage_downloads")
        ):
            raise HTTPException(403, "Download visibility is disabled for this account.")
        mine = requested_albums(user)
        view_all = bool(user.get("admin") or user.get("can_view_all_requests"))
        with as_user(None):
            records = endpoint("/api/lidarr/requests").__wrapped__(compute_availability=False)
        linked = availability(
            [
                {
                    "artist": r.get("artist", ""),
                    "album": r.get("title", ""),
                    "mbid": r.get("library_album_id") or r["key"],
                    "request_key": r["key"],
                }
                for r in records
                if view_all or r["key"] in mine
            ],
            apply_preferences=False,
            deduplicate=False,
        )
        by_id = {r.get("request_key") or r.get("mbid"): r for r in linked}
        from .diagnostics import concise_error
        from .storage import read_json

        secrets = [
            config(root_repository()).get("api_key"),
            user.get("plex_token"),
            read_json(root_repository().directory / "config.json").get("plex", {}).get("token"),
        ]

        def safe_error(value):
            from .diagnostics import redact

            return concise_error(redact(value or "", secrets=secrets))

        result = []
        for r in records:
            if not view_all and r["key"] not in mine:
                continue
            info = by_id.get(r["key"], {})
            if user.get("admin"):
                from .request_confirmation import apply
                from .lidarr_requests import server_id

                info = apply(r, info, server_id(config(root_repository())))
            status = info.get("availability", "Unknown")
            r = {
                **r,
                "availability": status,
                "availability_detail": info.get(
                    "availability_detail", "Waiting for your Plex library scan."
                ),
                "availability_checked_at": info.get("checked_at"),
                "plex_available": status in ("Available", "Partially Available"),
                "plex_fully_available": status == "Available",
                "plex_checked_at": info.get("checked_at"),
            }
            fields = (
                "plex_fully_available",
                "download_error",
                "download_poll_error",
                "error",
                "finalize_active",
                "finalize_status",
                "finalize_error",
                "key",
                "title",
                "artist",
                "status",
                "active",
                "sources",
                "availability",
                "availability_detail",
                "availability_checked_at",
                "plex_available",
                "plex_checked_at",
                "download_status",
                "download_checked_at",
                "created_at",
                "updated_at",
                "link_checked_at",
                "lidarr_url",
                "lidarr_home_url",
                "lidarr_available",
                "removed_from_lidarr",
                "fulfilled_at",
                "requesters",
                "artwork",
                "year",
                "library_album_id",
                "lidarr_album_mbid",
            )
            value = {k: r.get(k) for k in fields}
            if not user.get("admin"):
                if not view_all:
                    value["requesters"] = [
                        r for r in r.get("requesters", []) if r.get("user_id") == user["id"]
                    ]
                value["sources"] = []
            for field in ("download_error", "download_poll_error", "error", "finalize_error"):
                value[field] = safe_error(value.get(field))
            value["album_id"] = r["key"]
            value["display_status"] = r.get("download_status") or r.get("availability", "Unknown")
            value["detail"] = r.get("availability_detail", "")
            if user.get("admin") or user.get("can_downloads") or user.get("can_manage_downloads"):
                value["downloads"] = [
                    {
                        k: d.get(k)
                        for k in (
                            "queue_id",
                            "download_id",
                            "title",
                            "status",
                            "percent",
                            "remaining",
                            "error",
                            "error_detail",
                        )
                    }
                    for d in r.get("downloads", [])
                ]
                for download in value["downloads"]:
                    for field in ("error", "error_detail"):
                        download[field] = safe_error(download.get(field))
                value["lidarr_id"] = r.get("lidarr_id")
            result.append(value)
        for key, r in root_repository().load("pending_requests").items():
            if view_all or r["user_id"] == user["id"]:
                from .accounts import users

                requester = users().get(str(r["user_id"]), {})
                result.append(
                    {
                        "key": key,
                        "album_id": r["album_id"],
                        "title": r.get("title") or "Album request",
                        "artist": r.get("artist"),
                        "status": "approval",
                        "display_status": "Awaiting approval",
                        "created_at": r.get("at"),
                        "artwork": "https://coverartarchive.org/release-group/"
                        + str(r["album_id"])
                        + "/front-500",
                        "requesters": [
                            {
                                "user_id": str(r["user_id"]),
                                "name": requester.get("name") or "Requester unavailable",
                                "avatar": requester.get("avatar", ""),
                            }
                        ],
                        "sources": [{"title": r.get("title", ""), "artist": r.get("artist", "")}],
                        "downloads": [],
                    }
                )
        return result

    @app.get("/api/requests-user")
    @saved("personal requests", REQUESTS)
    def own_requests():
        return mark_requests(safe_requests())

    @app.get("/api/requests-user/downloads")
    @saved("personal downloads", REQUESTS)
    def downloads():
        return mark_requests(safe_requests(True))

    @app.post("/api/requests-user/{album}/download-action")
    def download_action(album: str, body: DownloadAction):
        if not (actor().get("admin") or actor().get("can_manage_downloads")):
            raise HTTPException(403, "Download management is disabled for this account.")
        if not actor().get("admin") and album not in requested_albums(actor()):
            raise HTTPException(403, "You can manage only your own requests.")
        from .lidarr_downloads import perform
        from .lidarr import config

        if body.action == "search":
            from .user_preferences import request_allowed
            from .accounts import personal_repository

            record = root_repository().load_one("lidarr_requests", album, {})
            request_allowed(
                personal_repository(),
                dict(album_id=album, album=record.get("title"), artist=record.get("artist")),
            )
        with as_user(None):
            return perform(root_repository(), config(root_repository()), album, body)

    @app.get("/api/requests-user/pending")
    def pending():
        if not actor().get("admin"):
            raise HTTPException(403, "Administrator access required.")
        return [{"key": k, **v} for k, v in root_repository().load("pending_requests").items()]

    @app.post("/api/requests-user/pending/{key}/approve")
    def approve(key: str):
        if not actor().get("admin"):
            raise HTTPException(403, "Administrator access required.")
        value = root_repository().load("pending_requests").get(key)
        if not value:
            raise HTTPException(404, "Pending request not found.")
        from .accounts import users, delete

        user = users().get(value["user_id"])
        if not user or user.get("disabled"):
            raise HTTPException(409, "Requestor is disabled or no longer exists.")
        with as_user({**user, "auto_approve": True}):
            result = add(Album(**value))
        delete("pending_requests", key)
        return result

    @app.delete("/api/requests-user/pending/{key}")
    def reject(key: str):
        if not actor().get("admin"):
            raise HTTPException(403, "Administrator access required.")
        from .accounts import delete

        delete("pending_requests", key)
        return {"removed": True}
