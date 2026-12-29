import tempfile
import unittest
from pathlib import Path


from harmonia.jobs import wait_reason
from harmonia.lidarr import _discovery_title
from harmonia.lidarr_downloads import describe
from harmonia.storage import Repository


class Build2026100411Tests(unittest.TestCase):
    def test_search_title_removes_release_type_labels_only(self):
        cases = {
            "Record (EP)": "Record",
            "Record [Single Version]": "Record",
            "Record - Single": "Record",
            "Record EP": "Record",
            "Single Ladies": "Single Ladies",
            "Epilogue": "Epilogue",
        }
        for value, expected in cases.items():
            self.assertEqual(_discovery_title(value), expected)

    def test_repository_uses_wal_for_concurrent_page_reads(self):
        with tempfile.TemporaryDirectory() as directory:
            repo = Repository(Path(directory))
            with repo.connect() as db:
                self.assertEqual(db.execute("PRAGMA journal_mode").fetchone()[0], "wal")

    def test_heavy_jobs_wait_for_each_other(self):
        running = [{"account": "owner", "action": "health"}]
        self.assertIsNone(wait_reason("lidarr_scan", "owner", running))
        self.assertIsNone(wait_reason("discovery_refresh", "owner", running))
        self.assertIsNone(wait_reason("lidarr_search", "owner", running))

    def test_repeated_lidarr_track_errors_are_summarized(self):
        result = describe(
            {
                "id": 1,
                "status": "completed",
                "trackedDownloadState": "importFailed",
                "statusMessages": [
                    {
                        "title": "One or more tracks expected in this release were not imported",
                        "messages": [
                            "001-song.flac; Has fewer tracks than existing release",
                            "002-song.flac; Has fewer tracks than existing release",
                        ],
                    }
                ],
            }
        )
        self.assertIn("fewer tracks than the existing release", result["error"])
        self.assertIn("2 track files rejected", result["error"])
        self.assertIn("001-song.flac", result["error_detail"])


if __name__ == "__main__":
    unittest.main()
