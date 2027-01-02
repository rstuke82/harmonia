"""Read-only listening activity. Export jobs are polled on subsequent syncs."""

import json
import time
from collections import Counter
from tempfile import TemporaryFile
from urllib.parse import quote
from zipfile import ZipFile, BadZipFile
from contextlib import contextmanager

from . import accounts, discovery_sources as sources, jobs, network
from .album_catalog import mbid, normalize
from .listening_stats import played_at
from .musicbrainz_client import USER_AGENT

API = "https://api.listenbrainz.org/1/"
SECTION = "Albums listened to but not in your library"
NS = "listenbrainz_cache"


def auth(entry):
    return {"Authorization": "Token " + entry["token"]} if entry.get("token") else {}


def recent(entry, **params):
    path = "user/" + quote(entry["username"], safe="") + "/listens"
    return sources.read(API + path, "ListenBrainz", auth(entry), **params)["payload"]["listens"]


def verify(entry):
    if entry.get("token"):
        data = sources.read(API + "validate-token", "ListenBrainz", auth(entry))
        if not data.get("valid") or data["user_name"].casefold() != entry["username"].casefold():
            raise ValueError("Wrong token owner")
    elif not isinstance(recent(entry, count=1), list):
        raise ValueError("Invalid listens response")


def cached(repo, uid, entry):
    if entry:
        saved = repo.load_one(NS, uid, {})
        if saved.get("username") == entry["username"].casefold():
            return saved
        return {"username": entry["username"].casefold()}
    return {}


def add(state, listen):
    stamp = int(listen["listened_at"])
    if stamp <= 0 or stamp > time.time() + 300:
        return
    state["cursor"] = max(stamp, state.get("cursor", 0))
    meta = listen["track_metadata"]
    artist, album, title = [
        str(meta.get(k) or "").strip()[:500] for k in ("artist_name", "release_name", "track_name")
    ]
    if not artist or not title:
        return
    key = json.dumps([normalize(v) for v in (artist, album, title)], ensure_ascii=False)
    stamps = state.setdefault("_events", {}).setdefault(key, set())
    if stamp in stamps:
        return
    stamps.add(stamp)
    track = state.setdefault("tracks", {}).setdefault(
        key, dict(artist=artist, album=album, title=title, plays=0, first=stamp, last=stamp)
    )
    track["plays"] += 1
    track["first"] = min(track["first"], stamp)
    track["last"] = max(track["last"], stamp)
    mapping = meta.get("mbid_mapping") or {}
    info = meta.get("additional_info") or {}
    recording = mbid(mapping.get("recording_mbid") or info.get("recording_mbid"))
    if recording:
        track["recording"] = recording
    group = mbid(mapping.get("release_group_mbid") or info.get("release_group_mbid"))
    release = mbid(mapping.get("release_mbid") or info.get("release_mbid"))
    if group:
        track["mbid"] = group
    if release:
        track["release"] = release


def archive(state, fp):
    with ZipFile(fp) as z:
        if "user.json" not in z.namelist() or sum(i.file_size for i in z.infolist()) > 4 * 1024**3:
            raise ValueError("Invalid export")
        owner = json.loads(z.read("user.json"))
        name = owner.get("user_name") or owner.get("username") or owner.get("name")
        if name and name.casefold() != state["username"]:
            raise ValueError("Export owner mismatch")
        for path in z.namelist():
            if path.startswith("listens/") and path.endswith(".jsonl"):
                with z.open(path) as lines:
                    for line in lines:
                        if line.strip():
                            add(state, json.loads(line))


