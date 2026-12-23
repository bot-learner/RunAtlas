"""Shared, GET-only RunAtlas skill helpers."""
import argparse
import json
import sys

try:
    import runatlas
    from runatlas.storage import identifier
except ImportError:
    sys.exit("请在已安装 RunAtlas 的训练环境中运行本脚本。")


def parser(description):
    return argparse.ArgumentParser(description=description)


def runs_path(project, run=None):
    base = f"/api/projects/{identifier(project)}/runs"
    return base if run is None else f"{base}/{identifier(run)}"


def main(command):
    try:
        result = command(runatlas.Client())
        print(json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False))
        if result.get("issues"):
            sys.exit(1)
    except (RuntimeError, OSError, ValueError, KeyError, TypeError) as exc:
        # Do not echo HTTP bodies, tokens, or private config values.
        print(f"检查未完成 ({type(exc).__name__})，请核对参数、登录、地址和 SDK 版本。", file=sys.stderr)
        sys.exit(2)
