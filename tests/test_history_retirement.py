import tempfile
import unittest
from pathlib import Path
from harmonia import api, jobs, tasks, metadata_sources
from harmonia.storage import Repository


class Retirement(unittest.TestCase):
    def test_retired_routes_and_jobs(self):
        for route in api.app.routes:
            self.assertFalse(
                route.path.startswith(
                    ("/api/listening-history", "/api/discover/history-", "/api/settings/lastfm")
                )
            )
        with tempfile.TemporaryDirectory() as folder:
            repo = Repository(Path(folder))
            store = jobs.Store(repo)
            old = {
                "listening_history": {"current": {"rows": {"opaque": {"events": 7}}}},
                "history_confirmations": {"opaque": {"recording_mbid": "saved"}},
                "listening_decisions": {"opaque": {"ignored": True}},
                "listening_requests": {"opaque": {"album_id": "album"}},
                "blocked_albums": {"one": {"album": "Keep"}},
                "metadata_sources": {"settings": {"genres": "lastfm"}},
            }
            repo.save(old)
            ids = [store.enqueue("health", {"n": i}) for i in range(3)]
            with repo.connect() as db:
                for i, action in enumerate(("history_identify", "lastfm_refresh")):
                    self.assertNotIn(action, jobs.ACTIONS)
                    self.assertNotIn(action, {d[0] for d in tasks.DEFINITIONS})
                    db.execute(
                        "UPDATE jobs SET action=?,status=? WHERE id=?",
                        (action, ("running", "queued")[i], ids[i]),
                    )
                jobs.stop_retired_jobs(db)
                jobs.stop_retired_jobs(db)
            self.assertEqual(
                [store.get(i)["status"] for i in ids], ["cancelled", "cancelled", "queued"]
            )
            self.assertEqual(metadata_sources.settings(repo)["genres"], "auto")
            for name, value in old.items():
                self.assertEqual(repo.load(name), value)
