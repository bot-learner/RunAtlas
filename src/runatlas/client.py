"""Local client for metrics, logs and files. Requires only Python's standard library."""
import json
import os
import threading
import time
import uuid
from http.client import HTTPException
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import ProxyHandler, Request, build_opener

from .system.provenance import capture, redact, sanitize
from .delivery import RateLimited, Unavailable, outbox, transmit
from .connection import resolve
from .storage import STATUSES, checked_panel_notes, checked_panels, identifier


_active = []


def current_run():
    return next((r for r in reversed(_active) if r.pid == os.getpid() and not r.closed), None)


class Client:
    def __init__(self, url=None, token=None, timeout=10):
        self.url, self.token = resolve(url, token)
        self.timeout = timeout
        self.opener = build_opener(ProxyHandler({}))

    def request(self, method, path, data=None, *, upload=None, event=None, timestamp=None):
        headers = {"Content-Type": "application/json"}
        if event:
            headers["Idempotency-Key"] = event
        if timestamp is not None:
            headers["X-RunAtlas-Time"] = str(timestamp)
        if upload is not None:
            headers["Content-Type"] = "application/octet-stream"
            headers["Content-Length"] = str(os.fstat(upload.fileno()).st_size)
            body = upload
        else:
            body = None if data is None else json.dumps(data, allow_nan=False, ensure_ascii=False).encode()
        request = Request(self.url + path, body, headers, method=method)
        if self.token:
            request.add_unredirected_header("Authorization", "Bearer " + self.token)
        try:
            with self.opener.open(request, timeout=self.timeout) as response:
                return json.load(response)
        except HTTPError as e:
            with e:
                message = e.read(2048).decode(errors="replace")[:500]
            if e.code == 429:
                raise RateLimited(f"HTTP 429: {message}", e.headers.get("Retry-After")) from e
            error = Unavailable if e.code in (408, 425) or e.code >= 500 else RuntimeError
            raise error(f"HTTP {e.code}: {message}") from e
        except (URLError, TimeoutError, ConnectionError, HTTPException, json.JSONDecodeError) as e:
            raise Unavailable(f"Cannot reach RunAtlas at {self.url}: {e}") from e

    def upload(self, project, run_id, path, name=None, *, event=None):
        from .resources import file_name
        source = Path(path).expanduser()
        if not source.is_file():
            raise ValueError(f"Not a regular file: {source}")
        endpoint = f"/api/projects/{identifier(project)}/runs/{identifier(run_id)}/files"
        filename = file_name(name or source.name)
        # Verify the run, credentials and upload limit before sending a large checkpoint.
        limit = self.request("GET", endpoint + "?limit_only=1")["max_bytes"]
        with source.open("rb") as data:
            if os.fstat(data.fileno()).st_size > limit:
                raise ValueError(f"File exceeds the server upload limit of {limit} bytes")
            return self.request("POST", endpoint + "?" + urlencode({"path": filename}),
                                upload=data, event=event)


