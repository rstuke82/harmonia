"""Source change decisions must be exact, private, and safe across repeated observations."""

import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from fastapi import FastAPI, HTTPException
from harmonia import source_review as review, api
from harmonia.storage import Repository


class SourceReview(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.repo = Repository(Path(folder.name))
        self.key = "applemusic:pl.test"
        self.url = "https://music.apple.com/us/playlist/playlist/pl.test"
        self.playlist = {
            "source": "applemusic",
            "source_id": "pl.test",
            "source_url": self.url,
            "plex_playlist_id": "77",
            "last_synced": "2026-12-01",
        }
        self.before = [dict(title=str(i), artist="Artist", source_id=str(i)) for i in range(86)]
        self.cfg = SimpleNamespace(repository=self.repo, source_snapshots={self.key: self.before})
        app = FastAPI()
        for path, value in [("personal_repository", self.repo), ("actor", {"admin": True})]:
            with_patch = patch("harmonia.accounts." + path, return_value=value)
            with_patch.start()
            self.addCleanup(with_patch.stop)
        review.register(app)
        self.decide = next(
            r.endpoint
            for r in app.routes
            if r.path.startswith("/api/source-review") and "PUT" in r.methods
        )

    def observe(self, tracks, **kw):
        return review.observe(
            self.cfg, self.playlist, self.key, tracks, kw.pop("metadata", {}), self.url, **kw
        )

    def saved(self):
        return self.repo.load_one(review.NAMESPACE, self.key, {})

    def choose(self, decision):
        self.decide(self.key, review.Decision(revision=self.saved()["revision"], decision=decision))

    def test_kid_favorites_keep_suppresses_until_content_changes(self):
        tracks = self.before[:84]
        pause = self.observe(tracks)[2]
        self.assertTrue(pause["needs_review"])
        self.assertEqual(api._batch_result([{"result": pause}], 1)["needs_review"], 1)
        self.assertEqual([r["position"] for r in self.saved()["removed"]], [85, 86])
        self.assertEqual(self.saved()["last_verified"], "2026-12-01")
        self.choose("keep")
        self.assertTrue(self.observe(tracks)[2]["kept_existing"])
        old = self.saved()["revision"]
        self.assertTrue(self.observe(list(reversed(tracks)))[2]["needs_review"])
        self.assertTrue(self.saved()["moved"])
        with self.assertRaises(HTTPException):
            self.decide(self.key, review.Decision(revision=old, decision="accept"))
        self.assertEqual(self.saved()["decision"], "pending")

    def test_preserve_missing_occurrences_does_not_duplicate_returned_tracks(self):
        self.before.append(self.before[0])
        tracks = self.before[:-1]
        self.observe(tracks)
        self.choose("preserve")
        restored, _, pause = self.observe(tracks)
        self.assertIsNone(pause)
        self.assertEqual(len(restored), 87)
        self.assertEqual(restored[-1]["title"], "0")
        review.clear(self.repo, self.key, self.saved()["revision"])
        self.assertEqual(len(self.observe(tracks)[0]), 87)
        self.assertEqual(len(self.observe(self.before)[0]), 87)

    def test_replacement_and_exact_acceptance(self):
        tracks = [*self.before[1:], dict(title="New", artist="Other")]
        self.observe(tracks, metadata={"complete": True}, replaced=True)
        self.assertEqual(self.saved()["added"][0]["title"], "New")
        self.assertFalse(self.saved()["moved"])
        self.choose("accept")
        self.assertIsNone(self.observe(tracks, replaced=True)[2])
        self.assertTrue(self.observe(tracks[:-1], replaced=True)[2]["needs_review"])

    def test_retry_recovery_empty_and_known_partial_are_protected(self):
        self.observe(self.before[:3], dry_run=True)
        self.assertFalse(self.saved())
        for tracks in ([], self.before[:84]):
            self.observe(tracks, metadata={"expected_track_count": 86})
            self.assertTrue(self.saved()["blocked"])
            with self.assertRaises(HTTPException):
                self.choose("accept")
        self.assertIsNone(self.observe(self.before)[2])
        self.assertFalse(self.saved())
