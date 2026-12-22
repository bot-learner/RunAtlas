"""First-run CLI. Keep user credentials out of command arguments and training logs."""
import getpass
import json
import math
import os
from pathlib import Path
import sys
import tempfile
import time

from . import __version__, init
from .client import Client
from .delivery import Unavailable, outbox
from .connection import config_path, endpoint, read_profile, save_profile


def add_commands(commands):
    login = commands.add_parser("login", help="Check the server and remember its URL and API key")
    target = login.add_mutually_exclusive_group()
    target.add_argument("--url", help="Dashboard address, e.g. http://127.0.0.1:5093")
    target.add_argument("-p", "--port", type=int, help="Connect to the dashboard on this local port")
    login.add_argument("--token-stdin", action="store_true", help="Read one API key from stdin")
    commands.add_parser("logout", help="Forget the saved connection on this machine")
    status = commands.add_parser("status", help="Check connectivity, identity and unsent requests")
    source = status.add_mutually_exclusive_group()
    source.add_argument("--url", help="Check an SDK endpoint instead of the managed service")
    source.add_argument("-p", "--port", type=int, help="Inspect the managed dashboard on this port")
    demo = commands.add_parser("demo", help="Send a small synthetic run with curves, console output and a file")
    target = demo.add_mutually_exclusive_group()
    target.add_argument("--url")
    target.add_argument("-p", "--port", type=int, help="Send the demo to this local port")
    demo.add_argument("--project", default="runatlas-demo")
    demo.add_argument("--name", default="First run")
    demo.add_argument("--steps", type=int, default=40)


def check(client):
    try:
        info = client.request("GET", "/api/client")
    except Unavailable as exc:
        raise RuntimeError(f"Cannot connect to {client.url}. Check the server or SSH port forwarding.") from exc
    except RuntimeError as exc:
        if str(exc).startswith("HTTP 401"):
            raise RuntimeError("Access denied. Run 'runatlas login' with a valid API key.") from exc
        if str(exc).startswith("HTTP 404"):
            raise RuntimeError("This server does not support CLI login. Update the RunAtlas dashboard.") from exc
        raise
    if not isinstance(info, dict) or info.get("service") != "RunAtlas":
        raise RuntimeError("Unexpected reply. Check the RunAtlas server address.")
    return info


def login(args):
    # Probe the public authentication settings before requesting any credentials.
    target = Client(args.url, token="", timeout=5)
    target.url = endpoint(target.url)
    try:
        auth = target.request("GET", "/api/auth/me")
    except Unavailable as exc:
        raise RuntimeError(f"Cannot connect to {target.url}. Check the server or use login --url URL.") from exc
    if not isinstance(auth, dict) or not {"enabled", "token_required"} <= auth.keys():
        raise RuntimeError("Unexpected reply. Check the RunAtlas server address.")
    token = ""
    if args.token_stdin:
        token = sys.stdin.readline().strip()
        if not token:
            raise ValueError("Expected an API key on stdin.")
    elif auth["enabled"] or auth["token_required"]:
        token = os.getenv("RUNATLAS_TOKEN", "")
        if not token:
            if not sys.stdin.isatty():
                raise RuntimeError("Use login --token-stdin or set RUNATLAS_TOKEN to your API key.")
            print(f"Connecting to {target.url}")
            token = getpass.getpass("API key (avatar > My account > Generate key): ").strip()
    client = Client(target.url, token, timeout=5)
    info = check(client)
    save_profile(client.url, client.token)
    print(f"Connected to {client.url} · {info['account']}")
    print(f"Saved {config_path()}")
    active = Client()
    if (active.url, active.token) != (client.url, client.token):
        print("RUNATLAS_URL or RUNATLAS_TOKEN overrides this login in the current shell.")
    print("Next: runatlas demo")


def status(url):
    client = Client(url, timeout=5)
    print(f"Server   {client.url}")
    print(f"SDK      {__version__} · {os.getenv('RUNATLAS_MODE', 'auto')} mode")
    print(f"Pending  {outbox(client).count()} request(s)")
    info = check(client)
    print(f"Online   RunAtlas {info['version']} · {info['account']}")


def logout():
    if config_path().exists():
        read_profile()
        config_path().unlink()
    print("Saved login removed. Server data and offline requests are unchanged.")
    if os.getenv("RUNATLAS_TOKEN") or os.getenv("RUNATLAS_URL"):
        print("RUNATLAS_URL and RUNATLAS_TOKEN still apply if set.")


def demo(args):
    if not 1 <= args.steps <= 1000:
        raise ValueError("Use between 1 and 1000 demo steps.")
    if os.getenv("RUNATLAS_MODE") == "offline":
        raise ValueError("The demo needs an online connection. Unset RUNATLAS_MODE=offline to run it.")
    client = Client(args.url, timeout=5)
    check(client)
    # Use the real SDK, but do not sample the training host's GPUs or replay any pending jobs.
    with init(args.project, args.name, url=client.url, token=client.token, mode="online",
              config={"steps":args.steps, "synthetic":True}, tags=["demo"], console=True,
              capture_environment=False) as run:
        print(f"Open {run.url}", flush=True)
        for step in range(1, args.steps + 1):
            x = step / args.steps
            loss = round(1.6 * math.exp(-4*x) + .08 + .035*math.sin(step), 4)
            acc = round(.96 - .72 * math.exp(-3*x) + .01*math.cos(step), 4)
            run.log({"train/loss":loss, "train/accuracy":acc}, step=step)
            print(f"Step {step}/{args.steps}  loss={loss:.4f}  accuracy={acc:.4f}", flush=True)
            time.sleep(.1)
        with tempfile.TemporaryDirectory() as tmp:
            report = Path(tmp) / "demo.json"
            report.write_text(json.dumps({"synthetic":True, "steps":args.steps, "loss":loss,
                                         "accuracy":acc}, indent=2), encoding="utf-8")
            run.save(report)
    print(f"Finished · {run.url}")
