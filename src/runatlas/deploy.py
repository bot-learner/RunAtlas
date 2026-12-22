"""Resolve project mounts on the host, then pass a temporary override to Compose."""
import json
import getpass
import os
import subprocess
import sys
from pathlib import Path

PACKAGE = Path(__file__).resolve().parent
HERE = PACKAGE.parents[1] if PACKAGE.parent.name == "src" else PACKAGE
ROOT = HERE.parent
if not __package__:  # run.sh invokes this file directly, even without an installed SDK.
    sys.path.insert(0, str(PACKAGE.parent))

from runatlas.accounts import KEY_PREFIX, recover_admin, setup_code
from runatlas.client import Client
from runatlas.storage import ID, project_dirs
from runatlas.system.platform import compose_identity


def read_env(server=False):
    env = os.environ.copy()
    # Do not promote a personal key from the current training shell to a service token.
    if server and env.get("RUNATLAS_TOKEN", "").startswith(KEY_PREFIX):
        del env["RUNATLAS_TOKEN"]
    settings = HERE / ".env"
    if settings.is_file():
        for line in settings.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            key, sep, value = line.partition("=")
            if not sep or not key.startswith("RUNATLAS_"):
                raise ValueError(f"Invalid setting in {settings}: {key}")
            value = value.strip()
            if len(value) >= 2 and value[0] in "'\"" and value[-1] == value[0]:
                value = value[1:-1]
            env.setdefault(key.strip(), value)
    env.update(compose_identity())
    env.setdefault("RUNATLAS_PORT", "5093")
    if not 1 <= int(env["RUNATLAS_PORT"]) <= 65535:
        raise ValueError("Invalid RUNATLAS_PORT")
    return env


def mounts(root, explicit, create=False):
    # Docker 无法自动跟随挂载目录中指向容器外的链接，单独挂载其实际目标。
    mapping = dict(explicit)
    if root.exists():
        for child in root.iterdir():
            if child.is_symlink() and ID.fullmatch(child.name) and child.name not in mapping:
                target = child.resolve(strict=True)
                if target.is_dir():
                    mapping[child.name] = target
    targets = {}
    volumes = []
    seen = {root}
    for name, path in sorted(mapping.items()):
        if path in seen or (path.parent == root and path.name != name):
            raise ValueError(f"Project {name} shares another project directory: {path}")
        seen.add(path)
        targets[name] = "/projects/" + name
        volumes.append({"type": "bind", "source": str(path).replace("$", "$$"),
                        "target": targets[name], "bind": {"create_host_path": False}})
    if create:
        for directory in seen:
            directory.mkdir(parents=True, exist_ok=True)
            if not os.access(directory, os.W_OK | os.X_OK):
                raise PermissionError(f"No write access: {directory}")
    return {"services": {"runatlas": {"volumes": volumes, "environment": {
        "RUNATLAS_PROJECT_DIRS": json.dumps(targets)}}}}


def main():
    args = sys.argv[1:] or ["up"]
    action = args[0]
    client = action in {"import", "run", "upload", "sync", "login", "logout", "demo", "check"}
    env = read_env(server=not client)
    if args == ["ensure"]:
        local_url = "http://127.0.0.1:" + env["RUNATLAS_PORT"]
        url = env.get("RUNATLAS_URL", local_url).rstrip("/")
        try:
            health = Client(url, token="", timeout=2).request("GET", "/api/health")
        except RuntimeError as exc:
            # Never replace a remote endpoint or restart a running dashboard.
            if url != local_url or not str(exc).startswith("Cannot reach"):
                raise
            action = "up"
        else:
            if health.get("ok") is not True:
                raise ValueError("Unexpected RunAtlas health response")
            print(f"RunAtlas  {url}")
            return 0
    if client:
        if env["RUNATLAS_PORT"] != "5093":
            env.setdefault("RUNATLAS_URL", "http://127.0.0.1:" + env["RUNATLAS_PORT"])
        if action == "check":
            args[0] = "status"
        env["PYTHONPATH"] = str(PACKAGE.parent) + os.pathsep + env.get("PYTHONPATH", "")
        os.execve(sys.executable, [sys.executable, "-m", "runatlas", *args], env)
    os.chdir(ROOT)
    root = Path(env.get("RUNATLAS_DATA_DIR") or "runatlas_data").expanduser().resolve()
    if args == ["setup-code"]:
        print(setup_code(root))
        return 0
    if args == ["reset-admin-password"]:
        print("Resetting the administrator password will revoke admin sessions and the personal API key.")
        password = getpass.getpass("New password: ")
        if password != getpass.getpass("Repeat password: "):
            raise ValueError("Passwords do not match")
        print("Recovered administrator", recover_admin(root, password))
        return 0
    choices = {"up": ["up", "-d", "--build", "--wait"], "down": ["down"],
               "stop": ["stop"], "logs": ["logs", "-f"], "status": ["ps"], "config": ["config"]}
    if args == ["ensure"]:
        choices["up"] = ["up", "-d", "--no-recreate", "--wait", "--wait-timeout", "30"]
    if action not in choices or len(args) != 1:
        raise ValueError("Usage: run.sh [ensure|up|setup-code|reset-admin-password|stop|down|logs|status|config|login|logout|check|demo|import|run|sync|upload ...]")
    env["RUNATLAS_DATA_DIR"] = str(root)
    if action in ("up", "config"):
        overlay = mounts(root, project_dirs(env.get("RUNATLAS_PROJECT_DIRS", "{}")), action == "up")
    else:
        overlay = {"services": {"runatlas": {}}}
    if action == "config" and env.get("RUNATLAS_TOKEN"):
        env["RUNATLAS_TOKEN"] = "REDACTED"
    command = ["docker", "compose", "--env-file", os.devnull, "-f", str(HERE / "compose.yaml"),
               "-f", "-", *choices[action]]
    result = subprocess.run(command, input=json.dumps(overlay), text=True, env=env)
    if result.returncode == 0 and action == "up":
        print("RunAtlas  http://127.0.0.1:" + env["RUNATLAS_PORT"])
    return result.returncode


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, OSError, RuntimeError) as exc:
        sys.exit(f"RunAtlas: {exc}")
    except KeyboardInterrupt:
        sys.exit(130)
