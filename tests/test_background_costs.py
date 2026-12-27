"""Bounded idle work, metadata misses, and byte-cache isolation."""

import tempfile
import threading
import json
from contextlib import contextmanager
import time
import unittest
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from fastapi import HTTPException
from harmonia import discover, fanart, jobs, lidarr_downloads, plex_images, metadata_http
from harmonia.image_download import ImageBytes
from harmonia.lidarr_requests import save, server_id
from harmonia.storage import Repository


class BackgroundCosts(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.repo = Repository(Path(tmp.name))
        self.cfg = dict(enabled=True, url="http://lidarr", api_key="test")
        self.record = dict(
            server=server_id(self.cfg),
            lidarr_id=1,
            download_status="Imported into Lidarr",
            status="search_pending",
        )
        self.repo.put("lidarr_requests", "album", self.record)
        self.store = jobs.Store(self.repo)

    def completed_poll(self, age):
        jid = self.store.enqueue("request_status", {})
        self.store.update(
            jid,
            status="completed",
            finished_at=datetime.fromtimestamp(time.time() - age, timezone.utc).isoformat(),
        )

    def test_admin_poll_gap_measures_previous_finish_to_next_start(self):
        from harmonia.settings_routes import recent_request_checks

        with patch("harmonia.accounts.actor", return_value={"admin": False}):
            self.assertIsNone(recent_request_checks())
        with (
            patch("harmonia.accounts.actor", return_value={"admin": True}),
            patch("harmonia.accounts.root_repository", return_value=self.repo),
        ):
            self.assertIsNone(recent_request_checks())
            for start, finish in [("10:00:00", "10:00:07"), ("10:15:07", "10:15:10")]:
                job = self.store.enqueue("request_status", {})
                self.store.update(
                    job,
                    status="completed",
                    started_at="2026-12-27T" + start,
                    finished_at="2026-12-27T" + finish,
                )
            self.assertEqual(recent_request_checks()["gap_seconds"], 900)

    def test_idle_history_uses_fifteen_minutes_not_thirty_seconds(self):
        self.completed_poll(40)
        self.assertFalse(lidarr_downloads.status_poll_due(self.repo, self.cfg))
        with patch("harmonia.lidarr_downloads.time.time", return_value=time.time() + 901):
            self.assertTrue(lidarr_downloads.status_poll_due(self.repo, self.cfg))

    def test_active_work_events_and_existing_jobs(self):
        self.completed_poll(40)
        self.repo.put("lidarr_requests", "album", {**self.record, "download_status": "Downloading"})
        self.assertTrue(lidarr_downloads.status_poll_due(self.repo, self.cfg))
        self.repo.put(
            "lidarr_requests", "album", {**self.record, "webhook_checked_at": time.time()}
        )
        self.assertTrue(lidarr_downloads.status_poll_due(self.repo, self.cfg))
        self.store.enqueue("request_status", {})
        self.assertFalse(lidarr_downloads.status_poll_due(self.repo, self.cfg))

    def test_other_servers_and_empty_history_do_not_poll(self):
        self.repo.put("lidarr_requests", "album", {**self.record, "server": "another server"})
        self.assertFalse(lidarr_downloads.status_poll_due(self.repo, self.cfg))

    def test_old_waiting_requests_without_queue_entries_reconcile_at_idle_rate(self):
        self.completed_poll(40)
        old = time.time() - 86400
        for i in range(35):
            self.repo.put("lidarr_requests", str(i), self.record)
        for key, status in (
            ("waiting", "Waiting for download"),
            ("inventory", "Waiting for Lidarr inventory"),
            ("failed", "Download failed"),
        ):
            self.repo.put(
                "lidarr_requests",
                key,
                {
                    **self.record,
                    "status": "search_completed",
                    "download_status": status,
                    "updated_at": old,
                    "downloads": [],
                },
            )
        self.assertFalse(lidarr_downloads.status_poll_due(self.repo, self.cfg))
        with patch("harmonia.lidarr_downloads.time.time", return_value=time.time() + 901):
            self.assertTrue(lidarr_downloads.status_poll_due(self.repo, self.cfg))

    def test_recent_pending_replacement_and_grab_poll_fast_but_grace_expires(self):
        self.completed_poll(40)
        timestamp = time.time()
        for status in ("Waiting for download", "Waiting for Lidarr inventory", "Download grabbed"):
            with self.subTest(status=status):
                self.repo.put(
                    "lidarr_requests",
                    "album",
                    {
                        **self.record,
                        "status": "search_completed",
                        "download_status": status,
                        "updated_at": timestamp - 60,
                    },
                )
                self.assertTrue(lidarr_downloads.status_poll_due(self.repo, self.cfg))
                with patch("harmonia.lidarr_downloads.time.time", return_value=timestamp + 181):
                    self.assertFalse(lidarr_downloads.status_poll_due(self.repo, self.cfg))

    def test_real_work_remains_fast_even_when_old(self):
        self.completed_poll(40)
        for changes in (
            {"downloads": [{"status": "Queued"}]},
            {"finalize_status": "awaiting_plex"},
            {"status": "search_pending", "search_command_id": 123},
            {"download_status": "Importing"},
        ):
            with self.subTest(changes=changes):
                self.repo.put(
                    "lidarr_requests",
                    "album",
                    {
                        **self.record,
                        "status": "search_completed",
                        "download_status": "Waiting for download",
                        "updated_at": time.time() - 86400,
                        **changes,
                    },
                )
                self.assertTrue(lidarr_downloads.status_poll_due(self.repo, self.cfg))

    def test_poll_only_writes_coalesce_but_changes_and_forced_checks_persist(self):
        self.repo.put(
            "lidarr_requests",
            "album",
            {
                **self.record,
                "download_checked_at": 100,
                "updated_at": 90,
                "webhook_checked_at": 80,
            },
        )
        with self.repo.connect() as db:
            db.execute("CREATE TABLE poll_writes (n INTEGER)")
            db.execute(
                "CREATE TRIGGER count_poll_writes AFTER UPDATE ON state "
                "WHEN NEW.namespace='lidarr_requests' BEGIN INSERT INTO poll_writes VALUES(1); END"
            )

        def writes():
            with self.repo.connect() as db:
                return db.execute("SELECT count(*) FROM poll_writes").fetchone()[0]

        self.assertTrue(
            save(
                self.repo,
                "album",
                _coalesce_poll_check=True,
                _expected_webhook_at=80,
                download_checked_at=130,
            )
        )
        self.assertEqual(writes(), 0)
        self.assertFalse(
            save(
                self.repo,
                "album",
                _coalesce_poll_check=True,
                _expected_webhook_at=79,
                download_checked_at=130,
            )
        )
        self.assertEqual(writes(), 0)
        self.assertTrue(
            save(self.repo, "album", _coalesce_poll_check=True, download_checked_at=1000)
        )
        self.assertEqual(writes(), 1)
        self.assertEqual(self.repo.load_one("lidarr_requests", "album")["updated_at"], 90)
        self.assertTrue(save(self.repo, "album", download_checked_at=1030))
        self.assertEqual(writes(), 2)
        self.assertTrue(
            save(
                self.repo,
                "album",
                _coalesce_poll_check=True,
                download_checked_at=1060,
                download_error="Changed",
            )
        )
        self.assertEqual(writes(), 3)
        self.assertEqual(
            self.repo.load_one("lidarr_requests", "album")["download_checked_at"], 1060
        )

    def test_expected_lastfm_artist_miss_is_cached_but_user_and_auth_errors_remain(self):
        self.repo.put("lastfm", "settings", {"api_key": "key", "enabled": True})
        response = Mock(status_code=200)
        response.json.return_value = {"error": 6}
        with (
            patch.object(discover, "root_repository", return_value=self.repo),
            patch.object(discover.network, "get", return_value=response) as get,
        ):
            self.assertEqual(discover.lastfm("artist.getInfo", artist="Missing"), {})
            self.assertEqual(discover.lastfm("artist.getInfo", artist="Missing"), {})
            self.assertEqual(get.call_count, 1)
            with self.assertRaises(HTTPException):
                discover.lastfm("user.getInfo", user="Missing")
            response.json.return_value = {"error": 10}
            with self.assertRaises(HTTPException):
                discover.lastfm("artist.getInfo", artist="Other")
        self.assertFalse(
            any(
                r["level"] == "ERROR" and "artist.getInfo: service error 6" in r["message"]
                for r in self.repo.logs()
            )
        )

    def test_artwork_hit_has_no_plex_connection_and_credentials_are_isolated(self):
        config = SimpleNamespace(
            repository=self.repo,
            config={"plex": {"url": "http://plex", "token": "one", "music_library_key": "1"}},
        )
        client = SimpleNamespace(base_url="http://plex", headers={"X-Plex-Token": "one"})
        with (
            patch("harmonia.api._health_plex", return_value=client) as connect,
            patch(
                "harmonia.image_download.download",
                return_value=ImageBytes(b"cover", {"Content-Type": "image/jpeg"}),
            ) as download,
        ):
            self.assertEqual(
                plex_images.serve(config, "/library/metadata/1/thumb/a").body, b"cover"
            )
            self.assertEqual(
                plex_images.serve(config, "/library/metadata/1/thumb/a").body, b"cover"
            )
            self.assertEqual(connect.call_count, 1)
            config.config["plex"]["token"] = "two"
            plex_images.serve(config, "/library/metadata/1/thumb/a")
            self.assertEqual(download.call_count, 2)
            plex_images.serve(config, "/library/metadata/2/thumb/b")
            plex_images.invalidate(self.repo, "/library/metadata/1/thumb")
            plex_images.serve(config, "/library/metadata/2/thumb/b")
            self.assertEqual(download.call_count, 3, "Unrelated cached cover survives selection")

    def test_fanart_not_found_is_quiet_and_reused(self):
        self.repo.put("fanart", "settings", {"api_key": "test"})
        response = Mock(status_code=404)
        with patch.object(fanart.network, "get", return_value=response) as get:
            self.assertEqual(
                fanart.lookup(self.repo, "artist", "11111111-1111-1111-1111-111111111111"), {}
            )
            self.assertEqual(
                fanart.lookup(self.repo, "artist", "11111111-1111-1111-1111-111111111111"), {}
            )
            self.assertEqual(get.call_count, 1)
            self.assertEqual(get.call_args.kwargs["_quiet_statuses"], (404,))

    def test_simultaneous_cover_requests_share_connection_without_blocking_other_images(self):
        config = SimpleNamespace(
            repository=self.repo,
            config={"plex": {"url": "http://plex", "token": "one", "music_library_key": "1"}},
        )
        client = SimpleNamespace(base_url="http://plex", headers={})
        entered, release = threading.Event(), threading.Event()
        errors = []

        def download(url, **kwargs):
            if "/1/thumb" in url:
                entered.set()
                release.wait(3)
            return ImageBytes(b"cover", {"Content-Type": "image/jpeg"})

        def fetch():
            try:
                plex_images.serve(config, "/library/metadata/1/thumb/a")
            except Exception as error:
                errors.append(error)

        with (
            patch("harmonia.api._health_plex", return_value=client) as connect,
            patch("harmonia.image_download.download", side_effect=download),
        ):
            one = threading.Thread(target=fetch)
            two = threading.Thread(target=fetch)
            one.start()
            self.assertTrue(entered.wait(1))
            two.start()
            try:
                self.assertEqual(
                    plex_images.serve(config, "/library/metadata/2/thumb/a").body, b"cover"
                )
            finally:
                release.set()
                one.join(3)
                two.join(3)
            self.assertFalse(one.is_alive() or two.is_alive())
            self.assertEqual(errors, [])
            self.assertEqual(connect.call_count, 2)

    def test_json_preparation_and_read_decode_do_not_hold_database_connections(self):
        original = self.repo.connect
        held = [False]

        @contextmanager
        def connection():
            with original() as db:
                held[0] = True
                try:
                    yield db
                finally:
                    held[0] = False

        dumps, loads = json.dumps, json.loads

        def encode(*args, **kwargs):
            self.assertFalse(held[0])
            return dumps(*args, **kwargs)

        def decode(*args, **kwargs):
            self.assertFalse(held[0])
            return loads(*args, **kwargs)

        with (
            patch.object(self.repo, "connect", connection),
            patch("harmonia.storage.json.dumps", side_effect=encode),
        ):
            self.repo.put("sample", "one", {"large": "value"})
            self.repo.save({"sample": {"two": {"large": "another"}}})
        with (
            patch.object(self.repo, "connect", connection),
            patch("harmonia.storage.json.loads", side_effect=decode),
        ):
            self.assertEqual(len(self.repo.load("sample")), 2)

    def test_unchanged_large_state_is_not_read_or_encoded_during_small_save(self):
        large = {"rows": ["kept"] * 1000}
        self.repo.save({"sample": {"large": large, "small": "before"}})
        baseline = {"sample": self.repo.load("sample")}
        values = {"sample": {**baseline["sample"], "small": "after"}}
        dumps, loads = json.dumps, json.loads

        def encode(value, *args, **kwargs):
            self.assertNotEqual(value, large)
            return dumps(value, *args, **kwargs)

        def decode(value, *args, **kwargs):
            result = loads(value, *args, **kwargs)
            self.assertNotEqual(result, large)
            return result

        with (
            patch("harmonia.storage.json.dumps", side_effect=encode),
            patch("harmonia.storage.json.loads", side_effect=decode),
        ):
            self.repo.save(values, baseline=baseline)
        self.assertEqual(self.repo.load("sample"), {"large": large, "small": "after"})

    def test_optional_lastfm_miss_preserves_saved_artist_metadata(self):
        self.check_lastfm_metadata(True)

    def test_disabled_lastfm_metadata_uses_no_network_and_preserves_saved_data(self):
        self.check_lastfm_metadata(False)

    def check_lastfm_metadata(self, enabled):
        self.repo.put("lastfm", "settings", {"api_key": "key", "enabled": enabled})
        from harmonia import file_tools

        artist_id = "11111111-1111-1111-1111-111111111111"
        self.repo.put(
            "library_lastfm_artist_metadata",
            artist_id,
            {"description": "Keep this", "popular_tracks": [{"name": "Saved song"}]},
        )
        config = SimpleNamespace(repository=self.repo)
        inventory = {"artists": [{"id": 1, "name": "Artist", "mbid": artist_id}], "rows": []}
        with (
            patch("harmonia.api._config", return_value=config),
            patch("harmonia.inventory.current", return_value=({}, inventory)),
            patch("harmonia.accounts.root_repository", return_value=self.repo),
            patch("harmonia.local_library.mb_get", return_value={}),
            patch("harmonia.local_library.put") as put,
            patch("harmonia.file_tools.settings", return_value={"itunes_enrichment": False}),
            patch("harmonia.metadata_sources.settings", return_value={}),
            patch(
                "harmonia.metadata_sources.order",
                side_effect=lambda prefs, field: ["lastfm"]
                if field == "artist_description"
                else [],
            ),
            patch("harmonia.discover.lastfm", return_value={}) as lookup,
        ):
            result = file_tools.refresh_metadata({"artist_id": "1"})
        self.assertEqual(result["failed_providers"], [])
        self.assertEqual(lookup.call_count, int(enabled))
        self.assertFalse(
            any(c.args[0] == "library_lastfm_artist_metadata" for c in put.call_args_list)
        )
        self.assertEqual(
            self.repo.load_one("library_lastfm_artist_metadata", artist_id)["description"],
            "Keep this",
        )


class MetadataRetries(unittest.TestCase):
    def test_transient_get_retries_once_and_not_found_does_not_retry(self):
        unavailable = Mock(status_code=503)
        success = Mock(status_code=200)
        with (
            patch.object(metadata_http.network, "get", side_effect=[unavailable, success]) as get,
            patch.object(metadata_http.time, "sleep"),
        ):
            self.assertIs(metadata_http.get("https://example.org", timeout=(5, 15)), success)
            self.assertEqual(get.call_count, 2)
        with (
            patch.object(
                metadata_http.network, "get", side_effect=metadata_http.network.Timeout
            ) as get,
            patch.object(metadata_http.time, "sleep"),
        ):
            with self.assertRaises(metadata_http.network.Timeout):
                metadata_http.get("https://example.org")
            self.assertEqual(get.call_count, 2)
        for status in (404, 401, 429):
            with patch.object(
                metadata_http.network, "get", return_value=Mock(status_code=status)
            ) as get:
                metadata_http.get("https://example.org")
                self.assertEqual(get.call_count, 1)
