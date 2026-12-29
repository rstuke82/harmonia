"""Recording evidence for the external ledger. No playback or acquisition writes."""

import csv
import hashlib
import io
import json
import os
from pathlib import Path
import re
import tempfile
import threading
import time
import uuid
from collections import defaultdict
from typing import Literal

from fastapi import HTTPException, Response
from pydantic import Field
from . import accounts, inventory, jobs, musicbrainz_client
from .config import Config
from .listening_history import NS, Confirm, present
from .matching import Matcher
from .user_preferences import track_blocker

FIELDS = "track_key artist album title recording_mbid release_group_mbid plex_rating_key match_method confirmed_at release_mbid duration_ms plex_guid".split()
NAME = "history-identifications.csv"
CONFIRMED = "history_confirmations"
RESULTS = "history_evidence"
LOCK = threading.RLock()


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def mbid(value):
    try:
        return str(uuid.UUID(str(value)))
    except ValueError:
        return ""


def norm(value):
    return " ".join(re.findall(r"\w+", str(value or "").casefold()))


def clean(value):
    value = re.sub(r"\s*[-–—]\s*(single|ep)$", "", value or "", flags=re.I)
    return norm(re.sub(r"\s*[(\[](?:feat(?:uring)?|ft)\.?\s+[^)\]]+[)\]]", "", value, flags=re.I))


def signature(r):
    return digest([r.get(k) for k in ("artist", "album", "title")])


def candidate(row, provider):
    plex = provider == "Plex"
    duration = str(row.get("duration") or "")
    if provider == "Lidarr" and duration.isdecimal() and int(duration) <= 10000:
        duration = ""
    return dict(
        provider=provider,
        artist=row.get("artist") or "",
        album=row.get("album") or "",
        title=row.get("title") or "",
        recording_mbid=mbid(row.get("recording_id")),
        release_group_mbid=mbid(row.get("album_id")),
        release_mbid=mbid(row.get("release_id")),
        duration_ms=int(duration)
        if duration.isascii() and duration.isdigit() and 0 < int(duration) < 86400000
        else "",
        plex_rating_key=str(row.get("plex_id") or "") if plex else "",
        plex_guid=row.get("guid") or "" if plex else "",
    )


def index(plex, lidarr):
    result = defaultdict(list)
    for provider, rows in (("Plex", plex.get("rows", [])), ("Lidarr", lidarr.get("tracks", []))):
        for row in rows:
            if row.get("artist") and row.get("title"):
                result[clean(row["title"])].append(candidate(row, provider))
    return result


def rank(row, candidates):
    valid = {}
    for c in candidates:
        if (
            not c["artist"]
            or not c["album"]
            or not clean(row["title"])
            or clean(row["title"]) != clean(c["title"])
        ):
            continue
        if row["artist"] and norm(row["artist"]) != norm(c["artist"]):
            continue
        if not row["artist"] and (
            not clean(row["album"]) or clean(row["album"]) != clean(c["album"])
        ):
            continue
        if Matcher._recording_version_mismatch(row, c):
            continue
        if (
            row.get("duration_ms")
            and c["duration_ms"]
            and abs(row["duration_ms"] - c["duration_ms"]) > 2500
        ):
            continue

        # Album names sometimes carry the only indication of a live or session recording.
        def versions(item):
            return set(
                re.findall(
                    r"\b(?:live|session|sessions|remix|acoustic|instrumental|karaoke|demo|reprise|unplugged)\b",
                    norm(item["album"] + " " + item["title"]),
                )
            )

        if versions(row) != versions(c):
            continue
        exact = norm(row["title"]) == norm(c["title"]) and norm(row["album"]) == norm(c["album"])
        item = dict(c, exact=exact)
        valid[digest(item)] = item
    choices = sorted(valid.values(), key=lambda c: not c["exact"])
    # Different editions or durations require explicit review, even with one title.
    for c in choices:
        high = (
            len(choices) == 1
            and c["exact"]
            and bool(row["album"])
            and bool(c["recording_mbid"] or c["plex_rating_key"])
        )
        c.update(confidence="High" if high else "Review", id=digest(c))
    return choices[:10]


