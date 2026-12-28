"""Admin-curated sources that users can opt into as their own Plex copies."""

import hashlib
import json
from .source_names import clean
from fastapi import HTTPException
from pydantic import BaseModel, Field
from .accounts import actor, root_repository
from .lidarr import state_put


def canonical(url):
    from .playlist_urls import canonical_playlist

    return canonical_playlist(url)[1]


def shared_source(playlist, sources=None):
    """Keep the account's original mapping key even across provider changes."""
    if playlist.get("source") == "text" or playlist.get("shared_id") == "":
        return None
    if sources is None:
        sources = root_repository().load("shared_playlists")
    if "shared_id" in playlist:
        key = playlist["shared_id"]
        return dict(sources[key], shared_id=key) if key in sources else None
    # Before 113, registration by provider and playlist ID defined subscription.
    from .config import Config
    from .playlist_urls import canonical_playlist

    for key, row in sources.items():
        if row.get("explicit_subscriptions"):
            continue
        try:
            service, url = canonical_playlist(row.get("initial_url") or row["url"])
        except (KeyError, ValueError):
            continue
        if service == playlist.get("source") and Config._extract_id(url, service) == playlist.get(
            "source_id"
        ):
            return dict(row, shared_id=key)
    return None


def resolve(playlist, sources=None):
    shared = shared_source(playlist, sources)
    url = playlist.get("applied_url") or playlist.get("source_url", "")
    if not shared:
        return url, None
    return shared["url"], shared


def apply_shared(playlist, shared, url):
    if not shared:
        return
    custom = playlist.get("custom_name", "")
    if (
        "shared_id" not in playlist
        and custom == shared.get("initial_name", shared["name"])
        and not playlist.get("personal_name")
    ):
        custom = ""
    playlist.update(
        shared_id=shared["shared_id"],
        applied_url=url,
        custom_name=custom,
        shared_name=shared["name"] if shared.get("custom_name") else "",
    )


