"""One SQLite database per project. Only the server chooses host paths."""
import json
import math
import os
import re
import sqlite3
from statistics import median
import threading
import time
import uuid
import zlib
from contextlib import contextmanager
from pathlib import Path

from .gpu import METRICS as GPU_METRICS

ID = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}")
DB = "runatlas.sqlite3"
STATUSES = {"running", "finished", "failed", "stopped"}
PIN_LIMIT = 10
TRASH_TTL = 30 * 24 * 60 * 60
SCHEMA = """
CREATE TABLE IF NOT EXISTS project_info(
    singleton INTEGER PRIMARY KEY CHECK(singleton=1),
    name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
    starred INTEGER NOT NULL DEFAULT 0, created REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS runs(
    id TEXT PRIMARY KEY, name TEXT NOT NULL, status TEXT NOT NULL,
    config TEXT NOT NULL, tags TEXT NOT NULL, notes TEXT NOT NULL,
    created REAL NOT NULL, updated REAL NOT NULL, last_step INTEGER NOT NULL DEFAULT -1,
    revision INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS metric_activity(
    run TEXT PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE,
    last REAL NOT NULL, intervals TEXT NOT NULL
);
INSERT OR IGNORE INTO metric_activity SELECT id, updated, '[]' FROM runs WHERE status='running';
CREATE TABLE IF NOT EXISTS run_records(
    id INTEGER PRIMARY KEY, run TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, stamp REAL NOT NULL, payload TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS records_by_run ON run_records(run,id);
CREATE TABLE IF NOT EXISTS sdk_deliveries(
    run TEXT REFERENCES runs(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
    event TEXT NOT NULL, kind TEXT NOT NULL, file_id TEXT, PRIMARY KEY(run,event)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS points(
    run TEXT REFERENCES runs(id), metric TEXT, step INTEGER, value REAL NOT NULL,
    PRIMARY KEY (run,metric,step)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS gpu_samples(
    run TEXT REFERENCES runs(id) ON DELETE CASCADE, timestamp INTEGER, devices TEXT NOT NULL,
    PRIMARY KEY(run,timestamp)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS console(
    run TEXT REFERENCES runs(id), line INTEGER, timestamp REAL NOT NULL,
    stream TEXT NOT NULL, message TEXT NOT NULL, PRIMARY KEY(run,line)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS files(
    id TEXT PRIMARY KEY, run TEXT REFERENCES runs(id), path TEXT NOT NULL,
    size INTEGER NOT NULL, sha256 TEXT NOT NULL, uploaded REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS files_by_run ON files(run, path, uploaded DESC);
CREATE TABLE IF NOT EXISTS run_details(
    run TEXT PRIMARY KEY REFERENCES runs(id), metadata TEXT NOT NULL DEFAULT '{}', pinned_at REAL
);
CREATE TABLE IF NOT EXISTS run_trash(
    run TEXT PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE, deleted_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS trash_by_time ON run_trash(deleted_at);
CREATE VIEW IF NOT EXISTS active_runs AS
    SELECT * FROM runs WHERE id NOT IN (SELECT run FROM run_trash);
CREATE TABLE IF NOT EXISTS pending_unlinks(file_id TEXT PRIMARY KEY);
"""
RUNS = ("SELECT r.*,d.metadata,d.pinned_at, "
        "(SELECT max(id) FROM run_records WHERE run=r.id) AS record_id FROM active_runs r "
        "LEFT JOIN run_details d ON d.run=r.id")
PIN_COUNT = "SELECT count(pinned_at) FROM run_details d JOIN active_runs r ON r.id=d.run"


class Conflict(ValueError):
    pass


def identifier(value):
    if not isinstance(value, str) or not ID.fullmatch(value):
        raise ValueError("Project and run IDs must match " + ID.pattern)
    return value


def delivered(conn, run, event, kind, file_id=None):
    """Claim an SDK request inside the write transaction, rolling back on failure."""
    if not event:
        return False
    previous = conn.execute("SELECT kind, file_id FROM sdk_deliveries WHERE run=? AND event=?",
                            (run, identifier(event))).fetchone()
    if previous:
        if previous["kind"] != kind:
            raise Conflict("Delivery ID already used by another operation")
        return previous["file_id"] or True
    conn.execute("INSERT INTO sdk_deliveries VALUES(?,?,?,?)", (run, event, kind, file_id))
    return False