def export(entry, state):
    options = dict(
        headers={"User-Agent": USER_AGENT, **auth(entry)},
        allow_redirects=False,
        timeout=(5, 60),
        _service="ListenBrainz",
        _log_body=False,
    )
    base = API + "export/"
    if state.get("export_id"):
        job = sources.read(base + str(int(state["export_id"])), "ListenBrainz", auth(entry))
    else:
        exports = sources.read(base + "list", "ListenBrainz", auth(entry))
        job = next(
            (
                j
                for j in exports
                if j.get("start_time") is None
                and j.get("end_time") is None
                and (
                    j["status"] in ("waiting", "in_progress")
                    or (
                        j["status"] == "completed"
                        and (played_at(j.get("available_until")) or 0) > time.time()
                        and (played_at(j.get("created")) or 0)
                        > state.get("reimport", time.time() - 86400)
                    )
                )
            ),
            None,
        )
        if not job:
            result = network.post(base, **options)
            if result.status_code not in (200, 201, 202):
                raise sources.ServiceError("ListenBrainz", result.status_code)
            job = result.json()
    ident = int(job["export_id"])
    if job["status"] in ("waiting", "in_progress"):
        state["export_id"] = ident
        return state
    if job["status"] != "completed":
        raise ValueError("Export failed")
    full = dict(username=state["username"], full=True)
    with (
        network.get(base + str(ident) + "/download", stream=True, **options) as response,
        TemporaryFile() as fp,
    ):
        if response.status_code != 200:
            raise sources.ServiceError("ListenBrainz", response.status_code)
        for chunk in response.iter_content(256 * 1024):
            fp.write(chunk)
            if fp.tell() > 512 * 1024**2:
                raise ValueError("Export too large")
        fp.seek(0)
        archive(full, fp)
    return full


@contextmanager
def phase(name):
    try:
        yield
    except Exception as exc:
        exc.listenbrainz_phase = name
        raise


def diagnostic(exc):
    # Never pass through provider bodies, token values or URLs.
    if isinstance(exc, sources.ServiceError):
        status = exc.status
        advice = {
            401: "Check the saved token.",
            403: "Check account access and token permissions.",
            404: "Check the username or export availability.",
            429: "Rate limited. Wait before retrying.",
        }.get(
            status,
            "Service unavailable. Retry later."
            if 500 <= status < 600
            else "Check service settings.",
        )
        return f"HTTP {status}. {advice}"
    if isinstance(exc, network.Timeout):
        return "Request timed out. Retry later."
    if isinstance(exc, network.ConnectionError):
        return "Connection failed. Check network access."
    if isinstance(exc, BadZipFile):
        return "Invalid export archive. Request a fresh export."
    return {
        "Wrong token owner": "The token is invalid or belongs to a different account.",
        "Export owner mismatch": "The export belongs to a different account.",
        "Export failed": "The export did not complete. Check its status in ListenBrainz.",
        "Export too large": "The export exceeds the 512 MB limit.",
        "Incremental window too large": "More than ten pages of listens. Run a full reimport.",
    }.get(str(exc), "Unexpected data or processing error (" + type(exc).__name__ + ").")


def update(entry, state):
    if entry.get("token") and (not state.get("full") or state.get("reimport")):
        with phase("Token verification"):
            verify(entry)
        try:
            with phase("Full history export"):
                state = export(entry, state)
        except (sources.ServiceError, network.Timeout, network.ConnectionError) as exc:
            if isinstance(exc, sources.ServiceError) and not 500 <= exc.status < 600:
                raise
            detail = diagnostic(exc)
            jobs.output(
                f"Full export deferred ({detail}). Checking recent listens. Will retry the export next sync."
            )
            state["deferred"] = True
        else:
            state.pop("deferred", None)
    cursor = state.get("cursor", 0)
    params = {"min_ts": cursor} if cursor else {}
    for _ in range(10):
        with phase("Recent listens"):
            page = recent(entry, count=1000, **params)
            for listen in page:
                if int(listen["listened_at"]) > cursor:
                    add(state, listen)
        if len(page) < 1000 or not cursor:
            break
        # The next window ends before the oldest timestamp already consumed.
        oldest = min(int(item["listened_at"]) for item in page)
        if oldest <= cursor + 1:
            break
        params = {"max_ts": oldest}
    else:
        raise ValueError("Incremental window too large")
    state["updated"] = int(time.time())
    return state


