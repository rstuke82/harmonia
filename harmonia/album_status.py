"""Account-safe album availability for interactive requests."""

import time
from threading import Lock
from fastapi import HTTPException
from .user_preferences import request_allowed


def describe(row):
    if row is None:
        return "Not in Lidarr"
    stats = row.get("statistics") or {}
    files = int(stats.get("trackFileCount") or 0)
    total = int(stats.get("trackCount") or stats.get("totalTrackCount") or 0)
    if files and total and files >= total:
        return "Downloaded"
    if files:
        return "Partially downloaded"
    return "Monitored but missing" if row.get("monitored") else "Unmonitored"


def identity(row):
    artist = row.get("artist") or {}
    return dict(
        album_id=row.get("foreignAlbumId") or row.get("album_id"),
        album=row.get("title"),
        artist=artist.get("artistName") if isinstance(artist, dict) else artist,
        artist_mbid=artist.get("foreignArtistId")
        if isinstance(artist, dict)
        else row.get("artist_mbid"),
    )


def guard(repo, row):
    request_allowed(repo, identity(row))
    if describe(row) == "Downloaded":
        raise HTTPException(409, "Already downloaded. Check the Plex match in Library.")


_index = {}
_lock = Lock()


def catalog(repo, server):
    from .inventory import snapshot

    with repo.connect() as db:
        revision = db.execute(
            "SELECT generation FROM state_revisions WHERE namespace='inventory'"
        ).fetchone()
    key = (str(repo.path), server, revision[0] if revision else 0)
    with _lock:
        if key not in _index:
            saved = snapshot(repo, "lidarr", server)
            rows = {
                a["album_id"]: {
                    k: a.get(k)
                    for k in (
                        "album_id",
                        "artist",
                        "artist_mbid",
                        "title",
                        "monitored",
                        "statistics",
                        "id",
                    )
                }
                for a in saved.get("rows", [])
                if a.get("album_id")
            }
            _index.clear()
            _index[key] = (saved.get("catalog_at", saved.get("checked_at", 0)), rows)
        return _index[key]


def remember(repo, cfg, album_id, row):
    from .lidarr_requests import server_id
    from .lidarr_downloads import invalidate_catalog

    server = server_id(cfg)
    invalidate_catalog(server)
    compact = None
    if row:
        compact = {k: row.get(k) for k in ("title", "monitored", "statistics", "id")}
        compact.update(
            album_id=album_id,
            artist=identity(row)["artist"],
            artist_mbid=identity(row)["artist_mbid"],
        )
    repo.put("lidarr_album_status", server + ":" + album_id, {"at": time.time(), "row": compact})


def find(repo, cfg, album_id, refresh=False):
    from .lidarr_requests import server_id
    from .lidarr import Client

    if not refresh:
        server = server_id(cfg)
        recent = repo.load_one("lidarr_album_status", server + ":" + album_id, {})
        at, rows = catalog(repo, server)
        now = time.time()
        if recent.get("at", 0) > at:
            if now - recent["at"] < 900:
                return recent["row"]
        elif 0 <= now - at < 3600:
            return rows.get(album_id)
    rows = Client(cfg).call("GET", "album", params={"foreignAlbumId": album_id})
    if not isinstance(rows, list) or any(
        not isinstance(a, dict) or not a.get("foreignAlbumId") for a in rows
    ):
        raise HTTPException(502, "Unable to verify Lidarr album status.")
    row = next((a for a in rows if a["foreignAlbumId"] == album_id), None)
    remember(repo, cfg, album_id, row)
    return row


def lookup(repo, album_id, refresh=False):
    from .lidarr_requests import server_id, active
    from .lidarr import enabled
    from .accounts import personal_repository, actor

    cfg = enabled(repo)
    row = find(repo, cfg, album_id, refresh)
    details = identity(row) if row else {"album_id": album_id}
    request_allowed(personal_repository(), details)
    request_allowed(repo, details)
    record = repo.load_one("lidarr_requests", album_id, {})
    pending = repo.load_one(
        "pending_requests", str((actor() or {}).get("id")) + ":" + album_id, None
    )
    with repo.connect() as db:
        requested = record.get("server") == server_id(cfg) and bool(
            active(db, record.get("job_id"))
            or record.get("downloads")
            or record.get("finalize_status") in ("queued", "running")
        )
    return {
        "status": describe(row),
        "monitored": bool(row and row.get("monitored")),
        "requested": requested,
        "pending": bool(pending),
    }