def project_dirs(raw=None):
    mapping = json.loads(raw if raw is not None else os.getenv("RUNATLAS_PROJECT_DIRS", "{}"))
    if not isinstance(mapping, dict):
        raise ValueError("RUNATLAS_PROJECT_DIRS must be a JSON object")
    result = {}
    for key, path in mapping.items():
        if not isinstance(path, str) or not path.strip():
            raise ValueError("Expected a directory for " + key)
        result[identifier(key)] = Path(path).expanduser().resolve()
    return result


def clean_text(value, limit, empty=False):
    if not isinstance(value, str) or len(value) > limit or (not empty and not value.strip()):
        raise ValueError(f"Expected text up to {limit} characters")
    return value


def decode(row):
    run = dict(row)
    for key in ("config", "tags"):
        run[key] = json.loads(run[key])
    run["metadata"] = json.loads(run["metadata"] or "{}")
    return run


def get_run(conn, run):
    row = conn.execute(RUNS + " WHERE r.id=?", (identifier(run),)).fetchone()
    if row is None:
        raise KeyError("Run not found")
    return decode(row)


def checked_panel_notes(notes):
    if not isinstance(notes, dict):
        raise ValueError("panel_notes must map metric names or panel titles to notes")
    for title, text in notes.items():
        clean_text(title, 512)
        clean_text(text, 240)
    return notes


def checked_panels(panels):
    """Ordered metric names determine the stroke pattern on a shared axis."""
    if not isinstance(panels, dict):
        raise ValueError("panels must map panel titles to metric lists")
    for title, metrics in panels.items():
        clean_text(title, 180)
        if not isinstance(metrics, list) or not 1 <= len(metrics) <= 6:
            raise ValueError("Each panel must contain 1 to 6 metrics")
        for metric in metrics:
            clean_text(metric, 180)
        if len(set(metrics)) != len(metrics):
            raise ValueError("Each metric must be unique within a panel")
    return panels


def checked_metadata(data, imported=False):
    if not isinstance(data, dict):
        raise ValueError("Expected a metadata object")
    for key, value in data.items():
        if key in {"author", "hostname", "os", "python_version", "gpu_type", "cpu_type",
                   "python_executable", "program", "driver_version", "memory_label", "source_note", "gpu_error"}:
            clean_text(value, 512)
        elif key == "group":
            clean_text(value, 180)
        elif key == "seed":
            if type(value) is not int or abs(value) >= 2**53:
                raise ValueError("Invalid seed")
        elif key == "panel_notes":
            checked_panel_notes(value)
        elif key == "panels":
            checked_panels(value)
        elif key in {"cpu_count", "gpu_count", "memory_bytes"}:
            if type(value) is not int or not 0 <= value < 2**53:
                raise ValueError(f"Invalid {key}")
        elif imported and key in {"started_at", "ended_at", "tracked_seconds"}:
            if type(value) not in (int, float) or not 0 <= value < 253402300799:
                raise ValueError(f"Invalid {key}")
        else:
            raise ValueError(f"Unsupported metadata field: {key}")
    if "ended_at" in data:
        elapsed = data["ended_at"] - data.get("started_at", float("inf"))
        if elapsed < 0 or data.get("tracked_seconds", 0) > elapsed + .001:
            raise ValueError("Inconsistent run timing")
    return data


def set_metadata(conn, run, meta):
    conn.execute("INSERT INTO run_details(run,metadata) VALUES(?,?) "
                 "ON CONFLICT(run) DO UPDATE SET metadata=excluded.metadata",
                 (run, json.dumps(meta, ensure_ascii=False, allow_nan=False)))


def session_clock(meta, status, now):
    # Only SDK sessions have server-side clocks. Importing a file can take
    # seconds even when the underlying training took days.
    if meta.get("source") != "sdk":
        return
    if status == "running":
        meta.setdefault("active_since", now)
        meta.pop("ended_at", None)
    elif "active_since" in meta:
        meta["tracked_seconds"] += max(0, now - meta.pop("active_since"))
        meta["ended_at"] = now