def search(repo, row, online=True, cache=None, run=None):
    def quote(text):
        return '"' + text.replace("\\", "\\\\").replace('"', '\\"') + '"'

    query = "recording:" + quote(clean(row["title"]))
    if row["artist"]:
        query += " AND artist:" + quote(row["artist"])
    if row["album"]:
        query += " AND release:" + quote(clean(row["album"]))
    key = digest([query, signature(row), row.get("duration_ms")])
    if run and run.get("route"):
        key = digest([key, run["route"]])
    cached = repo.load_one("history_mb_cache", key) if online or key in (cache or ()) else None
    if cached and time.time() - cached["at"] < 7 * 86400:
        if run:
            run["cached"] += 1
        return cached["rows"]
    if not online:
        if run:
            run["skipped"] += 1
        return []
    if run:
        run["online"] += 1

    data = musicbrainz_client.get(
        accounts.root_repository(), "recording", {"query": query, "limit": 15}, history=run
    )
    if run and isinstance(data.get("recordings"), list):
        run["consecutive"] = 0
        run["successful"] += 1
    rows = []
    for rec in data["recordings"]:
        artist = "".join(
            (c.get("name") or c.get("artist", {}).get("name", "")) + c.get("joinphrase", "")
            for c in rec.get("artist-credit", [])
        )
        for release in rec.get("releases", [])[:20]:
            if not mbid(rec.get("id")):
                continue
            rows.append(
                candidate(
                    dict(
                        artist=artist,
                        title=rec.get("title"),
                        album=release.get("title"),
                        recording_id=rec["id"],
                        release_id=release.get("id"),
                        album_id=(release.get("release-group") or {}).get("id"),
                        duration=rec.get("length"),
                    ),
                    "MusicBrainz",
                )
            )
    rows = rank(row, rows)
    for c in rows:
        for field in ("exact", "confidence", "id"):
            c.pop(field, None)
    repo.put("history_mb_cache", key, dict(rows=rows, at=time.time()))
    return rows


def allowed(repo):
    personal = track_blocker(repo)
    shared = track_blocker(accounts.root_repository())

    def check(row):
        test = {**row, "album_id": row.get("release_group_mbid") or row.get("album_id")}
        return not (personal(test) or shared(test))

    return check


def annotate(repo, rows):
    confirmed = repo.load(CONFIRMED)
    evidence = repo.load(RESULTS)
    permit = allowed(repo)
    for r in rows:
        k = r["track_key"]
        result = evidence.get(k, {})
        if result.get("signature") == signature(r):
            r["suggestions"] = [c for c in result["choices"] if permit(c)]
            r["reason"] = result["reason"]
        if k in confirmed:
            c = confirmed[k]
            r["identity"] = c
            if not permit(c):
                r["status"] = "Blocked"
            elif r["status"] in ("Review", "Missing"):
                r["status"] = "Identified"
    return status(repo, confirmed)


def destination():
    directory = os.getenv("HARMONIA_HISTORY_EXPORT_DIR")
    if directory and (accounts.actor() is None or accounts.is_owner(accounts.actor())):
        return Path(directory) / NAME


def status(repo, confirmed):
    last = repo.load_one(NS, "export", {})
    previous = last.get("versions", {})
    new = len(confirmed.keys() - previous.keys())
    corrected = sum(previous[k] != digest(confirmed[k]) for k in confirmed.keys() & previous.keys())
    with repo.connect() as db:
        active = db.execute(
            "SELECT id FROM jobs WHERE action='history_identify' AND status IN ('running','queued','cancelling') ORDER BY created_at LIMIT 1"
        ).fetchone()
    return dict(
        active_job=active[0] if active else None,
        total=len(confirmed),
        new=new,
        corrected=corrected,
        pending=new + corrected,
        last=last.get("at"),
        error=repo.load_one(NS, "export_error", ""),
        automatic=bool(destination()),
    )


