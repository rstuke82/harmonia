"""Prepare album candidates offline, then apply each viewer's current library evidence."""

from collections import Counter, defaultdict
from datetime import date, timedelta
import hashlib
import time
from uuid import UUID
from . import (
    listenbrainz as lb,
    accounts,
    discovery_sources as sources,
    inventory,
    jobs,
    musicbrainz_client,
)
from .config import Config
from .listening_stats import played_at
from .discover import availability, history_present
from .saved_views import DISCOVER, saved
from .user_preferences import normalize, preferences
from .discovery_policy import Rules, arrange, various
from .album_catalog import mbid as valid_id
from .album_apple_artwork import artwork as apple_artwork

DAY = 86400


def cache(repo, service, key, ttl, fetch, failures, *, allow_fetch=True, on_error=None):
    cache_id = hashlib.sha256(f"{service}:{key}".encode()).hexdigest()
    old = repo.load_one("discovery_cache", cache_id, {})
    if time.time() - old.get("at", 0) < ttl or service in failures or not allow_fetch:
        return old.get("rows", [])
    try:
        rows = fetch()
    except Exception as exc:
        if on_error:
            on_error(exc)
        else:
            failures.add(service)
            jobs.output(f"{service} unavailable. Keeping any saved results.")
        return old.get("rows", [])
    repo.put("discovery_cache", cache_id, {"at": time.time(), "rows": rows})
    return rows


def albums(repo, artist, mbid):
    if not mbid:
        matches = musicbrainz_client.get(repo, "artist", {"query": artist, "limit": 5})["artists"]
        ids = [r["id"] for r in matches if normalize(r["name"]) == normalize(artist)]
        if len(ids) != 1:
            return []
        mbid = ids[0]
    data = musicbrainz_client.get(
        repo,
        "release-group",
        {"query": f"arid:{UUID(mbid)} AND status:official AND primarytype:album", "limit": 100},
    )
    results = []
    for r in data["release-groups"]:
        if (
            r.get("primary-type") != "Album"
            or r.get("secondary-types")
            or not r.get("first-release-date")
            or any(
                various(c.get("name"), c.get("artist", {}).get("id"))
                for c in r.get("artist-credit", [])
                if isinstance(c, dict)
            )
        ):
            continue
        group = str(UUID(r["id"]))
        results.append(
            dict(
                artist=artist,
                artist_mbid=mbid,
                official=True,
                primary_type="Album",
                provider="MusicBrainz",
                album=r["title"],
                mbid=group,
                released=r["first-release-date"],
                artwork=f"https://coverartarchive.org/release-group/{group}/front-250",
            )
        )
    return sorted(results, key=lambda x: x["released"], reverse=True)


