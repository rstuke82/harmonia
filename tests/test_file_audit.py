import os
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch
from harmonia.file_audit import inspect, decorate
from harmonia.file_tools import Settings


class Audit(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        self.cfg = Settings(
            audit_enabled=True, mappings=[{"lidarr_path": "/lidarr", "local_path": str(self.root)}]
        ).model_dump()
        self.inv = {
            "identity": "server",
            "checked_at": time.time(),
            "rows": [{"id": 1, "album_id": "album", "artist": "Artist", "title": "Album"}],
            "tracks": [
                {
                    "id": "1",
                    "artist": "Artist",
                    "album": "Album",
                    "title": "Song",
                    "file": "/lidarr/one.flac",
                    "recording_id": "rec",
                    "album_id": "album",
                }
            ],
        }
        self.tags = patch(
            "harmonia.local_library.read_tags",
            return_value={
                "title": "Song",
                "artist": "Artist",
                "album_artist": "Artist",
                "album": "Album",
                "recording_id": "rec",
            },
        )
        self.tags.start()
        self.addCleanup(self.tags.stop)

    def scan(self, previous=None, verify=False):
        return inspect(self.cfg, self.inv, {}, previous, verify)

    def kinds(self, value):
        return {r["issue"] for r in value["issues"]}

    def test_stream_depth_overrides_name_and_legacy_cache(self):
        # Minimal FLAC STREAMINFO blocks with no audio frames.
        self.tags.stop()
        from harmonia.local_library import read_tags

        path = self.root / "one.flac"

        def stream(bits):
            info = (44100 << 44) | (1 << 41) | ((bits - 1) << 36)
            return (
                b"fLaC"
                + bytes([128, 0, 0, 34])
                + bytes.fromhex("10001000")
                + bytes(6)
                + info.to_bytes(8, "big")
                + bytes(16)
            )

        path.write_bytes(stream(24))
        legacy = self.scan()
        entry = legacy["files"][str(path)]
        entry["tags"].pop("bits_per_sample")
        with patch("harmonia.local_library.read_tags", wraps=read_tags) as read:
            result = self.scan(legacy)
            row = next(r for r in result["issues"] if r["issue"] == "24-bit FLAC")
            self.assertEqual(row["files"], [str(path)])
            self.assertEqual(row["title"], "Song")
            self.assertEqual(path.read_bytes(), stream(24))
            self.assertIn("24-bit FLAC", self.kinds(self.scan(result)))
            read.assert_called_once()
            path.write_bytes(stream(16) + bytes(1))
            self.assertNotIn("24-bit FLAC", self.kinds(self.scan(result)))

    def test_other_codecs_and_unknown_depth_are_not_flagged(self):
        (self.root / "24bit.flac").write_bytes(b"data")
        for codec, depth in (("ALAC", 24), ("FLAC", None), ("FLAC", 16), ("FLAC", 0)):
            with patch(
                "harmonia.local_library.read_tags",
                return_value=dict(codec=codec, bits_per_sample=depth),
            ):
                self.assertNotIn("24-bit FLAC", self.kinds(self.scan()))

    def test_missing_and_unmanaged_are_evidence_not_catalog_changes(self):
        (self.root / "other.flac").write_bytes(b"data")
        result = self.scan()
        self.assertIn("Missing imported file", self.kinds(result))
        self.assertIn("Unmanaged file", self.kinds(result))
        self.assertEqual(self.inv["tracks"][0]["file"], "/lidarr/one.flac")
        self.assertEqual((self.root / "other.flac").read_bytes(), b"data")

    def test_empty_or_unavailable_mount_never_means_all_missing(self):
        result = self.scan()
        self.assertIn("Audit unavailable", self.kinds(result))
        self.assertNotIn("Missing imported file", self.kinds(result))
        self.root.rmdir()
        result = self.scan()
        self.assertNotIn("Missing imported file", self.kinds(result))

    def test_hash_verification_and_changed_file_invalidates_evidence(self):
        (self.root / "one.flac").write_bytes(b"same")
        (self.root / "two.flac").write_bytes(b"same")
        standard = self.scan()
        self.assertNotIn("Identical files", self.kinds(standard))
        verified = self.scan(standard, True)
        self.assertIn("Identical files", self.kinds(verified))
        with patch(
            "harmonia.file_audit.digest_file",
            side_effect=AssertionError("should reuse unchanged checksum"),
        ):
            reused = self.scan(verified, True)
        self.assertIn("Identical files", self.kinds(reused))
        (self.root / "two.flac").write_bytes(b"else")
        self.assertNotIn("Identical files", self.kinds(self.scan(reused)))
        self.assertNotIn("Identical files", self.kinds(self.scan(reused, True)))

    def test_stale_lidarr_does_not_classify_missing_or_unmanaged(self):
        self.inv["checked_at"] = 0
        (self.root / "other.flac").write_bytes(b"data")
        result = self.scan()
        self.assertNotIn("Missing imported file", self.kinds(result))
        self.assertNotIn("Unmanaged file", self.kinds(result))

    def test_hardlinks_are_not_two_physical_copies(self):
        (self.root / "one.flac").write_bytes(b"data")
        os.link(self.root / "one.flac", self.root / "two.flac")
        result = self.scan(verify=True)
        self.assertIn("Hard-linked paths", self.kinds(result))
        self.assertNotIn("Identical files", self.kinds(result))

    def test_unreadable_subtree_suppresses_missing(self):
        real_walk = os.walk

        def walk(root, **kwargs):
            kwargs["onerror"](PermissionError("Subfolder not readable"))
            yield from real_walk(root, **kwargs)

        (self.root / "other.flac").write_bytes(b"data")
        with patch("harmonia.file_audit.os.walk", side_effect=walk):
            result = self.scan()
        self.assertNotIn("Missing imported file", self.kinds(result))
        self.assertIn("Audit unavailable", self.kinds(result))

    def test_reviews_follow_exact_evidence(self):
        class Repo:
            reviews = {}

            def load(self, key):
                return self.reviews

        repo = Repo()
        row = {"issue": "Identical files", "files": ["a", "b"], "evidence": {"sha256": "old"}}
        old = decorate([row], repo)[0]
        repo.reviews[old["issue_id"]] = {"intentional": True}
        self.assertTrue(decorate([row], repo)[0]["intentional"])
        self.assertFalse(decorate([{**row, "evidence": {"sha256": "new"}}], repo)[0]["intentional"])

    def test_versions_and_silence_in_mixed_groups(self):
        from harmonia.file_audit import silent_placeholder, verify_candidates

        for name in ("[silence]", "(SILENCE)", "Silent Track"):
            self.assertTrue(silent_placeholder("song.flac", {"title": name}))
        self.assertTrue(silent_placeholder("08 - [Silence].flac", {}))
        self.assertTrue(silent_placeholder("08 - [Silence].flac", {"title": "08 - [Silence]"}))
        self.assertFalse(silent_placeholder("song.flac", {"title": "The Sound of Silence"}))
        for name in ("one.flac", "two.flac", "quiet.flac", "Bad Blood (Taylor’s Version).m4a"):
            (self.root / name).write_bytes(b"version" if name.endswith("m4a") else b"song")
        with patch(
            "harmonia.local_library.read_tags",
            side_effect=lambda p: dict(
                title="[silence]" if p.name == "quiet.flac" else "Bad Blood",
                artist="Artist",
                album="Album",
                album_id="album",
                recording_id="rec",
            ),
        ):
            result = self.scan(verify=True)
        for scan in (result, verify_candidates(self.cfg, self.inv, result)):
            for kind in ("Possible alternate copies", "Identical files"):
                groups = [
                    {Path(f).name for f in r["files"]} for r in scan["issues"] if r["issue"] == kind
                ]
                self.assertEqual(groups, [{"one.flac", "two.flac"}])

    def test_quality_rescan_clears_old_high_rate(self):
        path = self.root / "one.flac"
        path.write_bytes(b"music")
        with patch(
            "harmonia.local_library.read_tags",
            return_value=dict(codec="FLAC", bitrate=128000, bits_per_sample=24),
        ):
            first = self.scan()
        self.assertIn("Upgrade candidate", self.kinds(first))
        first["files"][str(path)]["tags"]["bitrate"] = 256000
        second = self.scan(first)
        self.assertNotIn("Upgrade candidate", self.kinds(second))
        self.assertIn("24-bit FLAC", self.kinds(second))
