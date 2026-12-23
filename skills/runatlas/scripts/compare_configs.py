#!/usr/bin/env python3
import json
from pathlib import Path
from _common import main, parser, runs_path
from runatlas.system.provenance import sanitize

MISSING = object()


def differences(a, b, path=()):
    if isinstance(a, dict) and isinstance(b, dict):
        for k in sorted(a.keys() | b.keys()):
            yield from differences(a.get(k, MISSING), b.get(k, MISSING), (*path,k))
    elif type(a) != type(b) or a != b:
        change = {"field": list(path), "kind": "added" if a is MISSING else
                  "removed" if b is MISSING else "changed"}
        yield change


def check(client):
    p = parser("对照两个 Run 或本地 JSON 配置。默认只列变化字段。")
    p.add_argument("project")
    p.add_argument("base")
    p.add_argument("other", nargs="?")
    p.add_argument("--file", type=Path)
    p.add_argument("--values", action="store_true", help="展示经 SDK 脱敏的值，仅用于可信终端")
    p.add_argument("--redact", action="append", default=[], help="额外敏感字段，可重复指定")
    args = p.parse_args()
    if bool(args.file) == bool(args.other):
        p.error("提供另一个 Run ID 或 --file，二者选一")
    def config(key):
        return client.request("GET", runs_path(args.project, key)+"/config.json")
    a = config(args.base)
    b = json.loads(args.file.read_text(encoding="utf-8")) if args.file else config(args.other)
    if not isinstance(b, dict):
        p.error("配置必须是 JSON 对象")
    # Detect changes before masking so a changed secret is still flagged.
    changes = list(differences(a, b))
    if args.values:
        safe = [sanitize(x, tuple(args.redact)) for x in (a,b)]
        for change in changes:
            for name, obj in zip(("before","after"), safe):
                for k in change["field"]:
                    if obj == "[REDACTED]":
                        break
                    if k not in obj:
                        obj = MISSING
                        break
                    obj = obj[k]
                if obj is not MISSING:
                    change[name] = obj
    return {"changes": changes}


if __name__ == "__main__":
    main(check)
