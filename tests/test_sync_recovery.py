"""Exercise sync, matching, verification and rollback against a changing Plex inventory."""

import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch, Mock

from harmonia import accounts, inventory, jobs, library_cache, network
from harmonia.plex_client import PlexAPI
from harmonia.storage import Repository
from harmonia.sync_engine import Syncer
from harmonia.sync_workflow import SpotifyAPI


class ReplacementTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.repo = Repository(Path(tmp.name))
        for name in ("personal_repository", "root_repository"):
            self.enterContext(patch.object(accounts, name, return_value=self.repo))
        self.enterContext(library_cache.reuse())
        self.logs = self.enterContext(patch.object(jobs, "output"))
        self.enterContext(patch("harmonia.track_bridge.context", return_value=None))
        self.enterContext(patch("harmonia.sync_projection.update"))
        self.enterContext(patch("harmonia.sync_matching.emit"))
        self.enterContext(patch("harmonia.sync_workflow.emit"))
        self.source = [
            dict(
                title=title,
                artist="Taylor Swift",
                album="The Life of a Showgirl",
                duration=190000 + i * 5000,
            )
            for i, title in enumerate(
                ["The Fate of Ophelia", "The Life of a Showgirl (feat. Sabrina Carpenter)"]
            )
        ]
        self.old = [
            dict(t, album=t["album"] + ": Track by Track", plex_id=pid)
            for t, pid in zip(self.source, ["1356349", "1356371"])
        ]
        self.old[1].update(
            title="The Life of a Showgirl", artist="Taylor Swift feat. Sabrina Carpenter"
        )
        self.new = [
            dict(t, album="The Life of a Showgirl: The Encore", plex_id=str(200 + i))
            for i, t in enumerate(self.old)
        ]
        self.previous = ["10", "11"]
        self.unchanged = [
            dict(plex_id=pid, title="Other " + pid, artist="Another", album="Album")
            for pid in self.previous
        ]
        self.cfg = SimpleNamespace(
            repository=self.repo,
            config={"playlists": []},
            mapping={},
            match_metadata={},
            missing={},
            source_snapshots={},
            ignored_tracks={},
            read_only=False,
            save=Mock(),
        )
        self.plex = object.__new__(PlexAPI)
        self.plex.base_url = "http://plex"
        self.plex.music_library_key = "1"
        self.plex.machine_identifier = "machine"
        self.plex.headers = {"X-Plex-Token": "fixture"}
        self.plex.strict_errors = True
        self.plex.update_playlist_metadata = Mock(return_value=True)
        self.plex._fetch_library = Mock(side_effect=lambda: self.new + self.unchanged)
        self.plex.search_library = lambda _: inventory.snapshot(
            self.repo, "plex", inventory.identity(self.plex)
        )["rows"]
        inventory.publish(
            self.repo, "plex", inventory.identity(self.plex), self.old + self.unchanged, 0
        )
        self.sync = Syncer(self.cfg)
        self.sync.plex = self.plex
        self.sync._confirm_destination = Mock()
        self.contents = self.previous.copy()
        self.writes = []
        self.reject = set()
        self.plex.get_playlist_items = lambda _: [dict(plex_id=x) for x in self.contents]

        def write(_, ids, individual=False):
            self.writes.append(list(ids))
            self.contents = [
                pid
                for pid in ids
                if pid not in self.reject
                and pid in {r["plex_id"] for r in self.new + self.unchanged}
            ]
            return True

        self.plex._write_playlist_tracks = write
        self.get = self.enterContext(
            patch.object(network, "get", return_value=Mock(status_code=404))
        )
        self.enterContext(
            patch.object(
                SpotifyAPI,
                "get_playlist_tracks",
                side_effect=lambda *a, **k: (self.source, {"name": "Playlist", "complete": True}),
            )
        )

    def run_playlist(self, n=1, provenance="automatic"):
        pid = "37i9dQZF1DXcBWIGoYBM5" + str(n)
        self.key = "spotify:" + pid
        p = dict(
            source="spotify",
            source_id=pid,
            source_url="https://open.spotify.com/playlist/" + pid,
            plex_playlist_id=str(n),
            plex_playlist_name="Playlist",
            ready_to_sync=True,
            shared_id="",
        )
        self.cfg.config["playlists"].append(p)
        self.cfg.mapping[self.key] = {}
        for t, old in zip(self.source, self.old):
            search = t["title"] + "|" + t["artist"]
            self.cfg.mapping[self.key][search] = old["plex_id"]
            if provenance != "legacy":
                self.sync._set_match_provenance(
                    self.key, search, provenance, matched_track=old, plex_id=old["plex_id"]
                )
        return self.sync.sync_playlist(p)

    def missed_preflight(self):
        self.get.return_value = Mock(
            status_code=200,
            json=lambda: {
                "MediaContainer": {"Metadata": [{"ratingKey": t["plex_id"]} for t in self.old]}
            },
        )

    def test_detect_before_write_and_reuse_across_playlists(self):
        result = self.run_playlist()
        self.assertEqual(result["errors"], 0)
        self.assertEqual(self.writes, [["200", "201"]])
        self.assertEqual(list(self.cfg.mapping[self.key].values()), self.contents)
        self.assertEqual(self.repo.load("playlist_write_recovery"), {})
        self.contents = self.previous.copy()
        with patch("harmonia.sync_recovery.choose", side_effect=AssertionError("must reuse")):
            self.assertEqual(self.run_playlist(2)["errors"], 0)
        self.plex._fetch_library.assert_called_once()
        self.assertEqual(self.get.call_count, 1)
        self.assertIn("Reusing verified replacement", str(self.logs.call_args_list))

    def test_omitted_after_preflight_rematches_and_verifies(self):
        self.missed_preflight()
        self.assertEqual(self.run_playlist()["errors"], 0)
        self.assertEqual(self.writes, [["1356349", "1356371"], ["200", "201"]])
        self.assertIn("Missing: The Fate of Ophelia", str(self.logs.call_args_list))
        self.assertIn("Recovered and verified", str(self.logs.call_args_list))
        self.assertEqual(self.repo.load("playlist_write_recovery"), {})

    def test_failed_retry_restores_and_does_not_commit(self):
        self.missed_preflight()
        self.reject.add("201")
        self.assertEqual(self.run_playlist()["errors"], 1)
        self.assertEqual(self.contents, self.previous)
        self.assertEqual(len(self.writes), 3)
        self.assertEqual(list(self.cfg.mapping[self.key].values()), ["1356349", "1356371"])
        self.assertEqual(self.repo.load("playlist_write_recovery"), {})
        self.plex._fetch_library.assert_called_once()

    def test_failed_restore_keeps_snapshot(self):
        self.missed_preflight()
        self.reject.update(["201", "11"])
        self.assertEqual(self.run_playlist()["errors"], 1)
        snapshot = next(iter(self.repo.load("playlist_write_recovery").values()))
        self.assertEqual(snapshot["previous"], self.previous)

    def test_manual_is_protected(self):
        self.assertEqual(self.run_playlist(provenance="manual")["errors"], 1)
        self.assertFalse(self.writes)
        self.assertIn("Protected match", str(self.logs.call_args_list))

    def test_legacy_is_protected(self):
        self.assertEqual(self.run_playlist(provenance="legacy")["errors"], 1)
        self.assertFalse(self.writes)

        for key in self.cfg.mapping[self.key]:
            self.assertEqual(self.sync._get_match_provenance(self.key, key), "legacy")

    def test_failed_second_playlist_keeps_prior_mapping(self):
        self.assertEqual(self.run_playlist()["errors"], 0)
        self.contents = self.previous.copy()
        self.reject.add("201")
        self.assertEqual(self.run_playlist(2)["errors"], 1)
        self.assertEqual(list(self.cfg.mapping[self.key].values()), ["1356349", "1356371"])
        self.assertEqual(self.contents, self.previous)

    def test_ambiguous_replacement_blocks_entire_write(self):
        self.new.append(dict(self.new[0], plex_id="999"))
        self.assertEqual(self.run_playlist()["errors"], 1)
        self.assertFalse(self.writes)

    def test_guest_recording_is_not_interchangeable(self):
        self.new[1]["artist"] = "Taylor Swift feat. Another Singer"
        self.assertEqual(self.run_playlist()["errors"], 1)
        self.assertFalse(self.writes)

    def test_empty_inventory_retains_snapshot(self):
        self.plex._fetch_library.side_effect = lambda: []
        self.assertEqual(self.run_playlist()["errors"], 1)
        self.assertFalse(self.writes)
        self.assertEqual(self.plex.search_library(""), self.old + self.unchanged)

    def test_transient_omission_keeps_live_ids(self):
        self.missed_preflight()
        self.new = self.old.copy()
        original = self.plex._write_playlist_tracks

        def omit_once(playlist, ids, individual=False):
            ok = original(playlist, ids, individual)
            if len(self.writes) == 1:
                self.contents.pop()
            else:
                self.assertTrue(individual)
            return ok

        self.plex._write_playlist_tracks = omit_once
        self.assertEqual(self.run_playlist()["errors"], 0)
        self.assertEqual(self.writes, [["1356349", "1356371"]] * 2)
        self.assertEqual(self.contents, self.writes[0])

    def test_repeated_occurrence_preserves_order(self):
        self.source.append(self.source[0].copy())
        self.assertEqual(self.run_playlist()["errors"], 0)
        self.assertEqual(self.contents, ["200", "201", "200"])

    def test_recovery_state_separate_per_credential(self):
        from harmonia.sync_recovery import batch

        self.assertEqual(self.run_playlist()["errors"], 0)
        self.assertTrue(batch(self.sync, self.plex)["verified"])
        self.plex.headers["X-Plex-Token"] = "other"
        self.assertEqual(batch(self.sync, self.plex), {})

    def test_duration_conflict_blocks_write(self):
        self.new[0]["duration"] += 20000
        self.assertEqual(self.run_playlist()["errors"], 1)
        self.assertEqual(self.writes, [])

    def test_unchanged_skips_network(self):
        self.contents = ["1356349", "1356371"]
        self.assertEqual(self.run_playlist()["errors"], 0)
        self.get.assert_not_called()
        self.plex._fetch_library.assert_not_called()
        self.assertFalse(self.writes)
