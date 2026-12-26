"""RunAtlas local HTTP API and dashboard. No files are served from the data directory."""
from collections import OrderedDict
import csv
import gzip
import hashlib
import io
from itertools import groupby
import json
import logging
import os
import shutil
import socket
import sqlite3
import tempfile
import threading
import time
import weakref
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from socketserver import TCPServer
from urllib.parse import parse_qsl, quote, urlsplit

from . import __version__, access, resources
from .accounts import AccountError, Accounts, SESSION_SECONDS, public_user
from .distribution import WHEEL, dashboard_html, report_template, wheel
from .storage import DB, Conflict, Store, clean_text, get_run, identifier, project_dirs

WEB = Path(__file__).with_name("web")
STATIC = {"/": ("index.html", "text/html"), "/app.js": ("app.js", "text/javascript"),
          "/accounts.js": ("accounts.js", "text/javascript"),
          "/accounts.css": ("accounts.css", "text/css"),
          "/theme.js": ("theme.js", "text/javascript"),
          "/colors.js": ("colors.js", "text/javascript"),
          "/i18n.js": ("i18n.js", "text/javascript"),
          "/chart.js": ("chart.js", "text/javascript"),
          "/axes.js": ("axes.js", "text/javascript"),
          "/compare.js": ("compare.js", "text/javascript"),
          "/statistics.js": ("statistics.js", "text/javascript"),
          "/history.js": ("history.js", "text/javascript"),
          "/research.css": ("research.css", "text/css"),
          "/gpu.js": ("gpu.js", "text/javascript"),
          "/chart-export.js": ("chart-export.js", "text/javascript"),
          "/panel.js": ("panel.js", "text/javascript"),
          "/run-list.js": ("run-list.js", "text/javascript"),
          "/trash.js": ("trash.js", "text/javascript"),
          "/calculation.js": ("calculation.js", "text/javascript"),
          "/hidden-panels.js": ("hidden-panels.js", "text/javascript"),
          "/workspace.css": ("workspace.css", "text/css"),
          "/projects.css": ("projects.css", "text/css"),
          "/projects.js": ("projects.js", "text/javascript"),
          "/layout.js": ("layout.js", "text/javascript"),
          "/run.js": ("run.js", "text/javascript"),
          "/overview.js": ("overview.js", "text/javascript"),
          "/controls.js": ("controls.js", "text/javascript"),
          "/export.js": ("export.js", "text/javascript"),
          "/style.css": ("style.css", "text/css"), "/mark.svg": ("mark.svg", "image/svg+xml")}


def csv_text(text):
    return "'" + text if text.lstrip().startswith(("=", "+", "-", "@")) else text


def export_csv(series):
    buf = io.StringIO(newline="")
    writer = csv.writer(buf)
    writer.writerow(["metric", "step", "value"])
    for metric, points in series.items():
        safe = csv_text(metric)
        writer.writerows((safe, step, value) for step, value in points)
    return buf.getvalue().encode("utf-8-sig")


def write_metrics(conn, runs, output):
    # Buffer short writes to the ZIP compressor. Use only write() on the binary
    # destination, which may also be a Python 3.10 SpooledTemporaryFile.
    text = io.StringIO(newline="")
    text.write("\ufeff")
    writer = csv.writer(text)
    writer.writerow(["run_id", "run_name", "metric", "step", "value"])
    for run, name in runs:
        rows = conn.execute("SELECT metric,step,value FROM points WHERE run=? ORDER BY metric,step",
                            (run,))
        for metric, step, value in rows:
            writer.writerow((run, name, csv_text(metric), step, value))
            if text.tell() >= 65536:
                output.write(text.getvalue().encode())
                text.seek(0)
                text.truncate()
    output.write(text.getvalue().encode())


