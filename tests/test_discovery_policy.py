"""Discovery policy regressions for new and already-saved recommendations."""

from datetime import date
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

from harmonia import accounts, discovery_feed as feed
from harmonia.discovery_policy import Rules, arrange, mark_requests, VARIOUS_ID
from harmonia.storage import Repository

GROUP = "12345678-1111-2222-3333-444444444444"
ARTIST = "12345678-1111-2222-3333-555555555555"
BASE = dict(
    artist="Singer",
    album="Standard",
    section="Recommended for you",
    official=True,
    primary_type="Album",
)


class PolicyTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.repo = Repository(Path(tmp.name))
        self.enterContext(patch.object(accounts, "root_repository", return_value=self.repo))
        self.enterContext(accounts.as_user(dict(id="1", owner=True)))
        self.rules = Rules()

    def test_official_albums_only(self):
        for changes in (
            dict(official=None),
            dict(official=False),
            dict(primary_type="Other"),
            dict(primary_type="Single"),
            dict(primary_type="EP"),
            dict(secondary_types=["Compilation"]),
            dict(secondary_types=["Interview"]),
            dict(album="Secret Sessions"),
            dict(album="Studio Session"),
            dict(album="Title - EP"),
            dict(album="Bootleg"),
            dict(album="Unofficial recordings"),
        ):
            with self.subTest(changes):
                self.assertFalse(self.rules.allows(dict(BASE, **changes), strict=True))
        for title in ("Standard", "Album (Deluxe)", "Album (Expanded Edition)"):
            self.assertTrue(self.rules.allows(dict(BASE, album=title), strict=True))

    def test_blocked_seeds_do_not_consume_slots(self):
        self.repo.put("blocked_artists", "x", {"name": "Hidden"})
        history = [
            (artist, "", "") for artist in ["Various Artists", "Hidden"] * 10 + list("ABCDEF")
        ]
        lookup = Mock(return_value=[])
        related = Mock(return_value=["Various Artists", "Hidden", "New"])
        feed.rank(history, {}, [], {"listenbrainz_token": "test"}, "medium", lookup, related)
        names = [call.args[0] for call in lookup.call_args_list]
        self.assertEqual(names[:6], list("ABCDEF"))
        self.assertEqual(set(names[6:]), {"New"})

    def test_cached_rows_filtered_per_listener_across_sections(self):
        rows = [
            dict(BASE, artist="Various Artists", section=s)
            for s in ("Recommended for you", "New releases", "Trending now", "Explore new artists")
        ]
        rows.extend(
            [
                dict(BASE, artist_mbid=VARIOUS_ID),
                dict(BASE, recommendation_reason="Because you listen to Various Artists"),
                dict(BASE, artist="Banned"),
                dict(BASE, mbid=GROUP),
                dict(BASE, official=None),
                dict(BASE, album="Kept"),
            ]
        )
        for uid in ("1", "2"):
            self.repo.put("discovery_feed", uid, {"rows": rows, "revision": "lb-initial"})
        self.repo.put("blocked_albums", "x", {"mbid": GROUP})
        self.repo.put("blocked_artists", "y", {"name": "Banned"})
        with patch.object(
            feed,
            "availability",
            side_effect=lambda rows: [dict(r, availability="Not Available") for r in rows],
        ):
            self.assertEqual([r["album"] for r in feed.suggestions()["rows"]], ["Kept"])
            with accounts.as_user(dict(id="2", owner=False)):
                self.assertEqual(len(feed.suggestions()["rows"]), 3)

    def test_recent_requests_keep_request_records(self):
        self.repo.put("blocked_albums", "x", {"artist": "Singer", "album": "Hidden"})
        rows = [
            {"title": "Mix", "artist": "Various Artists"},
            {"title": "Hidden", "artist": "Singer"},
            {"title": "Other", "artist": "Singer"},
        ]
        self.assertEqual([r["discover_hidden"] for r in mark_requests(rows)], [True, True, False])
        self.assertEqual(len(rows), 3)

    def test_catalog_status_dates_and_chart_restriction(self):
        today = date.today().isoformat()
        local = dict(type="Album", artist="Singer", title="Deluxe", year="2001")
        catalog = {
            "artists": [{"name": "Singer", "monitored": True}],
            "rows": [
                local,
                dict(local, title="Unverified", releases=[{"status": "Bootleg"}]),
                dict(local, title="Today", release_date=today, releases=[{"status": "Official"}]),
                dict(local, title="Good", releases=[{"status": "Official"}]),
            ],
        }
        chart = dict(artist="Singer", album="Chart", section="Trending now")
        rows = feed.rank(
            [("Singer", "", "")],
            catalog,
            [chart],
            {"listenbrainz_token": ""},
            "medium",
            lambda *_: [],
            None,
        )
        self.assertEqual(
            {r["album"]: r["section"] for r in rows},
            {"Today": "New releases", "Good": "Recommended for you", "Chart": "Trending now"},
        )
        self.assertEqual(next(r for r in rows if r["album"] == "Today")["released"], today)

    def test_verified_search_and_credit_checks(self):
        group = {
            "title": "Record",
            "primary-type": "Album",
            "first-release-date": "2022-04-04",
            "id": GROUP,
        }
        data = {
            "release-groups": [
                group,
                {**group, "primary-type": "EP"},
                {**group, "artist-credit": [{"artist": {"id": VARIOUS_ID}}]},
            ]
        }
        with patch.object(feed.musicbrainz_client, "get", return_value=data) as get:
            rows = feed.albums(self.repo, "Singer", ARTIST)
        self.assertIn("status:official", get.call_args.args[2]["query"])
        self.assertEqual(len(rows), 1)
        self.assertTrue(rows[0]["official"])

    def test_diversity_and_date_order(self):
        rows = [dict(BASE, artist=a) for a in "AABB"]
        rows.extend(
            dict(BASE, section="New releases", released=d)
            for d in ["2026-01-03", "2026-12-12", "2025"]
        )
        ranked = arrange(rows)
        self.assertEqual([r["artist"] for r in ranked[:4]], list("ABAB"))
        self.assertEqual([r["released"] for r in ranked[4:]], ["2026-12-12", "2026-01-03", "2025"])

    def test_covers_use_exact_credit_and_distinct_sources(self):
        apple = "https://is1.mzstatic.com/image/100x100bb.jpg"
        with patch(
            "harmonia.artist_library.itunes_get",
            return_value={
                "results": [
                    dict(artistName="Other", collectionName="Standard", artworkUrl100=apple),
                    dict(artistName="Singer", collectionName="Deluxe", artworkUrl100=apple),
                ]
            },
        ):
            found = feed.apple_search("Singer", "US")
        self.assertEqual(list(found), ["deluxe"])
        rows = [
            dict(
                BASE, mbid=GROUP, artwork="https://example.org/art", apple_fallback=found["deluxe"]
            )
        ]
        feed.covers(rows, self.repo)
        self.assertEqual(len(rows[0]["covers"]), 3)
        self.assertIn(GROUP, rows[0]["covers"][-1])

    def test_green_day_limit_and_daily_rotation(self):
        rows = [dict(BASE, artist="Green Day", album=str(i)) for i in range(10)]
        self.assertEqual(len(arrange(rows)), 2)
        rows.extend(dict(BASE, artist=name) for name in "ABCDE")
        with patch("harmonia.discovery_policy.date") as clock:
            clock.today.return_value = date(2026, 12, 1)
            first = arrange(rows)
            clock.today.return_value = date(2026, 12, 2)
            second = arrange(rows)
        self.assertNotEqual(first, second)
        self.assertEqual(len(set(r["artist"] for r in first[:6])), 6)
        self.assertEqual(len(first), 7)

    def test_recent_and_frequent_pool(self):
        import time

        lookup = Mock(return_value=[])
        history = (
            [("Old favorite", "", "")] * 30
            + [(str(i), "", "") for i in range(40)]
            + [("Recent", "", "", time.time())]
        )
        feed.rank(history, {}, [], {"listenbrainz_token": ""}, "medium", lookup, Mock())
        self.assertEqual(lookup.call_count, 30)
        self.assertEqual([c.args[0] for c in lookup.call_args_list[:2]], ["Recent", "Old favorite"])
