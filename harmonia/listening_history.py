"""Private snapshots of pending plays. The external ledger owns reconciliation."""

import csv
import hashlib
import io
import json
import os
import stat
import time
from collections import Counter, defaultdict

from fastapi import HTTPException
from pydantic import BaseModel, Field

from . import accounts, inventory
from .album_status import describe
from .config import Config
from .matching import Matcher
from .user_preferences import track_blocker

NS = "listening_history"
HEADER = "track_key,artist,album,title,events,sources,earliest,latest".split(",")
LIMIT = 8 * 1024 * 1024


def parse(data):
    if len(data) > LIMIT:
        raise HTTPException(413, "Snapshot exceeds 8 MiB.")
    rows = {}
    try:
        reader = csv.reader(io.StringIO(data.decode("utf-8-sig"), newline=""), strict=True)
        if next(reader, None) != HEADER:
            raise HTTPException(422, "Expected columns " + ", ".join(HEADER))
        for values in reader:
            if not values:
                continue
            key, artist, album, title, events, sources, start, end = values
            if (
                not key.strip()
                or key in rows
                or not title.strip()
                or len(rows) >= 50000
                or any(len(v) > 500 or "\0" in v for v in values)
                or not all(v.isascii() and v.isdecimal() for v in (events, start, end))
                or not 0 <= int(start) <= int(end) <= 253402300799
                or int(events) > 2147483647
            ):
                raise ValueError
            rows[key] = dict(
                track_key=key,
                artist=artist.strip(),
                album=album.strip(),
                title=title.strip(),
                events=int(events),
                sources=list(dict.fromkeys(x.strip() for x in sources.split(";") if x.strip())),
                earliest=int(start),
                latest=int(end),
            )
    except (ValueError, csv.Error) as exc:
        raise HTTPException(
            422,
            f"Invalid snapshot or repeated key near line {getattr(locals().get('reader'), 'line_num', 1)}.",
        ) from exc
    return rows


def configured():
    return bool(accounts.is_owner(accounts.actor()) and os.getenv("HARMONIA_HISTORY_FILE"))


def read_file(*, worker=False):
    if not configured() and not (
        worker and accounts.actor() is None and os.getenv("HARMONIA_HISTORY_FILE")
    ):
        raise HTTPException(403, "No owner file configured.")
    try:
        fd = os.open(
            os.environ["HARMONIA_HISTORY_FILE"], os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
        )
        with os.fdopen(fd, "rb") as f:
            before = os.fstat(fd)
            if not stat.S_ISREG(before.st_mode):
                raise OSError
            data = f.read(LIMIT + 1)
            if before.st_mtime_ns != os.fstat(fd).st_mtime_ns:
                raise OSError
            return data
    except OSError as exc:
        raise HTTPException(
            409, "Cannot read a stable history file. Check the read-only mount."
        ) from exc


def compare(rows, plex, lidarr):
    def norm(s):
        return Matcher._normalize_match_text(str(s or ""))

    titles = defaultdict(dict)
    for p in plex.get("rows", []):
        if p.get("plex_id"):
            titles[norm(p.get("title"))][str(p["plex_id"])] = p
    albums = defaultdict(list)
    for a in lidarr.get("rows", []):
        albums[norm(a.get("artist")), norm(a.get("title"))].append(a)
    files = defaultdict(set)
    for t in lidarr.get("tracks", []):
        if t.get("album_id") and (t.get("file_id") or t.get("file")):
            files[str(t.get("album_id"))].add(norm(t.get("title")))
    for r in rows.values():
        artist, album, title = map(norm, (r["artist"], r["album"], r["title"]))
        choices = []
        for pid, p in titles.get(title, {}).items():
            if not title or not (
                (artist and artist == norm(p.get("artist")))
                or (album and album == norm(p.get("album")))
            ):
                continue
            choices.append(
                dict(
                    plex_id=pid,
                    artist=p.get("artist") or "",
                    album=p.get("album") or "",
                    title=p.get("title"),
                    compatible=bool(
                        artist
                        and artist == norm(p.get("artist"))
                        and not Matcher._recording_version_mismatch(r, p)
                    ),
                )
            )
        exact = [p for p in choices if p["compatible"] and album and album == norm(p["album"])]
        r["choices"] = sorted(choices, key=lambda p: p not in exact)[:12]
        if len(exact) == 1:
            r["auto"] = exact[0]["plex_id"]
        found = albums.get((artist, album), [])
        if artist and album and len(found) == 1:
            a = found[0]
            r.update(
                album_id=a.get("album_id"),
                artist_mbid=a.get("artist_mbid"),
                availability=describe(a),
            )
            r["in_lidarr"] = title in files[str(a.get("album_id"))]
        elif len(found) > 1:
            r["ambiguous"] = True
    return {"plex": bool(plex), "lidarr": bool(lidarr)}


