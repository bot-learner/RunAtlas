"""Private, per-user CLI settings shared by the Python client."""
import json
import os
from pathlib import Path
import tempfile
from urllib.parse import urlsplit

DEFAULT_URL = "http://127.0.0.1:5093"


def config_path():
    home = Path(os.getenv("XDG_CONFIG_HOME") or "~/.config").expanduser()
    return Path(os.getenv("RUNATLAS_CONFIG") or home / "runatlas/config.json").expanduser()


def endpoint(value):
    value = value.strip().rstrip("/")
    parts = urlsplit(value)
    if (parts.scheme not in {"http", "https"} or not parts.hostname or parts.username is not None
            or parts.query or parts.fragment or parts.path or parts.port == 0
            or any(c.isspace() or c == "\\" for c in value)):
        raise ValueError("Use the RunAtlas server address, e.g. http://127.0.0.1:5093")
    return value


def read_profile():
    path = config_path()
    try:
        with path.open(encoding="utf-8") as stream:
            if os.name == "posix" and os.fstat(stream.fileno()).st_mode & 0o077:
                raise RuntimeError(f"RunAtlas settings must be private. Set permissions to 600 on {path}")
            data = json.load(stream)
        if not isinstance(data, dict) or not all(isinstance(data.get(k), str) for k in ("url", "token")):
            raise ValueError
        return endpoint(data["url"]), data["token"]
    except FileNotFoundError:
        return DEFAULT_URL, ""
    except (ValueError, TypeError) as exc:
        raise RuntimeError(f"Invalid RunAtlas settings at {path}. Run 'runatlas login --url URL' to replace them.") from exc


def resolve(url=None, token=None):
    """Explicit settings > environment > login. Never forward a saved key to another host."""
    url = (url or os.getenv("RUNATLAS_URL") or "").rstrip("/")
    if token is None:
        token = os.getenv("RUNATLAS_TOKEN")
    if url and token is not None:
        return url, token
    saved_url, saved_key = read_profile()
    target = url or saved_url
    if token is None:
        token = saved_key if target == saved_url else ""
    return target, token


def save_profile(url, token):
    path = config_path()
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    tmp = tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, delete=False)
    try:
        with tmp:
            json.dump({"url": endpoint(url), "token": token}, tmp)
        os.replace(tmp.name, path)
    finally:
        Path(tmp.name).unlink(missing_ok=True)
