"""Listener exclusions and release evidence for Discover only."""

import re
from datetime import date
from collections import defaultdict, deque
from . import accounts
from .album_catalog import secondary_types
from .user_preferences import normalize

VARIOUS_ID = "89ad4ac3-39f7-470e-963a-56509c546377"
BAD_TITLE = re.compile(r"\b(?:bootlegs?|unofficial|interviews?)\b", re.I)
NON_ALBUM = re.compile(
    r"\b(?:sessions?|compilations?)\b|(?:^|[-:(\[]\s*)(?:single|ep)\s*[)\]]?$", re.I
)


def various(name, ident=""):
    return str(ident).lower() == VARIOUS_ID or re.sub(
        r"[\s.]+", "", str(name or "").casefold()
    ) in {"variousartists", "variousartist", "v/a"}


def official_album(row):
    return (
        row.get("official") is True
        and str(row.get("primary_type") or row.get("type")).casefold() == "album"
        and not secondary_types(row)
        and not NON_ALBUM.search(row.get("album") or row.get("title") or "")
    )


class Rules:
    def __init__(self, repo=None):
        if repo is None:
            # Administrator library reads use the server inventory. Keep personal
            # filters tied to the signed-in listener even on those reads.
            user = accounts.actor()
            with accounts.as_user(
                {k: v for k, v in user.items() if k != "server_context"} if user else None
            ):
                repo = accounts.personal_repository()
        artists = list(repo.load("blocked_artists").values())
        albums = [
            *repo.load("blocked_albums").values(),
            *repo.load("lastfm_history_ignored").values(),
        ]
        self.names = {normalize(a.get("name")) for a in artists if a.get("name")}
        self.artists = {a["mbid"] for a in artists if a.get("mbid")}
        self.groups = {a["mbid"] for a in albums if a.get("mbid")}
        self.albums = {
            (normalize(name), normalize(a.get("album")))
            for a in albums
            for name in [a.get("artist"), *(a.get("artists") or [])]
            if isinstance(name, str)
        }

    def artist(self, name, ident=""):
        return (
            not various(name, ident)
            and ident not in self.artists
            and normalize(name) not in self.names
        )

    def allows(self, row, strict=False):
        title = row.get("album") or row.get("title") or ""
        if (
            BAD_TITLE.search(title)
            or "Interview" in secondary_types(row)
            or row.get("official") is False
        ):
            return False
        if strict and not official_album(row):
            return False
        if any(
            row.get(k) in self.groups
            for k in (
                "mbid",
                "musicbrainz_id",
                "album_id",
                "library_album_id",
                "lidarr_album_mbid",
                "lidarr_album_id",
                "key",
            )
        ):
            return False
        reason = row.get("recommendation_reason") or ""
        prefix = "Because you listen to "
        seed = row.get("seed") or (reason[len(prefix) :] if reason.startswith(prefix) else "")
        if seed and not self.artist(seed):
            return False
        if not self.artist(row.get("artist"), row.get("artist_mbid")):
            return False
        credits = row.get("artists") or []
        if not isinstance(credits, list):
            credits = [credits]
        for credit in [row.get("artist"), *credits]:
            name = credit.get("name") if isinstance(credit, dict) else credit
            if not self.artist(name, credit.get("mbid") if isinstance(credit, dict) else ""):
                return False
            if (normalize(name), normalize(title)) in self.albums:
                return False
        return True


def arrange(rows):
    """Round-robin personalized albums while preserving provider chart order."""
    groups = defaultdict(deque)
    new = []
    other = []
    for row in rows:
        section = row.get("section", "Recommended for you")
        if section == "New releases":
            new.append(row)
        elif section == "Recommended for you":
            groups[normalize(row["artist"])].append(row)
        else:
            other.append(row)
    mixed = []
    day = date.today().toordinal()
    for albums in groups.values():
        if len(albums) > 2:
            albums.rotate(-(day % len(albums)))
    keys = list(groups)
    if len(keys) > 6:
        offset = day % len(keys)
        keys = keys[offset:] + keys[:offset]
    for _ in range(2):
        for key in keys:
            if groups[key]:
                mixed.append(groups[key].popleft())
    return mixed + sorted(new, key=lambda r: r.get("released") or "", reverse=True) + other


def mark_requests(rows):
    rules = Rules()
    for row in rows:
        row["discover_hidden"] = not rules.allows(row)
    return rows
