"""Per-user dashboard lifecycle. Control files are never served over HTTP."""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import secrets
import signal
import subprocess
import sys
import tempfile
import threading
import time

from . import onboarding, server
from .connection import config_path, resolve
from .access import configure, settings


def directory():
    return Path(os.getenv("RUNATLAS_STATE_DIR") or config_path().parent / "services").expanduser().resolve()


def port_number(port):
    value = int(port if port is not None else os.getenv("RUNATLAS_PORT", "5093"))
    if not 1 <= value <= 65535:
        raise ValueError("Port must be between 1 and 65535.")
    return value


def data_path(root):
    return Path(root or os.getenv("RUNATLAS_DATA_DIR") or "runatlas_data").expanduser().resolve()


def atomic(path, data):
    f = tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False, encoding="utf-8")
    try:
        with f:
            json.dump(data, f)
        os.replace(f.name, path)
    finally:
        Path(f.name).unlink(missing_ok=True)


@contextmanager
def lock(path):
    # The OS releases the lock on crash. Never signal a process by a recycled PID.
    with path.open("a+b") as file:
        try:
            if os.name == "nt":
                import msvcrt
                file.seek(0)
                msvcrt.locking(file.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(file, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except (PermissionError, BlockingIOError):
            yield False
        else:
            yield True


class Instance:
    def __init__(self, port):
        self.port = port_number(port)
        self.dir = directory()
        self.path = self.dir / f"{self.port}.json"
        self.log = self.dir / f"{self.port}.log"
        self.lock = self.dir / f"{self.port}.lock"

    def prepare(self):
        self.dir.mkdir(parents=True, mode=0o700, exist_ok=True)
        if os.name == "posix":
            st = self.dir.stat()
            if st.st_uid != os.getuid() or st.st_mode & 0o077:
                raise RuntimeError(f"Use a private RUNATLAS_STATE_DIR (mode 700). Check {self.dir}")

    def read(self):
        if not self.path.is_file():
            return None
        self.prepare()
        with lock(self.lock) as free:
            if free:
                return None
            try:
                return json.loads(self.path.read_text(encoding="utf-8"))
            except FileNotFoundError:
                return None

    def request(self, info, action):
        # A stop request from a previous launch must not affect a new instance.
        return self.dir / (info["session"] + "." + action)

    def supervise(self, httpd):
        from . import __version__
        info = dict(port=self.port, pid=os.getpid(), version=__version__, session=secrets.token_hex(16),
                    url=f"http://127.0.0.1:{self.port}", root=str(httpd.accounts.store_for("owner").root),
                    projects={k: str(v) for k, v in httpd.accounts.store_for("owner").overrides.items()},
                    protected=bool(httpd.accounts.token), security=settings())
        stopping = threading.Event()
        previous = signal.signal(signal.SIGTERM, lambda *_: stopping.set())
        listener = threading.Thread(target=httpd.serve_forever, args=(.15,), daemon=True)
        listener.start()
        stop = self.request(info, "stop")
        try:
            atomic(self.path, info)
            while not stop.exists() and not stopping.wait(.25):
                pass
        finally:
            httpd.shutdown()
            listener.join()
            self.path.unlink(missing_ok=True)
            stop.unlink(missing_ok=True)
            signal.signal(signal.SIGTERM, previous)

    def foreground(self, root):
        self.prepare()
        with lock(self.lock) as free:
            if not free:
                raise RuntimeError(f"RunAtlas is already running on port {self.port}.")
            self.path.unlink(missing_ok=True)
            server.serve("127.0.0.1", self.port, root, run=self.supervise)

    def background(self, root):
        self.prepare()
        args = [sys.executable, "-m", "runatlas", "serve", "--port", str(self.port), "--data-dir", str(root)]
        kwargs = {"start_new_session": True}
        if os.name == "nt":
            kwargs = {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.DETACHED_PROCESS}
        with self.log.open("ab") as log:
            proc = subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=log, stderr=log, **kwargs)
        deadline = time.monotonic() + 20
        while proc.poll() is None and time.monotonic() < deadline:
            info = self.read()
            if info and info["pid"] == proc.pid:
                return info
            time.sleep(.1)
        if proc.poll() is None:
            proc.terminate()
        raise RuntimeError(f"Could not start RunAtlas on port {self.port}. Check port usage and {self.log}")

    def stop(self, info):
        self.request(info, "stop").touch(mode=0o600)
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            current = self.read()
            if not current or current["session"] != info["session"]:
                return
            time.sleep(.1)
        raise RuntimeError(f"Timed out waiting for stop. Check {self.log}")


def describe(info):
    print(f"Local    {info['url']} · PID {info['pid']} · RunAtlas {info['version']}")
    print(f"Data     {info['root']}")


def start(args):
    root = data_path(args.data_dir)
    configure(args)
    port = port_number(args.port)
    if args.host not in ("127.0.0.1", "localhost"):
        if args.background:
            raise ValueError("Background serving requires a loopback address.")
        return server.serve(args.host, port, root)
    instance = Instance(port)
    info = instance.read()
    if info:
        if (args.data_dir or os.getenv("RUNATLAS_DATA_DIR")) and root != Path(info["root"]):
            raise RuntimeError(f"Port {instance.port} already serves {info['root']}. Choose another --port.")
        if info.get("security", {}) != settings() and settings():
            raise RuntimeError("Security settings have changed. Stop this instance before restarting it.")
        return describe(info)
    if args.background:
        return describe(instance.background(root))
    return instance.foreground(root)


def stop(args):
    instance = Instance(args.port)
    info = instance.read()
    if not info:
        print(f"No managed RunAtlas on port {instance.port}. No other process was stopped.")
        return
    instance.stop(info)
    print("RunAtlas stopped. Data retained.")


def blocklist(args):
    from .access import block_file, networks, read_blocks
    if args.data_dir:
        if args.port is not None:
            raise ValueError("Choose --port or --data-dir.")
        root = data_path(args.data_dir)
    else:
        info = Instance(args.port).read()
        if not info:
            raise RuntimeError("No managed service on this port. Specify the existing --data-dir instead.")
        root = Path(info["root"])
    path = block_file(root)
    if not path.parent.is_dir():
        raise ValueError(f"No initialized RunAtlas directory at {root}")
    with lock(path.with_suffix(".lock")) as acquired:
        if not acquired:
            raise RuntimeError("Another blocklist update is in progress.")
        entries = read_blocks(path)
        if args.mode == "list":
            if args.address:
                raise ValueError("Use blocklist list without an address.")
            print(f"Persistent IP blocks · {path}")
        else:
            items = networks(args.address or "")
            if len(items) != 1:
                raise ValueError("Provide one IP address or CIDR.")
            if args.mode == "add":
                entries.update(items)
            else:
                entries.difference_update(items)
            if len(entries) > 1024:
                raise ValueError("Too many IP blocks")
            tmp = tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False, encoding="utf-8")
            try:
                with tmp:
                    for item in sorted(map(str, entries)):
                        print(item, file=tmp)
                os.replace(tmp.name, path)
            finally:
                Path(tmp.name).unlink(missing_ok=True)
            print(f"Updated {path}. Applies to new connections within one second.")
        for entry in sorted(map(str, entries)):
            print(entry)


def status(args):
    if args.url:
        return onboarding.status(args.url)
    instance = Instance(args.port)
    info = instance.read()
    if info:
        describe(info)
        if args.port is not None:
            return
        url, _ = resolve()
        if url == "http://127.0.0.1:5093" and instance.port != 5093:
            return
        if url == info["url"]:
            try:
                return onboarding.status(url)
            except RuntimeError as exc:
                if not str(exc).startswith("Access denied"):
                    raise
                print(exc)
                return
    elif args.port is not None:
        print(f"No managed RunAtlas on port {instance.port}.")
        return
    try:
        onboarding.status(None)
    except RuntimeError as exc:
        if not (instance.lock.exists() and resolve()[0] == f"http://127.0.0.1:{instance.port}"
                and str(exc).startswith("Cannot connect")):
            raise
        print("Local    RunAtlas stopped")
