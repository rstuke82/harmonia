import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch
from fastapi import HTTPException

from harmonia import api, missing_recheck as retry, library
from harmonia.storage import Repository
from harmonia.jobs import Store
from harmonia.lidarr import state_put
from harmonia.sync_engine import Syncer
from harmonia.album_identity import Albums


class RecheckTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.repo = Repository(Path(tmp.name))
        self.track = dict(
            title="Please Please Please",
            artist="Sabrina Carpenter",
            album="Short n' Sweet",
            duration=186,
        )
        self.plex = [dict(self.track, plex_id="42")]
        self.cfg = SimpleNamespace(
            repository=self.repo,
            config={"playlists": [dict(source="spotify", source_id=str(i)) for i in range(5)]},
            missing={f"spotify:{i}": [self.track.copy()] for i in range(5)},
            mapping={},
            ignored_tracks={},
            artist_aliases={},
            match_metadata={},
            save=Mock(),
            read_only=True,
        )
        self.key = "spotify:0"
        self.search = "Please Please Please|Sabrina Carpenter"

    def run_job(self, payload=None, ctx=None):
        with (
            patch("harmonia.api._config", return_value=self.cfg),
            patch("harmonia.library.playable_tracks", return_value=self.plex),
            patch("harmonia.track_bridge.context", return_value=ctx),
            patch("harmonia.plex_client.PlexAPI.replace_playlist_tracks") as write,
        ):
            result = api.execute_job("recheck_missing", payload or {})
            write.assert_not_called()
            return result

    def competing(self):
        return dict(
            pending=False,
            tracks=[
                dict(
                    self.track,
                    plex_id=str(i),
                    id=str(i),
                    recording_id="R" + str(i),
                    duration=186000 + i * 100,
                )
                for i in [1, 2]
            ],
            links={"1": {"plex_id": "42"}, "2": {"plex_id": "43"}},
        )

    def test_one_exact_plex_track_resolves_catalog_tie(self):
        self.plex[0].update(album="Short n’ Sweet", duration=186000)
        self.plex.append(
            dict(self.track, artist="Sabrina Carpenter feat. Dolly Parton", plex_id="43")
        )
        ctx = self.competing()
        result = self.run_job(ctx=ctx)
        self.assertEqual(result["matched"], 5)
        self.assertEqual(self.cfg.mapping[self.key][self.search], "42")
        self.assertFalse(ctx.get("resolved"))
        self.assertFalse(self.cfg.missing)

    def test_multiple_playable_items_remain_in_review(self):
        self.plex.append(dict(self.track, plex_id="43"))
        self.assertEqual(self.run_job(ctx=self.competing())["matched"], 0)
        reason = self.cfg.missing[self.key][0]["recheck_reason"]
        for label in ["Lidarr #1", "Lidarr #2", "Plex #42", "Plex #43", "186.0s", "Short n' Sweet"]:
            self.assertIn(label, reason)

    def test_no_exact_playable_fallback_for_variants(self):
        for changed in [
            dict(duration=None),
            dict(duration=189),
            dict(album="Greatest Hits"),
            dict(title="Please Please Please (Live)"),
            dict(artist="Sabrina Carpenter feat. Dolly Parton"),
        ]:
            with self.subTest(changed=changed):
                self.plex = [dict(self.track, plex_id="42") | changed]
                self.assertEqual(self.run_job(ctx=self.competing())["matched"], 0)
                self.assertIn(
                    "No playable Plex link", self.cfg.missing[self.key][0]["recheck_reason"]
                )

    def test_single_across_five_playlists(self):
        other = dict(self.track, title="Unrelated song")
        self.cfg.missing[self.key].append(other)
        result = self.run_job({"title": "please please please", "artist": "Sabrina Carpenter"})
        self.assertEqual(result["matched"], 5)
        self.assertEqual(self.cfg.missing, {self.key: [other]})
        self.assertTrue(all(p.get("ready_to_sync") for p in self.cfg.config["playlists"]))
        self.assertEqual(Syncer(self.cfg)._get_match_provenance(self.key, self.search), "automatic")
        self.assertEqual(self.cfg.mapping[self.key][self.search], "42")

    def test_protected(self):
        self.cfg.mapping[self.key] = {self.search: "77"}
        Syncer(self.cfg)._set_match_provenance(self.key, self.search, "manual")
        self.cfg.missing["spotify:1"][0].update(status="lost", previous_provenance="legacy")
        state_put(
            self.repo, "match_drafts", "a", {"playlist_key": "spotify:2", "search_key": self.search}
        )
        self.cfg.ignored_tracks["spotify:3"] = {
            Syncer._ignored_track_keys(self.track)[0]: self.track
        }
        self.assertEqual(self.run_job()["matched"], 1)
        self.assertEqual(self.cfg.mapping[self.key][self.search], "77")
        self.assertEqual(len(self.cfg.missing), 4)
        self.assertIn("queued", self.cfg.missing["spotify:2"][0]["recheck_reason"])

    def test_conflicting_versions(self):
        other = dict(self.track, duration=300)
        self.cfg.missing[self.key].append(other)
        choices = {
            retry.signature(self.track): ("42", ""),
            retry.signature(other): (None, "missing"),
        }
        retry.apply(self.cfg, {}, choices, {"42": self.plex[0]})
        self.assertEqual(len(self.cfg.missing[self.key]), 2)
        self.assertNotIn(self.key, self.cfg.mapping)

    def test_diagnostic(self):
        self.plex = [dict(self.track, title="Entirely different", plex_id="43")]
        self.assertEqual(self.run_job()["matched"], 0)
        self.assertIn("confidence", self.cfg.missing[self.key][0]["recheck_reason"])
        self.assertTrue(self.cfg.missing[self.key][0]["rechecked_at"])
        self.run_job(ctx={"pending": True, "tracks": [], "links": {}})
        self.assertIn("Lidarr", self.cfg.missing[self.key][0]["recheck_reason"])

    def test_inventory_changed_mid_job(self):
        with (
            patch("harmonia.api._config", return_value=self.cfg),
            patch("harmonia.library.playable_tracks", side_effect=[self.plex, []]),
            patch("harmonia.track_bridge.context", return_value=None),
        ):
            with self.assertRaisesRegex(ValueError, "Inventory"):
                retry.execute({})
        self.cfg.save.assert_not_called()
        self.assertFalse(self.cfg.mapping)

    def test_same_title_wrong_artist(self):
        self.plex[0]["artist"] = "Unrelated Performer"
        self.assertEqual(self.run_job()["matched"], 0)
        self.assertIn("artist score", self.cfg.missing[self.key][0]["recheck_reason"])

    def test_scan_skip_and_dedup(self):
        scan = {"identity": "one", "rows": self.plex}
        retry.queue_scan(self.repo, scan)
        state_put(self.repo, "missing", self.key, [self.track])
        retry.queue_scan(self.repo, scan)
        retry.queue_scan(self.repo, scan)
        with self.repo.connect() as db:
            rows = db.execute("SELECT id FROM jobs WHERE action='recheck_missing'").fetchall()
            self.assertEqual(len(rows), 1)
            db.execute("UPDATE jobs SET status='completed'")
        payload = Store(self.repo).get(rows[0][0])["payload"]
        self.run_job(payload)
        retry.queue_scan(self.repo, scan)
        with self.repo.connect() as db:
            self.assertEqual(db.execute("SELECT count(*) FROM jobs").fetchone()[0], 1)
        scan["rows"].append(dict(self.track, plex_id="99"))
        retry.queue_scan(self.repo, scan)
        with self.repo.connect() as db:
            self.assertEqual(db.execute("SELECT count(*) FROM jobs").fetchone()[0], 2)

    def test_automatic_batch_preserves_import_and_manual_work(self):
        store = Store(self.repo)
        manual = store.enqueue("recheck_missing", {"all": True})
        retry.queue_automatic(self.repo, "one", "Plex scan")
        auto = next(j for j in store._rows("SELECT * FROM jobs") if j["id"] != manual)
        due = auto["payload"]["recheck_after"]
        self.assertAlmostEqual(due, time.time() + 300, delta=3)
        retry.queue_automatic(self.repo, "two", "Lidarr import")
        retry.queue_automatic(self.repo, "three", "Lidarr scan")
        self.assertEqual(
            store.get(auto["id"])["payload"],
            {"scan": "three", "trigger_label": "Lidarr import", "recheck_after": due},
        )
        self.assertEqual(store.get(manual)["payload"], {"all": True})
        self.assertEqual(len(store._rows("SELECT * FROM jobs")), 2)

    def test_running_scan_gets_one_followup_and_import_shortens_wait(self):
        store = Store(self.repo)
        retry.queue_automatic(self.repo, "one", "Plex scan")
        active = store.claim()
        retry.queue_automatic(self.repo, "one", "Lidarr scan")
        self.assertEqual(store._rows("SELECT * FROM jobs WHERE status='queued'"), [])
        retry.queue_automatic(self.repo, "two", "Plex scan")
        (queued,) = store._rows("SELECT * FROM jobs WHERE status='queued'")
        self.assertAlmostEqual(queued["payload"]["recheck_after"], time.time() + 10800, delta=3)
        retry.queue_automatic(self.repo, "two", "Lidarr import")
        self.assertAlmostEqual(
            store.get(queued["id"])["payload"]["recheck_after"], time.time() + 300, delta=3
        )
        self.assertEqual(store.get(active["id"])["payload"]["scan"], "one")
        self.assertEqual(len(store._rows("SELECT * FROM jobs")), 2)

    def test_request_requires_explicit_scope(self):
        with patch("harmonia.api.job_store", return_value=Store(self.repo)):
            with self.assertRaises(HTTPException):
                api.enqueue_recheck(api.MissingRecheck())
            self.assertTrue(api.enqueue_recheck(api.MissingRecheck(all_missing=True))["id"])

    def test_library_associations(self):
        ctx = {"scope": "s", "tracks": [], "links": {}}
        state_put(self.repo, "track_links", "s", {"t": {"plex_id": "old"}})
        state_put(self.repo, "plex_album_links", "s", {"a": {"plex_album_id": "old"}})
        plex = {"checked_at": time.time(), "rows": []}
        with (
            patch("harmonia.accounts.root_repository", return_value=self.repo),
            patch("harmonia.file_tools.settings", return_value={}),
        ):
            errors = library.issues(ctx, plex, Albums({}, plex))
        diag = library.diagnostics({"_plex": plex, "_ctx": ctx, "errors": errors})
        self.assertEqual(
            diag["findings"], {"Broken track association": 1, "Broken album association": 1}
        )

    def test_edition_recovery_and_ready_scope(self):
        from harmonia.playlist_readiness import ready

        self.plex[0]["album"] = "Short n' Sweet (Deluxe Edition)"
        self.cfg.missing = {
            self.key: [
                dict(
                    self.track,
                    status="lost",
                    previous_provenance="automatic",
                    duration=None,
                    previous_match=dict(self.track, plex_id="old"),
                )
            ]
        }
        self.assertEqual(self.run_job()["matched"], 1)
        self.assertEqual(ready(self.cfg)[self.key]["reasons"], ["Recovered tracks"])
        row = self.cfg.config["playlists"][0]["recent_recoveries"][0]
        self.assertTrue(row["replacement"])
        self.assertEqual(row["album"], self.plex[0]["album"])
        self.repo.put("playlist_reviews", "spotify:1", {"decision": "pending"})
        self.repo.put("playlist_sync_state", "spotify:1", {"error": "failed"})
        self.repo.put("playlist_sync_state", "spotify:3", {"error": "failed"})
        self.repo.put("match_drafts", "a", {"playlist_key": "spotify:4"})
        self.assertEqual(ready(self.cfg)["spotify:4"]["reasons"], ["Queued match edits"])
        payload = api.validated_payload(
            "sync",
            {
                "scope": "selected",
                "playlist_keys": [self.key, self.key, "spotify:1", "spotify:2", "other"],
                "ready_only": True,
            },
        )
        with (
            patch.object(api, "_config", return_value=self.cfg),
            patch.object(api, "job_store", return_value=Store(self.repo)),
            patch.object(api, "_execute_job") as execute,
        ):
            api.execute_job("sync", payload)
            self.assertEqual(execute.call_args.args[1]["playlist_keys"], [self.key])
            self.cfg.config["playlists"][0]["ready_to_sync"] = False
            self.assertEqual(api.execute_job("sync", payload)["total"], 0)
            execute.assert_called_once()

    def test_lost_preserves_prior_identity(self):
        lost = dict(
            self.track,
            status="lost",
            previous_provenance="automatic",
            previous_match=dict(self.track, recording_id="one"),
        )
        self.cfg.missing = {self.key: [lost]}
        self.plex[0]["recording_id"] = "two"
        self.assertEqual(self.run_job()["matched"], 0)
        self.plex[0]["recording_id"] = "one"
        self.plex.append(dict(self.plex[0], plex_id="other"))
        self.assertEqual(self.run_job()["matched"], 0)
        self.assertFalse(self.cfg.config["playlists"][0].get("ready_to_sync"))
        lost["previous_provenance"] = "manual"
        syncer = Syncer(self.cfg)
        with (
            patch.object(syncer, "_get_plex"),
            patch("harmonia.track_bridge.context", return_value=None),
        ):
            result = syncer._match_source_tracks([self.track], self.key, plex_library=self.plex[:1])
        self.assertFalse(result[0])
        self.assertEqual(result[1][0]["previous_provenance"], "manual")

    def test_replay_lost_after_import(self):
        track = dict(title="Comatose", artist="Skillet", album="Comatose", duration=230)
        key = "Comatose|Skillet"
        self.cfg.missing = {}
        self.cfg.source_snapshots = {}
        self.cfg.health = {}
        for i in range(3):
            playlist = f"spotify:{i}"
            self.cfg.mapping[playlist] = {key: "old"}
            Syncer(self.cfg)._set_match_provenance(
                playlist, key, "manual" if i == 2 else "automatic"
            )
            if i == 0:
                self.cfg.health[playlist] = {"source_preview": [track]}
            else:
                self.cfg.source_snapshots[playlist] = [track]
        self.plex = [dict(track, album="iTunes Session", duration=294, plex_id="live")]
        self.assertEqual(self.run_job()["matched"], 0)
        self.plex.append(dict(track, plex_id="new"))
        for name in ["mapping", "match_metadata"]:
            self.repo.save({name: getattr(self.cfg, name)})
        scan = dict(identity="plex", checked_at=time.time(), rows=self.plex)
        state_put(self.repo, "inventory", "plex", scan)
        retry.queue_import(self.repo)
        with self.repo.connect() as db:
            self.assertEqual(
                db.execute("select count(*) from jobs where action='recheck_missing'").fetchone()[
                    0
                ],
                1,
            )
        self.assertEqual(self.run_job()["affected_playlists"], 2)
        self.assertEqual(self.cfg.mapping["spotify:0"][key], "new")
        self.assertEqual(self.cfg.mapping["spotify:2"][key], "old")
        self.assertTrue(self.cfg.config["playlists"][0]["ready_to_sync"])
        self.assertEqual(self.run_job()["matched"], 0)
