import unittest
from unittest.mock import patch
from harmonia import history_matching as hm, listenbrainz as lb

RID = "9aab4ad0-9657-4d96-a799-2f757fcf7106"
GID = "380ec85d-aa11-48c6-82a7-876764ec7203"


class HistoryTests(unittest.TestCase):
    def test_compilation_versions_and_partial_album(self):
        song = dict(artist="Singer", title="Song")
        owned = hm.track_index(
            [dict(song, album="Compilation")],
            [
                dict(song, title="Other", file="other.flac", recording_id=RID),
                dict(song, title="Missing", file=""),
            ],
        )
        self.assertTrue(owned(dict(song, album="Deluxe")))
        self.assertTrue(owned(dict(song, title="Alias", recording=RID)))
        self.assertFalse(owned(dict(song, title="Other", recording=GID)))
        self.assertFalse(owned(dict(song, title="Song (live)")))
        state = {}
        for stamp, title in enumerate(["Song", "Other", "Missing", "Missing"], 10):
            lb.add(
                state,
                dict(
                    listened_at=stamp,
                    track_metadata=dict(
                        artist_name="Singer", track_name=title, release_name="Album"
                    ),
                ),
            )
        rows, stats = lb.discover(state, owned)
        self.assertEqual(stats["matched"], 2)
        self.assertEqual(rows[0]["tracks"], ["Missing"])
        self.assertEqual(rows[0]["plays"], 2)

    def test_mirror_requires_unique_identity(self):
        t = dict(artist="Artist", title="Title", album="")
        release = {
            "status": "Official",
            "release-group": {"id": GID, "primary-type": "Album", "title": "Record"},
        }
        rec = {
            "title": "Title",
            "id": RID,
            "artist-credit": [{"name": "Artist"}],
            "releases": [release],
        }
        self.assertEqual(hm.identify(t, {"recordings": [rec]})["album"], "Record")
        self.assertFalse(hm.identify(t, {"recordings": [rec, dict(rec, id=GID)]}))
        self.assertFalse(hm.identify(t, {"recordings": [rec], "count": 30}))

    def test_reimport_preserves_previous_until_ready(self):
        entry = dict(username="alice", token="private")
        state = dict(username="alice", full=True, cursor=42, reimport=100)
        with (
            patch.object(lb, "verify"),
            patch.object(lb, "recent", return_value=[]),
            patch.object(lb.sources, "read", return_value=[{"export_id": 55, "status": "waiting"}]),
        ):
            result = lb.update(entry, state)
        self.assertEqual(result["export_id"], 55)
        self.assertEqual(result["cursor"], 42)
