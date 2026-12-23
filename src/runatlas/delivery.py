"""Ordered, disk-backed retries for SDK writes. No training data is cached on a healthy connection."""
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import sys
import threading
import time
import uuid
import weakref

from .accounts import KEY_PREFIX
from .storage import identifier, metric_points, prepare_start


class Unavailable(RuntimeError):
    """A network or transient HTTP failure, including a lost acknowledgement."""


class RateLimited(Unavailable):
    """The server asked us to pause before resending the same event."""

    def __init__(self, message, retry_after):
        super().__init__(message)
        try:
            self.delay = max(1, int(retry_after))
        except (ValueError, TypeError):
            self.delay = 1


_queues = weakref.WeakValueDictionary()
_lock = threading.Lock()


def outbox(client):
    # Only share a worker within this process and destination. Never persist authorization headers.
    base = Path(os.getenv("RUNATLAS_CACHE_DIR", "~/.cache/runatlas")).expanduser().absolute()
    root = base / hashlib.sha256(client.url.encode()).hexdigest()[:24]
    # One offline queue per personal key. Legacy deployments retain their existing cache.
    if client.token.startswith(KEY_PREFIX):
        root /= "account-" + hashlib.sha256(client.token.encode()).hexdigest()[:24]
    key = (os.getpid(), root, client.token)
    with _lock:
        box = _queues.get(key)
        if box is None:
            box = _queues[key] = Outbox(root, client)
        return box


def transmit(client, project, run, kind, data, event, stamp, source=None):
    base = f"/api/projects/{identifier(project)}/runs"
    path = base + "/" + identifier(run)
    if kind == "file":
        return client.upload(project, run, source, data["name"], event=event)
    if kind == "start":
        return client.request("POST", base, data, event=event, timestamp=stamp)
    if kind == "finish":
        return client.request("PATCH", path, data, event=event, timestamp=stamp)
    if kind == "checkpoint":
        return client.request("POST", path + "/checkpoint", data, event=event, timestamp=stamp)
    if kind not in ("logs", "log", "gpu"):
        raise ValueError("Unknown RunAtlas operation")
    try:
        return client.request("POST", path + "/" + kind, data, event=event)
    except RuntimeError as exc:
        # A pre-diagnostics server cannot consume this optional event. Do not
        # let it block subsequent metrics and finish events in the offline queue.
        if (kind == "gpu" and "error" in data and str(exc).startswith("HTTP 400:")
                and "Expected 1 to 120 GPU samples" in str(exc)):
            return {"received": 0}
        raise


