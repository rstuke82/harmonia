"""Account-safe album availability for interactive requests."""

import time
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
        artist_mbid=artist.get("foreignArtistId") if isinstance(artist, dict) else None,
    )


def guard(repo, row):
    request_allowed(repo, identity(row))
    if describe(row) == "Downloaded":
        raise HTTPException(409, "Already downloaded. Check the Plex match in Library.")


def lookup(repo, album_id, refresh=False):
    from .inventory import snapshot
    from .lidarr_requests import server_id
    from .lidarr import Client, enabled
    from .accounts import personal_repository

    cfg = enabled(repo)
    row = None
    if not refresh:
        saved = snapshot(repo, "lidarr", server_id(cfg))
        if time.time() - saved.get("checked_at", 0) < 900:
            row = next((a for a in saved.get("rows", []) if a.get("album_id") == album_id), None)
    if row is None:
        rows = Client(cfg).call("GET", "album", params={"foreignAlbumId": album_id})
        if not isinstance(rows, list) or any(
            not isinstance(a, dict) or not a.get("foreignAlbumId") for a in rows
        ):
            raise HTTPException(502, "Unable to verify Lidarr album status.")
        row = next((a for a in rows if a["foreignAlbumId"] == album_id), None)
    details = identity(row) if row else {"album_id": album_id}
    request_allowed(personal_repository(), details)
    request_allowed(repo, details)
    return {"status": describe(row), "monitored": bool(row and row.get("monitored"))}
