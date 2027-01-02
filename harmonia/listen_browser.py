"""Read the current listener's saved history without contacting providers."""

from hashlib import sha256
from urllib.parse import quote
from typing import Literal
from fastapi import HTTPException, Query
from . import accounts, listenbrainz as lb, listen_events as events, discovery_sources
from .album_catalog import normalize
from .discovery_policy import Rules
from .history_matching import library_matcher
from .discover import availability

PAGE = 40


def browse(view, status, q, start, end, order, offset, artist_filter="", album_filter=""):
    user = accounts.actor()
    if not user:
        raise HTTPException(401, "Sign in to view listening history.")
    uid = str(user["id"])
    repo = accounts.root_repository()
    entry = discovery_sources.settings()["mapping"].get(uid)
    if not entry:
        return {"connected": False}
    state = lb.cached(repo, uid, entry)
    indexed = events.available(repo, uid, state)
    totals = (
        events.window(repo, uid, state, start, end)
        if indexed and (start or end < 2**40 or view == "recent")
        else None
    )
    tracks = state.get("tracks", {})
    owned = library_matcher() if tracks else None
    rules = Rules()
    links = {
        (normalize(x.get("artist")), normalize(x.get("album")))
        for x in repo.load("album_links").values()
    }
    selected = {}
    for key, t in tracks.items():
        if artist_filter and normalize(t["artist"]) != normalize(artist_filter):
            continue
        if album_filter and normalize(t["album"]) != normalize(album_filter):
            continue
        if q and q.casefold() not in " ".join([t["artist"], t["album"], t["title"]]).casefold():
            continue
        digest = sha256(key.encode()).digest()
        if totals is not None:
            if digest not in totals:
                continue
            plays, first, last = totals[digest]
            t = dict(t, plays=plays, first=first, last=last)
        elif start or end < 2**40 or view == "recent":
            continue
        artist, album = normalize(t["artist"]), normalize(t["album"])
        kind = (
            "ignored"
            if not rules.allows(t)
            else "library"
            if owned(t) or (artist, album) in links
            else "missing"
            if album
            else "unidentified"
        )
        if (view == "missing" and kind != "missing") or (status and status != kind):
            continue
        selected[digest] = {
            k: t[k]
            for k in ("artist", "album", "title", "plays", "first", "last", "release", "mbid")
            if k in t
        }
        selected[digest]["status"] = kind
    items = list(selected.values())
    plays = sum(t["plays"] for t in items)
    stats = dict(
        plays=plays,
        tracks=len(items),
        artists=len({normalize(t["artist"]) for t in items}),
        missing=sum(t["status"] == "missing" for t in items),
    )
    if view == "recent":
        total = plays
        rows = events.recent(repo, uid, state, start, end, selected, offset, PAGE) if items else []
    else:
        if view in ("artists", "albums", "missing"):
            groups = {}
            for t in sorted(
                items, key=lambda x: (x["status"] != "missing", -x["plays"], -x["last"])
            ):
                if view != "artists" and not t["album"]:
                    continue
                key = (normalize(t["artist"]), normalize(t["album"]) if view != "artists" else "")
                row = groups.setdefault(key, dict(t, plays=0, tracks=[], missing=0))
                row["plays"] += t["plays"]
                row["tracks"].append(t["title"])
                row["missing"] += int(t["status"] == "missing")
                row["first"] = min(t["first"], row["first"])
                row["last"] = max(t["last"], row["last"])
                if row["status"] != t["status"]:
                    row["status"] = "mixed"
            items = list(groups.values())
        field = {"most": "plays", "least": "plays", "first": "first", "last": "last"}[order]
        items.sort(
            key=lambda t: (
                t[field] * (1 if order in ("first", "least") else -1),
                t["artist"],
                t["album"],
                t["title"],
            )
        )
        total = len(items)
        rows = items[offset : offset + PAGE]
    if view != "artists" and rows:
        from .discovery_feed import request_index
        from .user_preferences import normalize as request_name

        active, active_names, pending_ids, pending_names = request_index(repo)
        albums = {(r["artist"], r["album"]): r for r in rows if r["album"]}
        evidence = {
            (a["artist"], a["album"]): a
            for a in availability(list(albums.values()), apply_preferences=False, deduplicate=False)
        }
        for r in rows:
            a = evidence.get((r["artist"], r["album"]), {})
            r["plex_url"] = a.get("plex_url")
            r["artwork"] = a.get("artwork") or (
                "https://coverartarchive.org/release/" + r["release"] + "/front-250"
                if r.get("release")
                else ""
            )
            r["availability"] = a.get("availability", "")
            name = request_name(r["artist"]), request_name(r["album"])
            ident = r.get("mbid") or a.get("lidarr_album_id")
            if ident in pending_ids or name in pending_names:
                r["availability"] = "Awaiting approval"
            elif ident in active or name in active_names:
                r["availability"] = "Requested"
    else:
        rows = [
            {k: r[k] for k in ("artist", "plays", "first", "last", "tracks", "missing")}
            for r in rows
        ]
    for r in rows:
        r["track_count"] = len(r.get("tracks", []))
        r["tracks"] = r.get("tracks", [r.get("title")])[:200] if view != "artists" else []
    return dict(
        connected=True,
        profile="https://listenbrainz.org/user/" + quote(entry["username"], safe="") + "/",
        updated=state.get("updated"),
        full=bool(indexed and state.get("full") and not state.get("reimport")),
        pending=bool(state.get("export_id") or state.get("reimport")),
        indexed=indexed,
        stats=stats,
        rows=rows,
        total=total,
        page_size=PAGE,
        storage=events.path(repo, uid).stat().st_size if indexed else 0,
    )


def register(app):
    @app.get("/api/listenbrainz/history")
    def history(
        view: Literal["recent", "tracks", "artists", "albums", "missing"] = "tracks",
        status: Literal["", "ignored", "missing", "library", "unidentified"] = "",
        artist: str = Query("", max_length=500),
        album: str = Query("", max_length=500),
        q: str = Query("", max_length=200),
        start: int = Query(0, ge=0, le=2**40),
        end: int = Query(2**40, ge=1, le=2**40),
        order: Literal["most", "least", "first", "last"] = "most",
        offset: int = Query(0, ge=0, le=2**40),
    ):
        if start >= end:
            raise HTTPException(422, "Choose an end date on or after the start date.")
        return browse(view, status, q.strip(), start, end, order, offset, artist, album)
