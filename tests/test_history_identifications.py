import csv
import io
import os
import asyncio
import unittest
from unittest.mock import patch
import test_listening_history as fixture
from harmonia import accounts, api, history_identifications as h
from harmonia.jobs import Store

MBID = "550e8400-e29b-41d4-a716-446655440000"
PLEX = {
    "rows": [
        dict(
            artist="A",
            album="B",
            title="T, one",
            plex_id="12",
            duration=220000,
            guid="plex://track/abc",
        )
    ]
}
REC = dict(artist="A", title="T, one", album="B", recording_id=MBID, album_id=MBID)


class HistoryEvidence(unittest.TestCase):
    setUp = fixture.History.setUp
    call = fixture.History.call
    http = fixture.History.http
    load = fixture.History.load

    def identify(self, snapshot, user=None, **kwargs):
        user = user or self.a
        response = self.call("/identify", dict(checksum=snapshot["checksum"], **kwargs), user)
        with accounts.as_user(user):
            job = Store(accounts.personal_repository()).get(response["id"])
            api.execute_job(job["action"], job["payload"])
        return self.call(user=user)

    def download(self, user=None):
        code, raw = asyncio.run(
            self.http("/api/listening-history/export", "POST", user=user or self.a)
        )
        self.assertEqual(code, 200)
        reader = csv.DictReader(io.StringIO(raw.decode()))
        self.assertEqual(reader.fieldnames, h.FIELDS)
        return list(reader)

    def test_preview_privacy_manual_and_auto(self):
        with (
            patch.object(h.inventory, "current", return_value=(PLEX, {"rows": []})),
            patch.object(h.musicbrainz_client, "get") as network,
        ):
            snap = self.identify(self.load(fixture.CSV))
            network.assert_not_called()
            self.assertEqual(snap["feedback"]["pending"], 1)
            auto, unknown = snap["rows"]
            self.assertEqual(auto["identity"]["match_method"], "automatic")
            self.assertFalse(unknown["artist"])
            self.assertNotIn("identity", unknown)
            self.assertEqual(self.download(self.b), [])
            out = self.download()
            self.assertEqual(len(out), 1)
            self.assertEqual(out[0]["duration_ms"], "220000")
            self.assertEqual(out[0]["plex_guid"], "plex://track/abc")
            self.assertEqual(out[0]["recording_mbid"], "")
            self.assertEqual(self.call()["feedback"]["pending"], 0)
            pick = dict(
                checksum=snap["checksum"], selections={"other": unknown["suggestions"][0]["id"]}
            )
            self.call("/confirm", dict(pick, selections={"other": "fake"}), expected=409)
            self.call("/confirm", pick)
            self.assertEqual(self.call()["feedback"]["new"], 1)
            self.assertEqual(self.load(fixture.HEADER)["events"], 0)
            self.assertEqual(len(self.download()), 2)
            self.assertEqual(self.load(fixture.CSV)["rows"][1]["identity"]["artist"], "A")

    def test_blocks_ambiguity_and_corrections(self):
        with patch.object(h.inventory, "current", return_value=(PLEX, {"tracks": [REC]})):
            snap = self.identify(self.load(fixture.CSV))
            self.assertFalse(self.download())
            c1, c2 = snap["rows"][0]["suggestions"]
            self.call(
                "/confirm",
                dict(checksum=snap["checksum"], selections={"K": c1["id"], "other": c2["id"]}),
                expected=409,
            )
            for c in (c1, c2):
                self.call("/confirm", dict(checksum=snap["checksum"], selections={"K": c["id"]}))
                if c == c1:
                    first = self.download()[0]
            self.assertEqual(self.call()["feedback"]["corrected"], 1)
            result = self.download()[0]
            self.assertGreater(int(result["confirmed_at"]), int(first["confirmed_at"]))
            self.assertEqual(result["recording_mbid"], MBID)
            self.assertEqual(result["plex_rating_key"], "")
            self.repo.put("blocked_artists", "A", dict(name="A"))
            self.call(
                "/confirm",
                dict(checksum=snap["checksum"], selections={"other": c2["id"]}),
                expected=409,
            )

    def test_musicbrainz_cache(self):
        response = {
            "recordings": [
                {
                    "title": "T, one",
                    "id": MBID,
                    "artist-credit": [{"name": "A"}],
                    "releases": [{"id": MBID, "title": "B"}],
                }
            ]
        }
        with patch.object(h.musicbrainz_client, "get", return_value=response) as get:
            snap = self.load(fixture.CSV)
            for _ in range(2):
                result = self.identify(snap, key="other", online=True)
            get.assert_called_once()
            self.assertNotIn("other", str(get.call_args))
            self.assertEqual(result["rows"][1]["suggestions"][0]["release_mbid"], MBID)
            self.assertEqual(self.download(), [])

    def test_atomic_owner_file(self):
        with (
            patch.dict(os.environ, HARMONIA_HISTORY_EXPORT_DIR=str(self.path)),
            patch.object(h.inventory, "current", return_value=(PLEX, {})),
        ):
            self.identify(self.load(fixture.CSV))
            dest = self.path / h.NAME
            self.assertFalse(dest.exists())
            preview = self.call("/preview", {"text": fixture.CSV}, self.admin)
            snap = self.call("/import", {"checksum": preview["checksum"]}, self.admin)
            self.identify(snap, self.admin)
            self.assertTrue(dest.is_file())
            old = dest.read_bytes()
            with (
                accounts.as_user(self.admin),
                patch.dict(os.environ, HARMONIA_HISTORY_FILE=str(dest)),
            ):
                h.export(self.repo, True)
            self.assertTrue(self.call(user=self.admin)["feedback"]["error"])
            self.assertEqual(dest.read_bytes(), old)

    def test_guards(self):
        c = h.candidate(REC, "Lidarr")
        for row in (
            dict(REC, title="T, one (Live)"),
            dict(REC, artist="Other"),
            dict(REC, artist="", album="Different"),
            dict(REC, duration_ms=96000),
        ):
            self.assertFalse(h.rank(row, [dict(c, duration_ms=120000)]))

    def test_manual_bulk_and_failed_export(self):
        with (
            patch.object(h.inventory, "current", return_value=({}, {"tracks": [REC]})),
            patch.dict(os.environ, HARMONIA_HISTORY_EXPORT_DIR=str(self.path / "absent")),
        ):
            x = self.call("/preview", {"text": fixture.CSV}, self.admin)
            snap = self.call("/import", {"checksum": x["checksum"]}, self.admin)
            result = self.identify(snap, self.admin)
            picks = {r["track_key"]: r["suggestions"][0]["id"] for r in result["rows"]}
            saved = self.call(
                "/confirm", dict(checksum=snap["checksum"], selections=picks), self.admin
            )
            self.assertEqual(saved["feedback"]["pending"], 2)
            self.assertTrue(saved["feedback"]["error"])
            self.assertEqual(len(self.download(self.admin)), 2)
            self.call(
                "/confirm", dict(checksum=snap["checksum"], selections=picks), self.admin, 409
            )

    def test_owner_worker_export_with_no_browser_actor(self):
        with (
            patch.object(h.inventory, "current", return_value=(PLEX, {})),
            patch.dict(os.environ, HARMONIA_HISTORY_EXPORT_DIR=str(self.path)),
        ):
            x = self.call("/preview", {"text": fixture.CSV}, self.admin)
            self.call("/import", {"checksum": x["checksum"]}, self.admin)
            with accounts.as_user(None):
                h.execute(dict(checksum=x["checksum"], online=False))
            self.assertTrue((self.path / h.NAME).exists())