class Run:
    def __init__(self, client, project, metadata, mode="auto", redact_keys=()):
        self.redact_keys = redact_keys
        if mode not in ("auto", "offline", "online"):
            raise ValueError("RunAtlas mode must be auto, offline or online")
        self.pid = os.getpid()
        self.mode = mode
        self.client = client
        self.project = identifier(project)
        self.id = identifier(metadata.get("id", uuid.uuid4().hex[:12]))
        self.path = f"/api/projects/{self.project}/runs/{self.id}"
        self._lock = threading.RLock()
        self._box = outbox(client) if mode != "online" else None
        self.last_step = -1
        self.closed = False
        if mode == "auto" and self._box.count():
            self._box.schedule(immediate=True)
        info = self._send("start", dict(metadata, id=self.id))
        self.url = f"{client.url}/#/{self.project}/runs/{self.id}/charts"
        self.name = info["name"]
        self.metadata = info.get("metadata", {})
        self.last_step = info["last_step"]
        self.capture = None
        self.gpu_monitor = None

    def _send(self, kind, data, source=None):
        with self._lock:
            if self.closed and kind != "file":
                raise RuntimeError("Run already closed")
            if kind == "logs":
                for row in data["rows"]:
                    row["message"] = redact(row["message"], self.redact_keys)
            if self._box is None:
                return transmit(self.client, self.project, self.id, kind, data, None, None, source)
            return self._box.send(self.client, self.project, self.id, kind, data, mode=self.mode,
                                  source=source, last=self.last_step)

    @property
    def pending(self):
        """Number of unsent requests, including initialization and finish."""
        return self._box.count(self.project, self.id) if self._box else 0

    def sync(self):
        """Flush this run's pending requests now, including explicitly offline data."""
        return self._box.sync(only=(self.project, self.id)) if self._box else 0

    def monitor_gpu(self, interval=None):
        """Sample supported local devices independently of run.log()."""
        from .gpu import GPUMonitor, interval_seconds
        from .system.gpu import can_monitor
        seconds = interval_seconds(interval)
        if (not seconds or self.closed or self.gpu_monitor is not None or
                os.getenv("RANK", "0") != "0"):
            return
        try:
            if not can_monitor(self.metadata):
                return
            self.gpu_monitor = GPUMonitor(self.client, self.path, seconds,
                                          send=self._send if self._box else None).start()
        except (RuntimeError, OSError) as exc:
            print(f"[RunAtlas] GPU monitor unavailable: {exc}")

    def log(self, metrics, step=None, *, epoch=None):
        if epoch is not None:
            if "epoch" in metrics and metrics["epoch"] != epoch:
                raise ValueError("Conflicting epoch values")
            metrics = {**metrics, "epoch": epoch}
        row = {"metrics": metrics}
        if step is not None:
            row["step"] = step
        return self.log_batch([row])

    def log_batch(self, rows):
        with self._lock:
            result = self._send("log", {"rows": rows})
            self.last_step = result["last_step"]
            return self.last_step

    def save(self, path, name=None):
        """Upload a file or retain an offline snapshot until acknowledged."""
        from .resources import file_name
        source = Path(path).expanduser()
        if not source.is_file():
            raise ValueError(f"Not a regular file: {source}")
        return self._send("file", {"name":file_name(name or source.name)}, source)

    def log_image(self, key, image, step=None):
        from .media import upload
        return upload(self, "image", key, image, step)

    def log_video(self, key, video, step=None):
        from .media import upload
        return upload(self, "video", key, video, step)

    def log_checkpoint(self, path, step=None):
        """Record a path on the trainer. Never read or upload its contents."""
        from .media import step_number
        from .storage import clean_text
        location = clean_text(redact(str(Path(path).expanduser().absolute()), self.redact_keys), 4096)
        return self._send("checkpoint", {"path": location, "step": step_number(self, step)})

    def log_console(self, message, stream="stdout"):
        if stream not in ("stdout", "stderr"):
            raise ValueError("Invalid console stream")
        rows, size = [], 0
        for line in str(message).splitlines() or [""]:
            for i in range(0, max(1,len(line)), 65536):
                text = line[i:i+65536]
                size += len(text)
                rows.append({"message": text, "stream": stream, "timestamp": time.time()})
                if len(rows) >= 100 or size >= 350000:
                    self._send("logs", {"rows": rows})
                    rows, size = [], 0
        if rows:
            self._send("logs", {"rows": rows})

    def finish(self, status="finished"):
        if not self.closed:
            if status not in STATUSES or status == "running":
                raise ValueError("Expected finished, failed or stopped")
            if self.gpu_monitor is not None:
                self.gpu_monitor.close()
                self.gpu_monitor = None
            if self.capture:
                self.capture.close()
                self.capture = None
            with self._lock:
                if not self.closed:
                    self._send("finish", {"status": status})
                    self.closed = True
                    if self in _active:
                        _active.remove(self)
            if self.mode == "auto":
                # Give a short script a chance to finish an in-flight retry before exit.
                # Long uploads and unavailable servers keep their durable queue.
                worker = self._box.worker
                if worker is not None:
                    worker.join(timeout=.3)

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        if exc_type is None:
            self.finish()
        else:
            try:
                if self.capture and not issubclass(exc_type, KeyboardInterrupt):
                    self.capture.exception(exc_type, exc, tb)
                self.finish("stopped" if issubclass(exc_type, KeyboardInterrupt) else "failed")
            except RuntimeError:
                pass  # Preserve the original training exception.


