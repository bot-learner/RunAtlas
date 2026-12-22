#!/usr/bin/env bash
# 从任意目录启动，调用方的工作目录不变，便于传入相对日志路径。
set -euo pipefail
script=$0
if command -v realpath >/dev/null 2>&1; then
    script=$(realpath "$script")
fi
exec python3 "$(dirname "$script")/src/runatlas/deploy.py" "$@"
