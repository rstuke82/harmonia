"""Bounded repair of obsolete Plex track IDs during an existing playlist sync."""

import time
from . import jobs
from .matching import Matcher
from .track_bridge import identity, seconds, scoped
from .missing_recheck import signature
from .verification import track_details


def batch(syncer, plex):
    from .inventory import identity as scope
    from .library_cache import _policy

    policy = _policy.get()
    if policy is None:
        return {}
    states = policy.setdefault("sync_recovery", {})
    return states.setdefault((str(syncer.config.repository.directory), scope(plex)), {})


def label(track):
    return f"{track.get('title')} — {track.get('artist')} ({track.get('album')})"


def choose(source, old, library, lookup):
    """Require normal automatic acceptance plus independent recording evidence."""
    if (
        source.get("recording_id")
        and old.get("recording_id")
        and source["recording_id"] != old["recording_id"]
    ):
        return None
    source = {
        **source,
        "duration": source.get("duration") or old.get("duration"),
        "recording_id": source.get("recording_id") or old.get("recording_id"),
    }
    pid = Matcher.match_track(source, library, {})
    target = lookup.get(str(pid))
    if not pid or not target:
        return None
    wanted = identity(target)[:2]
    if not all(wanted) or wanted not in (identity(source)[:2], identity(old)[:2]):
        return None
    if (
        source.get("recording_id")
        and target.get("recording_id")
        and source["recording_id"] != target["recording_id"]
    ):
        return None
    if Matcher._recording_version_mismatch(source, target) or Matcher._recording_version_mismatch(
        old, target
    ):
        return None
    if not Matcher._match_catalog_track(source, [target], {}):
        return None
    length = seconds(target)
    reference = seconds(source) or seconds(old)
    if seconds(old) and length and abs(seconds(old) - length) > 5:
        return None
    if not length or not reference or abs(length - reference) > 5:
        return None
    # Do not let the catalog's first result break a genuine tie between files.
    for other in library:
        if str(other["plex_id"]) == str(pid) or identity(other)[:2] != wanted:
            continue
        duration = seconds(other)
        if (duration is None or abs(duration - reference) <= 5) and Matcher._match_catalog_track(
            source, [other], {}
        ):
            return None
    return str(pid)


@scoped
def resolve(self, source_tracks, mapping_key, plex_library, old_rows, lookup, **kwargs):
    return [
        choose(source, old, plex_library, lookup) for source, old in zip(source_tracks, old_rows)
    ]


def prior_replacement(syncer, plex, source, old_id, provenance, lookup):
    """Use only verified results from this account, server and sync batch."""
    state = batch(syncer, plex)
    old = state.get("stale", {}).get(old_id)
    if not old:
        return None
    if provenance != "automatic":
        raise ValueError(
            f"Protected {provenance} match is no longer available: {label(source)}. Review it before syncing."
        )
    pid = state.get("verified", {}).get((old_id, signature(source)))
    if pid and pid in lookup and lookup[pid] == state["lookup"][pid]:
        jobs.output(f"Reusing verified replacement for {label(source)} · Plex {old_id} → {pid}")
        return pid
    # A different source version needs independent validation.
    pid = choose(source, old, list(lookup.values()), lookup)
    if not pid:
        raise ValueError(
            f"No safe replacement for {label(source)}. Existing playlist left unchanged."
        )
    return pid