def export(repo, automatic=False):
    with LOCK:
        path = destination() if automatic else None
        if automatic and not path:
            return
        records = repo.load(CONFIRMED)
        stream = io.StringIO(newline="")
        writer = csv.DictWriter(stream, FIELDS, extrasaction="ignore")
        writer.writeheader()
        for key in sorted(records):
            writer.writerow(records[key])
        data = stream.getvalue().encode()
        if path:
            temp = None
            try:
                if path.resolve() == Path(os.getenv("HARMONIA_HISTORY_FILE", "")).resolve():
                    raise OSError
                with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as handle:
                    temp = Path(handle.name)
                    handle.write(data)
                    handle.flush()
                    os.fsync(handle.fileno())
                os.replace(temp, path)
            except OSError:
                repo.put(
                    NS,
                    "export_error",
                    "Automatic export failed. Check the separate writable export directory.",
                )
                return
            finally:
                if temp:
                    temp.unlink(missing_ok=True)
            repo.delete(NS, "export_error")
        repo.put(
            NS,
            "export",
            dict(at=int(time.time()), versions={k: digest(c) for k, c in records.items()}),
        )
        return data


def record(key, c, method, old):
    value = {f: c.get(f, "") for f in FIELDS}
    value.update(
        track_key=key,
        match_method=method,
        confirmed_at=max(int(time.time()), old.get("confirmed_at", 0) + 1),
    )
    return value


def ensure_current(db, checksum):
    row = db.execute(
        "SELECT json_extract(value,'$.checksum') FROM state WHERE namespace=? AND key='current'",
        (NS,),
    ).fetchone()
    if not row or row[0] != checksum:
        raise HTTPException(409, "History changed. Reload before identifying.")