def revision(repo):
    def generations(store):
        with store.connect() as db:
            return dict(
                db.execute(
                    "SELECT namespace,generation FROM state_revisions WHERE namespace IN ('inventory','runtime','lidarr')"
                )
            )

    return [generations(repo), generations(accounts.root_repository())]


def match(repo, rows):
    plex, lidarr = inventory.current(repo, Config(read_only=True, namespaces=[]))
    cache = compare(rows, plex, lidarr)
    # A saved choice follows the ledger key even after a metadata correction.
    pins = repo.load("listening_decisions")
    if pins:
        by_id = {str(p.get("plex_id")): p for p in plex.get("rows", []) if p.get("plex_id")}
        for key, d in pins.items():
            pid = d.get("pin")
            if (
                key in rows
                and pid in by_id
                and not any(c["plex_id"] == pid for c in rows[key]["choices"])
            ):
                p = by_id[pid]
                rows[key]["choices"].append(
                    dict(
                        plex_id=pid,
                        title=p.get("title"),
                        artist=p.get("artist"),
                        album=p.get("album"),
                    )
                )
    return cache


def present(repo, snapshot):
    decisions = repo.load("listening_decisions")
    requests = repo.load("listening_requests")
    blocked = track_blocker(repo)
    root = accounts.root_repository()
    shared = track_blocker(root)
    pending = root.load("pending_requests") if requests else {}
    user_id = (accounts.actor() or {}).get("id")
    rows = []
    for key, record in snapshot.get("rows", {}).items():
        r = {**record, **decisions.get(key, {})}
        pin = r.get("pin")
        linked = requests.get(key)
        if linked and linked.get("pending") and f"{user_id}:{linked['album_id']}" not in pending:
            linked = None
        if linked:
            r["request"] = linked
        if r.get("ignored"):
            status = "Ignored"
        elif blocked(r) or shared(r):
            status = "Blocked"
        elif not r["events"]:
            status = "No pending plays"
        elif pin:
            status = "In Plex" if any(p["plex_id"] == pin for p in r["choices"]) else "Review"
        elif r.get("auto"):
            status = "In Plex"
        elif r.get("in_lidarr"):
            status = "In Lidarr"
        elif linked:
            status = "Awaiting approval" if linked.get("pending") else "Requested"
        elif (
            not all(snapshot["cache"].values())
            or r["choices"]
            or not r["artist"]
            or not r["album"]
            or r.get("ambiguous")
            or r.get("availability") == "Downloaded"
        ):
            status = "Review"
        else:
            status = "Missing"
        r["status"] = status
        rows.append(r)
    from .history_identifications import annotate

    feedback = annotate(repo, rows)
    return dict(
        feedback=feedback,
        rows=rows,
        counts=Counter(r["status"] for r in rows),
        events=sum(r["events"] for r in rows),
        checksum=snapshot.get("checksum"),
        cache=snapshot.get("cache"),
        imported=snapshot.get("imported"),
        configured=configured(),
    )


def import_configured(repo):
    if os.getenv("HARMONIA_HISTORY_AUTO_IMPORT") != "1" or not os.getenv("HARMONIA_HISTORY_FILE"):
        return
    if accounts.actor() and not accounts.is_owner(accounts.actor()):
        return
    from . import jobs

    try:
        data = read_file(worker=True)
        digest = hashlib.sha256(data).hexdigest()
        with repo.connect() as db:
            saved = db.execute(
                "SELECT json_extract(value,'$.checksum') FROM state WHERE namespace=? AND key='current'",
                (NS,),
            ).fetchone()
        if saved and saved[0] == digest:
            return
        rows = parse(data)
        version = revision(repo)
        cache = match(repo, rows)
        save(
            repo,
            dict(
                rows=rows,
                revision=version,
                cache=cache,
                checksum=digest,
                base=saved[0] if saved else None,
            ),
        )
        jobs.output(f"Listening History imported {len(rows)} tracks.")
    except Exception as exc:
        jobs.output(
            f"Listening History file import failed ({type(exc).__name__}). Check the server file in Listening History."
        )


