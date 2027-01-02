"""Discovery services and administrator-managed ListenBrainz mappings."""

from fastapi import HTTPException
from pydantic import BaseModel, Field, SecretStr
from . import network, accounts
from .musicbrainz_client import USER_AGENT


class Listener(BaseModel):
    username: str = Field(default="", max_length=100)
    token: SecretStr = Field(default="", max_length=256)
    clear: bool = False


class Settings(BaseModel):
    mapping: dict[str, Listener] = Field(default_factory=dict, max_length=500)
    country: str = Field(default="US", pattern="^[a-zA-Z]{2}$")


def settings():
    saved = accounts.root_repository().load_one("discovery_settings", "services", {})
    if saved.get("provider") != "listenbrainz":
        return {"country": saved.get("country", "US"), "mapping": {}, "revision": "lb-initial"}
    return saved


def listeners():
    return {
        str(a["id"]): a.get("name")
        for a in accounts.users().values()
        if not a.get("disabled") and not a.get("pending_login")
    }


def merged(body):
    previous = settings()["mapping"]
    mapping = {}
    names = set()
    users = listeners()
    for uid, entry in body.mapping.items():
        name = entry.username.strip()
        if not name:
            continue
        if (
            uid not in users
            or name.casefold() in names
            or name in (".", "..")
            or any(c in name for c in "/?#")
        ):
            raise HTTPException(
                422, "Choose a different valid ListenBrainz username for each listener."
            )
        names.add(name.casefold())
        old = previous.get(uid, {})
        token = entry.token.get_secret_value().strip() if entry.token else ""
        if entry.clear:
            token = ""
        elif not token and name.casefold() == old.get("username", "").casefold():
            token = old.get("token", "")
        if token and (not token.isascii() or not token.isprintable() or " " in token):
            raise HTTPException(422, "Check the ListenBrainz token.")
        mapping[uid] = dict(username=name, token=token)
    return dict(provider="listenbrainz", mapping=mapping, country=body.country.upper())


class ServiceError(ValueError):
    def __init__(self, service, status):
        self.status = status
        super().__init__(f"{service} returned HTTP {status}")


def read(url, service, headers=None, **params):
    response = network.get(
        url,
        params=params,
        headers={"User-Agent": USER_AGENT, "Accept": "application/json", **(headers or {})},
        timeout=(4, 12),
        allow_redirects=False,
        _service=service,
        _log_body=False,
        _safe_path="/1/user/.../listens" if service == "ListenBrainz" and "/user/" in url else None,
    )
    if response.status_code != 200:
        error = ServiceError(service, response.status_code)
        if url.endswith("/explore/lb-radio") and response.status_code == 400:
            # Classify the response without storing arbitrary provider text or user data.
            try:
                body = response.json()
            except ValueError:
                body = {}
            if (
                isinstance(body, dict)
                and "cannot parse prompt" in str(body.get("error", "")).lower()
            ):
                error.prompt_rejected = True
        raise error
    return response.json()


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
        prompt=f"artist:({artist})",
        mode=mode,
    )["payload"]["jspf"]
    result = []
    for t in payload["playlist"]["track"]:
        name = t.get("creator")
        if name and name.casefold() != artist.casefold() and name not in result:
            result.append(name)
    return result[:5]


def register(app):
    from . import listenbrainz as lb

    @app.get("/api/settings/listenbrainz")
    def get_settings():
        cfg = settings()
        users = listeners()
        return dict(
            country=cfg["country"],
            accounts=[dict(id=k, name=v) for k, v in users.items()],
            mapping={
                k: dict(username=v["username"], saved=bool(v["token"]))
                for k, v in cfg["mapping"].items()
                if k in users
            },
        )

    def checked(body):
        cfg = merged(body)
        for entry in cfg["mapping"].values():
            try:
                lb.verify(entry)
            except Exception:
                raise HTTPException(
                    502,
                    "Check the ListenBrainz username, token ownership and service availability.",
                ) from None
        return cfg

    @app.post("/api/settings/listenbrainz/reimport")
    def reimport():
        from .jobs import Store

        uid = str(accounts.actor()["id"])
        if not settings()["mapping"].get(uid, {}).get("token"):
            raise HTTPException(422, "Save your own ListenBrainz token for a full import.")
        return {
            "job_id": Store(accounts.root_repository()).enqueue(
                "listenbrainz_sync", {"reimport_uid": uid}
            )
        }

    @app.post("/api/settings/listenbrainz/test")
    def test(body: Settings):
        return {"verified": len(checked(body)["mapping"])}

    @app.put("/api/settings/listenbrainz")
    def save(body: Settings):
        from uuid import uuid4

        value = checked(body)
        value["revision"] = uuid4().hex
        accounts.root_repository().put("discovery_settings", "services", value)
        return {"saved": True}
