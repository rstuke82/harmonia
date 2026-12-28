"""Offline fixtures for the discovery worker and its privacy boundaries."""

import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
from fastapi import HTTPException
from harmonia import accounts, jobs, tasks, discovery_sources as src, discovery_feed as feed
from harmonia.storage import Repository


class DiscoveryTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.repo = Repository(Path(tmp.name))
        self.enterContext(patch.object(accounts, "root_repository", return_value=self.repo))
        self.enterContext(patch.object(jobs, "output"))
        self.owner = dict(id="10", admin=True, name="Owner")
        self.member = dict(id="20", admin=False, name="Member")
        for user in (self.owner, self.member):
            self.repo.put("accounts", user["id"], user)
        self.cfg = {
            "url": "https://tracearr",
            "api_key": "private",
            "enabled": True,
            "mapping": {"10": "a:1"},
        }
        self.repo.put("discovery_settings", "services", self.cfg)

    def test_changed_host_never_reuses_key(self):
        self.assertEqual(src.merged(src.Settings(url="https://tracearr/"))["api_key"], "private")
        self.assertFalse(src.merged(src.Settings(url="https://other"))["api_key"])
        for url in (
            "file:///etc",
            "https://user@tracearr",
            "https://tracearr?key=1",
            "https://tracearr:99999",
        ):
            with self.assertRaises(HTTPException):
                src.merged(src.Settings(url=url))

    def test_duplicate_listener_and_owner_fallback_rejected(self):
        for body in (dict(mapping={"10": "a:1", "20": "a:1"}), dict(plex_mapping={"20": "1"})):
            with self.assertRaises(HTTPException):
                src.merged(src.Settings(**body))

    def test_no_authenticated_redirect_or_error_body(self):
        with patch.object(src.network, "get", return_value=Mock(status_code=302)) as call:
            with self.assertRaises(ValueError):
                src.tracearr(self.cfg)
            args = call.call_args.kwargs
            self.assertEqual(args["headers"]["Authorization"], "Bearer private")
            self.assertFalse(args["allow_redirects"])
            self.assertFalse(args["_log_body"])
            self.assertEqual(args["params"]["mediaType"], "track")

    def test_tracearr_pagination_and_scoped_completed_plays(self):
        play = dict(
            serverId="a",
            serverName="Plex",
            user=dict(id="1", username="Alex"),
            artistName="Singer",
            mediaTitle="Song",
            mediaType="track",
            durationMs=30001,
            stoppedAt="now",
        )
        pages = [
            {"data": [play] + [dict(play, durationMs=10)] * 99, "meta": {"total": 104}},
            {
                "data": [
                    dict(play, serverId="b"),
                    dict(play, stoppedAt=None),
                    dict(play, mediaType="movie"),
                    dict(play, artistName=None),
                ]
            },
        ]
        with patch.object(src, "read", side_effect=pages) as get:
            profiles, history = src.tracearr(self.cfg)
            self.assertEqual(get.call_args.kwargs["page"], 2)
            self.assertEqual(set(profiles), {"a:1", "b:1"})
            self.assertEqual(len(history["a:1"]), 1)
            self.assertEqual(len(history["b:1"]), 1)

    def test_plex_only_mapped_music_library_and_recent(self):
        play = dict(
            type="track",
            accountID=1,
            viewedAt=int(time.time()),
            librarySectionID="3",
            grandparentTitle="Singer",
        )
        rows = [
            play,
            dict(play, librarySectionID="4"),
            dict(play, type="episode"),
            dict(play, viewedAt=1),
        ]
        with patch.object(src, "read", return_value={"MediaContainer": {"Metadata": rows}}):
            self.assertEqual(
                src.plex_history(dict(url="http://plex", token="secret", music_library_key="3")),
                {"1": [("Singer", "", "", play["viewedAt"])]},
            )

    def test_cache_reuses_on_outage(self):
        fetch = Mock(return_value=["first"])
        failures = set()
        for _ in range(2):
            self.assertEqual(feed.cache(self.repo, "service", "id", 60, fetch, failures), ["first"])
        fetch.assert_called_once()
        fetch.side_effect = ValueError
        self.assertEqual(feed.cache(self.repo, "service", "id", 0, fetch, failures), ["first"])
        self.assertIn("service", failures)

    def test_listenbrainz_token_only_on_radio(self):
        data = {
            "payload": {
                "jspf": {
                    "playlist": {
                        "track": [{"creator": "Source"}, {"creator": "Other"}, {"creator": "Other"}]
                    }
                }
            }
        }
        with patch.object(src, "read", return_value=data) as read:
            self.assertEqual(src.radio("Source", "hard", "secret"), ["Other"])
            self.assertEqual(read.call_args.args[2], {"Authorization": "Token secret"})
            self.assertEqual(read.call_args.kwargs, {"prompt": "artist:Source", "mode": "hard"})

    def test_ranking_and_radio_opt_in(self):
        related = Mock(return_value=["New"])

        def lookup(name, _):
            return [
                dict(
                    artist=name,
                    album="Record",
                    released="2020",
                    official=True,
                    primary_type="Album",
                ),
                dict(
                    artist=name,
                    album="Future",
                    released="2999",
                    official=True,
                    primary_type="Album",
                ),
            ]

        args = ([("Artist", "", "")], {}, [])
        rows = feed.rank(*args, {"listenbrainz_token": ""}, "easy", lookup, related)
        related.assert_not_called()
        self.assertEqual([a["album"] for a in rows], ["Record"])
        rows = feed.rank(*args, {"listenbrainz_token": "token"}, "easy", lookup, related)
        self.assertEqual(rows[1]["section"], "Explore new artists")
        self.assertIn("Artist", rows[1]["recommendation_reason"])

    def test_worker_uses_fallback_per_user_only(self):
        self.repo.put("discovery_settings", "services", {**self.cfg, "plex_mapping": {"20": "4"}})
        with (
            patch.object(feed, "Config"),
            patch.object(feed.inventory, "current", return_value=({}, {})),
            patch.object(
                src, "tracearr", return_value=({}, {"a:1": [("Owner artist", "", "", time.time())]})
            ),
            patch.object(
                src,
                "plex_history",
                return_value={
                    "4": [("Member artist", "", "", time.time())],
                    "1": [("Skip", "", "")],
                },
            ),
            patch.object(src, "charts", return_value=[]),
            patch.object(
                feed,
                "albums",
                side_effect=lambda repo, name, mbid: [
                    dict(
                        artist=name,
                        album="Record",
                        released="2020",
                        official=True,
                        primary_type="Album",
                    )
                ],
            ),
        ):
            feed.refresh()
        owner, member = [self.repo.load_one("discovery_feed", key) for key in ("10", "20")]
        self.assertEqual(owner["source"], "Tracearr")
        self.assertEqual(member["source"], "Plex")
        self.assertEqual(member["stats"]["7"]["artists"][0]["name"], "Member artist")
        self.assertEqual(owner["stats"]["90"]["artists"][0]["name"], "Owner artist")
        self.assertEqual([r["artist"] for r in member["rows"]], ["Member artist"])
        self.assertEqual([r["artist"] for r in owner["rows"]], ["Owner artist"])

    def test_filter_owned_pending_and_changed_mapping(self):
        base = dict(artist="Artist", availability="Not Available")
        rows = [
            dict(base, album="Plex", plex_present=True),
            dict(base, album="Lidarr", lidarr_album_id="x", statistics={"trackFileCount": 2}),
            dict(base, album="Pending", mbid="y"),
            dict(base, album="Unowned"),
        ]
        self.repo.put("pending_requests", "1", dict(album_id="y"))
        self.repo.put("discovery_feed", "10", {"rows": rows})
        with (
            patch.object(feed, "availability", side_effect=lambda r: r),
            accounts.as_user(self.owner),
        ):
            result = feed.suggestions()["rows"]
            self.assertEqual([r["album"] for r in result], ["Pending", "Unowned"])
            self.assertEqual([r["requestable"] for r in result], [False, True])
            self.repo.put("discovery_settings", "services", {"revision": "changed"})
            self.assertFalse(feed.suggestions()["rows"])

    def test_recurring_worker(self):
        self.assertEqual(jobs.worker_for("discovery_refresh"), "metadata")
        store = jobs.Store(self.repo)
        tasks.setup(store)
        tasks.setup(store)
        self.assertEqual(
            len([s for s in store.schedules() if s["action"] == "discovery_refresh"]), 1
        )

    def test_listening_windows(self):
        from harmonia.listening_stats import summarize, played_at

        now = played_at("2026-12-28T12:00:00Z")
        rows = [
            ("Singer", "Album", "Hit", now - d * 86400) for d in (0, 0, 6, 7, 29, 30, 89, 90, -1)
        ]
        rows.extend([("Other", "Album", "Hit", now * 1000), ("Missing", "", "", "unknown")])
        stats = summarize(rows, now)
        self.assertEqual([x["plays"] for x in stats.values()], [4, 6, 8])
        self.assertEqual(stats["7"]["daily"], [1, 0, 0, 0, 0, 0, 3])
        self.assertEqual(stats["7"]["active_days"], 2)
        self.assertEqual(stats["7"]["track_count"], 2)
        self.assertEqual(len(stats["7"]["albums"]), 2)
