import unittest
from unittest.mock import patch
from fastapi import HTTPException
import test_listening_history as fixture
from harmonia import accounts, jobs, history_identifications as h


class Resume(unittest.TestCase):
    setUp = fixture.History.setUp
    http = fixture.History.http
    call = fixture.History.call
    load = fixture.History.load

    def prepare(self):
        snap = self.load(fixture.CSV)
        self.jid = self.call("/identify", dict(checksum=snap["checksum"], online=True))["id"]
        with accounts.as_user(self.a):
            self.repo = accounts.personal_repository()
            self.store = jobs.Store(self.repo)
            self.manager = jobs.Manager(self.repo)

    def step(self):
        claimed = self.store.claim(self.jid)
        self.assertIsNotNone(claimed)
        self.manager.execute(claimed, self.store, self.a)
        return self.store.get(self.jid)

    def advance(self):
        with self.repo.connect() as db:
            db.execute(
                "UPDATE jobs SET result=json_set(result,'$.retry_at',0,'$.next_search',0) WHERE id=?",
                (self.jid,),
            )

    def test_pause_resume_and_reset(self):
        self.prepare()
        busy = HTTPException(503, "busy", headers={"Retry-After": "15"})
        with (
            patch.object(
                h.musicbrainz_client,
                "get",
                side_effect=[busy, busy, {"recordings": []}, busy, {"recordings": []}],
            ),
            patch.object(h.time, "sleep", return_value=None),
            patch("harmonia.musicbrainz_settings.settings", return_value={"history_interval": 0}),
        ):
            for n in [1, 2, 1]:
                job = self.step()
                self.assertEqual(job["status"], "queued", job)
                self.assertEqual(job["result"]["consecutive"], n)
                self.assertIsNone(self.store.claim(self.jid))
                self.assertEqual(self.call()["feedback"]["active_job"], self.jid)
                self.advance()
            self.assertEqual(job["result"]["cursor"], 1)
            final = self.step()
            self.assertEqual(final["status"], "completed")
            self.assertEqual(final["result"]["online"], 5)
            self.assertEqual(final["result"]["successful"], 2)
            self.assertEqual(final["result"]["failed"], 3)
            self.assertEqual(final["result"]["cursor"], 2)
            self.assertFalse(self.call()["feedback"]["active_job"])

    def test_outage_limit(self):
        self.prepare()
        with patch.object(
            h.musicbrainz_client,
            "get",
            side_effect=HTTPException(429, "busy", headers={"Retry-After": "120"}),
        ):
            for i in range(8):
                job = self.step()
                self.assertGreaterEqual(job["result"]["retry_at"] - h.time.time(), 119)
                self.advance()
            final = self.step()
            self.assertEqual(final["status"], "interrupted")
            self.assertIn("Partially completed", final["progress"])
            self.assertFalse(final["result"]["cursor"])

    def test_restart_and_cancel(self):
        self.prepare()
        self.store.claim(self.jid)
        with self.repo.connect() as db:
            jobs.recover_history(db)
        self.assertEqual(self.store.get(self.jid)["status"], "queued")
        with patch.object(h.musicbrainz_client, "get", side_effect=HTTPException(429, "busy")):
            self.assertEqual(self.step()["status"], "queued")
        self.store.cancel(self.jid)
        self.advance()
        with self.repo.connect() as db:
            jobs.recover_history(db)
        self.assertIsNone(self.store.claim(self.jid))
        self.assertEqual(self.store.get(self.jid)["status"], "cancelled")

    def test_cached_successes_do_not_contact_service_again(self):
        self.prepare()
        with patch.object(h.musicbrainz_client, "get", return_value={"recordings": []}) as get:
            first = self.step()
            self.assertEqual(first["result"]["successful"], 2)
            self.assertEqual(first["result"]["interval"], 2)
            self.jid = self.store.enqueue("history_identify", first["payload"])
            repeated = self.step()
            self.assertEqual(get.call_count, 2)
            self.assertEqual(repeated["result"]["online"], 0)
            self.assertEqual(repeated["result"]["cached"], 2)

    def test_http_error_keeps_the_unfinished_position(self):
        from requests import Response, HTTPError

        self.prepare()
        response = Response()
        response.status_code = 503
        response.headers["Retry-After"] = "61"
        with patch.object(h.musicbrainz_client, "get", side_effect=HTTPError(response=response)):
            suspended = self.step()
        self.assertEqual(suspended["result"]["cursor"], 0)
        self.assertIn("61s", suspended["progress"])
        self.advance()
        self.store.claim(self.jid)
        with self.repo.connect() as db:
            jobs.recover_history(db)
        with (
            patch.object(h.musicbrainz_client, "get", return_value={"recordings": []}) as get,
            patch("harmonia.musicbrainz_settings.settings", return_value={"history_interval": 0}),
        ):
            result = self.step()
            self.assertEqual(get.call_count, 2)
            self.assertEqual(result["result"]["failed"], 1)
            self.assertEqual(result["status"], "completed")

    def test_retry_failed_track_after_other_tracks(self):
        self.prepare()
        with patch.object(
            h.musicbrainz_client,
            "get",
            side_effect=[TimeoutError(), {"recordings": []}, {"recordings": []}],
        ) as get:
            paused = self.step()
            self.assertEqual(paused["status"], "queued")
            self.assertEqual(paused["result"]["deferred"], [0])
            self.assertEqual(paused["result"]["successful"], 1)
            self.assertIsNotNone(paused["started_at"])
            self.advance()
            done = self.step()
            self.assertEqual(done["status"], "completed")
            self.assertEqual(done["started_at"], paused["started_at"])
            self.assertEqual(done["result"]["deferred"], [])
            self.assertEqual(get.call_args_list[0].args[2], get.call_args_list[2].args[2])
            self.assertNotEqual(get.call_args_list[0].args[2], get.call_args_list[1].args[2])
