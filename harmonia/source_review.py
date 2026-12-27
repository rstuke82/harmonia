"""Account-local decisions about uncertain removals, bound to an exact observation."""

import hashlib
import json
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel

from .playlist_overlays import entries
from .source_observations import validate

NAMESPACE = "playlist_reviews"


def fingerprint(value):
    return hashlib.sha256(
        json.dumps(value, sort_keys=True, ensure_ascii=False).encode()
    ).hexdigest()


def positions(tracks):
    return {t["editor_id"]: (i, t) for i, t in enumerate(entries(tracks), 1)}


def describe(item):
    index, track = item
    return {"position": index, **{k: track.get(k, "") for k in ("title", "artist", "album")}}


def changes(before, after):
    old, new = positions(before), positions(after)
    kept = [key for key in old if key in new]
    rank = {key: i for i, key in enumerate(kept)}
    return {
        "removed": [describe(old[k]) for k in old if k not in new],
        "added": [describe(new[k]) for k in new if k not in old],
        "moved": [
            {**describe(new[k]), "from_position": old[k][0]}
            for i, k in enumerate(k for k in new if k in old)
            if rank[k] != i
        ],
    }


def observe(config, playlist, key, tracks, metadata, url, replaced=False, dry_run=False):
    """Return safe tracks and any pause. Never trust a decision for different content."""
    repo = config.repository
    previous = config.source_snapshots.get(key) or []
    # A positively truncated response must never authorize removals, even on retry.
    expected = metadata.get("expected_track_count")
    incomplete = isinstance(expected, int) and len(tracks) < expected
    if incomplete and not previous:
        validate(repo, key, tracks, metadata, previous)
    complete = not incomplete and (isinstance(expected, int) or metadata.get("complete") is True)
    if playlist.get("source") == "text":
        return tracks, validate(repo, key, tracks, metadata, previous), None
    current = positions(tracks)
    pins = playlist.get("preserved_tracks", {})
    effective = tracks + [t for k, t in pins.items() if k not in current]
    saved = repo.load_one(NAMESPACE, key, {})
    diff = (
        changes(previous, effective) if replaced or saved or (previous and not complete) else None
    )
    changed = diff and any(diff.values())
    uncertain = (
        incomplete or (previous and not tracks) or (previous and not complete and diff["removed"])
    )
    if not (uncertain or (replaced and (changed or not previous)) or (saved and changed)):
        if saved and not dry_run:
            clear(repo, key, saved["revision"])
        return effective, validate(repo, key, effective, metadata, previous), None

    diff = diff or changes(previous, effective)
    revision = fingerprint(
        [url, playlist.get("plex_playlist_id"), entries(previous), entries(effective)]
    )
    blocked = incomplete or not tracks
    same = saved.get("revision") == revision
    decision = saved.get("decision", "pending") if same else "pending"
    if blocked and decision in ("accept", "preserve"):
        decision = "pending"
    if decision in ("accept", "preserve"):
        if decision == "preserve":
            available = positions(effective)
            missing = {k: t for k, (_, t) in positions(previous).items() if k not in available}
            effective = effective + list(missing.values())
            if not dry_run:
                playlist["preserved_tracks"] = {**pins, **missing}
        return effective, complete, None

    review = dict(
        revision=revision,
        decision=decision,
        previous=len(previous),
        current=len(tracks),
        expected=expected,
        blocked=blocked,
        source_changed=replaced,
        last_verified=playlist.get("last_synced") or playlist.get("added_at"),
        **diff,
    )
    if not dry_run and review != saved:
        with repo.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute(
                "SELECT value FROM state WHERE namespace=? AND key=?", (NAMESPACE, key)
            ).fetchone()
            if (json.loads(row[0]) if row else {}) == saved:
                db.execute(
                    "INSERT OR REPLACE INTO state VALUES(?,?,?)",
                    (NAMESPACE, key, json.dumps(review)),
                )
    return (
        effective,
        False,
        {
            "needs_review": decision == "pending",
            "kept_existing": decision == "keep",
            "summary": "Needs Review — source changes paused before Plex updates."
            if decision == "pending"
            else "Kept existing playlist.",
        },
    )


def clear(repo, key, revision):
    with repo.connect() as db:
        db.execute(
            "DELETE FROM state WHERE namespace=? AND key=? AND json_extract(value,'$.revision')=?",
            (NAMESPACE, key, revision),
        )


class Decision(BaseModel):
    revision: str
    decision: Literal["accept", "preserve", "keep"]


def register(app):
    from .accounts import actor, personal_repository

    @app.get("/api/source-review/{key}")
    def read(key: str):
        return personal_repository().load_one(NAMESPACE, key, {})

    @app.put("/api/source-review/{key}")
    def decide(key: str, body: Decision):
        user = actor() or {}
        if not user.get("admin") and not user.get("can_playlists", True):
            raise HTTPException(403, "Playlist changes are disabled for this account.")
        repo = personal_repository()
        with repo.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute(
                "SELECT value FROM state WHERE namespace=? AND key=?", (NAMESPACE, key)
            ).fetchone()
            review = json.loads(row[0]) if row else {}
            if (
                not review
                or review["revision"] != body.revision
                or review["decision"] not in ("pending", "keep")
            ):
                raise HTTPException(409, "The review changed. Reopen it before deciding.")
            if review["blocked"] and body.decision != "keep":
                raise HTTPException(409, "Retry when the source returns a complete playlist.")
            review["decision"] = body.decision
            db.execute(
                "UPDATE state SET value=? WHERE namespace=? AND key=?",
                (json.dumps(review), NAMESPACE, key),
            )
        return {"decision": body.decision}