def rank(history, catalog, charts, cfg, mode, lookup, related, rules=None):
    rules = rules or Rules()
    known = {normalize(a["name"]): a for a in catalog.get("artists", []) if a.get("name")}
    names = {normalize(h[0]): h[0] for h in history if h[0]}
    counts = Counter()
    for h in history:
        if h[0] and rules.artist(h[0], known.get(normalize(h[0]), {}).get("mbid")):
            counts[normalize(h[0])] += h[4] if len(h) > 4 else 1
    cutoff = time.time() - 7 * DAY
    recent_counts = Counter(
        normalize(h[0])
        for h in history
        if len(h) > 3 and (played_at(h[3]) or 0) >= cutoff and normalize(h[0]) in counts
    )
    pool = []
    recent_keys = recent_counts.most_common(30)
    # Interleave recent favorites with the full history. Keep the shared request budget.
    for i, (key, _) in enumerate(counts.most_common(30)):
        if i < len(recent_counts):
            pool.append(recent_keys[i][0])
        pool.append(key)
    seeds = [names[k] for k in dict.fromkeys(pool)][:30]
    candidates = []
    recent = (date.today() - timedelta(days=180)).isoformat()
    today = date.today().isoformat()

    def recommend(artist, seed, radio=False):
        key = normalize(artist)
        for row in lookup(artist, known.get(key, {}).get("mbid")):
            if not rules.allows(row, strict=True) or row["released"] > today:
                continue
            section = "Recommended for you"
            if radio and key not in known:
                section = "Explore new artists"
            elif row["released"] >= recent:
                section = "New releases"
            candidates.append(
                dict(
                    row,
                    section=section,
                    seed=seed,
                    provider="ListenBrainz + MusicBrainz" if radio else "MusicBrainz",
                    recommendation_reason=f"Because you listen to {seed}",
                )
            )

    for artist in seeds[:6]:
        recommend(artist, artist)
    if cfg["listenbrainz_token"]:
        successful = 0
        for seed in seeds[:6]:
            artists = related(seed, mode)
            if not artists:
                continue
            successful += 1
            possible = (
                a for a in artists if rules.artist(a, known.get(normalize(a), {}).get("mbid"))
            )
            for name in list(possible)[:2]:
                recommend(name, seed, True)
            if successful == 3:
                break
    for artist in seeds[6:]:
        recommend(artist, artist)
    local = defaultdict(list)
    verified = catalog.get("verified", {})
    for row in catalog.get("rows", []):
        artist = row.get("artist") or ""
        key = normalize(artist)
        if key not in counts and not known.get(key, {}).get("monitored"):
            continue
        if (
            not row.get("title")
            or row.get("type") != "Album"
            or row.get("secondary_types")
            or (row.get("statistics") or {}).get("trackFileCount")
        ):
            continue
        group = row.get("album_id") or ""
        proof = verified.get(group, {})
        statuses = {str(r.get("status") or "").casefold() for r in row.get("releases") or []} - {""}
        official = proof.get("official") is True or "official" in statuses
        if statuses and not official:
            continue
        released = (
            row.get("release_date") or proof.get("first_release_date") or row.get("year") or ""
        )
        if released > today:
            continue
        new = bool(
            released
            and (released >= recent or released == today[:4])
            and known.get(key, {}).get("monitored")
        )
        if key not in counts and not new:
            continue
        item = dict(
            artist=artist,
            artist_mbid=row.get("artist_mbid", ""),
            album=row["title"],
            mbid=group,
            artwork=row.get("artwork", ""),
            released=released,
            primary_type=proof.get("primary_type") or row["type"],
            official=True if official else None,
            secondary_types=proof.get("secondary_types", []),
            provider="Lidarr + MusicBrainz" if proof else "Lidarr",
            section="New releases" if new else "Recommended for you",
            recommendation_reason="From a monitored artist"
            if new
            else f"Because you listen to {artist}",
        )
        if rules.allows(item, strict=not new):
            local[key].append(item)
    for key in sorted(local, key=lambda x: -counts[x]):
        candidates.extend(sorted(local[key], key=lambda a: a["released"], reverse=True)[:12])
    # Chart placement alone cannot establish release status.
    return candidates + [dict(c, provider="Apple Music") for c in charts if rules.allows(c)]


def apple_search(artist, country):
    from .artist_library import itunes_get, image_url

    results = itunes_get(
        "search", {"term": artist, "entity": "album", "country": country, "limit": 100}
    )
    found = {}
    for item in results.get("results", []):
        if normalize(item.get("artistName")) != normalize(artist):
            continue
        url = image_url(item.get("artworkUrl100"))
        if url:
            found.setdefault(
                normalize(item.get("collectionName")), url.replace("100x100bb", "600x600bb")
            )
    return found


def covers(rows, repo):
    links = repo.load("library_album_service_links")
    saved = repo.load("library_album_apple_artwork")
    extras = repo.load("local_artist_enrichment")
    for row in rows:
        group = valid_id(row.get("mbid") or row.get("lidarr_album_id"))
        if not group:
            continue
        albums = extras.get(row.get("artist_mbid"), {}).get("albums", [])
        matching = [a for a in albums if normalize(a.get("title")) == normalize(row.get("album"))]
        apple = apple_artwork(
            repo,
            group,
            (matching[0].get("artwork", "") if len(matching) == 1 else "")
            or row.get("apple_fallback", ""),
            saved_links=links,
            saved_artwork=saved,
        )
        choices = [
            row.get("artwork"),
            apple,
            f"https://coverartarchive.org/release-group/{group}/front-250",
        ]
        row["covers"] = list(
            dict.fromkeys(url for url in choices if url and url.startswith(("https://", "/api/")))
        )


