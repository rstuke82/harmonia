"""Automatic fallback preserves exhaustive decisions and revision-scoped misses."""

import threading
import unittest
from collections import OrderedDict
from unittest.mock import patch
from harmonia import matching_search, track_bridge
from harmonia.matching import Matcher
import test_bounded_matching as fixtures


def exhaustive(cls, source, library, pre_scored):
    return [
        (cls.score_candidate(source, row), row)
        for row in library
        if not cls._recording_version_mismatch(source, row)
    ]


class AutomaticBounds(unittest.TestCase):
    def test_matches_exhaustive_fallback_with_variants_and_duration_conflicts(self):
        rows = fixtures.BoundedMatching(
            "test_shortlist_includes_exactly_the_original_strong_title_pool"
        ).corpus()
        sources = rows[:15] + [
            dict(title="Unknown song", artist="Unknown", album="Unknown"),
            dict(title="Our Northern Star", artist="Same", album="Album", duration=200000),
        ]
        rows += [
            dict(
                plex_id="fuzzy",
                title="Northern Star",
                artist="Same",
                album="Album",
                duration=200000,
            )
        ]
        for source in sources:
            with self.subTest(title=source["title"]):
                actual = Matcher._match_catalog_track(source, rows, {})
                with patch.object(matching_search, "fallback", side_effect=exhaustive):
                    expected = Matcher._match_catalog_track(source, rows, {})
                self.assertEqual(actual, expected)
                if source["title"] == "Our Northern Star":
                    self.assertEqual(actual, "fuzzy")

    def test_impossible_identity_does_not_require_full_scoring(self):
        rows = [
            dict(title=f"Other song {i}", artist="Other", album="Album", plex_id=str(i))
            for i in range(1000)
        ]
        source = dict(title="Completely unknown", artist="Unknown")
        with patch.object(Matcher, "score_candidate", wraps=Matcher.score_candidate) as score:
            self.assertIsNone(Matcher._match_catalog_track(source, rows, {}))
            self.assertEqual(score.call_count, 0)

    def test_miss_cache_is_sensitive_to_credits_duration_aliases_and_manual_choices(self):
        source = dict(title="Wanted", artist="Artist", album="Album", duration=200000)
        library = [dict(title="Different", artist="Other", album="Other", plex_id="one")]

        def context():
            return dict(
                pending=False,
                _plex_snapshot=library,
                tracks=[],
                links={},
                source_links={},
                _negative_matches=OrderedDict(),
                _negative_lock=threading.Lock(),
            )

        ctx = context()
        token = track_bridge._context.set(ctx)
        aliases = Matcher._alias_context.set({})
        try:
            with patch.object(
                Matcher, "_match_catalog_track", wraps=Matcher._match_catalog_track
            ) as match:
                self.assertIsNone(Matcher.match_track(source, library, {}))
                count = match.call_count
                self.assertIsNone(Matcher.match_track(source, library, {}))
                self.assertEqual(match.call_count, count)
                Matcher.match_track({**source, "duration": 201000}, library, {})
                self.assertGreater(match.call_count, count)
                count = match.call_count
                Matcher.match_track(
                    {**source, "artists": [{"name": "Artist"}, {"name": "Guest"}]}, library, {}
                )
                self.assertGreater(match.call_count, count)
                count = match.call_count
                Matcher._alias_context.set({"artist": ["other"]})
                Matcher.match_track(source, library, {})
                self.assertGreater(match.call_count, count)
                self.assertEqual(
                    Matcher.match_track(source, library, {"Wanted|Artist": "one"}), "one"
                )
                # New inventory/account context has no previous negative decisions.
                track_bridge._context.set(context())
                self.assertEqual(
                    Matcher.match_track(source, [{**source, "plex_id": "new"}], {}), "new"
                )
        finally:
            track_bridge._context.reset(token)
            Matcher._alias_context.reset(aliases)
