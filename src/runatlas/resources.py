"""Console history and immutable file uploads scoped to a single run."""
import codecs
import hashlib
import logging
import math
import os
import re
import sqlite3
import time
import uuid
from datetime import datetime, timezone

from .storage import TRASH_TTL, clean_text, delivered, get_run, identifier


def purge_expired(store, project):
    """Retire expired records, then unlink only their managed upload versions."""
    with store.connection(project) as conn:
        cutoff = time.time() - TRASH_TTL
        expired = "SELECT run FROM run_trash WHERE deleted_at<=?"
        if conn.execute(expired + " LIMIT 1", (cutoff,)).fetchone():
            # Recheck under the same write lock as batch restore. Queue blob IDs
            # durably so an interrupted cleanup can retry after a restart.
            with conn:
                conn.execute("BEGIN IMMEDIATE")
                conn.execute(f"INSERT INTO pending_unlinks SELECT id FROM files WHERE run IN ({expired})",
                             (cutoff,))
                for table in ("points", "console", "files", "run_details"):
                    conn.execute(f"DELETE FROM {table} WHERE run IN ({expired})", (cutoff,))
                conn.execute(f"DELETE FROM runs WHERE id IN ({expired})", (cutoff,))
        pending = conn.execute("SELECT file_id FROM pending_unlinks").fetchall()
        if not pending:
            return
        directory = folder(store, project)
        removed = []
        for (key,) in pending:
            # Never interpret an original filename or a run ID as a disk path.
            if not re.fullmatch(r"[a-f0-9]{32}", key):
                logging.error("Invalid queued upload ID in project %s", project)
                continue
            try:
                (directory / key).unlink(missing_ok=True)
                removed.append((key,))
            except OSError:
                logging.exception("Could not remove an expired upload in project %s", project)
        conn.executemany("DELETE FROM pending_unlinks WHERE file_id=?", removed)


def storage_report(store, project):
    """One snapshot, read only on demand. Never open or hash the uploaded blobs."""
    with store.connection(project) as conn:
        conn.execute("BEGIN")
        database = conn.execute("PRAGMA page_count").fetchone()[0] * conn.execute(
            "PRAGMA page_size").fetchone()[0]
        # dbstat is an optional SQLite extension. The total stays exact without it.
        try:
            pages = dict(conn.execute(
                "SELECT name,sum(pgsize) FROM dbstat WHERE name IN ('points','gpu_samples','console') GROUP BY name"))
            pages["points"] = pages.get("points", 0) + pages.get("gpu_samples", 0)
        except sqlite3.OperationalError as exc:
            if "no such table" not in str(exc):
                raise
            pages = {}
        # Runs share database pages. Estimate individual payloads using UTF-8
        # field sizes and eight bytes per numeric field, excluding B-tree overhead.
        runs = {}
        for row in conn.execute("""
            SELECT r.id,r.name,length(CAST(r.id||r.name||r.status||r.config||r.tags||r.notes||
                   coalesce(d.metadata,'') AS BLOB))+32 AS meta
            FROM runs r LEFT JOIN run_details d ON r.id=d.run ORDER BY r.created DESC
        """):
            runs[row["id"]] = dict(row, metrics=0, logs=0, files=0, versions=0)
        for run, size in conn.execute(
                "SELECT run,sum(length(CAST(run||metric AS BLOB))+16) FROM points GROUP BY run"):
            runs[run]["metrics"] = size
        for run, size in conn.execute(
                "SELECT run,sum(length(CAST(run AS BLOB))+length(CAST(devices AS BLOB))+8) FROM gpu_samples GROUP BY run"):
            runs[run]["metrics"] += size
        for run, size in conn.execute(
                "SELECT run,sum(length(CAST(run||stream||message AS BLOB))+16) FROM console GROUP BY run"):
            runs[run]["logs"] = size
        for run, size in conn.execute(
                "SELECT run,sum(length(CAST(run||kind||payload AS BLOB))+16) FROM run_records GROUP BY run"):
            runs[run]["meta"] += size
        for run, size, count, meta in conn.execute("""
            SELECT run,sum(size),count(*),sum(length(CAST(run||id||path||sha256 AS BLOB))+16)
            FROM files GROUP BY run
        """):
            runs[run].update(files=size, versions=count)
            runs[run]["meta"] += meta
        hidden = {row[0] for row in conn.execute("SELECT run FROM run_trash")}
        database_path = next(row[2] for row in conn.execute("PRAGMA database_list") if row[1] == "main")
        return {"database": database, "database_path": database_path,
                "metrics": pages.get("points"), "logs": pages.get("console"),
                "files": sum(r["files"] for r in runs.values()),
                "versions": sum(r["versions"] for r in runs.values()), "trash_count": len(hidden),
                "runs": [r for key,r in runs.items() if key not in hidden]}