def refresh():
    repo = accounts.root_repository()
    cfg = sources.settings()
    config = Config(read_only=True, namespaces=[])
    catalog = inventory.current(repo, config)[1]
    # Ranking needs only album summaries. Discard the much larger track lists.
    catalog = {k: catalog.get(k, []) for k in ("rows", "artists")}
    catalog["verified"] = {
        r["id"]: r
        for artist in repo.load("library_artist_catalog").values()
        for r in artist.get("rows", [])
        if r.get("id") and r.get("official") is True
    }
    users = [
        u for u in accounts.users().values() if not u.get("disabled") and not u.get("pending_login")
    ]
    failures = set()
    charts = cache(
        repo,
        "Apple Music",
        cfg["country"],
        12 * 3600,
        lambda: sources.charts(cfg["country"]),
        failures,
    )
    from .file_tools import settings

    apple_budget = 6 if settings()["itunes_enrichment"] else 0
    artist_art = {}
    budget = 18
    retained = 0

    def lookup(name, mbid):
        def fetch():
            nonlocal budget
            budget -= 1
            return albums(repo, name, mbid)

        return cache(
            repo,
            "MusicBrainz",
            ("official-albums", mbid or normalize(name)),
            DAY,
            fetch,
            failures,
            allow_fetch=budget > 0,
        )

    radio_errors = 0

    def radio_failed(artist, exc):
        nonlocal radio_errors, consecutive
        radio_errors += 1
        status = exc.status if isinstance(exc, sources.ServiceError) else None
        consecutive = 0 if status == 400 else consecutive + 1
        if status == 400:
            reason = (
                "invalid artist prompt"
                if getattr(exc, "prompt_rejected", False)
                else "artist request rejected"
            )
            detail = f"HTTP 400 ({reason}). Trying remaining artists."
        elif status not in (401, 403, 429) and consecutive < 3:
            reason = f"HTTP {status}" if status else type(exc).__name__
            detail = reason + ". Trying remaining artists."
        else:
            # Respect rate limits and authentication errors for this account only.
            radio_failures.add("ListenBrainz")
            reason = {401: "check token", 403: "check access", 429: "rate limited"}.get(status)
            detail = f"HTTP {status}" if status else type(exc).__name__
            if reason:
                detail += f" ({reason})"
            detail += ". Pausing radio lookups for this account."
        safe_name = " ".join(artist.replace(entry["token"], "[redacted]").split())[:100]
        jobs.output(
            f"ListenBrainz Radio · {safe_name} · {detail} Using saved results when available."
        )

    def related(artist, mode):
        def fetch():
            nonlocal consecutive
            artists = sources.radio(artist, mode, entry["token"])
            consecutive = 0
            return artists

        return cache(
            repo,
            "ListenBrainz",
            (uid, artist, mode),
            7 * DAY,
            fetch,
            radio_failures,
            on_error=lambda exc: radio_failed(artist, exc),
        )

    for user in users:
        consecutive = 0
        radio_failures = set()
        errors_before = radio_errors
        uid = str(user["id"])
        entry = cfg["mapping"].get(uid, {})
        state = lb.cached(repo, uid, entry)
        history = [
            (t["artist"], t["album"], t["title"], t["last"], t["plays"])
            for t in state.get("tracks", {}).values()
        ]
        source = "ListenBrainz"
        with accounts.as_user(user):
            rules = Rules()
            mode = preferences().get("discovery_mode", "medium")
        previous = repo.load_one("discovery_feed", uid, {})
        rows = rank(
            history,
            catalog,
            charts,
            {**cfg, "listenbrainz_token": entry.get("token", "")},
            mode,
            lookup,
            related,
            rules,
        )
        for row in rows:
            if not valid_id(row.get("mbid")) or not row.get("seed"):
                continue
            artist = row["artist"]
            if artist not in artist_art:

                def search(artist=artist):
                    nonlocal apple_budget
                    apple_budget -= 1
                    return apple_search(artist, cfg["country"])

                artist_art[artist] = (
                    cache(
                        repo,
                        "Apple artwork",
                        (artist, cfg["country"]),
                        7 * DAY,
                        search,
                        failures,
                        allow_fetch=apple_budget > 0,
                    )
                    or {}
                )
            row["apple_fallback"] = artist_art[artist].get(normalize(row.get("album")), "")
        if (
            not rows
            and previous.get("revision") == cfg.get("revision")
            and (failures or radio_errors > errors_before)
        ):
            retained += 1
            if not history:
                continue
            # A catalog outage should not prevent refreshing valid listening history.
            rows = previous.get("rows", [])
        updated = time.time()
        repo.put(
            "discovery_feed",
            uid,
            dict(
                rows=rows,
                source=source if history else "",
                plays=sum(h[4] for h in history),
                updated_at=updated,
                revision=cfg.get("revision"),
            ),
        )
    return {
        "summary": f"Refreshed Discover for {len(users) - retained} accounts."
        + (f" Kept {retained} saved feeds." if retained else "")
        + (f" ListenBrainz Radio lookups failed: {radio_errors}." if radio_errors else "")
        + (" Unavailable: " + ", ".join(sorted(failures)) if failures else "")
    }


