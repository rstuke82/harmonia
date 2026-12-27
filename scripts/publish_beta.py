"""Promote two verified native runtime images; never rebuild or publish stable."""

import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

from harmonia import __build__, __version__

REPOSITORY = "rstuke82/harmonia"
IMAGE = f"ghcr.io/{REPOSITORY}"
RUNNERS = {"amd64": "ubuntu-24.04", "arm64": "ubuntu-24.04-arm"}
DIGEST = r"sha256:[0-9a-f]{64}"


def command(*args, capture=False, stdin=None):
    response = subprocess.run(
        args, check=True, text=True, input=stdin, stdout=subprocess.PIPE if capture else None
    )
    return response.stdout.strip() if capture else None


def current_beta(revision):
    return (
        command(
            "gh",
            "api",
            f"repos/{REPOSITORY}/git/ref/heads/beta",
            "--jq",
            ".object.sha",
            capture=True,
        )
        == revision
    )


def verified_archive(root, runner):
    directory = root / f"verified-image-{runner}"
    archive = directory / "image.tar"
    expected = (directory / "image.tar.sha256").read_text().split()[0]
    with archive.open("rb") as stream:
        actual = hashlib.file_digest(stream, "sha256").hexdigest()
    if actual != expected:
        raise ValueError(f"Verified image checksum mismatch: {runner}")
    return archive


def stage_images(root, revision):
    """Check both archived images and stage local tags before registry login."""
    staged = {}
    for architecture, runner in RUNNERS.items():
        archive = verified_archive(root, runner)
        command("docker", "load", "-i", str(archive))
        image = json.loads(
            command(
                "docker", "image", "inspect", "harmonia:ci", "--format", "{{json .}}", capture=True
            )
        )
        labels = image.get("Config", {}).get("Labels", {}) or {}
        if (
            image.get("Os") != "linux"
            or image.get("Architecture") != architecture
            or labels.get("org.opencontainers.image.revision") != revision
            or labels.get("org.opencontainers.image.version") != __version__
            or labels.get("io.harmonia.build") != __build__
            or labels.get("org.opencontainers.image.source") != f"https://github.com/{REPOSITORY}"
        ):
            raise ValueError(f"Verified image identity mismatch: {architecture}")
        tag = f"{IMAGE}:sha-{revision}-{architecture}"
        command("docker", "tag", "harmonia:ci", tag)
        staged[architecture] = tag
    return staged


def push_image(tag):
    output = command("docker", "push", tag, capture=True)
    print(output, flush=True)
    digests = re.findall(rf"\bdigest:\s+({DIGEST})\b", output)
    if not digests:
        raise ValueError(f"Registry push did not return an image digest: {tag}")
    return digests[-1]


def inspect_index(reference, digests):
    manifest = json.loads(
        command("docker", "buildx", "imagetools", "inspect", "--raw", reference, capture=True)
    )
    descriptors = manifest.get("manifests", [])
    expected = {("linux", architecture, digest) for architecture, digest in digests.items()}
    actual = {
        (
            row.get("platform", {}).get("os"),
            row.get("platform", {}).get("architecture"),
            row.get("digest"),
        )
        for row in descriptors
    }
    if len(descriptors) != len(expected) or actual != expected:
        raise ValueError("Published image index does not match the two verified native images")


def publish(root, env):
    # Defense in depth: PRs, fork repositories, and other refs can never publish.
    if (
        env.get("GITHUB_REPOSITORY") != REPOSITORY
        or env.get("GITHUB_REF") != "refs/heads/beta"
        or env.get("GITHUB_EVENT_NAME") not in {"push", "workflow_dispatch"}
    ):
        raise ValueError("Publishing is restricted to the Harmonia beta branch")
    revision = env.get("GITHUB_SHA", "")
    if not re.fullmatch(r"[0-9a-f]{40}", revision):
        raise ValueError("Expected a full Git commit SHA")
    if (
        not re.fullmatch(r"\d+\.\d+\.\d+\.\d+", __version__)
        or __version__.split(".")[-1] != __build__
    ):
        raise ValueError("Unexpected Harmonia beta version or build number")
    if not current_beta(revision):
        print("Skipping publication: beta has moved to a newer revision.")
        return False

    staged = stage_images(root, revision)
    command(
        "docker",
        "login",
        "ghcr.io",
        "--username",
        env["GITHUB_ACTOR"],
        "--password-stdin",
        stdin=env["GH_TOKEN"] + "\n",
    )
    try:
        digests = {architecture: push_image(tag) for architecture, tag in staged.items()}
        with tempfile.TemporaryDirectory() as directory:
            metadata = Path(directory) / "index.json"
            command(
                "docker",
                "buildx",
                "imagetools",
                "create",
                "--tag",
                f"{IMAGE}:sha-{revision}",
                "--metadata-file",
                str(metadata),
                *(f"{IMAGE}@{digest}" for digest in digests.values()),
            )
            index = json.loads(metadata.read_text())["containerimage.descriptor"]["digest"]
        if not re.fullmatch(DIGEST, index):
            raise ValueError("Registry did not return a valid multi-platform index digest")
        reference = f"{IMAGE}@{index}"
        inspect_index(reference, digests)

        # Failed checks, stale reruns and new pushes must not roll back the moving beta tag.
        if not current_beta(revision):
            print("Skipping beta and version tags: beta changed during publication.")
            return False
        command(
            "docker",
            "buildx",
            "imagetools",
            "create",
            "--tag",
            f"{IMAGE}:{__version__}",
            "--tag",
            f"{IMAGE}:beta",
            reference,
        )
        inspect_index(f"{IMAGE}:beta", digests)
        print(f"Published {__version__}: {reference}")
        return True
    finally:
        command("docker", "logout", "ghcr.io")


if __name__ == "__main__":
    publish(Path(sys.argv[1]), os.environ)
