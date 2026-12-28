"""Last.fm API opt-in applies to foreground and background reads."""

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from datetime import datetime, timezone

from fastapi import HTTPException
from harmonia import accounts, api, discover, jobs, tasks
from harmonia.storage import Repository


class LastfmDisabledTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.repo = Repository(Path(tmp.name))
        self.repo.put("lastfm", "settings", {"api_key": "old-key", "history_days": 90})
        for module in (accounts, discover):
            patcher = patch.object(module, "root_repository", return_value=self.repo)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.app = api.app

    def route(self, path, method="GET"):
        return next(
            r.endpoint
            for r in self.app.routes
            if getattr(r, "path", "") == path and method in getattr(r, "methods", ())
        )

    def test_legacy_credentials_are_disabled_and_preserved_on_toggle(self):
        get = self.route("/api/settings/lastfm")
        save = self.route("/api/settings/lastfm", "PUT")
        model = save.__annotations__["body"]
        before = get()
        self.assertFalse(before["enabled"])
        self.assertTrue(before["configured"])
        self.assertNotIn("api_key", before)
        saved = save(model(**(before | {"enabled": True})))
        self.assertTrue(saved["enabled"])
        self.assertEqual(saved["history_days"], 90)
        self.assertTrue(discover.lastfm_enabled())
        self.assertTrue(save(model(history_days=90))["enabled"])
        saved = save(model(**(saved | {"enabled": False})))
        self.assertFalse(saved["enabled"])
        self.assertEqual(self.repo.load_one("lastfm", "settings")["api_key"], "old-key")
        self.assertFalse(discover.lastfm_enabled())

    def test_disabled_live_lookup_and_queued_refresh_make_no_calls(self):
        with patch.object(discover, "metadata_get") as live:
            with self.assertRaises(discover.LastfmDisabled):
                discover.lastfm("artist.getInfo", artist="Example", refresh=True)
            self.assertIn("skipped", discover.refresh_lastfm()["summary"])
            live.assert_not_called()

    def test_disable_while_waiting_for_lookup_prevents_http(self):
        with (
            patch.object(
                discover,
                "lastfm_settings",
                side_effect=[{"enabled": True, "api_key": "key"}, {"enabled": False}],
            ),
            patch.object(discover, "metadata_get") as live,
        ):
            with self.assertRaises(discover.LastfmDisabled):
                discover.lastfm("artist.getInfo", artist="Example", refresh=True)
            live.assert_not_called()

    def test_disabled_schedule_does_not_dispatch_or_enqueue_and_keeps_cron(self):
        store = jobs.Store(self.repo)
        tasks.setup(store)
        schedule = next(s for s in store.schedules() if s["action"] == "lastfm_refresh")
        past = "2020-01-01T00:00:00+00:00"
        with self.repo.connect() as db:
            db.execute("UPDATE schedules SET next_run=? WHERE id=?", (past, schedule["id"]))
            db.execute(
                "UPDATE schedules SET next_run=? WHERE id!=?",
                ("2099-01-01T00:00:00+00:00", schedule["id"]),
            )
        with patch.object(accounts, "scheduled_members") as members:
            store.due(datetime.now(timezone.utc).isoformat())
            members.assert_not_called()
        self.assertFalse(any(row["action"] == "lastfm_refresh" for row in store.list()))
        after = next(s for s in store.schedules() if s["id"] == schedule["id"])
        self.assertTrue(after["enabled"])
        self.assertEqual(after["cron"], schedule["cron"])
        self.assertGreater(after["next_run"], past)
        with patch.object(api, "job_store", return_value=store):
            with self.assertRaises(HTTPException) as error:
                api.run_schedule(schedule["id"])
            self.assertEqual(error.exception.status_code, 409)
        with patch(
            "harmonia.user_preferences.preferences", return_value={"lastfm_username": "listener"}
        ):
            self.assertEqual(tasks.startup_check(store, "lastfm_refresh"), (False, None))
        with patch("harmonia.api._config") as cfg:
            cfg.return_value.config = {"playlists": []}
            row = next(t for t in tasks.rows(store) if t["action"] == "lastfm_refresh")
        self.assertFalse(row["configured"])
        self.assertIsNone(row["next_run"])
        self.assertGreater(row["hours"], 0)

    def test_saved_discovery_and_album_detail_remain_accessible_without_http(self):
        row = {
            "artist": "Example",
            "album": "Saved album",
            "tracks": [],
            "official": True,
            "primary_type": "Album",
        }
        self.repo.put("lastfm_recommendations", "listener", {"rows": [row], "updated_at": 1})
        key = discover._lastfm_cache_key("album.search", {"album": "Saved", "limit": 30})
        self.repo.put(
            "lastfm_cache",
            key,
            {
                "expires": 0,
                "data": {
                    "results": {
                        "albummatches": {"album": [{"artist": "Example", "name": "Saved album"}]}
                    }
                },
            },
        )
        read = self.route("/api/discover").__wrapped__
        with (
            patch.object(discover, "availability", side_effect=lambda rows: rows),
            patch.object(discover, "metadata_get") as live,
            patch(
                "harmonia.user_preferences.preferences",
                return_value={"lastfm_username": "listener"},
            ),
        ):
            data = read(q="", username="", artist="", album="", trending=False)
            self.assertTrue(data["lastfm_disabled"])
            self.assertEqual(data["rows"], [row])
            self.assertEqual(
                read(q="Saved", username="", artist="", album="", trending=False)["rows"][0][
                    "album"
                ],
                "Saved album",
            )
            self.assertEqual(
                read(q="", username="", artist="Example", album="Known", trending=False)["rows"][0][
                    "album"
                ],
                "Known",
            )
            self.assertEqual(
                read(q="Uncached", username="", artist="", album="", trending=False)["rows"], []
            )
            live.assert_not_called()