def write_report(conn, project, runs, language, output):
    # Stream the same transaction as the CSVs, without collecting all points in RAM.
    def encode(value):
        return json.dumps(value, separators=(",", ":"), allow_nan=False).replace("<", "\\u003c").encode()

    before, after = report_template().split("{{snapshot}}")
    output.write(before.encode())
    meta = {"project": project, "language": language, "created": int(time.time())}
    output.write(encode(meta)[:-1] + b',"runs":[')
    for index, (key, name) in enumerate(runs):
        if index:
            output.write(b",")
        output.write(encode({"id": key, "name": name})[:-1] + b',"series":{')
        rows = conn.execute("SELECT metric,step,value FROM points WHERE run=? ORDER BY metric,step", (key,))
        for i, (metric, samples) in enumerate(groupby(rows, lambda row: row[0])):
            if i:
                output.write(b",")
            output.write(encode(metric) + b":[")
            buf = bytearray()
            for j, (_, step, value) in enumerate(samples):
                if j:
                    buf.extend(b",")
                buf.extend(encode([step, value]))
                if len(buf) >= 65536:
                    output.write(buf)
                    buf.clear()
            output.write(buf + b"]")
        output.write(b"}}")
    output.write(b"]}")
    output.write(after.encode())


def export_runs(store, project, data, output):
    ids = data.get("runs")
    fmt = data.get("format", "csv")
    report = data.get("report") is True
    if not isinstance(ids, list) or not ids or fmt not in ("csv", "zip"):
        raise ValueError("Select runs and a CSV or ZIP format")
    if len({identifier(key) for key in ids}) != len(ids):
        raise ValueError("Duplicate run ID")
    with store.connection(project) as conn:
        # A single snapshot keeps values consistent even while training continues.
        conn.execute("BEGIN")
        runs, names = [], []
        for key in ids:
            row = conn.execute("SELECT name FROM active_runs WHERE id=?", (key,)).fetchone()
            if not row:
                raise KeyError("Run not found")
            names.append((key, row["name"]))
            runs.append((key, csv_text(row["name"])))
        if fmt == "csv" and not report:
            write_metrics(conn, runs, output)
        else:
            with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
                if fmt == "csv":
                    with archive.open("metrics.csv", "w", force_zip64=True) as member:
                        write_metrics(conn, runs, member)
                else:
                    for index, run in enumerate(runs, 1):
                        with archive.open(f"{index:03}-{run[0]}.csv", "w", force_zip64=True) as member:
                            write_metrics(conn, [run], member)
                if report:
                    with archive.open("report.html", "w", force_zip64=True) as member:
                        write_report(conn, project, names, data.get("language", "en"), member)
                return "zip"
    return fmt


class MetricCache:
    """Bound cached wire responses across all accounts and filter combinations."""

    def __init__(self, limit=64 * 1024**2):
        self.limit = limit
        self.entries = OrderedDict()
        self.size = 0
        self.lock = threading.Lock()
        self.readers = weakref.WeakValueDictionary()

    def reader(self, store, project):
        # Concurrent SQLite row conversion is expensive under the GIL. Queue
        # cold loads per project only. Idle projects retain no read lock.
        with self.lock:
            return self.readers.setdefault((store, project), threading.Lock())

    def get(self, key):
        with self.lock:
            entry = self.entries.get(key)
            if entry is not None:
                self.entries.move_to_end(key)
            return entry

    def put(self, key, entry):
        size = len(entry[0])
        if size > self.limit:
            return
        with self.lock:
            old = self.entries.pop(key, None)
            if old is not None:
                self.size -= len(old[0])
            self.entries[key] = entry
            self.size += size
            while self.size > self.limit or len(self.entries) > 512:
                _, evicted = self.entries.popitem(last=False)
                self.size -= len(evicted[0])


def metric_key(store, project, info, excluded, compressed):
    # Include metadata such as pin and record ID that can change without a
    # metric revision. Hash potentially large filters instead of retaining them.
    identity = json.dumps([info, excluded], sort_keys=True, ensure_ascii=False).encode()
    return store, project, hashlib.sha256(identity).digest(), compressed


