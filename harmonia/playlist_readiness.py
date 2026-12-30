"""Account-local pending playlist changes and recent verified matches."""

from datetime import datetime, timezone


def recovered(playlist, source, target, pending=True):
    item = {
        "artist": source.get("artist", ""),
        "title": source.get("title", ""),
        "album": target.get("album") or source.get("album", ""),
        "at": datetime.now(timezone.utc).isoformat(),
        "replacement": source.get("status") == "lost",
    }
    rows = playlist.get("recent_recoveries", [])
    playlist["recent_recoveries"] = [item] + [
        r for r in rows if (r["title"], r["artist"]) != (item["title"], item["artist"])
    ][:9]
    if pending:
        playlist["ready_to_sync"] = True
        playlist["recovery_pending"] = True


def reasons(playlist, key, drafts, review, state):
    if review.get("decision") == "pending":
        return []
    result = []
    if review.get("decision") in ("accept", "preserve"):
        result.append("Source review approved")
    if state.get("error"):
        result.append("Last sync failed")
    if any(d.get("playlist_key") == key for d in drafts):
        result.append("Queued match edits")
    if playlist.get("ready_to_sync"):
        if playlist.get("recovery_pending"):
            result.append("Recovered tracks")
        if playlist.get("manual_pending"):
            result.append("Saved match changes")
        if playlist.get("export_pending"):
            result.append("Updated Apple Music export")
        if not any(
            playlist.get(f) for f in ("recovery_pending", "manual_pending", "export_pending")
        ):
            result.append("Playlist changes")
    return result


def ready(config):
    from .match_queue import available

    repo = config.repository
    drafts = available(repo)
    reviews = repo.load("playlist_reviews")
    states = repo.load("playlist_sync_state")
    result = {}
    for p in config.config.get("playlists", []):
        key = f"{p['source']}:{p['source_id']}"
        review = reviews.get(key, {})
        why = reasons(p, key, drafts, review, states.get(key, {}))
        if why:
            result[key] = {"reasons": why}
    return result