def execute(payload):
    repo = accounts.personal_repository()
    snap = repo.load_one(NS, "current", {})
    if snap.get("checksum") != payload["checksum"]:
        raise ValueError("Snapshot changed. Identify again.")
    lookup = index(*inventory.current(repo, Config(read_only=True, namespaces=[])))
    permit = allowed(repo)
    prior = defaultdict(list)
    for confirmed in repo.load(CONFIRMED).values():
        prior[clean(confirmed["title"])].append(
            {
                **{
                    f: confirmed.get(f, "")
                    for f in FIELDS
                    if f not in ("track_key", "confirmed_at", "match_method")
                },
                "provider": "Confirmed history",
            }
        )
    with repo.connect() as db:
        cache = {
            k for (k,) in db.execute("SELECT key FROM state WHERE namespace='history_mb_cache'")
        }
    from .musicbrainz_settings import settings

    ctx = jobs.current()
    saved = ctx.store.get(ctx.id).get("result") if ctx else None
    rows = present(repo, snap)["rows"]
    if payload.get("key"):
        rows = [r for r in rows if r["track_key"] == payload["key"]]
    run = saved or dict(
        cursor=0,
        total=len(rows),
        online=0,
        successful=0,
        cached=0,
        local=0,
        failed=0,
        consecutive=0,
        skipped=0,
        found=0,
        automatic=0,
        unresolved=0,
    )
    prefs = settings(accounts.root_repository())
    run["interval"] = prefs["history_interval"]
    run["public_only"] = payload.get("public_only", False)
    run["route"] = (
        "public"
        if run["public_only"]
        else digest(
            [
                prefs.get(k)
                for k in ("server_url", "history_fallback_empty", "history_fallback_error")
            ]
        )
        if prefs.get("server_url")
        else ""
    )
    run.setdefault("deferred", [])
    run.setdefault("mirror", 0)
    run.setdefault("public", 0)
    run.pop("retry_at", None)
    run.pop("partial", None)
    run.pop("summary", None)

    def report():
        return (
            f"{run['cursor'] - len(run['deferred'])}/{run['total']} processed · {run['online']} online searches ({run['successful']} successful) · "
            f"{run['mirror']} mirror · {run['public']} public · {len(run['deferred'])} deferred · {run['cached']} cached searches · {run['local']} library or prior matches · {run['failed']} failed attempts · "
            f"{run['skipped']} skipped · {run['found']} with candidates · {run['automatic']} automatically confirmed"
        )

    pending = []
    confirmations = []

    def flush():
        if not pending and not ctx:
            return
        with LOCK, repo.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            ensure_current(db, payload["checksum"])
            db.executemany(
                "INSERT INTO state VALUES(?,?,?) ON CONFLICT(namespace,key) DO UPDATE SET value=excluded.value WHERE value!=excluded.value",
                pending,
            )
            count = db.executemany(
                "INSERT OR IGNORE INTO state SELECT ?,?,? WHERE NOT EXISTS (SELECT 1 FROM state WHERE namespace='listening_decisions' AND key=?)",
                confirmations,
            ).rowcount
            run["automatic"] += count
            if ctx:
                db.execute("UPDATE jobs SET result=? WHERE id=?", (json.dumps(run), ctx.id))
        pending.clear()
        confirmations.clear()
        if count:
            export(repo, True)

    last_progress = 0
    while run["cursor"] < len(rows) or run["deferred"]:
        retrying = run["cursor"] >= len(rows)
        i = run["deferred"][0] if retrying else run["cursor"]
        r = rows[i]
        if retrying and run.get("retry_after", 0) > time.time():
            run["retry_at"] = run.pop("retry_after")
            flush()
            run["summary"] = "Waiting for MusicBrainz · retrying deferred tracks · " + report()
            return run
        if ctx and ctx.deadline - time.monotonic() < 150:
            run["retry_at"] = time.time() + 5
            flush()
            run["summary"] = (
                "Partially completed · continuing in the next worker window · " + report()
            )
            return run
        if i % 50 == 0 or (payload["online"] and time.monotonic() - last_progress >= 8):
            flush()
            jobs.progress(report(), completed=i, total=len(rows))
            last_progress = time.monotonic()
        if (
            r["status"] in ("Blocked", "Ignored", "No pending plays")
            or (r.get("identity") and not payload.get("key"))
            or (payload.get("mode") == "unresolved" and r.get("suggestions"))
        ):
            run["skipped"] += 1
            if retrying:
                run["deferred"].pop(0)
            else:
                run["cursor"] = i + 1
            continue
        key = r["track_key"]
        local = lookup.get(clean(r["title"]), [])
        if r.get("identity") and r["identity"].get("duration_ms"):
            r["duration_ms"] = r["identity"]["duration_ms"]
        choices = rank(r, local)
        if not choices:
            choices = rank(r, prior.get(clean(r["title"]), []))
        reason = "Cached title and album evidence" if choices else "No compatible cached recording"
        if (
            (payload["online"] or cache)
            and (not choices or payload.get("key"))
            and (r["artist"] or r["album"])
        ):
            try:
                choices = rank(r, local + search(repo, r, payload["online"], cache, run)) or choices
                reason = (
                    "MusicBrainz search and cached library evidence"
                    if choices
                    else "No compatible MusicBrainz recording"
                )
            except (ValueError, OSError, HTTPException, KeyError) as exc:
                run["failed"] += 1
                run["consecutive"] += 1
                response = getattr(exc, "response", None)
                status = getattr(response, "status_code", None) or getattr(exc, "status_code", None)
                temporary = status in (408, 425, 429, 500, 502, 503, 504) or (
                    not status and isinstance(exc, OSError)
                )
                if temporary and run["consecutive"] <= 8:
                    delay = (15, 30, 300, 600, 1200, 1800, 1800, 1800)[run["consecutive"] - 1]
                    headers = (
                        getattr(response, "headers", None) or getattr(exc, "headers", None) or {}
                    )
                    retry = str(headers.get("Retry-After", ""))
                    if retry.isdigit():
                        delay = max(delay, int(retry[:8]))
                    elif retry:
                        from email.utils import parsedate_to_datetime

                        try:
                            delay = max(
                                delay,
                                int(parsedate_to_datetime(retry).timestamp() - time.time()) + 1,
                            )
                        except (ValueError, OverflowError, TypeError):
                            pass
                    if (
                        not retrying
                        and i + 1 < len(rows)
                        and run["consecutive"] < 3
                        and status != 429
                        and not retry
                    ):
                        run["deferred"].append(i)
                        run["cursor"] = i + 1
                        run["retry_after"] = time.time() + delay
                        flush()
                        continue
                    run["retry_at"] = time.time() + delay
                    flush()
                    run["summary"] = (
                        f"Partially completed · MusicBrainz unavailable · retry in {delay}s · "
                        + report()
                    )
                    return run
                if temporary or status in (401, 403) or "disabled" in str(exc).lower():
                    flush()
                    run["partial"] = True
                    run["summary"] = (
                        "Partially completed · MusicBrainz unavailable. Recheck unresolved tracks later. "
                        + report()
                    )
                    return run
                run["unresolved"] += 1
                reason = "Search failed. Recheck this recording."
        elif choices:
            run["local"] += 1
        else:
            run["skipped"] += 1
        choices = [c for c in choices if permit(c)]
        if len(choices) > 1:
            reason = "Multiple recordings or editions. Choose the correct one."
        if r.get("pin"):
            choices = [c for c in choices if c["plex_rating_key"] == r["pin"]]
            if not choices:
                reason = "Saved Plex choice unavailable. Review the saved match first."
        run["found"] += bool(choices)
        if retrying:
            run["deferred"].pop(0)
        else:
            run["cursor"] = i + 1
        pending.append(
            (RESULTS, key, json.dumps(dict(signature=signature(r), choices=choices, reason=reason)))
        )
        if (
            len(choices) == 1
            and choices[0]["confidence"] == "High"
            and choices[0]["provider"] == "Plex"
            and r.get("auto") == choices[0]["plex_rating_key"]
            and not r.get("pin")
            and not payload.get("key")
        ):
            confirmations.append(
                (CONFIRMED, key, json.dumps(record(key, choices[0], "automatic", {})), key)
            )
    flush()
    run["partial"] = bool(run["unresolved"])
    run["summary"] = ("Partially completed · " if run["partial"] else "") + report()
    return run