class Handler(BaseHTTPRequestHandler):
    server_version = "RunAtlas/1"

    def setup(self):
        super().setup()
        self.connection.settimeout(10)

    def log_message(self, fmt, *args):
        if os.getenv("RUNATLAS_ACCESS_LOG") == "1":
            super().log_message(fmt, *args)

    def reply(self, body, status=200, mime="application/json", attachment=None, *, activity=None, session=None, decoded_size=None):
        if not isinstance(body, bytes):
            body = json.dumps(body, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
        self.send_response(status)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        if decoded_size is not None:
            self.send_header("Content-Encoding", "gzip")
            self.send_header("X-RunAtlas-Decoded-Length", str(decoded_size))
        if status in (429, 503):
            self.send_header("Retry-After", "1")
        if session is not None:
            cookie = f"{self.server.accounts.cookie}={session}; Path=/api/; HttpOnly; SameSite=Strict"
            if self.headers.get("Origin", "").startswith("https://"):
                cookie += "; Secure"
            self.send_header("Set-Cookie", cookie + f"; Max-Age={SESSION_SECONDS if session else 0}")
        if activity is not None:
            self.send_header("X-RunAtlas-Activity", str(activity))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy",
                         "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; "
                         "img-src 'self' blob:; media-src blob:; frame-src blob:; "
                         "base-uri 'none'; frame-ancestors 'none'")
        if attachment:
            self.send_header("Content-Disposition", f'attachment; filename="{attachment}"')
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def metric_response(self, project, run, exclude=None):
        excluded = None if exclude is None else sorted({clean_text(k, 180) for k in exclude})
        encodings = [part.strip().lower() for part in self.headers.get("Accept-Encoding", "").split(",")]
        compressed = "gzip" in encodings
        # Always check access and active-run membership before serving a hit.
        with self.store.connection(project) as conn:
            info = get_run(conn, run)
        cache = self.server.metric_cache
        key = metric_key(self.store, project, info, excluded, compressed)
        entry = cache.get(key)
        if entry is None:
            with cache.reader(self.store, project):
                # Another request may have populated this entry while we waited.
                entry = cache.get(key)
                if entry is None:
                    entry = self.build_metric_response(project, run, excluded, compressed)
        return self.reply(entry[0], decoded_size=entry[1])

    def build_metric_response(self, project, run, excluded, compressed):
        detail = self.store.detail(project, run, exclude=excluded or ())
        # A write may have landed between the metadata check and detail's
        # snapshot. Only cache under the revision actually read.
        snapshot = {k: v for k, v in detail.items() if k not in ("series", "omitted")}
        key = metric_key(self.store, project, snapshot, excluded, compressed)
        body = json.dumps(detail, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
        decoded_size = None
        if compressed and len(body) >= 4096:
            decoded_size = len(body)
            body = gzip.compress(body, compresslevel=1, mtime=0)
        entry = body, decoded_size
        self.server.metric_cache.put(key, entry)
        return entry

    def watch_activity(self, params):
        slots = self.server.guard.streams
        if not slots.acquire(blocking=False):
            return self.reply({"error": "Activity stream limit reached"}, 429)
        try:
            self.server.guard.deadline(self.connection, None)
            return self._stream(params)
        finally:
            slots.release()

    def _stream(self, params):
        """Wait for a start/resume without polling SQLite or holding a database connection."""
        after = int(params.get("after", "0"))
        project = identifier(params["project"]) if "project" in params else None
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Accel-Buffering", "no")
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True
        self.wfile.write(b"retry: 15000\n\n")
        while not self.events.wait_for_activity(after, project):
            # End an idle watch after logout, expiry, key rotation, or enabling accounts.
            _, user, _ = self.server.accounts.identify(self.headers)
            if user is None:
                break
            # A comment keeps proxies connected and detects a closed browser tab.
            self.wfile.write(b": keepalive\n\n")
        self.wfile.write(b"data: changed\n\n")

    def payload(self):
        if self.headers.get_content_type() != "application/json":
            raise ValueError("Content-Type must be application/json")
        length = int(self.headers.get("Content-Length", 0))
        if not 0 < length <= 4 * 1024 * 1024:
            raise ValueError("JSON body must be between 1 byte and 4 MiB")
        data = json.loads(self.rfile.read(length).decode("utf-8"))
        if not isinstance(data, dict):
            raise ValueError("Expected a JSON object")
        return data

    def download(self, name, length=None, mime="application/octet-stream"):
        self.server.guard.deadline(self.connection, 3600)
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Disposition", "attachment; filename*=UTF-8''" + quote(name, safe=""))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'none'; sandbox")
        if length is not None:
            self.send_header("Content-Length", str(length))
        self.end_headers()

    def dispatch(self):
        method = self.command
        path = urlsplit(self.path).path
        if method == "GET" and path in STATIC:
            filename, mime = STATIC[path]
            if filename == "index.html":
                return self.reply(dashboard_html().encode("utf-8"), mime=mime)
            return self.reply((WEB / filename).read_bytes(), mime=mime)
        # Only the application package is public. No filesystem browsing or project data.
        if method == "GET" and path in ("/sdk/", "/sdk"):
            from hashlib import sha256
            link = f"/sdk/{WHEEL}#sha256={sha256(wheel()).hexdigest()}"
            return self.reply(f'<!doctype html><a href="{link}">{WHEEL}</a>'.encode(), mime="text/html")
        if method == "GET" and path in ("/sdk/" + WHEEL, "/sdk/download"):
            data = wheel()
            self.download(WHEEL, len(data))
            self.wfile.write(data)
            return
        if method == "GET" and path == "/api/health":
            return self.reply({"ok": True})
        origin = self.headers.get("Origin")
        if origin and urlsplit(origin).netloc != self.headers.get("Host"):
            return self.reply({"error": "Cross-origin requests are disabled"}, 403)
        accounts = self.server.accounts
        enabled, user, credential = accounts.identify(self.headers)
        if user is None and self.headers.get("Authorization"):
            self.server.guard.failure(self.ip)
        if method == "GET" and path == "/api/auth/me":
            return self.reply({"enabled": enabled, "token_required": not enabled and bool(accounts.token),
                               "user": public_user(user) if user and isinstance(credential, bytes) else None})
        if method == "POST" and path == "/api/auth/login" and enabled:
            data = self.payload()
            if not self.server.guard.logins.acquire(blocking=False):
                return self.reply({"error": "loginLimit"}, 429)
            try:
                session = accounts.login(data)
            finally:
                self.server.guard.logins.release()
            return self.reply({"ok": True}, session=session)
        if not enabled and not accounts.token:
            # An externally visible hostname or proxy must never silently inherit
            # the unauthenticated local workspace. Do not rely on Host as an IP.
            host = urlsplit("//" + self.headers.get("Host", "")).hostname
            if host not in ("127.0.0.1", "localhost", "::1") or any(
                    h in self.headers for h in ("Forwarded", "X-Forwarded-For", "X-Forwarded-Host", "X-Real-IP")):
                return self.reply({"error": "Enable RunAtlas authentication before using a proxy."}, 403)
        if user is None or self.headers.get("X-RunAtlas-User", user["id"]) != user["id"]:
            return self.reply({"error": "auth"}, 401)
        if method == "GET" and path == "/api/client":
            account = user["username"] if "username" in user.keys() else "local"
            return self.reply({"service": "RunAtlas", "version": __version__, "account": account})
        if path.startswith("/api/auth/"):
            if method == "POST" and path == "/api/auth/setup":
                return self.reply({"ok": True}, 201, session=accounts.setup(self.payload()))
            data = {} if method == "GET" else self.payload()
            result, session = accounts.manage(method, path[10:].split("/"), user, credential, data)
            return self.reply(result, session=session)

        self.store = accounts.store_for(user["id"])
        self.events = self.server.events_for(user["id"])
        params = dict(parse_qsl(urlsplit(self.path).query, max_num_fields=12))
        preview = params.get("preview") == "1"
        if preview:
            offset = int(params.get("offset", 0))
            if not 0 <= offset < 2**53:
                raise ValueError("Invalid preview offset")
        event = self.headers.get("Idempotency-Key")
        timestamp = self.headers.get("X-RunAtlas-Time")
        if timestamp is not None:
            timestamp = float(timestamp)
            if not 0 <= timestamp < 253402300799:
                raise ValueError("Invalid SDK timestamp")
        match method, path.strip("/").split("/"):
            case "GET", ["api", "activity"]:
                return self.watch_activity(params)
            case "GET", ["api", "projects"]:
                # Read the cursor first: a run starting during the snapshot must wake the page.
                cursor = self.events.activity
                return self.reply(self.store.projects(recent=params.get("recent") == "1"), activity=cursor)
            case "POST", ["api", "projects"]:
                result = self.store.create_project(self.payload())
                self.events.notify_activity(result["id"])
                return self.reply(result, 201)
            case "PATCH", ["api", "projects", project]:
                return self.reply(self.store.update_project(project, self.payload()))
            case "GET", ["api", "projects", project, "runs"]:
                return self.reply(self.store.runs(project))
            case "GET", ["api", "projects", project, "metric-keys"]:
                return self.reply(self.store.metric_keys(project))
            case "GET", ["api", "projects", project, "trash"]:
                return self.reply(self.store.trash(project))
            case "POST", ["api", "projects", project, ("trash" | "restore") as action]:
                body = self.payload()
                if set(body) != {"runs"}:
                    raise ValueError("Expected a list of run IDs in runs")
                result = self.store.change_trash(project, body["runs"], restore=action == "restore")
                self.events.notify_activity(project)
                return self.reply(result)
            case "GET", ["api", "projects", project, "storage"]:
                return self.reply(resources.storage_report(self.store, project))
            case "POST", ["api", "projects", project, "export"]:
                # The container has a read-only root. Only large exports need a temporary file.
                with tempfile.SpooledTemporaryFile(max_size=8 * 1024**2,
                                                   dir=self.store.directory(project)) as output:
                    fmt = export_runs(self.store, project, self.payload(), output)
                    mime = "text/csv; charset=utf-8" if fmt == "csv" else "application/zip"
                    self.download(f"{project}-metrics.{fmt}", output.tell(), mime)
                    output.seek(0)
                    shutil.copyfileobj(output, self.wfile, 1024**2)
                return
            case "POST", ["api", "projects", project, "runs"]:
                result = self.store.start(project, self.payload(), event=event, timestamp=timestamp)
                self.events.notify_activity(project)
                return self.reply(result, 201)
            case "GET", ["api", "projects", project, "runs", run]:
                return self.metric_response(project, run)
            case "POST", ["api", "projects", project, "runs", run, "series"]:
                # A large workspace's list of panel names may exceed a URL's length limit.
                data = self.payload()
                if set(data) != {"exclude"} or not isinstance(data["exclude"], list):
                    raise ValueError("Expected a list of excluded metrics")
                return self.metric_response(project, run, data["exclude"])
            case "POST", ["api", "projects", project, "runs", run, "log"]:
                return self.reply(self.store.append(project, run, self.payload(), event=event))
            case "POST", ["api", "projects", project, "runs", run, "checkpoint"]:
                return self.reply(self.store.checkpoint(project, run, self.payload(), event=event, timestamp=timestamp))
            case "GET", ["api", "projects", project, "runs", run, "records"]:
                return self.reply(self.store.records(project, run))
            case "POST", ["api", "projects", project, "runs", run, "gpu"]:
                return self.reply(self.store.append_gpu(project, run, self.payload(), event=event))
            case "GET", ["api", "projects", project, "runs", run, "gpu"]:
                exclude = params["exclude"].split(",") if "exclude" in params else ()
                return self.reply(self.store.gpu(project, run, int(params.get("after", "-1")), exclude=exclude))
            case "POST", ["api", "projects", project, "runs", run, "logs"]:
                return self.reply(resources.append_logs(self.store, project, run, self.payload(), event=event))
            case "GET", ["api", "projects", project, "runs", run, "logs"]:
                return self.reply(resources.log_page(self.store, project, run, params))
            case "GET", ["api", "projects", project, "runs", run, "output.log"]:
                with self.store.connection(project) as conn:
                    conn.execute("BEGIN")
                    get_run(conn, run)
                    if preview:
                        return self.reply(resources.log_preview(conn, run, offset))
                    self.download("output.log")
                    for chunk in resources.log_bytes(conn, run):
                        self.wfile.write(chunk)
                return
            case "GET", ["api", "projects", project, "runs", run, "files"]:
                return self.reply(resources.list_files(self.store, project, run, limit_only=params.get("limit_only") == "1"))
            case "GET", ["api", "projects", project, "runs", run, ("config.json" | "summary.json") as name]:
                with self.store.connection(project) as conn:
                    conn.execute("BEGIN")
                    info = get_run(conn, run)
                    content = info["config"]
                    if name == "summary.json":
                        content = dict(conn.execute(
                            "SELECT metric,value FROM points p WHERE run=? AND step=("
                            "SELECT max(step) FROM points WHERE run=p.run AND metric=p.metric)", (run,)))
                if preview:
                    body = json.dumps(content, ensure_ascii=False, indent=2).encode()
                    return self.reply(resources.text_preview(io.BytesIO(body), offset))
                return self.reply(content, attachment=name)
            case "POST", ["api", "projects", project, "runs", run, "files"]:
                if self.headers.get_content_type() != "application/octet-stream":
                    raise ValueError("Use application/octet-stream")
                size = int(self.headers.get("Content-Length", -1))
                if size > resources.max_upload():
                    return self.reply({"error": "File exceeds RUNATLAS_MAX_UPLOAD_MB"}, 413)
                if not self.server.guard.uploads.acquire(blocking=False):
                    return self.reply({"error": "Too many uploads"}, 429)
                try:
                    self.server.guard.deadline(self.connection, min(3600, 60 + size // (256 * 1024)))
                    info = resources.save_file(self.store, project, run, params.get("path"), self.rfile, size, event=event)
                finally:
                    self.server.guard.uploads.release()
                return self.reply(info, 201)
            case "GET", ["api", "projects", project, "runs", run, "files", key]:
                row, handle = resources.open_file(self.store, project, run, key)
                with handle:
                    if preview:
                        return self.reply(resources.text_preview(handle, offset))
                    self.download(row["path"].split("/")[-1], row["size"])
                    shutil.copyfileobj(handle, self.wfile, 1024**2)
                return
            case "PATCH", ["api", "projects", project, "runs", run]:
                body = self.payload()
                result = self.store.update(project, run, body, event=event, timestamp=timestamp)
                if body.get("status") == "running":
                    self.events.notify_activity(project)
                return self.reply(result)
            case "GET", ["api", "projects", project, "runs", run, "metrics.csv"]:
                return self.reply(export_csv(self.store.detail(project, run)["series"]),
                                  mime="text/csv", attachment=f"{project}-{run}.csv")
            case _:
                return self.reply({"error": "Unknown route"}, 404)

    def handle_api(self):
        try:
            self.close_connection = True
            guard = self.server.guard
            self.ip = access.client_ip(access.address(self.client_address[0]), self.headers, guard.trusted)
            status = guard.headers(self.connection, self.ip)
            if status:
                return self.reply({"error": "Blocked" if status == 403 else "Rate limited"}, status)
            self.connection.settimeout(30)
            if (len(self.headers.get_all("Host", [])) != 1 or "Transfer-Encoding" in self.headers
                    or len(self.headers.get_all("Content-Length", [])) > 1):
                return self.reply({"error": "Invalid request framing"}, 400)
            self.dispatch()
        except AccountError as e:
            if e.status == 401 or str(e) == "badSetupCode":
                self.server.guard.failure(self.ip)
            self.reply({"error": str(e)}, e.status)
        except KeyError as e:
            self.reply({"error": e.args[0]}, 404)
        except Conflict as e:
            self.reply({"error": str(e)}, 409)
        except (TypeError, ValueError, OverflowError, RecursionError) as e:
            self.reply({"error": str(e)}, 400)
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            pass
        except (OSError, sqlite3.Error):
            logging.exception("RunAtlas storage error")
            self.reply({"error": "Storage unavailable. Check server logs and directory permissions."}, 503)

    do_GET = do_POST = do_PATCH = handle_api


class Activity:
    def __init__(self):
        self.activity_changed = threading.Condition()
        self.activity = self.boot = time.time_ns()
        self.project_activity = {}

    def notify_activity(self, project):
        with self.activity_changed:
            self.activity += 1
            self.project_activity[project] = self.activity
            self.activity_changed.notify_all()

    def wait_for_activity(self, after, project, timeout=25):
        with self.activity_changed:
            def changed():
                latest = self.activity if project is None else self.project_activity.get(project, self.boot)
                return not self.boot <= after <= self.activity or latest > after
            return self.activity_changed.wait_for(changed, timeout)


class Dashboard(Activity, ThreadingHTTPServer):
    request_queue_size = 64

    def __init__(self, address, accounts):
        self.accounts = accounts
        self.metric_cache = MetricCache()
        self.guard = access.Guard(accounts.root.parent)
        self.events = {"owner": self}
        Activity.__init__(self)
        self._rejected = {}
        ThreadingHTTPServer.__init__(self, address, Handler)

    def server_bind(self):
        # HTTPServer normally does a reverse DNS lookup, even for loopback.
        TCPServer.server_bind(self)
        self.server_name, self.server_port = self.server_address[:2]

    def process_request(self, request, client_address):
        status = self.guard.accept(request, access.address(client_address[0]))
        if status:
            # Never start a thread or wait for an overloaded peer to read.
            try:
                reason = {403: "Forbidden", 429: "Too Many Requests", 503: "Service Unavailable"}[status]
                retry = "" if status == 403 else "Retry-After: 1\r\n"
                request.setblocking(False)
                request.sendall(f"HTTP/1.0 {status} {reason}\r\n{retry}Connection: close\r\nContent-Length: 0\r\n\r\n".encode())
                # Closing before the client sends its headers can turn a 403
                # into a TCP reset on Windows. Half-close, then drain a bounded
                # amount of input without ever blocking the accept loop.
                request.shutdown(socket.SHUT_WR)
                if len(self._rejected) < 64:
                    self._rejected[request] = time.monotonic() + 0.5
                    return
            except OSError:
                pass
            self.close_request(request)
            return
        try:
            super().process_request(request, client_address)
        except BaseException:
            self.guard.release(request)
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.guard.release(request)

    def service_actions(self):
        self.guard.expire()
        now = time.monotonic()
        for sock, deadline in list(self._rejected.items()):
            if now < deadline:
                try:
                    if sock.recv(8192):
                        continue
                except BlockingIOError:
                    continue
                except OSError:
                    pass
            self.close_request(sock)
            del self._rejected[sock]

    def server_close(self):
        for sock in self._rejected:
            self.close_request(sock)
        self._rejected.clear()
        super().server_close()

    def events_for(self, uid):
        with self.activity_changed:
            if uid not in self.events:
                self.events[uid] = Activity()
            return self.events[uid]


def make_server(host, port, store, token="", *, local_container=False):
    accounts = Accounts(store, token)
    if host not in ("localhost", "127.0.0.1") and not local_container:
        if len(token.strip()) < 32 and (token or not accounts.identify({})[0]):
            raise ValueError("Non-loopback binding requires accounts or a RUNATLAS_TOKEN of at least 32 characters.")
    return Dashboard((host, port), accounts)


def trash_worker(store, stop, accounts=None):
    # Run on startup and independently of dashboard traffic.
    while not stop.is_set():
        try:
            stores = [store]
            if accounts:
                stores.extend(accounts.member_stores())
            projects = [(source, name) for source in stores for name in source.names()]
        except (OSError, ValueError, sqlite3.Error):
            logging.exception("Cannot list RunAtlas projects for trash cleanup")
            projects = []
        for source, project in projects:
            if stop.is_set():
                return
            try:
                if (source.directory(project) / DB).is_file():
                    resources.purge_expired(source, project)
            except (OSError, ValueError, sqlite3.Error, KeyError):
                logging.exception("Trash cleanup failed for project %s", project)
        stop.wait(60)


def serve(host, port, root, *, run=None, local_container=False):
    store = Store(root, project_dirs())
    with make_server(host, port, store, os.getenv("RUNATLAS_TOKEN", ""), local_container=local_container) as httpd:
        stop = threading.Event()
        worker = threading.Thread(target=trash_worker, args=(store, stop, httpd.accounts), daemon=True)
        worker.start()
        print(f"RunAtlas listening on {host}:{httpd.server_port} · {store.root}", flush=True)
        try:
            if run is None:
                httpd.serve_forever()
            else:
                run(httpd)
        except KeyboardInterrupt:
            pass
        finally:
            stop.set()
            worker.join()
