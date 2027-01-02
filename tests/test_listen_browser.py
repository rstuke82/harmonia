import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from harmonia import (
    accounts,
    listen_browser as browser,
    listenbrainz as lb,
    listen_events,
    discovery_sources as src,
    discovery_feed as feed,
)
from harmonia.storage import Repository


class BrowserTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.repo = Repository(Path(tmp.name))
        self.enterContext(patch.object(accounts, "root_repository", return_value=self.repo))
        self.owner = dict(id="10", admin=True, name="A")
        self.repo.put("accounts", "10", self.owner)
        self.enterContext(accounts.as_user(self.owner))
        self.enterContext(
            patch.object(browser, "library_matcher", return_value=lambda t: t["title"] == "Owned")
        )
        self.enterContext(
            patch.object(browser, "availability", side_effect=lambda rows, **kw: rows)
        )
        self.entry = dict(username="Alice", token="")
        self.cfg = dict(
            provider="listenbrainz", revision="one", country="US", mapping={"10": self.entry}
        )
        self.repo.put("discovery_settings", "services", self.cfg)

    def page(self, view="tracks", start=0, end=2**40, status="", offset=0):
        return browser.browse(view, status, "", start, end, "most", offset)

    def listen(self, n, title="Song", artist="Singer"):
        return dict(
            listened_at=n,
            track_metadata=dict(artist_name=artist, track_name=title, release_name="Record"),
        )

    def test_timeline(self):
        page = [self.listen(101), self.listen(100), self.listen(101), self.listen(102, "Owned")]
        with patch.object(lb, "recent", return_value=page):
            lb.sync()
            lb.sync()
        self.assertEqual(self.page()["stats"], dict(plays=3, tracks=2, artists=1, missing=1))
        self.assertEqual([t["stamp"] for t in self.page("recent")["rows"]], [102, 101, 100])
        self.assertEqual(self.page("recent", 101, 102)["total"], 1)
        self.assertEqual(self.page("albums")["rows"][0]["status"], "mixed")
        self.assertEqual(self.page("artists")["rows"][0]["plays"], 3)
        self.assertEqual(self.page("missing")["rows"][0]["tracks"], ["Song"])
        self.assertEqual(self.page(status="library")["total"], 1)
        self.assertEqual(self.page("recent", offset=2)["rows"][0]["stamp"], 100)
        self.assertEqual(self.page("tracks", start=103)["total"], 0)
        with accounts.as_user(dict(id="20")):
            self.assertFalse(self.page()["connected"])
        self.entry["username"] = "Bob"
        self.repo.put("discovery_settings", "services", self.cfg)
        self.assertEqual(self.page("recent")["total"], 0)

    def test_migrate_and_replace(self):
        self.entry["token"] = "private"
        self.repo.put("discovery_settings", "services", self.cfg)
        self.repo.put(lb.NS, "10", dict(username="alice", full=True, updated=1, cursor=101))

        def pending(entry, state):
            state["export_id"] = 10
            return state

        with (
            patch.object(lb, "verify"),
            patch.object(lb, "export", side_effect=pending),
            patch.object(lb, "recent", return_value=[self.listen(102)]),
        ):
            lb.sync()
        self.assertTrue(self.page()["pending"])
        self.assertEqual(self.page("recent")["total"], 1)
        replacement = dict(username="alice", full=True)
        lb.add(replacement, self.listen(103))
        with (
            patch.object(lb, "verify"),
            patch.object(lb, "export", return_value=replacement),
            patch.object(lb, "recent", return_value=[]),
        ):
            lb.sync()
        self.assertEqual(self.page("recent")["total"], 1)
        self.assertEqual(self.page("recent")["rows"][0]["stamp"], 103)
        self.assertTrue(self.page()["full"])
        listen_events.path(self.repo, "10").unlink()
        self.assertFalse(self.page()["indexed"])

    def test_radio_replacements(self):
        self.entry["token"] = "private"
        self.repo.put("discovery_settings", "services", self.cfg)
        state = {"username": "alice"}
        for n, name in enumerate(
            ["311", "Taylor Swift", "Linkin Park", "Rebelution", "The Birthday Massacre", "Six"], 1
        ):
            lb.add(state, self.listen(n, artist=name))
        listen_events.save(self.repo, "10", state, lb.NS)
        error = src.ServiceError("ListenBrainz", 500)
        with (
            patch.object(feed, "Config"),
            patch.object(feed.inventory, "current", return_value=({}, {})),
            patch.object(src, "charts", return_value=[]),
            patch.object(feed, "albums", return_value=[]),
            patch.object(src, "radio", side_effect=[error, ["A"], error, ["B"], ["C"]]) as radio,
            patch.object(feed.jobs, "output") as log,
        ):
            result = feed.refresh()
        self.assertEqual(radio.call_count, 5)
        self.assertIn("311", str(log.call_args_list))
        self.assertIn("lookups failed: 2", result["summary"])