def preview(repo, data):
    old = repo.load_one(NS, "current", {})
    digest = hashlib.sha256(data).hexdigest()
    if old.get("checksum") == digest:
        return {"unchanged": True}
    rows = parse(data)
    previous = old.get("rows", {})
    version = revision(repo)
    cache = match(repo, rows)
    staged = dict(
        revision=version, rows=rows, cache=cache, checksum=digest, base=old.get("checksum")
    )
    repo.put(NS, "preview", staged)
    return dict(
        present(repo, staged),
        added=len(rows.keys() - previous.keys()),
        absent=len(previous.keys() - rows.keys()),
        changed=sum(
            any(rows[k][field] != previous[k][field] for field in HEADER)
            for k in rows.keys() & previous.keys()
        ),
    )


def save(repo, snapshot, recheck=False):
    with repo.connect() as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute(
            "SELECT json_extract(value,'$.checksum') FROM state WHERE namespace=? AND key='current'",
            (NS,),
        ).fetchone()
        if snapshot.get("base") != (row[0] if row else None):
            raise HTTPException(409, "History changed. Preview again.")
        if not recheck:
            snapshot["imported"] = time.time()
            db.execute(
                "DELETE FROM state WHERE namespace=? AND key='preview' AND json_extract(value,'$.checksum')=?",
                (NS, snapshot["checksum"]),
            )
        db.execute("INSERT OR REPLACE INTO state VALUES(?,'current',?)", (NS, json.dumps(snapshot)))
    return present(repo, snapshot)


class Upload(BaseModel):
    text: str | None = Field(default=None, max_length=LIMIT)


class Confirm(BaseModel):
    checksum: str = Field(pattern="^[0-9a-f]{64}$")


class Decision(Confirm):
    track_key: str = Field(min_length=1, max_length=500)
    ignored: bool | None = None
    pin: str | None = None


def register(app):
    from .history_identifications import register as register_identifications

    register_identifications(app)
    from .accounts import personal_repository

    @app.get("/api/listening-history")
    def history():
        repo = personal_repository()
        snapshot = repo.load_one(NS, "current", {})
        if snapshot and snapshot.get("revision") != revision(repo):
            return recheck()
        return present(repo, snapshot)

    @app.post("/api/listening-history/preview")
    def stage(body: Upload):
        return preview(
            personal_repository(), read_file() if body.text is None else body.text.encode()
        )

    @app.post("/api/listening-history/import")
    def commit(body: Confirm):
        repo = personal_repository()
        staged = repo.load_one(NS, "preview", {})
        if staged.get("checksum") != body.checksum:
            raise HTTPException(409, "Preview expired. Preview again.")
        return save(repo, staged)

    @app.post("/api/listening-history/recheck")
    def recheck():
        repo = personal_repository()
        snapshot = repo.load_one(NS, "current", {})
        if not snapshot:
            return present(repo, {})
        rows = {k: {f: r[f] for f in HEADER} for k, r in snapshot["rows"].items()}
        snapshot.update(
            revision=revision(repo), base=snapshot["checksum"], rows=rows, cache=match(repo, rows)
        )
        return save(repo, snapshot, True)

    @app.post("/api/listening-history/decision")
    def decide(body: Decision):
        repo = personal_repository()
        snap = repo.load_one(NS, "current", {})
        row = snap.get("rows", {}).get(body.track_key)
        if not row or body.checksum != snap["checksum"]:
            raise HTTPException(409, "Reload history.")
        if body.pin and not any(p["plex_id"] == body.pin for p in row["choices"]):
            raise HTTPException(422, "Unknown recording.")
        value = repo.load_one("listening_decisions", body.track_key, {})
        value.update(body.model_dump(exclude_none=True, exclude={"track_key", "checksum"}))
        repo.put("listening_decisions", body.track_key, value)
        return present(repo, snap)


def retire_discovery(repo):
    """Disable the obsolete provider before startup tasks. Keep historical records."""
    with repo.connect() as db:
        db.execute("BEGIN IMMEDIATE")
        db.execute(
            "UPDATE state SET value=json_set(json_remove(value,'$.api_key'),'$.enabled',json('false')) WHERE namespace='lastfm' AND key='settings' AND (json_extract(value,'$.enabled') OR json_extract(value,'$.api_key') IS NOT NULL)"
        )
        db.execute("INSERT OR IGNORE INTO state VALUES('listening_history','retired','true')")
