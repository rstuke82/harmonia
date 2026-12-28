import unittest
from unittest.mock import Mock, patch
from harmonia.plex_client import PlexAPI
from harmonia.text_playlists import Source
from harmonia.apple_music_source import AppleMusicAPI


class ExportIntegrity(unittest.TestCase):
    def test_export_rows(self):
        rows = [dict(title="T", artist="A", duration=200)] * 3001
        self.assertEqual(len(Source(name="Test", tracks=rows).tracks), 3001)

    def test_public_cap(self):
        import json

        data = {
            "sections": [
                {
                    "items": [
                        dict(title="Test", artistName="A", id="1", albumName="A", duration=180000)
                    ]
                    * 300
                }
            ],
            "playButton": {},
            "trackCount": 300,
        }
        response = Mock(
            status_code=200,
            content=(
                '<h1>Playlist</h1><script id="serialized-server-data">'
                + json.dumps(data)
                + "</script>"
            ).encode(),
        )
        with (
            patch("harmonia.playlist_urls.apple_playlist_get", return_value=response),
            self.assertRaisesRegex(Exception, "Create from Text"),
        ):
            AppleMusicAPI().get_playlist_tracks(
                "https://music.apple.com/us/playlist/test/pl.123", fetch_artwork=False
            )

    def test_attach_only_matching_export(self):
        from harmonia.text_playlists import export_rows

        public = [{"title": str(i), "artist": "A"} for i in range(300)]
        rows = public + [public[2]] * 493
        self.assertEqual(export_rows(public, rows, 300), rows)
        for changed in (rows[:299], list(reversed(rows))):
            with self.assertRaises(ValueError):
                export_rows(public, changed, 300)

    def test_partial(self):
        ids = list(map(str, range(1, 92)))
        for repair in (False, True):
            plex = object.__new__(PlexAPI)
            plex.headers = {}
            plex.base_url = "https://example.invalid"
            items = [{"plex_id": "1", "playlist_item_id": "1"}]
            plex.get_playlist_items = lambda pid: list(items)

            def append(pid, batch):
                for value in batch.split(","):
                    if value not in {"6", "74"} or (repair and "," not in batch):
                        items.append({"plex_id": value, "playlist_item_id": value})
                return True

            def move(url, **kwargs):
                pos = next(
                    i
                    for i, t in enumerate(items)
                    if t["playlist_item_id"] == kwargs["params"]["after"]
                )
                items.insert(pos + 1, items.pop())

            plex.add_to_playlist = append
            plex.clear_playlist = Mock()
            with (
                patch("harmonia.plex_client.network.put", side_effect=move),
                patch("harmonia.accounts.personal_repository") as repo,
            ):
                repo.return_value.load_one.return_value = None
                self.assertEqual(
                    plex.replace_playlist_tracks("1357140", ids, creating=True), repair
                )
                self.assertEqual(
                    plex._playlist_track_ids("1357140"),
                    ids if repair else [v for v in ids if v not in {"6", "74"}],
                )
                plex.clear_playlist.assert_not_called()
