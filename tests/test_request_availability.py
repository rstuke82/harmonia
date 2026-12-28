import time
import unittest
from unittest.mock import patch
from fastapi import HTTPException
import test_account_isolation as accounts_test
from harmonia import accounts, album_status, lidarr
from harmonia.lidarr_requests import server_id
from harmonia.sync_engine import Syncer
from harmonia.config import Config
from harmonia.user_preferences import track_blocker


class RequestAvailability(unittest.TestCase):
    setUp = accounts_test.MultiUser.setUp

    def test_existing_missing_and_saved_match(self):
        with accounts.as_user(self.a):
            c = Config()
            c.config["playlists"] = [
                dict(source="applemusic", source_id="123", plex_playlist_name="List")
            ]
            key = "applemusic:123"
            track = dict(
                title="Hold On, We're Going Home (feat. Majid Jordan)",
                artist="Drake",
                album="Nothing Was the Same",
            )
            c.missing[key] = [track]
            c.mapping[key] = {track["title"] + "|Drake": "99"}
            syncer = Syncer(c)
            self.assertEqual(len(syncer.collect_all_missing_tracks_deduped()), 1)
            c.repository.put("blocked_artists", "x", {"name": "DRAKE"})
            self.assertFalse(syncer.collect_all_missing_tracks_deduped())
            with patch.object(syncer, "_get_plex"):
                matched, missing, mapping, _, stats = syncer._match_source_tracks(
                    [track], key, plex_library=[]
                )
            self.assertEqual((matched, missing, mapping), ([], [], c.mapping[key]))
            self.assertEqual(stats["ignored_tracks"], [track])
            self.assertEqual(c.missing[key], [track])
            blocked = track_blocker(c.repository)
            self.assertTrue(blocked(dict(artist="Other feat. Drake")))
            self.assertTrue(blocked(dict(artist="Other", title="Track (feat. Drake)")))
            self.assertFalse(blocked(dict(artist="Nick Drake")))
        with accounts.as_user(self.b):
            self.assertFalse(track_blocker(accounts.personal_repository())(track))

    def test_album_rules_and_download_guard(self):
        self.repo.put("blocked_albums", "x", {"artist": "A", "album": "B", "mbid": "id"})
        for row in (
            dict(artist="A", title="B"),
            dict(foreignAlbumId="id"),
            dict(statistics=dict(trackCount=4, trackFileCount=4)),
        ):
            with self.assertRaises(HTTPException):
                album_status.guard(self.repo, row)
        self.assertTrue(track_blocker(self.repo)(dict(artist="A feat. C", album="B")))

    def test_status(self):
        self.assertEqual(album_status.describe(None), "Not in Lidarr")
        for files, monitored, label in [
            (0, False, "Unmonitored"),
            (0, True, "Monitored but missing"),
            (2, True, "Partially downloaded"),
            (4, False, "Downloaded"),
        ]:
            self.assertEqual(
                album_status.describe(
                    dict(monitored=monitored, statistics=dict(trackCount=4, trackFileCount=files))
                ),
                label,
            )

    def test_fresh_snapshot_and_retry(self):
        self.repo.put(
            "inventory",
            "lidarr",
            {
                "identity": server_id(lidarr.config(self.repo)),
                "checked_at": time.time(),
                "rows": [dict(album_id="123", monitored=True)],
            },
        )
        with patch("harmonia.lidarr.Client.call", return_value=[]) as call:
            self.assertEqual(
                album_status.lookup(self.repo, "123")["status"], "Monitored but missing"
            )
            call.assert_not_called()
            self.assertEqual(album_status.lookup(self.repo, "123", True)["status"], "Not in Lidarr")
            call.return_value = None
            with self.assertRaises(HTTPException):
                album_status.lookup(self.repo, "123", True)

    def test_monitor_only_after_explicit_request(self):
        cfg = lidarr.config(self.repo)
        self.repo.put("lidarr_requests", "album", dict(lidarr_id=7, title="Title"))
        with (
            patch(
                "harmonia.lidarr.Client.call",
                return_value=dict(foreignAlbumId="album", monitored=False),
            ) as call,
            patch("harmonia.lidarr_downloads.queue", return_value=[]),
            patch("harmonia.lidarr.finish_search"),
        ):
            lidarr.retry_search(dict(album_id="album", server=server_id(cfg), monitor_album=True))
            call.assert_called_with(
                "PUT", "album/monitor", json={"albumIds": [7], "monitored": True}
            )
