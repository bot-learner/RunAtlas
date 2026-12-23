#!/usr/bin/env python3
"""One bounded, read-only startup check. No training control or queue flush."""
import math
import sqlite3
import time
from _common import main, parser, runs_path
from runatlas.delivery import outbox


def pending(client, project, run):
    # Outbox.count initializes tables. Open existing queues strictly read-only.
    db = outbox(client).db
    if not db.exists():
        return 0
    try:
        conn = sqlite3.connect(db.as_uri()+"?mode=ro", uri=True, timeout=1)
        try:
            return conn.execute("SELECT count(*) FROM pending WHERE project=? AND run=?",
                                (project,run)).fetchone()[0]
        finally:
            conn.close()
    except sqlite3.Error:
        return None


def check(client):
    p = parser("检查单个训练 Run 的上报状态。默认间隔 5 秒，观察两次。")
    p.add_argument("project")
    p.add_argument("run")
    p.add_argument("--wait", type=int, default=5)
    p.add_argument("--loss", help="精确的损失指标名")
    p.add_argument("--lr", help="精确的学习率指标名")
    p.add_argument("--gpus", help="预期设备 ID，逗号分隔，CPU 训练填 none")
    p.add_argument("--no-console", action="store_true")
    p.add_argument("--config-key", action="append", default=[])
    args = p.parse_args()
    if args.wait < 0:
        p.error("--wait 不能为负数")
    base = runs_path(args.project, args.run)
    runs = client.request("GET", runs_path(args.project))
    before = next((r for r in runs if r["id"] == args.run), None)
    if before is None:
        return {"issues": ["服务端未找到该 Run，请检查项目、账号或离线队列"]}
    def latest_log():
        logs = client.request("GET",base+"/logs?limit=5")["rows"]
        return next((r for r in reversed(logs) if r["message"].strip()), None)

    first_log = None if args.no_console else latest_log()
    queue = [pending(client,args.project,args.run)]
    time.sleep(args.wait)
    row = client.request("GET", base)
    queue.append(pending(client,args.project,args.run))
    meta, series = row["metadata"], row["series"]
    issues = []
    result = {"run": args.run, "status": row["status"],
              "steps": [before["last_step"],row["last_step"]], "issues": issues}
    if row["status"] != "running":
        issues.append("当前状态不是 running，请核对是否已结束")
    elif not 0 <= before["last_step"] < row["last_step"]:
        issues.append("尚未观察到两个递增的训练步，待确认")
    # Match a loss and LR from the same stage, not an old phase or validation.
    def last(key):
        return series[key][-1][0] if series.get(key) else -1

    pairs = []
    for loss in series:
        prefix, _, leaf = loss.rpartition("/")
        if leaf != "loss" or prefix.split("/")[0] in {"eval", "val", "validation", "test"}:
            continue
        for lr in ("lr", "learning_rate"):
            rate = f"{prefix}/{lr}" if prefix else lr
            if series.get(rate) and series.get(loss):
                pairs.append((loss,rate))
    best = max(pairs, key=lambda pair: min(map(last,pair)), default=(None,None))
    loss = args.loss or best[0] or max(("train/loss","loss"),key=last)
    lr = args.lr or best[1] or max(("train/lr","lr","train/learning_rate","learning_rate"),key=last)
    for label, key in (("loss",loss), ("lr",lr)):
        if not series.get(key) or not math.isfinite(series[key][-1][1]):
            issues.append(f"{label} 缺失或非有限，请核对指标名")
        else:
            result[label] = {"metric":key, "step":series[key][-1][0], "value":series[key][-1][1]}
            if series[key][-1][0] < before["last_step"]:
                issues.append(f"{label} 落后于观察窗口，请核对记录频率")
    if not args.no_console:
        log = latest_log()
        # Imported console lines can have timestamp 0. Check their sequence.
        advanced = log and (not first_log or log["line"] > first_log["line"])
        result["console_lines"] = [r["line"] if r else None for r in (first_log,log)]
        if not advanced and (not log or abs(time.time()-log["timestamp"]) > max(120,args.wait*2)):
            issues.append("近期终端输出待确认")
    missing = [k for k in ("cpu_count","memory_bytes") if not meta.get(k)]
    if args.gpus != "none":
        expected = {s.strip() for s in args.gpus.split(",")} if args.gpus else None
        count = meta.get("gpu_count",0)
        if count or expected or meta.get("gpu_error"):
            after = int(time.time()) - max(120,args.wait*2)
            samples = client.request("GET",base+f"/gpu?after={after}")["samples"]
            seen = {k for k,v in samples[-1][1].items() if v} if samples else set()
            result["gpu_ids"] = sorted(seen)
            if not seen or (not expected and len(seen)<count) or (expected and expected-seen):
                issues.append("预期 GPU 采样不全")
            if meta.get("gpu_error"):
                issues.append("GPU 采集报错，请查看看板诊断")
            missing += [k for k in ("gpu_count","gpu_type") if not meta.get(k)]
        else:
            issues.append("未确认 GPU 预期，请指定 --gpus 或 --gpus none")
    if missing:
        issues.append("硬件信息缺失 "+", ".join(missing))
    absent = [k for k in args.config_key if row["config"].get(k) is None]
    if absent or not row["config"]:
        issues.append("配置缺失 "+", ".join(absent))
    result["local_pending"] = queue
    if None in queue or queue[-1]:
        issues.append("本机队列未清空或无法读取，请复查")
    return result


if __name__ == "__main__":
    main(check)
