import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch
from datetime import datetime, timezone
from harmonia import (
    album_status,
    backups,
    database_maintenance,
    inventory,
    jobs,
    lidarr_downloads,
    missing_recheck,
)
from harmonia.storage import Repository
from harmonia.lidarr_requests import server_id


class Performance(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.repo = Repository(Path(tmp.name))
        self.store = jobs.Store(self.repo)
        self.cfg = {"url": "http://lidarr", "api_key": "example", "enabled": True}
        self.server = server_id(self.cfg)

    def test_retention(self):
        old = "2020-01-01T00:00:00+00:00"
        job = self.store.enqueue("request_status", {})
        self.store.update(job, status="completed", finished_at=old)
        active = self.store.enqueue("request_status", {})
        with self.repo.connect() as db:
            db.execute("UPDATE job_events SET created_at=?", (old,))
        self.assertEqual(database_maintenance.prune_details(self.repo, 14), 1)
        self.assertEqual(self.store.get(job)["status"], "completed")
        with self.repo.connect() as db:
            self.assertEqual(db.execute("SELECT job_id FROM job_events").fetchone()[0], active)
        self.assertTrue(database_maintenance.status(self.repo, True)["free_bytes"])

    def test_space(self):
        with (
            patch("harmonia.backups.shutil.disk_usage", return_value=SimpleNamespace(free=1)),
            self.assertRaisesRegex(ValueError, "space"),
        ):
            backups.create(self.repo)
        self.assertEqual(list(backups.directory(self.repo).iterdir()), [])

    def test_incremental(self):
        client = Mock()
        client.call.side_effect = [
            [{"id": 1, "albumId": 2, "trackFileId": 3}],
            [{"id": 3, "path": "file"}],
            [{"trackFileId": 3, "existingPath": "file", "newPath": "renamed"}],
        ]
        args = client, [{"id": 1}], [{"id": 2}], [{"id": 2, "artist_id": 1}], {"format": "A"}
        tracks, preview, checks = inventory.artist_details(*args, {})
        old = dict(tracks=tracks, rename_preview=preview, artist_checks=checks, naming=args[-1])
        client.reset_mock()
        saved, again, _ = inventory.artist_details(*args, old)
        self.assertEqual(tracks, saved)
        self.assertEqual(preview["rows"], again["rows"])
        client.call.assert_not_called()
        args[3][0]["statistics"] = {"trackFileCount": 2}
        client.call.side_effect = [[], []]
        inventory.artist_details(*args, old)
        self.assertEqual(client.call.call_count, 2)

    def test_write_through(self):
        self.repo.put(
            "inventory", "lidarr", dict(identity=self.server, checked_at=time.time(), rows=[])
        )
        with patch("harmonia.lidarr.Client.call") as call:
            self.assertIsNone(album_status.find(self.repo, self.cfg, "a"))
            album_status.remember(self.repo, self.cfg, "a", {"monitored": True})
            self.assertTrue(album_status.find(self.repo, self.cfg, "a")["monitored"])
            self.repo.put(
                "inventory", "lidarr", dict(identity=self.server, checked_at=time.time(), rows=[])
            )
            self.assertIsNone(album_status.find(self.repo, self.cfg, "a"))
            call.assert_not_called()

    def test_recheck_on_revision(self):
        self.repo.put("inventory", "plex", {"identity": "plex", "rows": []})
        with patch.object(missing_recheck, "queue_scan") as queue:
            for revision in ["one", "one", "two"]:
                missing_recheck.lidarr_changed(self.repo, revision)
            self.assertEqual(queue.call_count, 2)

    def test_poll_backoff(self):
        for age in [130, 90, 45]:
            job = self.store.enqueue("request_status", {})
            self.store.update(
                job,
                status="completed",
                finished_at=datetime.fromtimestamp(time.time() - age, timezone.utc).isoformat(),
            )
        record = dict(server=self.server, lidarr_id=1, downloads=[{}], updated_at=time.time() - 600)
        self.repo.put("lidarr_requests", "a", record)
        self.assertFalse(lidarr_downloads.status_poll_due(self.repo, self.cfg))
        self.repo.put("lidarr_requests", "a", {**record, "webhook_checked_at": time.time()})
        self.assertTrue(lidarr_downloads.status_poll_due(self.repo, self.cfg))