def sync(reimport_uid=None):
    from . import listen_events

    repo = accounts.root_repository()
    users = sources.listeners()
    failures = []
    done = waiting = deferred = failed = 0
    for uid, entry in sources.settings()["mapping"].items():
        if uid not in users or (reimport_uid and uid != reimport_uid):
            continue
        try:
            state = cached(repo, uid, entry)
            rebuild = not listen_events.available(repo, uid, state)
            if rebuild:
                state.pop("timeline", None)
                if entry.get("token") and state.get("full"):
                    state.setdefault("reimport", time.time())
                elif not entry.get("token") and state.get("cursor"):
                    state.pop("full", None)
                    # Retrieve recent timestamps without duplicating legacy totals.
                    recent_state = {"username": state["username"]}
                    cursor = state["cursor"]
                    for listen in recent(entry, count=1000):
                        if int(listen["listened_at"]) <= cursor:
                            add(recent_state, listen)
                    state["_events"] = recent_state.get("_events", {})
            before = (
                (
                    state.get("cursor"),
                    state.get("full"),
                    state.get("export_id"),
                    state.get("deferred"),
                )
                if state.get("updated") or state.get("export_id")
                else None
            )
            if not entry.get("token"):
                state.pop("reimport", None)
                state.pop("export_id", None)
                state.pop("deferred", None)
            elif reimport_uid and not state.get("export_id"):
                state["reimport"] = time.time()
            state = update(entry, state)
            from .history_matching import enrich

            enriched = False
            try:
                with accounts.as_user(accounts.users()[uid]):
                    enriched = enrich(repo, state)
            except Exception:
                jobs.output("Optional album identification unavailable. Keeping imported plays.")

            if sources.settings()["mapping"].get(uid) != entry:
                continue
            if (
                rebuild
                or not state.get("timeline")
                or enriched
                or reimport_uid
                or before
                != (
                    state.get("cursor"),
                    state.get("full"),
                    state.get("export_id"),
                    state.get("deferred"),
                )
            ):
                with phase("Saving listens"):
                    listen_events.save(repo, uid, state, NS)
            done += 1
            if state.get("deferred"):
                deferred += 1
            elif state.get("export_id"):
                waiting += 1
        except Exception as exc:
            failed += 1
            detail = f"{getattr(exc, 'listenbrainz_phase', 'Listening history')} · {diagnostic(exc)} Previous data retained."
            failures.append(detail)
            jobs.output("ListenBrainz sync failed · " + detail)
    summary = f"ListenBrainz · {done} synced · {waiting} exports pending · {deferred} exports deferred · {failed} failed"
    if failed:
        raise ValueError(summary + " · " + failures[0])
    return {"summary": summary}


def discover(state, owned=None, rules=None):
    artists, albums, tracks = Counter(), Counter(), Counter()
    rows = {}
    matched = ignored = unidentified = 0
    for t in state.get("tracks", {}).values():
        artist, album = t["artist"], t["album"]
        artists[artist] += t["plays"]
        tracks[artist + " — " + t["title"]] += t["plays"]
        if album:
            albums[artist + " — " + album] += t["plays"]
        if rules and not rules.allows(t):
            ignored += 1
            continue
        if owned and owned(t):
            matched += 1
            continue
        if not album:
            unidentified += 1
            continue
        key = (normalize(artist), normalize(album))
        row = rows.setdefault(
            key,
            dict(
                artist=artist,
                album=album,
                tracks=[],
                top_song="",
                top_plays=0,
                plays=0,
                first=t["first"],
                last=t["last"],
                section=SECTION,
                provider="ListenBrainz",
            ),
        )
        if t["plays"] > row["top_plays"]:
            row.update(top_song=t["title"], top_plays=t["plays"])
        if t["title"] not in row["tracks"]:
            row["tracks"].append(t["title"])
        row["plays"] += t["plays"]
        row["first"] = min(t["first"], row["first"])
        row["last"] = max(t["last"], row["last"])
        if t.get("mbid"):
            row["mbid"] = t["mbid"]
        if t.get("release"):
            row["artwork"] = "https://coverartarchive.org/release/" + t["release"] + "/front-250"
    stats = dict(
        total_tracks=len(state.get("tracks", {})),
        matched=matched,
        ignored=ignored,
        unidentified=unidentified,
        missing=0,
        plays=sum(artists.values()),
        artists=artists.most_common(5),
        albums=albums.most_common(5),
        tracks=tracks.most_common(5),
        deferred=bool(state.get("deferred")),
        pending=bool(state.get("export_id")),
        updated=state.get("updated"),
        full=bool(state.get("full")),
    )
    return sorted(rows.values(), key=lambda r: (-r["plays"], -r["last"])), stats
