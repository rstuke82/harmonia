import json
import tempfile
import unittest
from pathlib import Path

from harmonia.database_maintenance import clear_cache, status
from harmonia.fanart import artist_images
from harmonia.storage import Repository


class Beta15Tests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.repo = Repository(Path(self.tmp.name))

    def test_database_health_and_cache_counts(self):
        with self.repo.connect() as db:
            db.execute(
                "INSERT INTO state VALUES('musicbrainz_cache','artist:one',?)",
                (json.dumps({"name": "One"}),),
            )
            db.execute(
                "INSERT INTO state VALUES('artwork_overrides','artist:1:hero',?)",
                (json.dumps({"url": "manual"}),),
            )
        report = status(self.repo, run_checks=True)
        self.assertEqual(report["quick_check"], "ok")
        self.assertEqual(report["foreign_key_issues"], 0)
        self.assertEqual(report["cache_groups"]["musicbrainz"]["entries"], 1)
        result = clear_cache(self.repo, "musicbrainz")
        self.assertEqual(result["deleted"], 1)
        self.assertEqual(self.repo.load("artwork_overrides")["artist:1:hero"]["url"], "manual")

    def test_artist_hero_prefers_banner_then_background(self):
        data = {
            "musicbanner": [{"url": "https://assets.fanart.tv/banner.jpg"}],
            "artistbackground": [{"url": "https://assets.fanart.tv/background.jpg"}],
        }
        rows = artist_images(data, "hero")
        self.assertEqual(rows[0]["type"], "musicbanner")
        self.assertEqual(rows[0]["url"], "https://assets.fanart.tv/banner.jpg")


if __name__ == "__main__":
    unittest.main()
