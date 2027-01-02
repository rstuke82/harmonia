"""Rebuildable local ListenBrainz timeline. Only a saved generation is readable."""

from contextlib import closing
import sqlite3
from uuid import uuid4
from hashlib import sha256


def path(repo, uid):
    return repo.directory / ("listens-" + str(int(uid)) + ".sqlite3")


def available(repo, uid, state):
    filename = path(repo, uid)
    if not state.get("timeline") or not filename.exists():
        return False
    with closing(sqlite3.connect(filename)) as db:
        return bool(
            db.execute("SELECT 1 FROM generations WHERE id=?", (state["timeline"],)).fetchone()
        )


def save(repo, uid, state, namespace):
    events = state.pop("_events", {})
    generation = state.get("timeline") or uuid4().hex
    filename = path(repo, uid)
    with closing(sqlite3.connect(filename, timeout=20)) as db:
        with db:
            db.execute("CREATE TABLE IF NOT EXISTS generations(id TEXT PRIMARY KEY)")
            db.execute("""CREATE TABLE IF NOT EXISTS listens(
                generation TEXT, stamp INTEGER, track BLOB,
                PRIMARY KEY(generation,stamp,track)) WITHOUT ROWID""")
            db.execute("INSERT OR IGNORE INTO generations VALUES(?)", (generation,))
            for key, stamps in events.items():
                digest = sha256(key.encode()).digest()
                db.executemany(
                    "INSERT OR IGNORE INTO listens VALUES(?,?,?)",
                    ((generation, s, digest) for s in stamps),
                )
        state["timeline"] = generation
        # Publish only after the new index is durable. Readers use the saved cursor.
        repo.put(namespace, uid, state)
        with db:
            db.execute(
                "DELETE FROM listens WHERE generation IN (SELECT id FROM generations WHERE id<>?)",
                (generation,),
            )
            db.execute("DELETE FROM generations WHERE id<>?", (generation,))


def window(repo, uid, state, start, end):
    with closing(sqlite3.connect(path(repo, uid))) as db:
        return {
            key: (plays, first, last)
            for key, plays, first, last in db.execute(
                """SELECT track,count(*),min(stamp),max(stamp) FROM listens
            WHERE generation=? AND stamp>=? AND stamp<? GROUP BY track""",
                (state["timeline"], start, min(end, state.get("cursor", 0) + 1)),
            )
        }


def recent(repo, uid, state, start, end, tracks, offset, limit):
    with closing(sqlite3.connect(path(repo, uid))) as db:
        db.execute("CREATE TEMP TABLE visible(track BLOB PRIMARY KEY) WITHOUT ROWID")
        db.executemany("INSERT INTO visible VALUES(?)", ((key,) for key in tracks))
        return [
            dict(tracks[key], stamp=stamp)
            for key, stamp in db.execute(
                """SELECT track,stamp FROM listens JOIN visible USING(track)
            WHERE generation=? AND stamp>=? AND stamp<? ORDER BY stamp DESC,track DESC LIMIT ? OFFSET ?""",
                (state["timeline"], start, min(end, state.get("cursor", 0) + 1), limit, offset),
            )
        ]
