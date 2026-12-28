"""Read-only discovery adapters. Keep playback identities local to the server."""

from collections import defaultdict
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit
from fastapi import HTTPException
from pydantic import BaseModel, Field
from . import network, accounts
from .musicbrainz_client import USER_AGENT


class Settings(BaseModel):
    enabled: bool = False
    url: str = Field(default="", max_length=512)
    api_key: str = Field(default="", max_length=256)
    listenbrainz_token: str = Field(default="", max_length=256)
    clear_token: bool = False
    clear_key: bool = False
    mapping: dict[str, str] = Field(default_factory=dict, max_length=500)
    plex_mapping: dict[str, str] = Field(default_factory=dict, max_length=500)
    country: str = Field(default="US", pattern="^[a-zA-Z]{2}$")


def settings():
    return {
        **Settings().model_dump(),
        **accounts.root_repository().load_one("discovery_settings", "services", {}),
    }


def merged(body):
    previous = settings()
    value = body.model_dump()
    url = body.url.strip().rstrip("/")
    try:
        parsed = urlsplit(url)
        if url and (
            parsed.scheme not in ("http", "https")
            or not parsed.hostname
            or parsed.username is not None
            or parsed.query
            or parsed.fragment
            or "\\" in url
            or any(c.isspace() for c in url)
            or parsed.port == 0
        ):
            raise ValueError
    except ValueError:
        raise HTTPException(
            422,
            "Enter a complete Tracearr HTTP or HTTPS URL without credentials, query or fragment.",
        ) from None
    value.update(url=url, country=body.country.upper())
    for key, clear in (("api_key", "clear_key"), ("listenbrainz_token", "clear_token")):
        if value.pop(clear):
            value[key] = ""
        elif not value[key].strip() and (key != "api_key" or url == previous["url"]):
            value[key] = previous[key]
        else:
            value[key] = value[key].strip()
        if any(c.isspace() for c in value[key]):
            raise HTTPException(422, "Check the credential format.")
    if value["enabled"] and not (url and value["api_key"]):
        raise HTTPException(422, "Enter a Tracearr URL and key or turn off Tracearr.")
    for k in ("mapping", "plex_mapping"):
        ids = {a: b for a, b in value[k].items() if b}
        if len(ids) != len(set(ids.values())) or any(
            len(b) > 100 or (k == "plex_mapping" and not b.isdecimal()) for b in ids.values()
        ):
            raise HTTPException(422, "Choose a separate valid history account for each user.")
        value[k] = ids
    if any(
        value["plex_mapping"].get(str(a["id"])) == "1" and not accounts.is_owner(a)
        for a in accounts.users().values()
    ):
        raise HTTPException(422, "Plex account 1 is reserved for the server owner.")
    return value


def read(url, service, headers=None, **params):
    response = network.get(
        url,
        params=params,
        headers={"User-Agent": USER_AGENT, "Accept": "application/json", **(headers or {})},
        timeout=(4, 12),
        allow_redirects=False,
        _service=service,
        _log_body=False,
    )
    if response.status_code != 200:
        raise ValueError(f"{service} returned HTTP {response.status_code}")
    return response.json()


def tracearr(cfg, pages=25):
    if not cfg["url"] or not cfg["api_key"]:
        raise ValueError("Missing settings")
    start = (datetime.now(timezone.utc) - timedelta(days=90)).date().isoformat()
    profiles = {}
    history = defaultdict(list)
    for page in range(1, pages + 1):
        data = read(
            cfg["url"] + "/api/v1/public/history",
            "Tracearr",
            {"Authorization": "Bearer " + cfg["api_key"]},
            mediaType="track",
            page=page,
            pageSize=100,
            startDate=start,
        )
        rows = data["data"]
        for item in rows:
            if item.get("mediaType") != "track":
                continue
            user = item["user"]
            key = f"{item['serverId']}:{user['id']}"
            profiles[key] = f"{user['username']} · {item['serverName']}"
            if not item.get("stoppedAt") or not item.get("artistName"):
                continue
            if not item.get("watched") and (item.get("durationMs") or 0) < 30000:
                continue
            history[key].append(
                (
                    item["artistName"],
                    item.get("albumName") or "",
                    item.get("mediaTitle") or "",
                    item["stoppedAt"],
                )
            )
        if len(rows) < 100 or page * 100 >= data["meta"]["total"]:
            break
    return profiles, history