def prepare_start(data):
    run = identifier(data.get("id", uuid.uuid4().hex[:12]))
    name = clean_text(data.get("name", run), 180)
    config, tags = data.get("config", {}), data.get("tags", [])
    if not isinstance(config, dict) or not isinstance(tags, list) or len(tags) > 64:
        raise ValueError("Expected a config object and a list of tags (max 64)")
    for tag in tags:
        clean_text(tag, 80)
    notes = clean_text(data.get("notes", ""), 10000, empty=True)
    imported = data.get("imported") is True
    meta = checked_metadata(data.get("metadata", {}), imported).copy()
    if "gpu_error" in data:
        meta["gpu_error"] = clean_text(data["gpu_error"], 512)
    if "launch" in data and not isinstance(data["launch"], dict):
        raise ValueError("Invalid launch snapshot")
    config = json.dumps(config, allow_nan=False, ensure_ascii=False)
    if len(config) > 128000:
        raise ValueError("Config is too long")
    return run, name, config, tags, notes, imported, meta


def metric_points(run, data, last):
    rows = data.get("rows", [data])
    if not isinstance(rows, list) or not 1 <= len(rows) <= 1000:
        raise ValueError("Expected 1 to 1000 rows")
    points = []
    for row in rows:
        if not isinstance(row, dict) or not isinstance(row.get("metrics"), dict):
            raise ValueError("Each row needs a metrics object")
        step = row.get("step", last + 1)
        if type(step) is not int or not 0 <= step < 2**53:
            raise ValueError("Invalid step")
        metrics = row["metrics"]
        if not 1 <= len(metrics) <= 512:
            raise ValueError("Expected 1 to 512 numeric metrics")
        for key, value in metrics.items():
            clean_text(key, 180)
            if type(value) not in (int, float) or not math.isfinite(value):
                raise ValueError(f"Invalid numeric value for {key}")
            points.append((run, key, step, float(value)))
        last = max(last, step)
    return points, last