def init(project=None, name=None, *, config=None, tags=None, notes="", run_id=None,
         resume=False, url=None, token=None, timeout=10, console=True,
         metadata=None, capture_environment=True, imported=False, gpu_interval=None, mode=None,
         panels=None, panel_notes=None, group=None, seed=None, capture_dependencies=True, capture_command=True,
         redact_keys=()):
    """Create a run. Live runs capture Python stdout/stderr and system metadata by default.

    Pass console=False for sensitive output, or capture_environment=False to
    skip system metadata, launch snapshots and automatic GPU monitoring.
    Set capture_command=False or capture_dependencies=False to omit just
    those fields. redact_keys adds sensitive argument, config and log names.
    Use group and seed to compare independent replicas. Use e.g.
    panels={"Loss": ["train/loss", "val/loss"]} for up to six same-unit
    metrics per panel. panel_notes maps metric names or grouped panel titles
    to short descriptions shown only in the expanded panel. List order selects line patterns. Colors follow runs.
    """
    if resume and not run_id:
        raise ValueError("resume=True needs run_id")
    if isinstance(redact_keys, str):
        redact_keys = (redact_keys,)
    redact_keys = tuple(redact_keys)
    if any(not isinstance(key, str) or not key.strip() for key in redact_keys):
        raise ValueError("redact_keys must contain non-empty names")
    from .environment import collect
    info = collect() if capture_environment and not imported else {}
    if metadata is not None:
        info.update(metadata)
    if panels is not None:
        info["panels"] = checked_panels(panels)
    if panel_notes is not None:
        info["panel_notes"] = checked_panel_notes(panel_notes)
    if "panel_notes" in info and not imported:
        info["panel_notes"] = checked_panel_notes({
            key: redact(text, redact_keys)
            for key, text in checked_panel_notes(info["panel_notes"]).items()
        })
    if group is not None:
        info["group"] = group
    if seed is not None:
        info["seed"] = seed
    data = {"config": {} if config is None else sanitize(config, redact_keys), "tags": [] if tags is None else tags,
            "resume": resume, "notes": notes, "metadata": info, "imported": imported}
    # Older servers reject unknown metadata fields but ignore optional start fields.
    if "gpu_error" in info:
        data["gpu_error"] = info.pop("gpu_error")
    if name is not None:
        data["name"] = name
    if run_id is not None:
        data["id"] = identifier(run_id)
    if not imported:
        data["notes"] = redact(notes, redact_keys) if isinstance(notes, str) else notes
        data["tags"] = sanitize(data["tags"], redact_keys)
        if name is not None:
            data["name"] = redact(name, redact_keys)
        for key, value in info.items():
            if isinstance(value, str):
                info[key] = redact(value, redact_keys)
        if "gpu_error" in data:
            data["gpu_error"] = redact(data["gpu_error"], redact_keys)
        if capture_environment:
            data["launch"] = capture(capture_dependencies, capture_command, redact_keys)
    # Importers have their own durable JSONL source and offset-based replay.
    mode = "online" if imported else mode or os.getenv("RUNATLAS_MODE", "auto")
    run = Run(Client(url, token, timeout), project or os.getenv("RUNATLAS_PROJECT", "default"), data, mode, redact_keys)
    if capture_environment and not imported:
        run.monitor_gpu(gpu_interval)
    if not imported:
        from .console import Capture
        try:
            if console or Capture.active():
                run.capture = Capture(run, enabled=console)
        except Exception:
            run.finish("failed")
            raise
        _active.append(run)
    return run