class Outbox:
    def __init__(self, root, client):
        self.root = root
        self.db = root / "pending.sqlite3"
        self.client = client
        self.draining = threading.Lock()
        self.worker = None
        self.changed = False
        self.wake = threading.Event()

    @contextmanager
    def connection(self):
        self.root.mkdir(mode=0o700, parents=True, exist_ok=True)
        conn = sqlite3.connect(self.db, timeout=10)
        try:
            with conn:
                conn.execute("""CREATE TABLE IF NOT EXISTS pending(
                    seq INTEGER PRIMARY KEY, project TEXT, run TEXT, kind TEXT, payload TEXT,
                    event TEXT UNIQUE, stamp REAL, manual INTEGER)""")
                conn.execute("CREATE INDEX IF NOT EXISTS by_run ON pending(project,run,seq)")
                yield conn
        finally:
            conn.close()

    def count(self, project=None, run=None):
        if not self.db.exists():
            return 0
        with self.connection() as conn:
            if project is None:
                return conn.execute("SELECT count(*) FROM pending").fetchone()[0]
            return conn.execute("SELECT count(*) FROM pending WHERE project=? AND run=?",
                                (project, run)).fetchone()[0]

    def send(self, client, project, run, kind, data, *, mode, source=None, last=-1):
        event, stamp = uuid.uuid4().hex, time.time()
        manual = mode == "offline"
        waiting = None
        if not manual and self.db.exists():
            with self.connection() as conn:
                waiting = conn.execute("""SELECT manual FROM pending WHERE project=? AND run=?
                                          ORDER BY seq LIMIT 1""", (project, run)).fetchone()
                if waiting and kind == "start" and conn.execute(
                        "SELECT 1 FROM pending WHERE project=? AND run=? AND manual=1",
                        (project, run)).fetchone():
                    raise RuntimeError("Run has offline data. Run 'runatlas sync' before resuming in auto mode.")
        if not manual and waiting is None:
            try:
                return transmit(client, project, run, kind, data, event, stamp, source)
            except Unavailable as exc:
                print(f"[RunAtlas] {exc}. Caching {project}/{run} in {self.root}", file=sys.__stderr__)
        # Reject bad data before it can block later events for an offline run.
        payload = json.dumps(data, ensure_ascii=False, allow_nan=False)
        if len(payload.encode()) > 4 * 1024 * 1024:
            raise ValueError("RunAtlas JSON body exceeds 4 MiB")
        if kind == "start":
            prepare_start(data)
        elif kind == "log":
            _, last = metric_points(run, data, last)
        snapshot = self.root / event
        try:
            if kind == "file":
                # The trainer can overwrite a checkpoint as soon as save() returns.
                self.root.mkdir(mode=0o700, parents=True, exist_ok=True)
                with open(source, "rb") as src, snapshot.open("xb") as dst:
                    shutil.copyfileobj(src, dst, 1024 * 1024)
                    dst.flush()
                    os.fsync(dst.fileno())
                    size = dst.tell()
            with self.connection() as conn:
                conn.execute("""INSERT INTO pending(project,run,kind,payload,event,stamp,manual)
                                VALUES(?,?,?,?,?,?,?)""", (project, run, kind, payload, event, stamp, manual))
        except Exception:
            if kind == "file":
                snapshot.unlink(missing_ok=True)
            raise
        if not manual:
            self.schedule(immediate=kind == "finish")
        if kind == "start":
            return dict(data, name=data.get("name", run), last_step=-1)
        if kind == "log":
            return {"last_step": last}
        if kind == "file":
            return {"queued": True, "path": data["name"], "size": size}

    def schedule(self, immediate=False):
        with _lock:
            self.changed = True
            if immediate:
                self.wake.set()
            if self.worker is None:
                self.worker = threading.Thread(target=self._retry, name="runatlas-sync", daemon=True)
                self.worker.start()

    def _retry(self):
        delay = 1
        try:
            while True:
                self.wake.wait(delay)
                with _lock:
                    self.wake.clear()
                    self.changed = False
                try:
                    self.sync(automatic=True)
                except Unavailable:
                    delay = min(delay * 2, 30)
                    continue
                with _lock:
                    if not self.changed:
                        self.worker = None
                        return
                delay = 1
        except Exception as exc:
            with _lock:
                self.worker = None
            print(f"[RunAtlas] Cache retained. Check the error and run 'runatlas sync': {exc}",
                  file=sys.__stderr__)

    def sync(self, automatic=False, only=None):
        """Replay each run in order. Never hold a database transaction over a network request."""
        if not self.db.exists():
            return 0
        sent = 0
        errors = []
        with self.draining, self.connection() as conn:
            runs = [only] if only else conn.execute("SELECT DISTINCT project,run FROM pending").fetchall()
            for project, run in runs:
                while True:
                    row = conn.execute("""SELECT kind,payload,event,stamp,manual FROM pending
                                          WHERE project=? AND run=? ORDER BY seq LIMIT 1""",
                                       (project, run)).fetchone()
                    if not row or (automatic and row[4]):
                        break
                    kind, payload, event, stamp, _ = row
                    snapshot = self.root / identifier(event)
                    try:
                        # The background worker already backs off. For an explicit sync,
                        # retry a short burst limit without blocking live SDK writes.
                        for attempt in range(4):
                            try:
                                transmit(self.client, project, run, kind, json.loads(payload), event, stamp, snapshot)
                                break
                            except RateLimited as exc:
                                if automatic or attempt == 3 or exc.delay > 10:
                                    raise
                                time.sleep(exc.delay)
                    except Unavailable:
                        raise
                    except (RuntimeError, ValueError, OSError) as exc:
                        errors.append(f"{project}/{run}: {exc}")
                        break
                    with conn:
                        removed = conn.execute("DELETE FROM pending WHERE event=?", (event,)).rowcount
                    if kind == "file":
                        snapshot.unlink(missing_ok=True)
                    sent += removed
        if errors:
            raise RuntimeError("Unsent RunAtlas records retained. " + " | ".join(errors))
        return sent