def max_upload():
    return int(os.getenv("RUNATLAS_MAX_UPLOAD_MB", "10240")) * 1024**2


def append_logs(store, project, run, data, *, event=None):
    rows = data.get("rows", [data])
    if not isinstance(rows, list) or not 1 <= len(rows) <= 1000:
        raise ValueError("Expected 1 to 1000 console lines")
    with store.connection(project) as conn:
        conn.execute("BEGIN IMMEDIATE")
        get_run(conn, run)
        line = conn.execute("SELECT coalesce(max(line),0) FROM console WHERE run=?", (run,)).fetchone()[0]
        if delivered(conn, run, event, "logs"):
            return {"last_line": line}
        offset = data.get("import_offset")
        if offset is not None and (type(offset) is not int or not 0 <= offset <= line):
            raise ValueError("Invalid console import offset")
        for index, row in enumerate(rows):
            if not isinstance(row, dict):
                raise ValueError("Expected a log line object")
            stream = row.get("stream", "stdout")
            stamp = row.get("timestamp", time.time())
            if offset is not None:
                stream, stamp = "import", 0
            elif stream not in ("stdout", "stderr"):
                raise ValueError("Invalid console stream")
            if type(stamp) not in (int, float) or not math.isfinite(stamp) or not 0 <= stamp < 253402300799:
                raise ValueError("Invalid timestamp")
            text = clean_text(row.get("message"), 65536, empty=True)
            if "\n" in text or "\r" in text:
                raise ValueError("Submit one line per log entry")
            if offset is not None and offset + index < line:
                old = conn.execute("SELECT stream,message FROM console WHERE run=? AND line=?",
                                   (run, offset + index + 1)).fetchone()
                if not old or old["stream"] != "import" or old["message"] != text:
                    raise ValueError("Console history differs. Use another run ID.")
                continue
            line += 1
            conn.execute("INSERT INTO console VALUES(?,?,?,?,?)", (run, line, stamp, stream, text))
        return {"last_line": line}


def log_page(store, project, run, params):
    count = int(params.get("limit", "400"))
    if not 1 <= count <= 1000:
        raise ValueError("Invalid page size")
    stream = params.get("stream", "")
    where = ["run=?"]
    args = [run]
    if stream:
        if stream not in ("stdout", "stderr", "import"):
            raise ValueError("Invalid console stream")
        where.append("stream=?")
        args.append(stream)
    if params.get("q"):
        where.append("instr(lower(message),lower(?))>0")
        args.append(clean_text(params["q"], 500))
    if "before" in params:
        where.append("line<?")
        args.append(int(params["before"]))
    with store.connection(project) as conn:
        conn.execute("BEGIN")
        get_run(conn, run)
        rows = conn.execute("SELECT line,timestamp,stream,message FROM console WHERE " +
                            " AND ".join(where) + " ORDER BY line DESC LIMIT ?", (*args, count+1)).fetchall()
        return {"rows": [dict(row) for row in reversed(rows[:count])], "older": len(rows) > count}


def log_bytes(conn, run, after=0):
    for stamp, stream, message in conn.execute(
            "SELECT timestamp,stream,message FROM console WHERE run=? AND line>? ORDER BY line", (run, after)):
        date = datetime.fromtimestamp(stamp, timezone.utc).isoformat(timespec="milliseconds")
        prefix = "" if stream == "import" else f"{date} [{stream}] "
        yield f"{prefix}{message}\n".encode()


