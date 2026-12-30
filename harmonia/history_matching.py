"""Account-scoped recording checks and bounded mirror-only album identification."""

from collections import defaultdict
import time

from .album_catalog import mbid, normalize
from . import musicbrainz_settings, musicbrainz_client, jobs


def library_matcher():
    from .library import cached_link_library

    model = cached_link_library()
    return track_index(model["_plex"].get("rows", []), model["_lidarr"].get("tracks", []))


def track_index(plex, lidarr):
    # Keep version text. A normal title and a remix must not collapse.
    names = defaultdict(set)
    recordings = set()

    def include(t):
        artist = normalize(t.get("artist") or t.get("album_artist"))
        title = normalize(t.get("title"))
        ident = mbid(t.get("recording_id"))
        if ident:
            recordings.add(ident)
        if artist and title:
            names[(artist, title)].add(ident)

    for t in plex:
        include(t)
    for t in lidarr:
        if t.get("file") or t.get("lidarr_file") or t.get("file_id"):
            include(t)

    def owned(t):
        ident = t.get("recording")
        if ident in recordings:
            return True
        ids = names.get((normalize(t["artist"]), normalize(t["title"])), set())
        known = ids - {""}
        return bool(ids and len(known) <= 1 and not (ident and known))

    return owned


def identify(t, data):
    choices = {}
    for recording in data.get("recordings", []):
        rid = mbid(recording.get("id"))
        if not rid or (t.get("recording") and rid != t["recording"]):
            continue
        if normalize(recording.get("title")) != normalize(t["title"]):
            continue
        credits = recording.get("artist-credit") or []
        if len(credits) != 1 or normalize(
            credits[0].get("name") or credits[0].get("artist", {}).get("name")
        ) != normalize(t["artist"]):
            continue
        for release in recording.get("releases", []):
            group = release.get("release-group") or {}
            title = group.get("title") or release.get("title")
            gid = mbid(group.get("id"))
            if (
                not gid
                or not title
                or release.get("status") != "Official"
                or (t.get("mbid") and t["mbid"] != gid)
            ):
                continue
            if t.get("album"):
                if normalize(t["album"]) != normalize(title):
                    continue
            elif group.get("primary-type") != "Album" or group.get("secondary-types"):
                continue
            choices[(rid, gid)] = title
    if len(choices) != 1 or int(data.get("count", 0)) > len(data.get("recordings", [])):
        return {}
    (rid, gid), title = next(iter(choices.items()))
    return dict(recording=rid, mbid=gid, album=t.get("album") or title)


def enrich(repo, state):
    prefs = musicbrainz_settings.settings(repo)
    base = prefs["server_url"].rstrip("/")
    if (
        not prefs["enabled"]
        or not base
        or base == musicbrainz_client.PUBLIC_BASE
        or "search_recording" not in prefs["capabilities"]
    ):
        return False
    now = int(time.time())
    candidates = [
        t
        for t in state.get("tracks", {}).values()
        if (not t.get("album") or (not t.get("mbid") and not t.get("release")))
        and t.get("checked", 0) < now - 86400 * prefs["cache_days"]
    ]
    if not candidates:
        return False

    from .discovery_policy import Rules

    owned = library_matcher()
    rules = Rules()

    def quote(value):
        return '"' + value.replace(chr(92), chr(92) * 2).replace('"', chr(92) + '"') + '"'

    changed = False
    seen = set()
    for t in sorted(candidates, key=lambda t: (bool(t["album"]), -t["plays"])):
        key = (t["artist"], t["album"] or t["title"])
        if key in seen or owned(t) or not rules.allows(t):
            continue
        if len(seen) >= 4:
            break
        seen.add(key)
        query = f"recording:{quote(t['title'])} AND artist:{quote(t['artist'])}"
        if t["album"]:
            query += " AND release:" + quote(t["album"])
        try:
            data = musicbrainz_client.mirror_recordings(base, query)
            t.update(identify(t, data))
            t["checked"] = now
            changed = True
        except Exception:
            jobs.output("ListenBrainz metadata lookup deferred. Keeping imported plays.")
            break
    return changed