def register(app):
    class Source(BaseModel):
        url: str = Field(max_length=1000)
        name: str = Field(min_length=1, max_length=200)
        custom_name: bool = True

    class Rename(BaseModel):
        url: str | None = Field(default=None, max_length=1000)
        name: str | None = Field(max_length=200)

    class Lookup(BaseModel):
        url: str = Field(max_length=1000)

    @app.post("/api/shared-playlists/metadata")
    def metadata(body: Lookup):
        if not actor() or not actor().get("admin"):
            raise HTTPException(403, "Administrator access required.")
        from . import network
        from urllib.parse import urlsplit
        from bs4 import BeautifulSoup
        from .config import Config

        url = Config._normalize_url_input(body.url)
        parsed = urlsplit(url)
        if (
            parsed.scheme != "https"
            or parsed.hostname not in ("music.apple.com", "open.spotify.com")
            or parsed.username
            or parsed.password
        ):
            raise HTTPException(422, "Enter a public Spotify or Apple Music HTTPS playlist URL.")
        try:
            response = network.get(url, timeout=(5, 15), allow_redirects=False)
            response.raise_for_status()
            page = BeautifulSoup(response.content, "html.parser")
            tag = page.find("meta", property="og:title")
            name = tag.get("content", "").strip() if tag else ""
            if not name:
                raise ValueError("No playlist name found")

            name = clean(name)
            return {"name": name}
        except (network.RequestException, ValueError):
            raise HTTPException(502, "Could not fetch the source name. Enter a name manually.")

    @app.get("/api/shared-playlists")
    def listing():
        from .api import _config, _source_for_url
        from .config import Config

        config = _config(read_only=True, namespaces=[])
        registered = {(p["source"], p["source_id"]) for p in config.config.get("playlists", [])}
        from .api import job_store

        pending = {
            j.get("payload", {}).get("url")
            for j in job_store()._rows(
                "SELECT payload FROM jobs WHERE action='add' AND status IN ('queued','running','cancelling')"
            )
        }
        rows = []
        sources = root_repository().load("shared_playlists")
        linked = {}
        for playlist in config.config.get("playlists", []):
            shared = shared_source(playlist, sources)
            if shared:
                copy = dict(playlist)
                apply_shared(copy, shared, shared["url"])
                linked[shared["shared_id"]] = copy.get("custom_name", "")
        for key, value in sources.items():
            value = dict(value)
            # Older entries lack provenance: clean display only; leave stored custom text intact.
            if value.get("custom_name") is not True:
                value["name"] = clean(value.get("name"))
            try:
                source, url, _ = _source_for_url(value["url"])
                subscribed = (
                    key in linked
                    or (source, Config._extract_id(url, source)) in registered
                    or value["url"] in pending
                )
            except Exception:
                subscribed = False
            rows.append(
                {
                    "id": key,
                    "url": value["url"],
                    "name": value["name"],
                    "custom_name": value.get("custom_name"),
                    "subscribed": subscribed,
                    "personal_name": linked.get(key),
                }
            )
        return rows

    @app.get("/api/shared-playlists/{key}/preview")
    def preview(key: str):
        source = root_repository().load_one("shared_playlists", key)
        if not source:
            raise HTTPException(404, "Shared source not found")
        from .api import _source_for_url
        from .discover import availability
        import time

        cached = root_repository().load_one("shared_preview", key, {})
        if (
            cached.get("expires", 0) < time.time()
            or cached.get("url", source.get("initial_url", source["url"])) != source["url"]
        ):
            _, url, service = _source_for_url(source["url"])
            try:
                tracks, metadata = service.get_playlist_tracks(url, fetch_artwork=False)
            except Exception as exc:
                raise HTTPException(
                    502, "Could not load this source playlist. Try again later."
                ) from exc
            cached = {
                "url": source["url"],
                "tracks": tracks,
                "name": clean(metadata.get("name") or source["name"]),
                "expires": time.time() + 300,
            }
            state_put(root_repository(), "shared_preview", key, cached)
        tracks = cached["tracks"]
        albums = availability(
            [{"artist": t.get("artist", ""), "album": t.get("album", "")} for t in tracks],
            apply_preferences=False,
        )
        index = {(a["artist"], a["album"]): a["availability"] for a in albums}
        return {
            "name": source["name"]
            if source.get("custom_name")
            else clean(source["name"]) or cached["name"],
            "tracks": [
                {
                    **t,
                    "availability": index.get((t.get("artist", ""), t.get("album", "")), "Unknown"),
                }
                for t in tracks
            ],
        }

    @app.post("/api/shared-playlists")
    def publish(body: Source):
        if not actor() or not actor().get("admin"):
            raise HTTPException(403, "Only an administrator can publish shared playlist sources.")
        from .api import _source_for_url

        try:
            canonical(body.url)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        _source_for_url(body.url)
        if any(
            canonical(body.url)
            in {canonical(v["url"]), canonical(v.get("initial_url") or v["url"])}
            for v in root_repository().load("shared_playlists").values()
        ):
            raise HTTPException(409, "This playlist is already shared. Use Edit shared source.")
        key = hashlib.sha256(body.url.encode()).hexdigest()
        state_put(
            root_repository(),
            "shared_playlists",
            key,
            {**body.model_dump(), "explicit_subscriptions": True},
        )
        return {"id": key}

    @app.put("/api/shared-playlists/{key}/name")
    def rename(key: str, body: Rename):
        if not actor() or not actor().get("admin"):
            raise HTTPException(403, "Administrator access required.")
        repo = root_repository()
        source = repo.load_one("shared_playlists", key)
        if not source:
            raise HTTPException(404, "Shared source not found")
        url = body.url.strip() if body.url is not None else source["url"]
        try:
            target = canonical(url)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        changed = target != canonical(source["url"])
        if changed:
            from .api import _source_for_url

            _, checked_url, provider = _source_for_url(url)
            try:
                tracks, info = provider.get_playlist_tracks(checked_url, fetch_artwork=False)
                from .source_observations import validate

                validate(repo, key, tracks, info)
                if not tracks:
                    raise ValueError()
            except Exception as exc:
                raise HTTPException(
                    422, "Could not verify a readable, nonempty source playlist. No changes saved."
                ) from exc
        original = source.get("original_name")
        if not original and source.get("custom_name") is False:
            original = clean(source["name"])
        if changed:
            original = clean(info.get("name")) or None
        if body.name is None:
            # Legacy custom names have no stored provider title. Resolve outside the write lock.
            name = original or metadata(Lookup(url=url))["name"]
            original = name
        else:
            name = body.name.strip()
        if not name or len(name) > 200:
            raise HTTPException(422, "Enter a playlist name between 1 and 200 characters.")
        updated = {
            **source,
            "url": url,
            "initial_url": source.get("initial_url", source["url"]),
            "initial_name": source.get("initial_name", source["name"]),
            "name": name,
            "custom_name": body.name is not None,
            "original_name": original,
        }
        with repo.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            for (raw,) in db.execute(
                "SELECT value FROM state WHERE namespace='shared_playlists' AND key!=?", (key,)
            ):
                other = json.loads(raw)
                if target in {
                    canonical(other["url"]),
                    canonical(other.get("initial_url") or other["url"]),
                }:
                    raise HTTPException(409, "Another shared source already uses that playlist.")
            current = db.execute(
                "SELECT value FROM state WHERE namespace='shared_playlists' AND key=?", (key,)
            ).fetchone()
            if not current or json.loads(current[0]) != source:
                raise HTTPException(409, "Shared source changed. Reload and try again.")
            db.execute(
                "UPDATE state SET value=? WHERE namespace='shared_playlists' AND key=?",
                (json.dumps(updated), key),
            )
        return {"id": key, "url": url, "name": name, "custom_name": updated["custom_name"]}

    @app.delete("/api/shared-playlists/{key}")
    def remove(key: str):
        if not actor() or not actor().get("admin"):
            raise HTTPException(403, "Administrator access required.")
        with root_repository().connect() as db:
            db.execute("DELETE FROM state WHERE namespace='shared_playlists' AND key=?", (key,))
        return {"removed": True}

    @app.post("/api/shared-playlists/{key}/subscribe", status_code=202)
    def subscribe(key: str):
        source = root_repository().load_one("shared_playlists", key)
        if not source:
            raise HTTPException(404, "Shared source not found")
        from .api import queue_job, JobRequest

        return queue_job(
            JobRequest(
                action="add",
                payload={
                    "url": source["url"],
                    "shared_id": key,
                    "name": source["name"] if source.get("custom_name") else "",
                    "sync_mode": "inherit",
                },
            )
        )
