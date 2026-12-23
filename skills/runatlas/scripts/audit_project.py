#!/usr/bin/env python3
import re
import time
from collections import defaultdict
from _common import main, parser, runs_path


def audit(runs, now, hours):
    candidates, seeds, names = [], defaultdict(list), defaultdict(list)
    for row in sorted(runs, key=lambda r: (r["created"], r["id"]), reverse=True):
        meta, cfg = row["metadata"], row["config"]
        group = str(meta.get("group") or cfg.get("group") or "").strip()
        seed = meta.get("seed")
        if seed is None:
            seed = cfg.get("seed")
        reasons = []
        if group:
            if seed is None or not str(seed).strip():
                reasons.append("组内缺少 seed")
            else:
                seeds[group, str(seed)].append(row["id"])
        names[row["name"]].append(row["id"])
        if row["last_step"] < 0:
            reasons.append("尚无指标")
        if row["status"] == "failed" and row["updated"] - row["created"] <= 120:
            reasons.append("两分钟内失败")
        if row["status"] == "running" and now - row["updated"] > hours*3600:
            reasons.append("长时间无更新，请核对进程")
        if re.search(r"(?:^|[\W_])(debug|smoke|test|profiling|调试|冒烟)(?:$|[\W_])",
                     " ".join([row["name"], *row["tags"]]), re.I):
            reasons.append("名称或标签疑似试跑")
        if reasons:
            candidates.append({"id": row["id"], "reasons": reasons})
    return {"runs": len(runs), "candidates": candidates,
            "same_name": [ids for ids in names.values() if len(ids)>1],
            "seed_conflicts": [{"group": g, "seed": s, "newest": ids[0], "others": ids[1:]}
                               for (g,s), ids in seeds.items() if len(ids)>1]}


def check(client):
    p = parser("审计项目，只列出候选，不修改或删除实验。")
    p.add_argument("project")
    p.add_argument("--stale-hours", type=int, default=6)
    args = p.parse_args()
    if args.stale_hours <= 0:
        p.error("--stale-hours 必须大于 0")
    return audit(client.request("GET", runs_path(args.project)), time.time(), args.stale_hours)


if __name__ == "__main__":
    main(check)
