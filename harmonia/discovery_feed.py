"""Prepare album candidates offline, then apply each viewer's current library evidence."""

from collections import Counter, defaultdict
from datetime import date, timedelta
import hashlib
import time
from uuid import UUID
from . import accounts, discovery_sources as sources, inventory, jobs, musicbrainz_client
from .config import Config
from .discover import availability, history_present
from .saved_views import DISCOVER, saved
from .user_preferences import normalize, preferences

DAY = 86400


def cache(repo, service, key, ttl, fetch, failures, *, allow_fetch=True):
    cache_id = hashlib.sha256(f"{service}:{key}".encode()).hexdigest()
    old = repo.load_one("discovery_cache", cache_id, {})
    if time.time() - old.get("at", 0) < ttl or service in failures or not allow_fetch:
        return old.get("rows", [])
    try:
        rows = fetch()
    except Exception:
        failures.add(service)
        jobs.output(f"{service} unavailable. Keeping any saved results.")
        return old.get("rows", [])
    repo.put("discovery_cache", cache_id, {"at": time.time(), "rows": rows})
    return rows


def albums(repo, artist, mbid):
    if not mbid:
        matches = musicbrainz_client.get(repo, "artist", {"query": artist, "limit": 5})["artists"]
        ids = [r["id"] for r in matches if normalize(r["name"]) == normalize(artist)]
        if len(ids) != 1:
            return []
        mbid = ids[0]
    data = musicbrainz_client.get(
        repo, "release-group", {"artist": str(UUID(mbid)), "type": "album", "limit": 100}
    )
    results = []
    for r in data["release-groups"]:
        if r.get("secondary-types") or not r.get("first-release-date"):
            continue
        group = str(UUID(r["id"]))
        results.append(
            dict(
                artist=artist,
                artist_mbid=mbid,
                album=r["title"],
                mbid=group,
                released=r["first-release-date"],
                artwork=f"https://coverartarchive.org/release-group/{group}/front-250",
            )
        )
    return sorted(results, key=lambda x: x["released"], reverse=True)[:20]


def rank(history, catalog, charts, cfg, mode, lookup, related):
    counts = Counter(normalize(h[0]) for h in history if h[0])
    names = {normalize(h[0]): h[0] for h in history if h[0]}
    known = {normalize(a["name"]): a for a in catalog.get("artists", []) if a.get("name")}
    seeds = [names[k] for k, _ in counts.most_common(6)]
    candidates = []
    recent = (date.today() - timedelta(days=180)).isoformat()
    today = date.today().isoformat()
    for artist in seeds:
        key = normalize(artist)
        for row in lookup(artist, known.get(key, {}).get("mbid")):
            if row["released"] <= today:
                candidates.append(
                    dict(
                        row,
                        section="New releases"
                        if row["released"] >= recent
                        else "Recommended for you",
                        recommendation_reason=f"Because you listen to {artist}",
                    )
                )
    if cfg["listenbrainz_token"]:
        for artist in seeds[:3]:
            for name in related(artist, mode)[:2]:
                for row in lookup(name, known.get(normalize(name), {}).get("mbid"))[:3]:
                    if row["released"] <= today:
                        candidates.append(
                            dict(
                                row,
                                section="Explore new artists"
                                if normalize(name) not in known
                                else "Recommended for you",
                                recommendation_reason=f"Because you listen to {artist}",
                            )
                        )
    # Lidarr tracks many unowned releases. Use these even without remote metadata.
    local = defaultdict(list)
    for row in catalog.get("rows", []):
        artist = row.get("artist") or ""
        key = normalize(artist)
        year = str(row.get("year") or "")
        if (
            not row.get("title")
            or row.get("type") != "Album"
            or row.get("secondary_types")
            or (row.get("statistics") or {}).get("trackFileCount")
        ):
            continue
        new = year == today[:4] and known.get(key, {}).get("monitored")
        if key not in counts and not new:
            continue
        local[key].append(
            dict(
                artist=artist,
                album=row["title"],
                mbid=row.get("album_id") or "",
                artwork=row.get("artwork", ""),
                released=year,
                section="New releases" if new else "Recommended for you",
                recommendation_reason=f"{year} · Monitored artist"
                if new
                else f"Because you listen to {artist}",
            )
        )
    for key in sorted(local, key=lambda x: -counts[x]):
        candidates.extend(sorted(local[key], key=lambda a: a["released"], reverse=True)[:4])
        if len(candidates) >= 240:
            break
    for item in charts:
        key = normalize(item["artist"])
        if key in counts:
            candidates.append(
                dict(
                    item,
                    section="Recommended for you",
                    recommendation_reason=f"Because you listen to {item['artist']}",
                )
            )
    return candidates + charts


