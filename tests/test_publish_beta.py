"""Verify registry promotion gates without contacting GitHub or Docker."""

import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts import publish_beta as publisher

REVISION = "a" * 40
DIGESTS = {"amd64": "sha256:" + "b" * 64, "arm64": "sha256:" + "c" * 64}
INDEX = "sha256:" + "d" * 64
ENV = {
    "GITHUB_REPOSITORY": publisher.REPOSITORY,
    "GITHUB_REF": "refs/heads/beta",
    "GITHUB_EVENT_NAME": "push",
    "GITHUB_SHA": REVISION,
    "GITHUB_ACTOR": "publisher",
    "GH_TOKEN": "test-secret",
}


class PublishBetaTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.architecture = None
        self.calls = []
        self.staged = {
            arch: f"{publisher.IMAGE}:sha-{REVISION}-{arch}" for arch in publisher.RUNNERS
        }
        for runner in publisher.RUNNERS.values():
            folder = self.root / f"verified-image-{runner}"
            folder.mkdir()
            content = runner.encode()
            (folder / "image.tar").write_bytes(content)
            (folder / "image.tar.sha256").write_text(
                hashlib.sha256(content).hexdigest() + "  image.tar\n"
            )

    def docker(self, *args, **kwargs):
        self.calls.append(args)
        if args[:2] == ("docker", "load"):
            self.architecture = "arm64" if "24.04-arm" in args[-1] else "amd64"
        elif args[:3] == ("docker", "image", "inspect"):
            return json.dumps(
                {
                    "Os": "linux",
                    "Architecture": self.architecture,
                    "Config": {
                        "Labels": {
                            "org.opencontainers.image.revision": REVISION,
                            "org.opencontainers.image.version": publisher.__version__,
                            "io.harmonia.build": publisher.__build__,
                            "org.opencontainers.image.source": f"https://github.com/{publisher.REPOSITORY}",
                        }
                    },
                }
            )
        elif args[:2] == ("docker", "push"):
            architecture = args[-1].rsplit("-", 1)[1]
            return f"tag: digest: {DIGESTS[architecture]} size: 123"
        elif args[:4] == ("docker", "buildx", "imagetools", "create"):
            if "--metadata-file" in args:
                target = Path(args[args.index("--metadata-file") + 1])
                target.write_text(json.dumps({"containerimage.descriptor": {"digest": INDEX}}))
        elif args[:4] == ("docker", "buildx", "imagetools", "inspect"):
            return json.dumps(
                {
                    "manifests": [
                        {"platform": {"os": "linux", "architecture": arch}, "digest": digest}
                        for arch, digest in DIGESTS.items()
                    ]
                }
            )

    def moving_tag_calls(self):
        return [
            call for call in self.calls if f"{publisher.IMAGE}:beta" in call and "create" in call
        ]

    def test_publishes_scanned_images_by_digest_only_after_identity_validation(self):
        with (
            patch.object(publisher, "current_beta", return_value=True),
            patch.object(publisher, "command", side_effect=self.docker) as command,
        ):
            self.assertTrue(publisher.publish(self.root, ENV))
        moving = self.moving_tag_calls()
        self.assertEqual(len(moving), 1)
        self.assertIn(f"{publisher.IMAGE}:{publisher.__version__}", moving[0])
        self.assertEqual(moving[0][-1], f"{publisher.IMAGE}@{INDEX}")
        self.assertFalse(any(f"{publisher.IMAGE}:latest" in call for call in self.calls))
        self.assertEqual(sum(call[:2] == ("docker", "load") for call in self.calls), 2)
        self.assertFalse(any("build" in call for call in self.calls))
        login = next(
            call for call in command.call_args_list if call.args[:2] == ("docker", "login")
        )
        self.assertNotIn(ENV["GH_TOKEN"], login.args)
        self.assertEqual(login.kwargs["stdin"], ENV["GH_TOKEN"] + "\n")
        self.assertEqual(self.calls[-1], ("docker", "logout", "ghcr.io"))

    def test_pr_other_branch_or_fork_never_runs_commands(self):
        for override in [
            {"GITHUB_EVENT_NAME": "pull_request"},
            {"GITHUB_REF": "refs/heads/main"},
            {"GITHUB_REPOSITORY": "someone/harmonia"},
        ]:
            with patch.object(publisher, "command") as command:
                with self.assertRaisesRegex(ValueError, "restricted"):
                    publisher.publish(self.root, ENV | override)
                command.assert_not_called()

    def test_stale_rerun_skips_before_loading_images(self):
        with (
            patch.object(publisher, "current_beta", return_value=False),
            patch.object(publisher, "command") as command,
        ):
            self.assertFalse(publisher.publish(self.root, ENV))
            command.assert_not_called()

    def test_new_push_during_upload_leaves_moving_beta_and_version_tags_alone(self):
        with (
            patch.object(publisher, "current_beta", side_effect=[True, False]),
            patch.object(publisher, "command", side_effect=self.docker),
        ):
            self.assertFalse(publisher.publish(self.root, ENV))
        self.assertFalse(self.moving_tag_calls())
        self.assertFalse(any(f"{publisher.IMAGE}:{publisher.__version__}" in c for c in self.calls))

    def test_bad_archive_is_rejected_before_registry_login(self):
        (self.root / "verified-image-ubuntu-24.04-arm" / "image.tar").write_bytes(b"different")
        with (
            patch.object(publisher, "current_beta", return_value=True),
            patch.object(publisher, "command", side_effect=self.docker),
        ):
            with self.assertRaisesRegex(ValueError, "checksum"):
                publisher.publish(self.root, ENV)
        self.assertFalse(
            any(call[:2] in (("docker", "login"), ("docker", "push")) for call in self.calls)
        )

    def test_mismatched_image_identity_refuses_publication(self):
        with (
            patch.object(publisher, "current_beta", return_value=True),
            patch.object(
                publisher, "command", return_value=json.dumps({"Architecture": "arm64"})
            ) as command,
        ):
            with self.assertRaisesRegex(ValueError, "identity mismatch"):
                publisher.publish(self.root, ENV)
            self.assertFalse(any(c.args[:2] == ("docker", "login") for c in command.call_args_list))

    def test_unexpected_index_platform_stops_promotion(self):
        def command(*args, **kwargs):
            if args[:4] == ("docker", "buildx", "imagetools", "inspect"):
                return '{"manifests":[]}'
            return self.docker(*args, **kwargs)

        with (
            patch.object(publisher, "current_beta", return_value=True),
            patch.object(publisher, "command", side_effect=command),
        ):
            with self.assertRaisesRegex(ValueError, "does not match"):
                publisher.publish(self.root, ENV)
        self.assertFalse(self.moving_tag_calls())
