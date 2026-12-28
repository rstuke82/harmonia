"""Retry saved missing occurrences without reading sources or writing Plex."""

import hashlib
import json
from datetime import datetime, timezone

from . import jobs
from .matching import Matcher
from .sync_engine import Syncer
from .track_bridge import PENDING_INVENTORY, scoped


def queue_scan(repo, scan):
    from .accounts import actor

    user = actor() or {}
    if not user.get("admin") and user.get("can_playlists", True) is False:
        return
    if not any(repo.load("missing").values()):
        return
    # Ignore scan time, artwork changes and provider ordering.
    fields = (
        "plex_id",
        "title",
        "artist",
        "album",
        "album_artist",
        "duration",
        "recording_id",
        "files",
        "artists",
    )
    digest = hashlib.sha256()
    digest.update(scan["identity"].encode())
    for row in sorted(scan["rows"], key=lambda t: str(t.get("plex_id"))):
        digest.update(json.dumps([row.get(f) for f in fields], sort_keys=True).encode())
    fingerprint = digest.hexdigest()
    if repo.load_one("missing_scan", "completed", None) != fingerprint:
        jobs.Store(repo).enqueue(
            "recheck_missing", {"scan": fingerprint, "trigger_label": "Plex scan"}
        )


def signature(t):
    return json.dumps(
        {
            k: t.get(k)
            for k in (
                "title",
                "artist",
                "album",
                "artists",
                "duration",
                "recording_id",
                "source_id",
            )
        },
        sort_keys=True,
    )


def protected(syncer, key, track, search, drafts, blocked):
    if (key, search) in drafts:
        return "A reviewed match is queued."
    if syncer._is_track_ignored(key, track) or (
        key.startswith("text:") and Matcher._normalize_match_text(track["artist"]) in blocked
    ):
        return "Ignored track or blocked artist."
    if (track.get("status") == "lost" and track.get("previous_provenance") != "automatic") or (
        search in syncer.config.mapping.get(key, {})
        and syncer._get_match_provenance(key, search) != "automatic"
    ):
        return "A manual or legacy selection is protected. Review it before replacing it."
    return ""


def groups(config, payload):
    syncer = Syncer(config)
    drafts = {
        (d["playlist_key"], d["search_key"])
        for d in config.repository.load("match_drafts").values()
    }
    blocked = {
        Matcher._normalize_match_text(v.get("name", ""))
        for v in config.repository.load("blocked_artists").values()
    }
    for p in config.config.get("playlists", []):
        key = f"{p['source']}:{p['source_id']}"
        by_search = {}
        for track in config.missing.get(key, []):
            if "title" in payload and not syncer._same_missing_identity(track, payload):
                continue
            search = f"{track['title']}|{track['artist']}"
            by_search.setdefault(search, []).append(track)
        for search, tracks in by_search.items():
            reason = next(
                filter(None, (protected(syncer, key, t, search, drafts, blocked) for t in tracks)),
                "",
            )
            yield p, key, search, tracks, reason


@scoped
def evaluate(self, source_tracks, mapping_key, plex_library, **kwargs):
    decisions = {}
    for i, track in enumerate(source_tracks):
        if i % 5 == 0:
            jobs.progress(
                f"Rechecking missing tracks · {i + 1} of {len(source_tracks)}",
                completed=i,
                total=len(source_tracks),
            )
        trace = []
        token = Matcher.rejection_trace.set(trace)
        try:
            pid = Matcher.match_track(track, plex_library, {})
        finally:
            Matcher.rejection_trace.reset(token)
        decisions[signature(track)] = (
            str(pid) if pid else None,
            trace[-1] if trace else "No playable candidate passed automatic matching.",
        )
    return decisions


def apply(config, payload, decisions, lookup):
    syncer = Syncer(config)
    now = datetime.now(timezone.utc).isoformat()
    affected = set()
    resolved = checked = 0
    matched_keys = {}
    for playlist, key, search, tracks, reason in groups(config, payload):
        results = [decisions.get(signature(t)) for t in tracks]
        if not reason and not all(results):
            continue
        checked += len(tracks)
        if not reason:
            ids = {r[0] for r in results}
            if len(ids) != 1:
                reason = "Occurrences disagree on the recording. Review the match."
            elif results[0][0] not in lookup:
                reason = results[0][1]
        if reason:
            for track in tracks:
                track.update(recheck_reason=reason, rechecked_at=now)
            continue
        pid = results[0][0]
        config.mapping.setdefault(key, {})[search] = pid
        syncer._set_match_provenance(
            key, search, "automatic", matched_track=lookup[pid], plex_id=pid
        )
        playlist["ready_to_sync"] = True
        affected.add(key)
        resolved += len(tracks)
        matched_keys.setdefault(key, set()).add(search)
    for key, keys in matched_keys.items():
        config.missing[key] = [
            t for t in config.missing[key] if f"{t['title']}|{t['artist']}" not in keys
        ]
        if not config.missing[key]:
            config.missing.pop(key)
    return {
        "summary": f"Matched {resolved} of {checked} missing occurrences. {len(affected)} playlists ready to sync.",
        "checked_occurrences": checked,
        "matched": resolved,
        "affected_playlists": len(affected),
    }


def execute(payload):
    from .api import _config
    from .library import playable_tracks
    from .process_lock import ProcessLock
    from .lidarr import state_put
    from .accounts import actor

    user = actor() or {}
    if not user.get("admin") and user.get("can_playlists", True) is False:
        return {"summary": "Playlist changes disabled."}
    config = _config(read_only=True)
    library = playable_tracks()
    tracks = {
        signature(t): {k: v for k, v in t.items() if k not in ("recheck_reason", "rechecked_at")}
        for _, _, _, items, reason in groups(config, payload)
        if not reason
        for t in items
    }
    decisions = evaluate(
        Syncer(config), list(tracks.values()), "", library, record_provenance=False
    )
    jobs.progress("Saving recheck results")
    with ProcessLock(wait=True):
        current = _config()
        if current.artist_aliases != config.artist_aliases or playable_tracks() != library:
            raise ValueError("Inventory or aliases changed during matching. Retry the recheck.")
        result = apply(current, payload, decisions, {str(t["plex_id"]): t for t in library})
        current.save()
        if payload.get("scan") and not any(
            reason == PENDING_INVENTORY for _, reason in decisions.values()
        ):
            state_put(current.repository, "missing_scan", "completed", payload["scan"])
        return result