def refresh():
    repo = accounts.root_repository()
    cfg = sources.settings()
    config = Config(read_only=True, namespaces=[])
    catalog = inventory.current(repo, config)[1]
    # Ranking needs only album summaries. Discard the much larger track lists.
    catalog = {k: catalog.get(k, []) for k in ("rows", "artists")}
    users = [
        u for u in accounts.users().values() if not u.get("disabled") and not u.get("pending_login")
    ]
    failures = set()
    trace = {}
    if cfg["enabled"]:
        try:
            _, trace = sources.tracearr(cfg)
        except Exception:
            failures.add("Tracearr")
            jobs.output("Tracearr unavailable. Checking mapped Plex history.")
    plex = {}
    if any(not trace.get(cfg["mapping"].get(str(u["id"]))) for u in users):
        try:
            plex = sources.plex_history(config.config.get("plex", {}))
        except Exception:
            failures.add("Plex")
            jobs.output("Plex history unavailable.")
    charts = cache(
        repo,
        "Apple Music",
        cfg["country"],
        12 * 3600,
        lambda: sources.charts(cfg["country"]),
        failures,
    )
    budget = 18
    retained = 0

    def lookup(name, mbid):
        def fetch():
            nonlocal budget
            budget -= 1
            return albums(repo, name, mbid)

        return cache(
            repo,
            "MusicBrainz",
            mbid or normalize(name),
            DAY,
            fetch,
            failures,
            allow_fetch=budget > 0,
        )

    def related(artist, mode):
        return cache(
            repo,
            "ListenBrainz",
            (artist, mode),
            7 * DAY,
            lambda: sources.radio(artist, mode, cfg["listenbrainz_token"]),
            failures,
        )

    for user in users:
        uid = str(user["id"])
        history = trace.get(cfg["mapping"].get(uid))
        source = "Tracearr"
        if not history:
            source = "Plex"
            history = plex.get(
                cfg["plex_mapping"].get(uid, "1" if accounts.is_owner(user) else ""), []
            )
        with accounts.as_user(user):
            mode = preferences().get("discovery_mode", "medium")
        previous = repo.load_one("discovery_feed", uid, {})
        if (
            not history
            and previous.get("revision") == cfg.get("revision")
            and previous.get("plays")
            and failures.intersection({"Plex", "Tracearr"})
        ):
            retained += 1
            continue
        rows = rank(history, catalog, charts, cfg, mode, lookup, related)
        if not rows and previous.get("revision") == cfg.get("revision") and failures:
            retained += 1
            continue
        repo.put(
            "discovery_feed",
            uid,
            dict(
                rows=rows,
                source=source if history else "",
                plays=len(history),
                updated_at=time.time(),
                revision=cfg.get("revision"),
            ),
        )
    return {
        "summary": f"Refreshed Discover for {len(users) - retained} accounts."
        + (f" Kept {retained} saved feeds." if retained else "")
        + (" Unavailable: " + ", ".join(sorted(failures)) if failures else "")
    }


def suggestions():
    repo = accounts.root_repository()
    user = accounts.actor() or {}
    feed = repo.load_one("discovery_feed", str(user.get("id", "")), {})
    if not feed or feed.get("revision") != sources.settings().get("revision"):
        return {"rows": []}
    pending = repo.load("pending_requests")
    from .lidarr import config
    from .lidarr_requests import server_id

    server = server_id(config(repo))
    active = {
        k: v
        for k, v in repo.load("lidarr_requests").items()
        if v.get("server") == server
        and v.get("status") not in ("not_in_lidarr", "cancelled", "add_failed", "failed")
    }
    pending_ids = {a["album_id"] for a in pending.values() if a.get("album_id")}
    pending_names = {
        (normalize(a.get("artist") or ""), normalize(a.get("title") or ""))
        for a in pending.values()
    }
    rows = []
    for row in availability(feed["rows"]):
        if history_present(row):
            continue
        key = row.get("mbid") or row.get("lidarr_album_id")
        if (
            key in pending_ids
            or (normalize(row["artist"]), normalize(row["album"])) in pending_names
        ):
            row["availability"] = "Awaiting approval"
            row["status"] = "approval"
        elif key in active and row["availability"] in ("Unknown", "Not Available"):
            row["availability"] = "Requested"
        elif row["availability"] == "Requested" and not row.get("monitored") and key not in active:
            row["availability"] = "Not available"
        row["requestable"] = row["availability"].lower() == "not available"
        rows.append(row)
    return {**feed, "rows": rows}


def register(app):
    sources.register(app)

    @saved(
        "album suggestions v1",
        DISCOVER | {"discovery_feed", "discovery_settings", "lidarr_requests", "pending_requests"},
    )
    def prepared(mapping_revision):
        if mapping_revision != sources.settings().get("revision", ""):
            return {"rows": []}
        return suggestions()

    @app.get("/api/discover/suggestions")
    def feed():
        # A changed history mapping must never serve the prior listener's saved page.
        return prepared(sources.settings().get("revision", ""))