class Identify(Confirm):
    key: str | None = Field(None, min_length=1, max_length=500)
    online: bool = False
    public_only: bool = False
    mode: Literal["all", "unresolved"] = "all"


class Selections(Confirm):
    selections: dict[str, str] = Field(min_length=1, max_length=500)


def register(app):
    @app.post("/api/listening-history/identify")
    def identify(body: Identify):
        repo = accounts.personal_repository()
        snap = repo.load_one(NS, "current", {})
        if snap.get("checksum") != body.checksum or (
            body.key is not None and body.key not in snap["rows"]
        ):
            raise HTTPException(409, "Reload history.")
        return {"id": jobs.Store(repo).enqueue("history_identify", body.model_dump())}

    @app.post("/api/listening-history/confirm")
    def confirm(body: Selections):
        repo = accounts.personal_repository()
        with LOCK:
            snap = repo.load_one(NS, "current", {})
            if snap.get("checksum") != body.checksum:
                raise HTTPException(409, "Reload history.")
            rows = {r["track_key"]: r for r in present(repo, snap)["rows"]}
            updates = []
            for key, id_ in body.selections.items():
                r = rows.get(key, {})
                choice = next((c for c in r.get("suggestions", []) if c["id"] == id_), None)
                if (
                    not choice
                    or r["status"] in ("Ignored", "Blocked", "No pending plays")
                    or (
                        len(body.selections) > 1
                        and (choice["confidence"] != "High" or r.get("identity"))
                    )
                ):
                    raise HTTPException(409, "Review current recording suggestions first.")
                if r.get("identity") and all(
                    r["identity"].get(f) == choice.get(f)
                    for f in FIELDS
                    if f not in ("match_method", "track_key", "confirmed_at")
                ):
                    continue
                updates.append(
                    (
                        CONFIRMED,
                        key,
                        json.dumps(record(key, choice, "manual", r.get("identity", {}))),
                    )
                )
            with repo.connect() as db:
                db.execute("BEGIN IMMEDIATE")
                ensure_current(db, body.checksum)
                db.executemany("INSERT OR REPLACE INTO state VALUES(?,?,?)", updates)
            export(repo, True)
        return present(repo, snap)

    @app.post("/api/listening-history/export")
    def download():
        return Response(
            export(accounts.personal_repository()),
            media_type="text/csv",
            headers={
                "Content-Disposition": f'attachment; filename="{NAME}"',
                "Cache-Control": "no-store",
            },
        )
