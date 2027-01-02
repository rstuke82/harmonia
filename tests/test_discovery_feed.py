"""Offline fixtures for the discovery worker and its privacy boundaries."""

import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import MagicMock, Mock, patch
from fastapi import HTTPException
from harmonia import accounts, jobs, tasks, discovery_sources as src, discovery_feed as feed
from harmonia import listenbrainz as lb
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
        self.cfg = dict(
            provider="listenbrainz",
            revision="one",
            country="US",
            mapping={"10": dict(username="Alice", token=""), "20": dict(username="Bob", token="")},
        )
        self.repo.put("discovery_settings", "services", self.cfg)

    def test_mapping(self):
        with self.assertRaises(HTTPException):
            src.merged(src.Settings(mapping={"10": {"username": "X"}, "20": {"username": "x"}}))
        with (
            patch.object(src, "read", return_value={"valid": True, "user_name": "Bob"}),
            self.assertRaises(ValueError),
        ):
            lb.verify(dict(username="Alice", token="secret"))

    def test_no_authenticated_redirect_or_error_body(self):
        with (
            patch.object(src.network, "get", return_value=Mock(status_code=302)) as get,
            self.assertRaises(ValueError),
        ):
            lb.recent(dict(username="Alice", token="private"))
        self.assertFalse(get.call_args.kwargs["allow_redirects"])
        self.assertFalse(get.call_args.kwargs["_log_body"])

    def listen(self, artist="Artist", album="Album", ts=100):
        return dict(
            listened_at=ts,
            track_metadata=dict(artist_name=artist, release_name=album, track_name="Song"),
        )

    def test_repeat_sync_and_shelf(self):
        plays = [
            self.listen(album=a, ts=i + 1)
            for i, a in enumerate(
                ["Rare", "Top", "Top", "Owned", "Pending", "Blocked", "Requested"]
            )
        ]
        self.repo.put("pending_requests", "p", dict(artist="Artist", title="Pending"))
        self.repo.put("blocked_albums", "b", dict(artist="Artist", album="Blocked"))
        with (
            patch.object(
                lb,
                "recent",
                side_effect=lambda entry, **kw: plays if entry["username"] == "Alice" else [],
            ),
            patch.object(
                feed,
                "availability",
                side_effect=lambda rows: [
                    dict(
                        r,
                        availability="Requested" if r["album"] == "Requested" else "Not Available",
                        plex_present=r["album"] == "Owned",
                    )
                    for r in rows
                ],
            ),
        ):
            lb.sync()
            lb.sync()
            with accounts.as_user(self.owner):
                data = feed.suggestions()
                self.assertEqual(data["listening"]["plays"], 7)
                self.assertEqual(
                    [(r["album"], r["plays"], r["missing_tracks"]) for r in data["rows"]],
                    [("Top", 2, 1), ("Rare", 1, 1)],
                )
            with accounts.as_user(self.member):
                self.assertFalse(feed.suggestions()["rows"])

    def test_full_export(self):
        import io
        import json
        import zipfile

        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            z.writestr("user.json", '{"user_name":"Alice"}')
            z.writestr("listens/2026/12.jsonl", json.dumps(self.listen()) + "\n")
        entry = {"username": "Alice", "token": "private"}
        state = {"username": "alice"}
        with (
            patch.object(lb, "verify"),
            patch.object(
                src, "read", side_effect=[[], {"export_id": 17, "status": "completed"}]
            ) as read,
            patch.object(lb.network, "post") as post,
            patch.object(lb.network, "get") as get,
            patch.object(lb, "recent", return_value=[self.listen(), self.listen(ts=101)]),
        ):
            post.return_value.status_code = 200
            post.return_value.json.return_value = {"status": "waiting", "export_id": 17}
            pending = lb.update(entry, state)
            self.assertEqual(pending["export_id"], 17)
            response = MagicMock(status_code=200)
            response.iter_content.return_value = [buf.getvalue()]
            get.return_value.__enter__.return_value = response
            full = lb.update(entry, pending)
            post.assert_called_once()
            self.assertTrue(read.call_args.args[0].endswith("/export/17"))
            self.assertFalse(get.call_args.kwargs["allow_redirects"])
            self.assertTrue(full["full"])
            self.assertEqual(lb.discover(full)[1]["plays"], 2)

    def test_export_502_syncs_recent_and_retries_without_duplicates(self):
        self.cfg["mapping"] = {"10": dict(username="Alice", token="private")}
        self.repo.put("discovery_settings", "services", self.cfg)
        ok = Mock(status_code=200)
        ok.json.return_value = {"valid": True, "user_name": "Alice"}
        plays = Mock(status_code=200)
        plays.json.return_value = {"payload": {"listens": [self.listen()]}}
        with patch.object(
            lb.network, "get", side_effect=[ok, Mock(status_code=502), plays] * 2
        ) as get:
            for _ in range(2):
                self.assertIn("1 exports deferred", lb.sync()["summary"])
            self.assertTrue(get.call_args_list[1].args[0].endswith("/export/list"))
            self.assertEqual(get.call_args.kwargs["params"]["min_ts"], 100)
        stats = lb.discover(self.repo.load_one(lb.NS, "10"))[1]
        self.assertTrue(stats["deferred"])
        self.assertFalse(stats["full"])
        self.assertEqual(stats["plays"], 1)

    def test_export_auth_failure_is_not_masked(self):
        with (
            patch.object(lb, "verify"),
            patch.object(src, "read", side_effect=src.ServiceError("ListenBrainz", 403)),
            patch.object(lb, "recent") as recent,
            self.assertRaises(src.ServiceError),
        ):
            lb.update({"token": "invalid"}, {})
        recent.assert_not_called()

    def test_diagnostics_show_stage_without_token_or_response_body(self):
        for error, expected in [
            (src.ServiceError("ListenBrainz", 429), "HTTP 429"),
            (ValueError("sensitive-token"), "processing error"),
        ]:
            with (
                patch.object(lb, "recent", side_effect=error),
                self.assertRaises(ValueError) as caught,
            ):
                lb.sync()
            self.assertIn("Recent listens", str(caught.exception))
            self.assertIn(expected, str(caught.exception))
            self.assertNotIn("sensitive-token", str(caught.exception))
            self.assertIn("Previous data retained", str(caught.exception))

    def test_sync_failure_preserves_saved_data(self):
        with patch.object(lb, "recent", return_value=[self.listen()]):
            lb.sync()
        before = self.repo.load(lb.NS)
        with patch.object(lb, "recent", side_effect=ValueError), self.assertRaises(ValueError):
            lb.sync()
        self.assertEqual(self.repo.load(lb.NS), before)
        self.assertNotIn("tracks", lb.cached(self.repo, "10", {"username": "different"}))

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
            self.assertEqual(read.call_args.kwargs, {"prompt": "artist:(Source)", "mode": "hard"})

    def test_radio_failure_scope(self):
        for uid, entry in self.cfg["mapping"].items():
            entry["token"] = "secret" + uid
        self.repo.put("discovery_settings", "services", self.cfg)
        tracks = {
            a: dict(artist=a, title="Song", album="Album", last=1, plays=1)
            for a in ("311", "Taylor Swift", "Linkin Park")
        }
        bad = Mock(status_code=400)
        bad.json.return_value = {"error": "LB Radio generation failed: cannot parse prompt: secret"}
        ok = Mock(status_code=200)
        ok.json.return_value = {
            "payload": {"jspf": {"playlist": {"track": [{"creator": "Other"}]}}}
        }
        with (
            patch.object(feed, "Config"),
            patch.object(feed.inventory, "current", return_value=({}, {})),
            patch.object(src, "charts", return_value=[]),
            patch.object(feed, "albums", return_value=[]),
            patch.object(lb, "cached", return_value={"tracks": tracks}),
            patch.object(
                src.network, "get", side_effect=[bad, Mock(status_code=429), ok, ok, ok]
            ) as get,
        ):
            summary = feed.refresh()["summary"]
        self.assertIn("Radio lookups failed: 2", summary)
        self.assertNotIn("Unavailable", summary)
        self.assertEqual(
            [c.kwargs["params"]["prompt"] for c in get.call_args_list],
            [
                "artist:(311)",
                "artist:(Taylor Swift)",
                "artist:(311)",
                "artist:(Taylor Swift)",
                "artist:(Linkin Park)",
            ],
        )
        logs = str(jobs.output.call_args_list)
        self.assertIn("invalid artist prompt", logs)
        self.assertIn("rate limited", logs)
        self.assertNotIn("secret", logs)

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

    def test_worker_scoped(self):
        with patch.object(
            lb,
            "recent",
            side_effect=lambda entry, **kw: [
                self.listen(
                    "Owner artist" if entry["username"] == "Alice" else "Member artist",
                    ts=int(time.time()),
                )
            ],
        ):
            lb.sync()
        with (
            patch.object(feed, "Config"),
            patch.object(feed.inventory, "current", return_value=({}, {})),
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
        self.assertEqual(owner["source"], "ListenBrainz")
        self.assertEqual(member["source"], "ListenBrainz")
        self.assertNotIn("stats", member)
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
        self.repo.put("discovery_feed", "10", {"rows": rows, "revision": "one"})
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
        self.assertEqual(jobs.worker_for("listenbrainz_sync"), "metadata")
        self.assertEqual(tasks.hours_for(tasks.expression(0.5)), 0.5)
        store = jobs.Store(self.repo)
        tasks.setup(store)
        tasks.setup(store)
        self.assertEqual(
            len([s for s in store.schedules() if s["action"] == "discovery_refresh"]), 1
        )
        from harmonia.api import ScheduleRequest

        row = next(s for s in store.schedules() if s["action"] == "listenbrainz_sync")
        self.assertEqual(row["cron"], "0,30 * * * *")
        store.save_schedule(
            ScheduleRequest(action="listenbrainz_sync", hours=0.5).model_dump(), row["id"]
        )
        self.assertTrue(store.enqueue("listenbrainz_sync", {}))