def plex_history(plex):
    history = defaultdict(list)
    if not all(plex.get(k) for k in ("url", "token", "music_library_key")):
        return history
    cutoff = int((datetime.now(timezone.utc) - timedelta(days=90)).timestamp())
    for offset in range(0, 2500, 100):
        container = read(
            plex["url"].rstrip("/") + "/status/sessions/history/all",
            "Plex",
            {"X-Plex-Token": plex["token"]},
            librarySectionID=plex["music_library_key"],
            type=10,
            sort="viewedAt:desc",
            **{"X-Plex-Container-Start": offset, "X-Plex-Container-Size": 100},
        )["MediaContainer"]
        rows = container.get("Metadata") or []
        if int(container.get("offset", offset)) != offset:
            break
        for item in rows:
            if (
                item.get("type") != "track"
                or str(item.get("librarySectionID")) != str(plex["music_library_key"])
                or not item.get("grandparentTitle")
                or int(item.get("viewedAt") or 0) < cutoff
            ):
                continue
            history[str(item.get("accountID"))].append(
                (
                    item["grandparentTitle"],
                    item.get("parentTitle", ""),
                    item.get("title", ""),
                    item["viewedAt"],
                )
            )
        if (
            len(rows) < 100
            or offset + 100 >= int(container.get("totalSize", 2500))
            or int(rows[-1].get("viewedAt") or 0) < cutoff
        ):
            break
    return history


def charts(country):
    rows = read(
        f"https://rss.marketingtools.apple.com/api/v2/{country.lower()}/music/most-played/100/albums.json",
        "Apple Music",
    )["feed"]["results"]
    return [
        dict(
            artist=r["artistName"],
            album=r["name"],
            artwork=r.get("artworkUrl100", ""),
            section="Trending now",
            recommendation_reason=f"#{i} in {country} · Apple Music",
        )
        for i, r in enumerate(rows, 1)
    ]


def radio(artist, mode, token):
    payload = read(
        "https://api.listenbrainz.org/1/explore/lb-radio",
        "ListenBrainz",
        {"Authorization": "Token " + token},
        prompt="artist:" + artist,
        mode=mode,
    )["payload"]["jspf"]
    result = []
    for t in payload["playlist"]["track"]:
        name = t.get("creator")
        if name and name.casefold() != artist.casefold() and name not in result:
            result.append(name)
    return result[:5]


def register(app):
    @app.get("/api/settings/tracearr")
    def get_settings():
        value = settings()
        for key in ("api_key", "listenbrainz_token"):
            value[key + "_saved"] = bool(value.pop(key))
        value["accounts"] = [
            {"id": str(a["id"]), "name": a.get("name"), "owner": accounts.is_owner(a)}
            for a in accounts.users().values()
            if not a.get("disabled")
        ]
        return value

    @app.post("/api/settings/tracearr/test")
    def test(body: Settings):
        cfg = merged(body)
        try:
            profiles, _ = tracearr(cfg)
        except Exception:
            raise HTTPException(
                502,
                "Could not read Tracearr music history. Check the URL, key and public API access.",
            ) from None
        return {"profiles": profiles}

    @app.put("/api/settings/tracearr")
    def save(body: Settings):
        from uuid import uuid4

        value = merged(body)
        value["revision"] = uuid4().hex
        accounts.root_repository().put("discovery_settings", "services", value)
        return {"saved": True}
