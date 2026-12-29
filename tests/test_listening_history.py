import asyncio
import json
import os
import unittest
from unittest.mock import patch

from fastapi import HTTPException
import test_account_isolation as accounts_test
from harmonia import accounts, listening_history as h, history_links, tasks, jobs

HEADER = ",".join(h.HEADER) + "\n"
CSV = HEADER + 'K,A,B,"T, one",7,apple;lastfm,1,8\nother,,B,"T, one",1,apple,2,3\n'


class History(unittest.TestCase):
    setUp = accounts_test.MultiUser.setUp
    http = accounts_test.MultiUser.http

    def call(self, action="", body=None, user=None, expected=200):
        code, data = asyncio.run(
            self.http(
                "/api/listening-history" + action,
                "POST" if body is not None else "GET",
                user=user or self.a,
                body=body,
            )
        )
        self.assertEqual(code, expected, data[:250])
        return json.loads(data)

    def load(self, text):
        result = self.call("/preview", {"text": text})
        return self.call("/import", {"checksum": result["checksum"]})

    def test_import_and_recovery(self):
        plex = {"rows": [dict(artist="A", album="B", title="T, one", plex_id="1")]}
        with patch.object(h.inventory, "current", return_value=(plex, {"rows": []})) as get:
            snap = self.load(CSV)
            self.assertEqual(snap["counts"], {"In Plex": 1, "Review": 1})
            self.assertEqual(snap["events"], 8)
            self.assertTrue(self.call("/preview", {"text": CSV})["unchanged"])
            get.assert_called_once()
            self.assertFalse(self.call(user=self.b)["rows"])
            change = dict(track_key="other", checksum=snap["checksum"])
            self.call("/decision", dict(**change, pin="fake"), expected=422)
            self.call("/decision", dict(**change, pin="1"))
            self.call("/decision", dict(**change, ignored=True))
            with accounts.as_user(self.a):
                history_links.requested(
                    history_links.LedgerSource(track_keys=["K"]), "target", "job"
                )
            self.assertEqual(self.load(HEADER)["events"], 0)
            self.call("/decision", dict(**change, ignored=False), expected=409)
            snap = self.load(CSV.replace(",7,", ",2,").replace("K,A", "K,Edited"))
            self.assertEqual(snap["events"], 3)
            self.assertEqual(snap["counts"], {"Requested": 1, "Ignored": 1})
            self.assertEqual(snap["rows"][0]["request"]["album_id"], "target")
            self.assertEqual(snap["rows"][1]["pin"], "1")
            self.assertEqual(self.call("/recheck", {})["events"], 3)

    def test_owner_file_and_preview_race(self):
        file = self.path / "ledger.csv"
        file.write_text(CSV)
        with patch.dict(os.environ, HARMONIA_HISTORY_FILE=str(file)):
            self.call("/preview", {}, expected=403)
            result = self.call("/preview", {}, self.admin)
            self.assertEqual(result["added"], 2)
            self.assertFalse(self.call(user=self.admin)["rows"])
            self.call("/preview", {"text": HEADER}, self.admin)
            self.call("/import", {"checksum": result["checksum"]}, self.admin, 409)
            self.assertEqual(file.read_text(), CSV)

    def test_validation(self):
        for bad in [
            CSV + CSV.splitlines()[1],
            CSV.replace(",7,", ",-1,"),
            CSV.replace(",1,8", ",9,8"),
            "old,header",
            CSV.replace("K,A", ",A"),
        ]:
            with self.assertRaises(HTTPException):
                h.parse(bad.encode())

    def test_file_evidence_and_blocklist(self):
        rows = h.parse(CSV.encode())
        lidarr = {
            "rows": [dict(artist="A", title="B", album_id="rg")],
            "tracks": [dict(album_id="rg", title="T, one", file_id=3)],
        }
        cache = h.compare(rows, {"rows": []}, lidarr)
        self.assertTrue(rows["K"]["in_lidarr"])
        self.repo.put("blocked_artists", "a", dict(name="A"))
        self.assertEqual(
            h.present(self.repo, dict(rows=rows, cache=cache))["rows"][0]["status"], "Blocked"
        )

    def test_retirement(self):
        self.repo.put("lastfm", "settings", dict(api_key="gone", enabled=True))
        h.retire_discovery(self.repo)
        store = jobs.Store(self.repo)
        tasks.setup(store)
        self.assertNotIn("lastfm_refresh", [r["action"] for r in tasks.rows(store)])
        self.assertNotIn("api_key", self.repo.load_one("lastfm", "settings"))

    def test_automatic_import_is_optional_and_private(self):
        file = self.path / "history.csv"
        file.write_text(CSV)
        with (
            patch.dict(
                os.environ, HARMONIA_HISTORY_FILE=str(file), HARMONIA_HISTORY_AUTO_IMPORT="0"
            ),
            patch("harmonia.jobs.output"),
        ):
            h.import_configured(self.repo)
            self.assertIsNone(self.repo.load_one(h.NS, "current"))
            with patch.dict(os.environ, HARMONIA_HISTORY_AUTO_IMPORT="1"):
                with accounts.as_user(self.a):
                    h.import_configured(self.repo)
                self.assertIsNone(self.repo.load_one(h.NS, "current"))
                h.import_configured(self.repo)
                self.assertEqual(len(self.repo.load_one(h.NS, "current")["rows"]), 2)
                with patch.object(h, "match") as matcher:
                    h.import_configured(self.repo)
                    matcher.assert_not_called()
                file.write_text("bad")
                h.import_configured(self.repo)
                self.assertEqual(len(self.repo.load_one(h.NS, "current")["rows"]), 2)

    def test_pending_request_and_rejection(self):
        self.load(CSV)
        self.a["auto_approve"] = False
        accounts.put("accounts", self.a["id"], self.a)
        album = "550e8400-e29b-41d4-a716-446655440000"
        code, response = asyncio.run(
            self.http(
                "/api/requests-user/add",
                "POST",
                user=self.a,
                body=dict(
                    artist="A", title="B", album_id=album, history_source=dict(track_keys=["K"])
                ),
            )
        )
        self.assertEqual(code, 202, response)
        self.assertEqual(self.call()["rows"][0]["status"], "Awaiting approval")
        self.repo.delete("pending_requests", self.a["id"] + ":" + album)
        self.assertEqual(self.call()["rows"][0]["status"], "Review")
