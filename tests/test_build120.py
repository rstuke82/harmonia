import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from harmonia import library, lidarr
from harmonia.file_audit import version_key
from harmonia.storage import Repository


class Build120(unittest.TestCase):
    def test_inventory_duplicates(self):
        titles = [
            "Grease",
            "Grease (reprise)",
            "Together Forever",
            "Together Forever (Love’s Leap remix)",
        ] + ["[silence]"] * 28
        tracks = [
            dict(
                id=str(i),
                title=t,
                album_id="a",
                recording_id=str(min(i // 2, 2)),
                file=f"/music/{i + 1:02d} - {t}.m4a",
            )
            for i, t in enumerate(titles)
        ]

        def duplicates():
            return [
                r
                for r in library.issues({"tracks": tracks, "links": {}}, {})
                if r["issue"] == "Possible duplicate files"
            ]

        with patch("harmonia.file_tools.settings", return_value={"mappings": []}):
            self.assertEqual(duplicates(), [])
            tracks.append(dict(tracks[0], file="/music/Grease.flac"))
            self.assertEqual(len(duplicates()), 1)
        self.assertNotEqual(
            version_key("01 - Song (A Remix).flac", {}), version_key("02 - Song (B Remix).flac", {})
        )

    def test_duplicate_merge(self):
        cfg = {"mappings": [{"lidarr_path": "/music", "local_path": "/mnt"}]}
        lid = dict(
            issue="Possible duplicate files", files=["/music/a", "/music/b"], plex_url="plex"
        )
        alt = dict(issue="Possible alternate copies", files=["/mnt/b", "/mnt/a"])
        hard = dict(alt, issue="Hard-linked paths", evidence={"sha256": "hash"})
        self.assertEqual(
            library.merge_duplicates([lid, alt, hard], cfg), [dict(hard, plex_url="plex")]
        )

    def test_album_search(self):
        with tempfile.TemporaryDirectory() as d, patch("harmonia.api._record_log"):
            repo = Repository(Path(d))
            for artist, album, expected in [
                ("The Rembrandts", "The Rembrandts: L.P.", "L.P."),
                ("Hirie", "Sun and Shine (feat. Eric Rachmany) - Single", "Sun and Shine"),
            ]:
                request = lidarr.Lookup(
                    artist=artist, album=album, title="Song", fields_search=True
                )
                with patch(
                    "harmonia.musicbrainz_client.get",
                    side_effect=[
                        {"release-groups": []},
                        {"release-groups": [dict(id="abc", title=expected)]},
                    ],
                ) as get:
                    self.assertEqual(
                        lidarr.musicbrainz_search(repo, {}, request)["rows"][0]["title"], expected
                    )
                    self.assertIn(f'releasegroup:"{expected}"', get.call_args.args[2]["query"])
                    self.assertEqual(request.album, album)
                with patch("harmonia.musicbrainz_client.get", side_effect=AssertionError):
                    self.assertTrue(lidarr.musicbrainz_search(repo, {}, request)["cached"])

    def test_failure_does_not_broaden(self):
        from fastapi import HTTPException

        request = lidarr.Lookup(artist="Artist", title="Song", album="Album")
        with patch.object(
            lidarr, "_musicbrainz_search", side_effect=HTTPException(502, "HTTP 503")
        ) as run:
            with self.assertRaises(HTTPException):
                lidarr.musicbrainz_search(None, {}, request)
            run.assert_called_once()