class Store:
    def __init__(self, root, overrides=None):
        self.root = Path(root).expanduser().resolve()
        self.root.mkdir(parents=True, exist_ok=True)
        self.overrides = overrides or {}
        self._initialized = set()
        self._lock = threading.Lock()
        paths = {}
        for project in self.names():
            path = self.directory(project).resolve()
            identity = path.stat() if path.exists() else None
            key = (identity.st_dev, identity.st_ino) if identity else str(path)
            if key in paths or path == self.root:
                raise ValueError(f"Shared project directory for {project} and {paths.get(key, 'root')}")
            paths[key] = project

    def names(self):
        return sorted(set(self.overrides) | {
            item.name for item in self.root.iterdir()
            if ID.fullmatch(item.name) and (item.is_dir() or item.is_symlink())
        })

    def directory(self, project):
        return self.overrides.get(identifier(project), self.root / project)

    @contextmanager
    def connection(self, project, create=False):
        directory = self.directory(project)
        path = directory / DB
        if path.is_symlink():
            raise ValueError("Refusing a symlinked database file")
        if create:
            directory.mkdir(parents=True, exist_ok=True)
        elif not path.is_file():
            raise KeyError("Project not found")
        conn = sqlite3.connect(path, timeout=15)
        conn.row_factory = sqlite3.Row
        try:
            conn.execute("PRAGMA foreign_keys=ON")
            # Upgrade existing project databases on first access, including read-only API calls.
            with self._lock:
                if project not in self._initialized or create:
                    conn.execute("PRAGMA journal_mode=WAL")
                    conn.executescript(SCHEMA)
                    self._initialized.add(project)
            conn.execute("PRAGMA synchronous=NORMAL")
            with conn:
                yield conn
        finally:
            conn.close()

    def create_project(self, data):
        if set(data) - {"id", "name", "description"}:
            raise ValueError("Unexpected project field")
        project = identifier(data.get("id"))
        name = clean_text(data.get("name", project), 120).strip()
        description = clean_text(data.get("description", ""), 4000, empty=True).strip()
        directory = self.directory(project)
        if (directory / DB).exists() or (directory.exists() and not directory.is_dir()):
            raise Conflict("Project ID already exists")
        with self.connection(project, create=True) as conn:
            conn.execute("BEGIN IMMEDIATE")
            if conn.execute("SELECT 1 FROM project_info").fetchone() or conn.execute(
                    "SELECT 1 FROM runs LIMIT 1").fetchone():
                raise Conflict("Project ID already exists")
            conn.execute("INSERT INTO project_info(singleton,name,description,created) VALUES(1,?,?,?)",
                         (name, description, time.time()))
            return self._project(conn, project)

    def update_project(self, project, data):
        if not data or set(data) - {"name", "description", "starred"}:
            raise ValueError("Expected project name, description or starred")
        if "starred" in data and type(data["starred"]) is not bool:
            raise ValueError("Expected a boolean star")
        with self.connection(project) as conn:
            conn.execute("BEGIN IMMEDIATE")
            current = self._project(conn, project)
            name = clean_text(data.get("name", current["name"]), 120).strip()
            description = clean_text(data.get("description", current["description"]), 4000, empty=True).strip()
            conn.execute("""INSERT INTO project_info VALUES(1,?,?,?,?)
                            ON CONFLICT(singleton) DO UPDATE SET name=excluded.name,
                            description=excluded.description,starred=excluded.starred""",
                         (name, description, data.get("starred", current["starred"]), current["created"] or time.time()))
            return self._project(conn, project)

    @staticmethod
    def _project(conn, project, recent=False):
        # Legacy databases retain their directory ID. Never move files to rename a project.
        info = conn.execute("SELECT name,description,starred,created FROM project_info").fetchone()
        stats = conn.execute("""
            SELECT count(*) AS count, max(r.updated) AS updated,
                   count(*) FILTER (WHERE r.status='running') AS running,
                   count(DISTINCT json_extract(d.metadata,'$.author')) AS contributors,
                   (SELECT count(*) FROM run_trash WHERE deleted_at>?) AS trash_count
            FROM active_runs r LEFT JOIN run_details d ON r.id=d.run
        """, (time.time() - TRASH_TTL,)).fetchone()
        result = {"id": project, **dict(stats), "name": project, "description": "", "starred": False}
        if info:
            result.update(dict(info), starred=bool(info["starred"]))
        else:
            result["created"] = conn.execute("SELECT min(created) FROM runs").fetchone()[0]
        if recent:
            # Only the directory page needs recent activity. Omit configs, notes and metric series.
            result["recent"] = [dict(row) for row in conn.execute("""
                SELECT r.id,r.name,r.status,r.last_step,r.updated,json_extract(d.metadata,'$.author') AS author
                FROM active_runs r LEFT JOIN run_details d ON r.id=d.run
                ORDER BY r.updated DESC,r.id LIMIT 5
            """)]
        return result

    def projects(self, recent=False):
        projects = []
        for project in self.names():
            if not (self.directory(project) / DB).is_file():
                continue
            with self.connection(project) as conn:
                projects.append(self._project(conn, project, recent))
        return sorted(projects, key=lambda p: p["updated"] or p["created"] or 0, reverse=True)

    def runs(self, project):
        with self.connection(project) as conn:
            # Compare receive times on the server, independent of browser clock skew.
            now = time.time()
            runs = [decode(row) for row in conn.execute(RUNS + " ORDER BY r.created DESC,r.id")]
            activity = {row["run"]: row for row in conn.execute(
                "SELECT * FROM metric_activity WHERE last<=?", (now - 1200,))}
            for run in runs:
                row = activity.get(run["id"])
                if row is None or run["status"] != "running":
                    continue
                intervals = json.loads(row["intervals"])
                limit = max(1200, 5 * median(intervals)) if len(intervals) >= 3 else 1200
                if now - row["last"] >= limit:
                    run["inactivity"] = {"since": row["last"], "minutes": int((now-row["last"])//60),
                                         "threshold_seconds": limit}
            return runs

    def metric_keys(self, project):
        """List available axes and metrics without transferring time series."""
        with self.connection(project) as conn:
            keys = {}
            for run, metric in conn.execute("""
                SELECT DISTINCT p.run,p.metric FROM points p
                JOIN active_runs r ON r.id=p.run ORDER BY p.run,p.metric
            """):
                keys.setdefault(run, []).append(metric)
            return keys

    def trash(self, project):
        with self.connection(project) as conn:
            now = time.time()
            rows = conn.execute("""
                SELECT r.id,r.name,r.status,t.deleted_at,t.deleted_at+? AS expires_at
                FROM run_trash t JOIN runs r ON r.id=t.run
                WHERE t.deleted_at>? ORDER BY t.deleted_at DESC,r.id
            """, (TRASH_TTL, now - TRASH_TTL))
            return {"now": now, "runs": [dict(row) for row in rows]}

    def change_trash(self, project, ids, *, restore=False):
        if not isinstance(ids, list) or not ids or len({identifier(key) for key in ids}) != len(ids):
            raise ValueError("Select one or more distinct run IDs")
        with self.connection(project) as conn:
            # Validate and change the whole selection in one transaction. Never
            # extend the retention period on a duplicate or stale request.
            conn.execute("BEGIN IMMEDIATE")
            now = time.time()
            free_pins = PIN_LIMIT - conn.execute(PIN_COUNT).fetchone()[0] if restore else 0
            for key in ids:
                if restore:
                    changed = conn.execute("DELETE FROM run_trash WHERE run=? AND deleted_at>?",
                                           (key, now - TRASH_TTL))
                else:
                    changed = conn.execute("INSERT INTO run_trash(run,deleted_at) "
                                           "SELECT id,? FROM active_runs WHERE id=?", (now, key))
                if changed.rowcount != 1:
                    raise Conflict("Selection changed or expired. Refresh the run list.")
                if restore and conn.execute("SELECT 1 FROM run_details WHERE run=? AND pinned_at IS NOT NULL",
                                            (key,)).fetchone():
                    if free_pins > 0:
                        free_pins -= 1
                    else:
                        conn.execute("UPDATE run_details SET pinned_at=NULL WHERE run=?", (key,))
            return {"count": len(ids)}

    def start(self, project, data, *, event=None, timestamp=None):
        run, name, config, tags, notes, imported, meta = prepare_start(data)
        with self.connection(project, create=True) as conn:
            conn.execute("BEGIN IMMEDIATE")
            if delivered(conn, run, event, "start"):
                return get_run(conn, run)
            now = time.time() if timestamp is None else timestamp
            if conn.execute("SELECT 1 FROM runs WHERE id=?", (run,)).fetchone():
                if conn.execute("SELECT 1 FROM run_trash WHERE run=?", (run,)).fetchone():
                    raise Conflict("Run ID is in the trash. Restore it before resuming.")
                if data.get("resume") is not True:
                    raise Conflict("Run ID already exists. Use resume=True to continue.")
                prior = get_run(conn, run)["metadata"]
                prior.pop("gpu_error", None)
                if imported and prior.get("source") == "sdk":
                    raise Conflict("Cannot import over an SDK run")
                if imported:
                    meta = {**prior, **meta, "source": "import"}
                    checked_metadata({k:v for k,v in meta.items() if k != "source"}, True)
                else:
                    for key in ("gpu_error", "panels", "panel_notes", "group", "seed"):
                        if key in meta:
                            prior[key] = meta[key]
                    meta = prior
                conn.execute("UPDATE runs SET status='running',updated=?,revision=revision+1 WHERE id=?",
                             (now, run))
            else:
                conn.execute("INSERT INTO runs(id,name,status,config,tags,notes,created,updated) "
                             "VALUES(?,?,'running',?,?,?,?,?)",
                             (run, name, config, json.dumps(tags), notes, now, now))
                if imported:
                    meta["source"] = "import"
                else:
                    meta.update(source="sdk", started_at=now, tracked_seconds=0)
            conn.execute("INSERT OR REPLACE INTO metric_activity VALUES(?,?, '[]')", (run, now))
            session_clock(meta, "running", now)
            set_metadata(conn, run, meta)
            if "launch" in data:
                conn.execute("INSERT INTO run_records(run,kind,stamp,payload) VALUES(?,?,?,?)",
                             (run, "launch", now, json.dumps(data["launch"], allow_nan=False)))
            conn.execute("""INSERT OR IGNORE INTO project_info(singleton,name,created)
                            SELECT 1,?,min(created) FROM runs""", (project,))
            return get_run(conn, run)

    def checkpoint(self, project, run, data, *, event=None, timestamp=None):
        step = data.get("step")
        if type(step) is not int or not 0 <= step < 2**53:
            raise ValueError("Invalid checkpoint step")
        entry = {"path": clean_text(data.get("path"), 4096), "step": step}
        with self.connection(project) as conn:
            conn.execute("BEGIN IMMEDIATE")
            get_run(conn, run)
            if not delivered(conn, run, event, "checkpoint"):
                now = time.time() if timestamp is None else timestamp
                conn.execute("INSERT INTO run_records(run,kind,stamp,payload) VALUES(?,?,?,?)",
                             (run, "checkpoint", now, json.dumps(entry)))
                conn.execute("UPDATE runs SET revision=revision+1,updated=? WHERE id=?", (now, run))
        return entry

    def records(self, project, run):
        with self.connection(project) as conn:
            get_run(conn, run)
            rows = conn.execute("SELECT kind,stamp,payload FROM run_records WHERE run=? ORDER BY id DESC", (run,))
            return {"records": [{"kind": row[0], "time": row[1], "data": json.loads(row[2])} for row in rows]}

    def append_gpu(self, project, run, data, *, event=None):
        # Keep hardware samples off the optimizer clock and its revision counter.
        # One compact record contains all visible devices for a wall-clock second.
        error = None
        if isinstance(data, dict) and "error" in data:
            if set(data) != {"error"}:
                raise ValueError("Send GPU errors separately from samples")
            error = clean_text(data["error"], 512)
            records = []
        else:
            records = data.get("samples") if isinstance(data, dict) else None
            if not isinstance(records, list) or not 1 <= len(records) <= 120:
                raise ValueError("Expected 1 to 120 GPU samples")
        rows = []
        for stamp, devices in records:
            if type(stamp) is not int or not 0 <= stamp < 253402300799:
                raise ValueError("Invalid GPU sample timestamp")
            if not isinstance(devices, dict) or not 1 <= len(devices) <= 256:
                raise ValueError("Expected a device map")
            for index, metrics in devices.items():
                if not re.fullmatch(r"0|[1-9][0-9]{0,3}", index):
                    raise ValueError("Invalid device index")
                if not isinstance(metrics, dict) or not metrics or metrics.keys() - GPU_METRICS:
                    raise ValueError("Unknown GPU metric")
                if any(type(n) not in (int, float) or not math.isfinite(n) for n in metrics.values()):
                    raise ValueError("Expected finite numeric GPU metrics")
            text = json.dumps(devices, separators=(",", ":"))
            encoded = text.encode("utf-8")
            compressed = zlib.compress(encoded, level=3)
            # Existing data is SQLite TEXT. New samples use BLOB when smaller.
            rows.append((run, stamp, compressed if len(compressed) < len(encoded) else text))
        with self.connection(project) as conn:
            conn.execute("BEGIN IMMEDIATE")
            if delivered(conn, run, event, "gpu"):
                return {"received": 0}
            info = get_run(conn, run)
            if info["status"] != "running":
                raise Conflict("Run is closed")
            meta = info["metadata"]
            if meta.get("gpu_error") != error:
                if error:
                    meta["gpu_error"] = error
                else:
                    meta.pop("gpu_error", None)
                set_metadata(conn, run, meta)
            conn.executemany("INSERT INTO gpu_samples VALUES(?,?,?) "
                             "ON CONFLICT(run,timestamp) DO NOTHING", rows)
        return {"received": len(rows)}

    def gpu(self, project, run, after=-1, *, exclude=()):
        excluded = set(exclude)
        if excluded - GPU_METRICS:
            raise ValueError("Unknown GPU metric")

        def readings(record):
            devices = json.loads(zlib.decompress(record) if isinstance(record, bytes) else record)
            # Keep timestamps and device IDs even when all sensors are hidden,
            # so incremental polling can advance past this sample.
            if excluded:
                for values in devices.values():
                    for key in excluded:
                        values.pop(key, None)
            return devices

        with self.connection(project) as conn:
            info = get_run(conn, run)
            rows = conn.execute("SELECT timestamp,devices FROM gpu_samples WHERE run=? "
                                "AND timestamp>? ORDER BY timestamp", (run, after))
            return {"started_at": int(info["metadata"].get("started_at", info["created"])),
                    "samples": [[stamp, readings(devices)] for stamp, devices in rows]}

    def append(self, project, run, data, *, event=None):
        with self.connection(project) as conn:
            conn.execute("BEGIN IMMEDIATE")
            info = get_run(conn, run)
            if delivered(conn, run, event, "log"):
                return {"last_step": info["last_step"], "points": 0}
            if info["status"] != "running":
                raise Conflict("Run is closed. Resume it before logging.")
            last = info["last_step"]
            points, last = metric_points(run, data, last)
            conn.executemany("INSERT INTO points VALUES(?,?,?,?) "
                             "ON CONFLICT(run,metric,step) DO UPDATE SET value=excluded.value", points)
            # One receipt per batch, including validation metrics at the same step.
            now = time.time()
            prior = conn.execute("SELECT last,intervals FROM metric_activity WHERE run=?", (run,)).fetchone()
            intervals = [] if not prior or info["last_step"] < 0 else (
                json.loads(prior["intervals"])[-19:] + [max(0, now-prior["last"])])
            conn.execute("INSERT OR REPLACE INTO metric_activity VALUES(?,?,?)",
                         (run, now, json.dumps(intervals)))
            conn.execute("UPDATE runs SET last_step=?,updated=?,revision=revision+1 WHERE id=?",
                         (last, now, run))
            return {"last_step": last, "points": len(points)}

    def update(self, project, run, data, *, event=None, timestamp=None):
        if set(data) == {"pinned"}:
            return self.pin(project, run, data["pinned"])
        if set(data) == {"metadata"}:
            # Enrich previously imported logs without touching names, notes,
            # training timestamps or metric series.
            with self.connection(project) as conn:
                conn.execute("BEGIN IMMEDIATE")
                info = get_run(conn, run)
                old = info["metadata"].copy()
                source = old.pop("source", None)
                if source != "import" and not (source is None and "jsonl" in info["tags"]):
                    raise Conflict("Only imported runs accept historical metadata")
                if not isinstance(data["metadata"], dict):
                    raise ValueError("Expected a metadata object")
                meta = checked_metadata({**old, **data["metadata"]}, True)
                set_metadata(conn, run, {**meta, "source": "import"})
                return get_run(conn, run)
        if not data or set(data) - {"status", "notes", "name"}:
            raise ValueError("Expected status, notes or name")
        if "status" in data and data["status"] not in STATUSES:
            raise ValueError("Invalid run status")
        if "name" in data:
            clean_text(data["name"], 180)
        if "notes" in data:
            clean_text(data["notes"], 10000, empty=True)
        with self.connection(project) as conn:
            conn.execute("BEGIN IMMEDIATE")
            if delivered(conn, run, event, "update"):
                return get_run(conn, run)
            now = time.time() if timestamp is None else timestamp
            if "status" in data:
                current = get_run(conn, run)
                if data["status"] == "running" and current["status"] != "running":
                    conn.execute("INSERT OR REPLACE INTO metric_activity VALUES(?,?, '[]')", (run, now))
                meta = current["metadata"]
                session_clock(meta, data["status"], now)
                set_metadata(conn, run, meta)
            for key, value in data.items():
                conn.execute(f"UPDATE runs SET {key}=?,updated=?,revision=revision+1 WHERE id=?",
                             (value, now, identifier(run)))
            return get_run(conn, run)

    def pin(self, project, run, pinned):
        if type(pinned) is not bool:
            raise ValueError("Expected a boolean pinned value")
        with self.connection(project) as conn:
            conn.execute("BEGIN IMMEDIATE")
            info = get_run(conn, run)
            if pinned == (info["pinned_at"] is not None):
                return info
            if pinned and conn.execute(PIN_COUNT).fetchone()[0] >= PIN_LIMIT:
                raise Conflict(f"At most {PIN_LIMIT} pinned runs per project")
            conn.execute("INSERT INTO run_details(run,pinned_at) VALUES(?,?) "
                         "ON CONFLICT(run) DO UPDATE SET pinned_at=excluded.pinned_at",
                         (run, time.time() if pinned else None))
            return get_run(conn, run)

    def detail(self, project, run, *, exclude=()):
        excluded = {clean_text(key, 180) for key in exclude}
        with self.connection(project) as conn:
            conn.execute("BEGIN")
            info = get_run(conn, run)
            # Point queries use positional fields only. Reuse SQLite's tuples
            # directly instead of wrapping and unpacking every row.
            conn.row_factory = None
            series = {}
            if excluded:
                # Use the (run, metric, step) index. Never materialize points for
                # excluded series. Names let the client distinguish empty runs.
                keys = conn.execute("SELECT DISTINCT metric FROM points WHERE run=? ORDER BY metric", (run,))
                omitted = []
                for (key,) in keys:
                    if key in excluded:
                        omitted.append(key)
                    else:
                        rows = conn.execute("SELECT step,value FROM points WHERE run=? AND metric=? ORDER BY step",
                                            (run, key))
                        series[key] = rows.fetchall()
                return {**info, "series": series, "omitted": omitted}
            for key, step, value in conn.execute(
                    "SELECT metric,step,value FROM points WHERE run=? ORDER BY metric,step", (run,)):
                series.setdefault(key, []).append((step, value))
            return {**info, "series": series}
