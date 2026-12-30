"""Retry saved missing occurrences without reading sources or writing Plex."""

import hashlib
import json
from datetime import datetime, timedelta, timezone

from . import jobs
from .matching import Matcher
from .sync_engine import Syncer
from .track_bridge import PENDING_INVENTORY, scoped


def stale_mappings(mapping, metadata, playable):
    return {
        key: {
            search: str(pid)
            for search, pid in saved.items()
            if pid
            and str(pid) not in playable
            and (metadata.get(key, {}).get(search) or {}).get("provenance") == "automatic"
        }
        for key, saved in mapping.items()
        if saved
    }


def queue_import(repo):
    """One account-local pass per confirmed import batch, even for a reused Plex ID."""
    scan = repo.load_one("inventory", "plex", {})
    if scan.get("checked_at") and scan.get("identity"):
        queue_scan(repo, scan, imported=True)


def lidarr_changed(repo, revision):
    if repo.load_one("missing_scan", "lidarr_revision", None) == revision:
        return
    repo.put("missing_scan", "lidarr_revision", revision)
    scan = repo.load_one("inventory", "plex", {})
    if scan.get("identity"):
        queue_scan(repo, scan, trigger="Lidarr scan")


def queue_scan(repo, scan, imported=False, trigger="Plex scan"):
    from .accounts import actor

    user = actor() or {}
    if not user.get("admin") and user.get("can_playlists", True) is False:
        return
    stale = stale_mappings(
        repo.load("mapping"),
        repo.load("match_metadata"),
        {str(t.get("plex_id")) for t in scan["rows"]},
    )
    stale = {k: v for k, v in stale.items() if v}
    missing = repo.load("missing")
    if not stale and not any(missing.values()):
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
    digest.update(repo.load_one("missing_scan", "lidarr_revision", "").encode())
    digest.update(json.dumps(stale, sort_keys=True).encode())
    # A previously synced track can become LOST after the last recheck.
    lost = {
        key: sorted(
            signature(t)
            for t in tracks
            if t.get("status") == "lost" and t.get("previous_provenance") == "automatic"
        )
        for key, tracks in missing.items()
    }
    digest.update(
        json.dumps({key: values for key, values in lost.items() if values}, sort_keys=True).encode()
    )
    for row in sorted(scan["rows"], key=lambda t: str(t.get("plex_id"))):
        digest.update(json.dumps([row.get(f) for f in fields], sort_keys=True).encode())
    fingerprint = digest.hexdigest()
    if imported or repo.load_one("missing_scan", "completed", None) != fingerprint:
        queue_automatic(repo, fingerprint, "Lidarr import" if imported else trigger)


def queue_automatic(repo, fingerprint, trigger):
    """Merge queued scans atomically without changing a running or manual job."""
    with repo.connect() as db:
        db.execute("BEGIN IMMEDIATE")
        pending = None
        running_scan = None
        last_start = 0
        for job_id, encoded, status, started in db.execute(
            """SELECT id,payload,status,started_at FROM jobs
               WHERE action='recheck_missing' AND cancel_requested=0
               AND (status IN ('queued','running') OR
                    (status='completed' AND started_at >= ?))""",
            ((datetime.now(timezone.utc) - timedelta(hours=3)).isoformat(),),
        ):
            payload = json.loads(encoded)
            if not payload.get("scan"):
                continue
            if status == "queued":
                pending = (job_id, payload)
            elif started:
                if status == "running":
                    running_scan = payload["scan"]
                last_start = max(last_start, datetime.fromisoformat(started).timestamp())
        if not pending and running_scan == fingerprint and trigger != "Lidarr import":
            return
        now = datetime.now(timezone.utc).timestamp()
        # Fixed window from the first event. Later scans cannot postpone a pending import.
        due = now + 300
        if trigger != "Lidarr import":
            due = max(due, last_start + 3 * 3600)
        if pending:
            job_id, previous = pending
            if previous["trigger_label"] == "Lidarr import":
                trigger = "Lidarr import"
            due = min(due, previous.get("recheck_after", now))
        payload = {"scan": fingerprint, "trigger_label": trigger, "recheck_after": due}
        if pending:
            db.execute(
                "UPDATE jobs SET payload=? WHERE id=?",
                (json.dumps(payload, sort_keys=True), job_id),
            )
        else:
            jobs.Store(repo).enqueue("recheck_missing", payload, db=db)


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
                "status",
                "previous_match",
            )
        },
        sort_keys=True,
    )