PREVIEW_BYTES = 256 * 1024


def log_preview(conn, run, after):
    # The cursor counts complete lines so a growing log can be read without rescanning it.
    page = bytearray()
    for line in log_bytes(conn, run, after):
        if page and len(page) + len(line) > PREVIEW_BYTES:
            return {"text": page.decode(), "next": after}
        page.extend(line)
        after += 1
    return {"text": page.decode(), "next": None}


def text_preview(handle, offset):
    """Read a bounded page, leaving partial UTF-8 characters for the next page."""
    handle.seek(offset)
    raw = handle.read(PREVIEW_BYTES + 1)
    more = len(raw) > PREVIEW_BYTES
    try:
        decoder = codecs.getincrementaldecoder("utf-8")()
        text = decoder.decode(raw[:PREVIEW_BYTES], final=not more)
    except UnicodeDecodeError:
        return {"text": None, "next": None}
    if re.search(r"[\x00-\x08\x0e-\x1a\x1c-\x1f]", text):
        return {"text": None, "next": None}
    consumed = PREVIEW_BYTES - len(decoder.getstate()[0])
    return {"text": text, "next": offset + consumed if more else None}


def file_name(name):
    clean_text(name, 1024)
    if re.search(r"[\\:\x00-\x1f\x7f]", name) or any(
            part.strip() in ("", ".", "..") or len(part.encode()) > 255 for part in name.split("/")):
        raise ValueError("Expected a relative path such as checkpoints/actor.pt")
    return name


def folder(store, project):
    directory = store.directory(project) / ".runatlas-files"
    if directory.is_symlink():
        raise ValueError("File storage may not be a symlink")
    return directory


def save_file(store, project, run, name, body, size, *, event=None):
    file_name(name)
    if size < 0 or size > max_upload():
        raise ValueError("Invalid file size")
    with store.connection(project) as conn:
        get_run(conn, run)
    directory = folder(store, project)
    directory.mkdir(exist_ok=True)
    key = uuid.uuid4().hex
    # User-supplied paths are display metadata only. A partial upload is never listed.
    path = directory / key
    digest = hashlib.sha256()
    remaining = size
    handle = path.open("xb")
    try:
        with handle:
            while remaining:
                chunk = body.read(min(1024**2, remaining))
                if not chunk:
                    raise ValueError("Incomplete upload")
                digest.update(chunk)
                handle.write(chunk)
                remaining -= len(chunk)
            handle.flush()
            os.fsync(handle.fileno())
        info = dict(id=key, run=run, path=name, size=size, sha256=digest.hexdigest(), uploaded=time.time())
        with store.connection(project) as conn:
            conn.execute("BEGIN IMMEDIATE")
            get_run(conn, run)
            prior = delivered(conn, run, event, "file", key)
            if prior:
                path.unlink()
                return dict(conn.execute("SELECT * FROM files WHERE run=? AND id=?", (run, prior)).fetchone())
            conn.execute("INSERT INTO files VALUES(:id,:run,:path,:size,:sha256,:uploaded)", info)
        return info
    except BaseException:
        path.unlink(missing_ok=True)
        raise


def list_files(store, project, run, *, limit_only=False):
    with store.connection(project) as conn:
        conn.execute("BEGIN")
        get_run(conn, run)
        if limit_only:
            return {"max_bytes": max_upload()}
        rows = conn.execute("SELECT * FROM files WHERE run=? ORDER BY path,uploaded DESC", (run,))
        return {"files": [dict(row) for row in rows], "max_bytes": max_upload(),
                "lines": conn.execute("SELECT coalesce(max(line),0) FROM console WHERE run=?", (run,)).fetchone()[0]}


def open_file(store, project, run, key):
    with store.connection(project) as conn:
        conn.execute("BEGIN")
        get_run(conn, run)
        row = conn.execute("SELECT * FROM files WHERE run=? AND id=?",
                           (identifier(run), identifier(key))).fetchone()
    if not row:
        raise KeyError("File not found")
    path = folder(store, project) / row["id"]
    if path.is_symlink() or not path.is_file():
        raise KeyError("Missing file content")
    return row, path.open("rb")