def request_index(repo):
    pending = repo.load("pending_requests")
    from .lidarr import config
    from .lidarr_requests import server_id

    server = server_id(config(repo))
    active = {
        k: v
        for k, v in repo.load("lidarr_requests").items()
        if v.get("server") == server
        and v.get("status") not in ("not_in_lidarr", "cancelled", "add_failed", "failed")
    }
    active_names = {
        (normalize(v.get("artist") or ""), normalize(v.get("title") or v.get("album") or ""))
        for v in active.values()
    }
    pending_ids = {a["album_id"] for a in pending.values() if a.get("album_id")}
    pending_names = {
        (normalize(a.get("artist") or ""), normalize(a.get("title") or ""))
        for a in pending.values()
    }
    return active, active_names, pending_ids, pending_names


def suggestions():
    repo = accounts.root_repository()
    user = accounts.actor() or {}
    uid = str(user.get("id", ""))
    cfg = sources.settings()
    feed = repo.load_one("discovery_feed", uid, {})
    if feed.get("revision") != cfg["revision"]:
        feed = {"rows": []}
    entry = cfg["mapping"].get(uid)
    rules = Rules()
    state = lb.cached(repo, uid, entry)
    from .history_matching import library_matcher

    listened, stats = lb.discover(state, library_matcher() if state.get("tracks") else None, rules)
    active, active_names, pending_ids, pending_names = request_index(repo)
    rows = []
    eligible = [
        r
        for r in listened + feed["rows"]
        if rules.allows(r, strict=r.get("section") == "Recommended for you")
    ]
    for row in availability(eligible):
        history = row.get("section") == lb.SECTION
        partial = (
            history
            and row["availability"] == "Partially Available"
            and not row.get("manual_album_link")
        )
        if (history_present(row) and not partial) or not rules.allows(row):
            continue
        if history and (
            row.get("manual_album_link") or (not partial and row["availability"] != "Not Available")
        ):
            continue
        key = row.get("mbid") or row.get("lidarr_album_id")
        if (
            key in pending_ids
            or (normalize(row["artist"]), normalize(row["album"])) in pending_names
        ):
            row["availability"] = "Awaiting approval"
            row["status"] = "approval"
        elif key in active and row["availability"] in ("Unknown", "Not Available"):
            row["availability"] = "Requested"
        elif row["availability"] == "Requested" and not row.get("monitored") and key not in active:
            row["availability"] = "Not available"
        row["requestable"] = row["availability"].lower() == "not available"
        if row.get("section") == lb.SECTION:
            if (
                row.get("status") == "approval"
                or (not partial and (not row["requestable"] or row.get("lidarr_album_id")))
                or key in active
                or (normalize(row["artist"]), normalize(row["album"])) in active_names
            ):
                continue
            row["missing_tracks"] = len(row["tracks"])
            stats["missing"] += row["missing_tracks"]
        rows.append(row)
    rows = arrange(rows)
    covers(rows, repo)
    if entry:
        stats["other"] = max(
            0,
            stats["total_tracks"]
            - sum(stats[k] for k in ("matched", "missing", "ignored", "unidentified")),
        )
        feed["listening"] = stats
    return {k: v for k, v in {**feed, "rows": rows}.items() if k not in ("stats", "plays")}


def register(app):
    from . import listen_browser

    listen_browser.register(app)
    sources.register(app)

    @saved(
        "album suggestions v131",
        DISCOVER
        | {
            "local_artist_enrichment",
            "discovery_feed",
            "discovery_settings",
            lb.NS,
            "lidarr_requests",
            "pending_requests",
        },
    )
    def prepared(mapping_revision, refresh=False):
        if mapping_revision != sources.settings().get("revision", ""):
            return {"rows": []}
        return suggestions()

    @app.get("/api/discover/suggestions")
    def feed(refresh: bool = False):
        # A changed history mapping must never serve the prior listener's saved page.
        return prepared(sources.settings().get("revision", ""), refresh=refresh)
