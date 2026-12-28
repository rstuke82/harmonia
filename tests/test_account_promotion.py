"""Focused beta checks; external media services are never mutated."""

from harmonia.config import Config
import asyncio
import json
from unittest.mock import patch
from test_account_isolation import MultiUser
from harmonia import accounts
from harmonia.lidarr import state_put


class Beta3(MultiUser):
    def call(self, path, method="GET", user=None, body=None):
        status, raw = asyncio.run(self.http(path, method=method, user=user or self.a, body=body))
        return status, json.loads(raw)

    def test_promotion_keeps_personal_library(self):
        with accounts.as_user(self.a):
            c = Config()
            c.config["playlists"] = [{"source": "spotify", "source_id": "mine"}]
            c.save()
            original = accounts.personal_repository().directory
        status, data = self.call(
            "/api/users/11",
            "PUT",
            self.admin,
            {"admin": True, "disabled": False, "can_request": True},
        )
        self.assertEqual(status, 200, data)
        with accounts.as_user(accounts.users()["11"]):
            self.assertEqual(accounts.personal_repository().directory, original)
            self.assertEqual(Config().config["plex"]["token"], "ALICE_SECRET")
            self.assertEqual(Config().config["playlists"][0]["source_id"], "mine")
        self.assertIn("11", [u["id"] for u, _ in accounts.member_stores()])
        status, _ = self.call(
            "/api/users/1",
            "PUT",
            self.admin,
            {"admin": False, "disabled": False, "can_request": True},
        )
        self.assertEqual(status, 409)

    def test_bulk_schedule_updates_only_selected(self):
        with accounts.as_user(self.a):
            c = Config()
            c.config["playlists"] = [{"source": "spotify", "source_id": v} for v in ("one", "two")]
            c.save()
        status, data = self.call(
            "/api/playlists/sync-mode",
            "PUT",
            body={"playlist_keys": ["spotify:one"], "mode": "disabled"},
        )
        self.assertEqual(status, 200, data)
        with accounts.as_user(self.a):
            modes = accounts.personal_repository().load("playlist_schedules")
            self.assertEqual(modes["spotify:one"]["mode"], "disabled")
            self.assertNotIn("spotify:two", modes)
        status, _ = self.call(
            "/api/playlists/sync-mode",
            "PUT",
            self.b,
            {"playlist_keys": ["spotify:one"], "mode": "inherit"},
        )
        self.assertEqual(status, 404)

    def test_admin_schedule_listing_excludes_inherited_and_unregistered(self):
        with accounts.as_user(self.admin):
            c = Config()
            c.config["playlists"] = [
                {"source": "spotify", "source_id": key} for key in ("one", "two")
            ]
            c.save()
            for key in ("one", "removed"):
                c.repository.put("playlist_schedules", "spotify:" + key, {"mode": "disabled"})
        status, rows = self.call("/api/playlist-schedules", user=self.admin)
        self.assertEqual(status, 200)
        self.assertEqual([(r["key"], r["mode"]) for r in rows], [("spotify:one", "disabled")])
        self.assertEqual(self.call("/api/playlist-schedules", user=self.b)[0], 403)

    def test_shared_listing_and_preview_permissions(self):
        scoped = patch("harmonia.shared_playlists.root_repository", return_value=self.repo)
        scoped.start()
        self.addCleanup(scoped.stop)
        source = {
            "url": "https://music.apple.com/us/playlist/test/pl.test",
            "name": "Rock Workout on Apple Music",
            "custom_name": False,
        }
        state_put(self.repo, "shared_playlists", "example", source)
        status, rows = self.call("/api/shared-playlists")
        self.assertEqual(status, 200)
        self.assertEqual(rows[0]["name"], "Rock Workout")
        self.assertFalse(rows[0]["subscribed"])
        with accounts.as_user(self.a):
            c = Config()
            c.config["playlists"] = [
                {"source": "applemusic", "source_id": "pl.test", "custom_name": "Personal copy"}
            ]
            c.save()
        _, rows = self.call("/api/shared-playlists")
        self.assertTrue(rows[0]["subscribed"])
        self.assertEqual(rows[0]["personal_name"], "Personal copy")
        _, rows = self.call("/api/shared-playlists", user=self.b)
        self.assertFalse(rows[0]["subscribed"])
        self.assertIsNone(rows[0]["personal_name"])
        status, _ = self.call("/api/shared-playlists", "POST", body=source)
        self.assertEqual(status, 403)

    def test_shared_rename_reset_and_future_subscriptions_only(self):
        with patch("harmonia.shared_playlists.root_repository", return_value=self.repo):
            source = {
                "url": "https://music.apple.com/us/playlist/test/pl.test",
                "name": "Original on Apple Music",
                "custom_name": False,
            }
            state_put(self.repo, "shared_playlists", "example", source)
            state_put(
                self.repo,
                "shared_preview",
                "example",
                {"name": "Old preview", "expires": 9999999999, "tracks": []},
            )
            with accounts.as_user(self.a):
                c = Config()
                c.config["playlists"] = [
                    {
                        "source": "applemusic",
                        "source_id": "pl.test",
                        "plex_playlist_name": "Keep mine",
                    }
                ]
                c.save()
            path = "/api/shared-playlists/example"
            self.assertEqual(self.call(path + "/name", "PUT", self.b, {"name": "No"})[0], 403)
            self.assertEqual(self.call(path + "/name", "PUT", self.admin, {"name": " "})[0], 422)
            status, renamed = self.call(path + "/name", "PUT", self.admin, {"name": " New name "})
            self.assertEqual(status, 200, renamed)
            self.assertEqual(renamed["name"], "New name")
            self.assertEqual(
                self.call("/api/shared-playlists", user=self.b)[1][0]["name"], "New name"
            )
            with patch("harmonia.discover.availability", return_value=[]):
                self.assertEqual(self.call(path + "/preview", user=self.b)[1]["name"], "New name")
            with patch("harmonia.api.queue_job", return_value={"id": "q"}) as queue:
                self.assertEqual(self.call(path + "/subscribe", "POST", self.b)[0], 202)
                self.assertEqual(queue.call_args.args[0].payload["name"], "New name")
            reset = self.call(path + "/name", "PUT", self.admin, {"name": None})[1]
            self.assertEqual(reset["name"], "Original")
            self.assertFalse(reset["custom_name"])
            with accounts.as_user(self.a):
                self.assertEqual(Config().config["playlists"][0]["plex_playlist_name"], "Keep mine")
            self.assertEqual(
                self.repo.load_one("shared_playlists", "example")["url"], source["url"]
            )

    def test_edit_shared_url_validation_and_legacy_subscription(self):
        from harmonia.shared_playlists import resolve

        old = "https://music.apple.com/us/playlist/test/pl.original"
        new = "https://open.spotify.com/playlist/" + "a" * 22
        source = {"url": old, "name": "Shared", "custom_name": True}
        path = "/api/shared-playlists/example/name"
        with patch("harmonia.shared_playlists.root_repository", return_value=self.repo):
            state_put(self.repo, "shared_playlists", "example", source)
            self.assertEqual(self.call(path, "PUT", self.a, {"name": "No", "url": new})[0], 403)
            self.assertEqual(
                self.call(path, "PUT", self.admin, {"name": "No", "url": "https://example.org"})[0],
                422,
            )
            with patch("harmonia.api.SpotifyAPI.get_playlist_tracks", return_value=([], {})):
                self.assertEqual(
                    self.call(path, "PUT", self.admin, {"name": "No", "url": new})[0], 422
                )
            self.assertEqual(self.repo.load_one("shared_playlists", "example"), source)
            with patch(
                "harmonia.api.SpotifyAPI.get_playlist_tracks",
                return_value=([{"title": "New", "artist": "Artist"}], {"name": "Provider name"}),
            ):
                status, data = self.call(path, "PUT", self.admin, {"name": "Updated", "url": new})
                self.assertEqual(status, 200, data)
            self.assertEqual(data["id"], "example")
            playlist = {"source": "applemusic", "source_id": "pl.original", "source_url": old}
            self.assertEqual(resolve(playlist)[0], new)
            self.assertEqual(resolve({**playlist, "shared_id": ""})[0], old)
            with accounts.as_user(self.a):
                c = Config()
                c.config["playlists"] = [playlist]
                c.save()
            self.assertTrue(self.call("/api/shared-playlists", user=self.a)[1][0]["subscribed"])
            self.assertFalse(self.call("/api/shared-playlists", user=self.b)[1][0]["subscribed"])
            self.assertEqual(
                self.call(path, "PUT", self.admin, {"name": None})[1]["name"], "Provider name"
            )

    def test_playlist_review_account_boundary_and_stale_decisions(self):
        path = "/api/source-review/spotify:one"
        with accounts.as_user(self.a):
            repo = accounts.personal_repository()
            repo.put(
                "playlist_reviews",
                "spotify:one",
                {"revision": "abc", "decision": "pending", "blocked": False},
            )
        self.assertEqual(self.call(path, user=self.b)[1], {})
        body = {"revision": "abc", "decision": "keep"}
        self.assertEqual(self.call(path, "PUT", self.b, body)[0], 409)
        self.assertEqual(self.call(path, "PUT", self.a, {**body, "revision": "wrong"})[0], 409)
        self.assertEqual(self.call(path, "PUT", self.a, body)[0], 200)
        self.assertEqual(self.call(path, user=self.a)[1]["decision"], "keep")

    def test_names(self):
        from harmonia.source_names import clean

        self.assertEqual(clean("â\x80\x9990s Workout on Apple Music"), "’90s Workout")
        self.assertEqual(clean("Rock Workout - Playlist - Apple Music"), "Rock Workout")

    def test_download_permissions_and_approval(self):
        status, _ = self.call("/api/requests-user/downloads")
        self.assertEqual(status, 403)
        status, _ = self.call(
            "/api/requests-user/album/download-action", "POST", body={"action": "search"}
        )
        self.assertEqual(status, 403)
        self.a["auto_approve"] = False
        accounts.put("accounts", "11", self.a)
        status, data = self.call(
            "/api/requests-user/add",
            "POST",
            body={
                "album_id": "11111111-1111-1111-1111-111111111111",
                "title": "Song",
                "artist": "Artist",
            },
        )
        self.assertEqual(status, 202, data)
        self.assertFalse(data["queued"])
        self.assertTrue(self.repo.load("pending_requests"))

    def test_manual_album_link_requires_admin_and_existing_identity(self):
        album = "11111111-1111-1111-1111-111111111111"
        body = {"artist": "Artist", "album": "Album", "album_id": album}
        status, _ = self.call("/api/discover/album-link", "PUT", body=body)
        self.assertEqual(status, 403)
        status, _ = self.call("/api/discover/album-link", "PUT", self.admin, body)
        self.assertEqual(status, 409)
        state_put(
            self.repo,
            "lidarr",
            "settings",
            {"enabled": True, "url": "http://lidarr", "api_key": "key"},
        )
        state_put(
            self.repo,
            "inventory",
            "lidarr",
            {
                "identity": __import__(
                    "harmonia.lidarr_requests", fromlist=["server_id"]
                ).server_id({"url": "http://lidarr", "api_key": "key"}),
                "rows": [{"album_id": album, "title": "Album", "artist": "Artist"}],
            },
        )
        status, _ = self.call("/api/discover/album-link", "PUT", self.admin, body)
        self.assertEqual(status, 200)

    def test_request_removal_preserves_album_inventory(self):
        state_put(self.repo, "inventory", "lidarr", {"rows": [{"album_id": "album"}]})
        state_put(self.repo, "lidarr_requests", "album", {"status": "added"})
        state_put(self.repo, "user_requests", "11:album", {"user_id": "11", "album_id": "album"})
        status, data = self.call("/api/lidarr/requests/album", "DELETE", self.admin)
        self.assertEqual(status, 200, data)
        self.assertFalse(self.repo.load("lidarr_requests"))
        self.assertTrue(self.repo.load("inventory")["lidarr"]["rows"])
