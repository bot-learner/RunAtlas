"""Upload numeric fields in JSONL logs, optionally following a live writer."""
import hashlib
import json
import time
from pathlib import Path

from .client import init
from .console import ANSI


def log_id(path):
    return "log-" + hashlib.sha256(str(path.resolve()).encode()).hexdigest()[:16]


def metadata(path):
    config = {"file": path.name}
    split = path.parent / "split.json"
    if split.is_file():
        info = json.loads(split.read_text(encoding="utf-8"))
        if not isinstance(info, dict):
            return config
        for key in ("train", "validation"):
            subset = info.get(key)
            if isinstance(subset, dict):
                for field in ("transitions", "sft"):
                    if type(subset.get(field)) is int:
                        config[key + "_" + field] = subset[field]
                subset = subset.get("episodes")
            if isinstance(subset, list):
                config[key + "_episodes"] = len(subset)
        for key in ("seed", "reward_version", "terminal_policy", "reward_weights",
                    "efficiency_settings", "actor_rules", "validation_per_suite"):
            if key in info:
                config[key] = info[key]
    return config


def parse_row(line, index):
    obj = json.loads(line)
    if not isinstance(obj, dict):
        raise ValueError("Expected a JSON object")
    step = obj.get("update_step", obj.get("step", index))
    if type(step) is not int or step < 0:
        raise ValueError("Invalid step")
    metrics = {k: v for k, v in obj.items()
               if k not in ("update_step", "step") and type(v) in (float, int)}
    if not metrics:
        raise ValueError("No numeric metrics found")
    return {"step": step, "metrics": metrics}


def send_console(run, lines, count=0):
    rows, size = [], 0
    for line in lines:
        text = ANSI.sub("", line.rstrip("\r\n"))
        for pos in range(0, max(1, len(text)), 65536):
            chunk = text[pos:pos+65536]
            rows.append({"message": chunk})
            size += len(chunk)
            if len(rows) >= 500 or size > 350000:
                run.client.request("POST", run.path + "/logs", {"import_offset": count, "rows": rows})
                count += len(rows)
                rows, size = [], 0
    if rows:
        run.client.request("POST", run.path + "/logs", {"import_offset": count, "rows": rows})
    return count + len(rows)


def import_console(run, source):
    with source.open(encoding="utf-8", errors="replace") as handle:
        print(f"  {send_console(run, handle)} console lines")


def import_log(path, project=None, *, name=None, run_id=None, follow=False, url=None, console_log=None,
               run_metadata=None):
    path = Path(path).expanduser().resolve(strict=True)
    default_id = log_id(path)
    label = path.parent.name if path.name == "metrics.jsonl" else path.stem
    if console_log and not (path.parent / console_log).is_file():
        raise ValueError(f"Missing console log: {path.parent / console_log}")
    # Wait for a full line before decoding. A writer may split a UTF-8 character.
    with path.open("rb") as handle, init(
        project, name or label, config=metadata(path), run_id=run_id or default_id,
        tags=["jsonl"], resume=True, url=url, timeout=30, imported=True, metadata=run_metadata,
    ) as run:
        print(f"{run.project}/{run.id}  {run.name}", flush=True)
        if follow:
            run.monitor_gpu()
        if console_log:
            import_console(run, path.parent / console_log)
        pending, count, line_no = [], 0, 0
        while True:
            pos = handle.tell()
            line = handle.readline()
            if line and (not follow or line.endswith(b"\n")):
                line_no += 1
                if not line.strip():
                    continue
                try:
                    pending.append(parse_row(line, count))
                except ValueError as e:
                    raise ValueError(f"{path}:{line_no}: {e}") from e
                count += 1
                if len(pending) < 200:
                    continue
            elif follow:
                handle.seek(pos)  # A line may still be in the process of being written.
            if pending:
                run.log_batch(pending)
                pending.clear()
            if not line and not follow:
                break
            if follow and (not line or not line.endswith(b"\n")):
                time.sleep(1)
        print(f"  {count} rows · last step {run.last_step}")
    return run.id