class Recovery:
    def __init__(self, syncer, plex, key, library, stats, protected):
        self.syncer = syncer
        self.config = syncer.config
        self.plex = plex
        self.key = key
        self.library = library
        self.stats = stats
        self.protected = protected
        self.changes = []
        self.retry_ids = None

    def preflight(self, expected, current):
        """Check only additions in bounded groups before touching the destination."""
        from . import network

        state = batch(self.syncer, self.plex)
        checked = state.setdefault("checked", set())
        additions = sorted(set(expected) - set(current) - checked)
        if not additions or not all(v.isascii() and v.isdecimal() for v in additions):
            return expected
        absent = set()
        for start in range(0, len(additions), 100):
            chunk = additions[start : start + 100]
            try:
                response = network.get(
                    f"{self.plex.base_url}/library/metadata/{','.join(chunk)}",
                    headers=self.plex.headers,
                    timeout=(5, 15),
                    allow_redirects=False,
                )
                if response.status_code == 404:
                    absent.update(chunk)
                    continue
                if response.status_code != 200:
                    raise ValueError("Metadata check unavailable")
                rows = response.json()["MediaContainer"]["Metadata"]
                valid = {
                    str(t["ratingKey"])
                    for t in rows
                    if t.get("type", "track") == "track"
                    and str(t.get("librarySectionID", self.plex.music_library_key))
                    == self.plex.music_library_key
                }
                checked.update(valid.intersection(chunk))
                absent.update(set(chunk) - valid)
            except Exception:
                jobs.output(
                    "Plex cannot confirm metadata for the additions. Checking the full inventory before writing."
                )
                absent.update(additions[start:])
                break
        if not absent:
            return expected
        jobs.output("Checking unconfirmed Plex IDs before changing the playlist")
        return self.plan(expected, [v for v in expected if v not in absent], preflight=True)

    def refresh(self):
        from . import inventory, library_cache, library

        plex = self.plex
        state = batch(self.syncer, plex)
        self.state = state
        if state.get("attempted"):
            if "lookup" not in state:
                raise ValueError("Previous recovery inventory read failed.")
            return
        state["attempted"] = True
        jobs.output("Checking omitted IDs against the live Plex music library")
        start = time.monotonic()
        rows = plex._fetch_library()
        lookup = {str(t["plex_id"]): t for t in rows if t.get("plex_id")}
        if not rows or len(lookup) != len(rows):
            raise ValueError("Incomplete Plex inventory")
        stale = {str(t["plex_id"]): t for t in self.library if str(t["plex_id"]) not in lookup}
        if stale:
            inventory.publish(
                self.config.repository,
                "plex",
                inventory.identity(plex),
                rows,
                start,
                machine_identifier=plex.machine_identifier,
                recovery=True,
            )
            library_cache.invalidate()
            library.invalidate()
            jobs.output(
                f"Refreshed Plex inventory · {len(rows)} tracks · {len(stale)} obsolete IDs"
            )
        state.update(lookup=lookup, stale=stale, rows=rows, verified={}, checked=set(lookup))

    def report(self, expected, actual):
        rows = self.state["rows"] if self.retry_ids is not None else self.library
        for line in track_details(expected, [{"plex_id": v} for v in actual], rows):
            jobs.output(line)

    def plan(self, expected, actual, preflight=False):
        """None stops the write. Unchanged IDs retain the usual ordered retry."""
        if not preflight:
            self.report(expected, actual)
        if self.retry_ids is not None:
            return None
        absent = set(expected) - set(actual)
        if not absent:
            return expected
        try:
            self.refresh()
        except Exception:
            jobs.output("Could not confirm a complete current Plex inventory. Stopping recovery.")
            return None
        lookup = self.state["lookup"]
        stale = set(expected) - lookup.keys()
        if not stale:
            jobs.output(
                "Confirmed track IDs in the current Plex inventory."
                if preflight
                else "Omitted tracks still exist in Plex. Retaining their IDs for ordered retry."
            )
            return expected
        if (not preflight and stale - absent) or stale - self.state["stale"].keys():
            jobs.output("Plex inventory and playlist reads disagree. Stopping recovery.")
            return None
        sources = self.stats.get("matched_sources", [])
        if len(sources) != len(expected):
            return None
        positions = [i for i, pid in enumerate(expected) if pid in stale]
        tracks = [sources[i] for i in positions]
        keys = [f"{t['title']}|{t['artist']}" for t in tracks]
        for search, t in zip(keys, tracks):
            if (
                search in self.protected
                or self.syncer._get_match_provenance(self.key, search) != "automatic"
            ):
                jobs.output(f"Protected match for {label(t)} requires review.")
                return None
        choices = resolve(
            self,
            tracks,
            self.key,
            self.state["rows"],
            [self.state["stale"][expected[i]] for i in positions],
            lookup,
            record_provenance=False,
        )
        result = expected.copy()
        by_search = {}
        for i, search, t, pid in zip(positions, keys, tracks, choices):
            if not pid or by_search.setdefault(search, pid) != pid:
                jobs.output(f"No unambiguous replacement for {label(t)}. Stopping recovery.")
                return None
            result[i] = pid
            self.changes.append((search, t, expected[i], pid))
            jobs.output(
                f"Retrying {label(t)} · Plex {expected[i]} → {pid} · {lookup[pid].get('album')}"
            )
        if len(set(result)) < len(set(expected)):
            jobs.output("Replacement would merge distinct tracks. Stopping recovery.")
            return None
        self.state.setdefault("checked", set()).update(result)
        self.retry_ids = result
        return result

    def commit(self, ids):
        if self.retry_ids is None:
            return
        ids[:] = self.retry_ids
        self.library = self.state["rows"]
        for search, t, old, pid in self.changes:
            self.config.mapping[self.key][search] = pid
            self.syncer._set_match_provenance(
                self.key, search, "automatic", matched_track=self.state["lookup"][pid], plex_id=pid
            )
            self.state["verified"][(old, signature(t))] = pid
            self.stats.setdefault("recovered_lost", []).append(
                {"source": dict(t), "replacement_plex_id": pid}
            )
            jobs.output(f"Recovered and verified {label(t)} · Plex {old} → {pid}")