def protected(syncer, key, track, search, drafts, blocked):
    if (key, search) in drafts:
        return "A reviewed match is queued."
    if syncer._is_track_ignored(key, track) or blocked(track):
        return "Ignored track or blocked artist."
    if (track.get("status") == "lost" and track.get("previous_provenance") != "automatic") or (
        search in syncer.config.mapping.get(key, {})
        and syncer._get_match_provenance(key, search) != "automatic"
    ):
        return "A manual or legacy selection is protected. Review it before replacing it."
    return ""


def groups(config, payload, playable=None):
    from .playlist_overlays import apply as overlay

    stale = (
        stale_mappings(config.mapping, config.match_metadata, playable)
        if playable is not None
        else {}
    )
    syncer = Syncer(config)
    drafts = {
        (d["playlist_key"], d["search_key"])
        for d in config.repository.load("match_drafts").values()
    }
    from .user_preferences import track_blocker

    blocked = track_blocker(getattr(config, "repository", None))
    for p in config.config.get("playlists", []):
        key = f"{p['source']}:{p['source_id']}"
        by_search = {}
        for track in config.missing.get(key, []):
            if "title" in payload and not syncer._same_missing_identity(track, payload):
                continue
            search = f"{track['title']}|{track['artist']}"
            by_search.setdefault(search, []).append(track)
        if stale.get(key):
            snapshot = getattr(config, "source_snapshots", {}).get(key)
            if snapshot is None:
                snapshot = getattr(config, "health", {}).get(key, {}).get("source_preview", [])
            for track in overlay(config.repository, key, snapshot):
                search = f"{track['title']}|{track['artist']}"
                if search not in stale[key] or (
                    search in by_search and not by_search[search][0].get("_stale")
                ):
                    continue
                if "title" in payload and not syncer._same_missing_identity(track, payload):
                    continue
                by_search.setdefault(search, []).append(
                    dict(
                        track,
                        status="lost",
                        previous_provenance="automatic",
                        previous_match=config.match_metadata.get(key, {})
                        .get(search, {})
                        .get("matched_track", {}),
                        _stale=True,
                    )
                )
        for search, tracks in by_search.items():
            reason = next(
                filter(None, (protected(syncer, key, t, search, drafts, blocked) for t in tracks)),
                "",
            )
            yield p, key, search, tracks, reason


@scoped
def evaluate(self, source_tracks, mapping_key, plex_library, **kwargs):
    from .sync_recovery import choose

    lookup = {str(t["plex_id"]): t for t in plex_library}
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
            pid = (
                choose(track, track.get("previous_match") or track, plex_library, lookup)
                if track.get("status") == "lost"
                else Matcher.match_track(track, plex_library, {})
            )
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
    for playlist, key, search, tracks, reason in groups(config, payload, lookup):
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
        from .playlist_readiness import recovered

        recovered(playlist, tracks[0], lookup[pid])
        affected.add(key)
        resolved += len(tracks)
        matched_keys.setdefault(key, set()).add(search)
    for key, keys in matched_keys.items():
        config.missing[key] = [
            t for t in config.missing.get(key, []) if f"{t['title']}|{t['artist']}" not in keys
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
    if payload.get("scan") and payload.get("trigger_label") in ("Plex scan", "Lidarr scan"):
        from .accounts import personal_repository

        if personal_repository().load_one("missing_scan", "completed", None) == payload["scan"]:
            return {"summary": "No library changes since the last recheck."}
    config = _config(read_only=True)
    library = playable_tracks()
    tracks = {
        signature(t): {k: v for k, v in t.items() if k not in ("recheck_reason", "rechecked_at")}
        for _, _, _, items, reason in groups(config, payload, {str(t["plex_id"]) for t in library})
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
        if payload.get("scan") and (
            current.repository.load_one("missing_scan", "lidarr_revision", None)
            or not any(reason == PENDING_INVENTORY for _, reason in decisions.values())
        ):
            state_put(current.repository, "missing_scan", "completed", payload["scan"])
        return result
