"""Capture a launch without shelling out to package managers or reading remote URLs."""
import json
import platform
import re
import shlex
import subprocess
import sys
from functools import lru_cache
from importlib import metadata
from pathlib import Path

MASK = "[REDACTED]"
_KEY = (r"(?:password|passwd|passphrase|pwd|secret(?:[_-]?key)?|token|api[_-]?key|private[_-]?key|"
        r"access[_-]?key(?:[_-]?id)?|authorization|cookie|credentials?|auth|signature|bearer)")
_TOKEN = re.compile(r"(?<!\w)(?:gh[pousr]_|github_pat_|hf_|sk-|pypi-|AKIA)[\w.-]{8,}")
_URL = re.compile(r"""(?i)\b([a-z][\w+.-]*://)([^/\s?#"']+)([^\s?#"']*)(?:[?#][^\s"']*)?""")


@lru_cache(maxsize=32)
def _rules(extra):
    key = "(?:" + "|".join([_KEY, *(re.escape(k) for k in extra)]) + ")"
    field = re.compile(key + "$", re.I)
    assignment = re.compile(r"""(?i)(?<![\w-])(["']?[\w.-]{0,120}""" + key +
                            r"""["']?(?:\s*[:=]\s*|\s+))(?:bearer\s+|basic\s+)?("[^"]*"|'[^']*'|[^\s,&;]+)""")
    return field, assignment


def redact(text, extra=()):
    def clean_url(m):
        return m[1] + m[2].rsplit("@", 1)[-1] + m[3]
    _, assignment = _rules(extra)
    return _TOKEN.sub(MASK, assignment.sub(lambda m: m[1] + MASK, _URL.sub(clean_url, text)))


def sanitize(value, extra=()):
    if isinstance(value, dict):
        field, _ = _rules(extra)
        return {key: MASK if field.search(str(key)) else sanitize(item, extra)
                for key, item in value.items()}
    if isinstance(value, (tuple, list)):
        return [sanitize(item, extra) for item in value]
    return redact(value, extra) if isinstance(value, str) else value


def command(argv, extra=()):
    field, _ = _rules(extra)
    safe = []
    hide = False
    interpreter = True
    for i, arg in enumerate(argv):
        key, eq, _ = arg.partition("=")
        if hide:
            safe.append(MASK)
            hide = arg == "="
        elif interpreter and arg.startswith("-c"):
            # Everything after -c may belong to an inline program.
            safe.extend(["-c", MASK])
            break
        elif key in ("-p", "-H", "--header") or ((eq or key.startswith("-")) and field.search(key)):
            safe.append(key + "=" + MASK if eq else key)
            hide = not eq
        else:
            safe.append(redact(arg, extra))
            if i and not arg.startswith("-"):
                interpreter = False
    return shlex.join(safe)[:16384]


def git(*args):
    try:
        result = subprocess.run(["git", "--no-optional-locks", *args], timeout=2,
                                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                text=True, errors="replace", check=False)
        return result.stdout.strip() if result.returncode == 0 and result.stdout is not None else None
    except (OSError, subprocess.SubprocessError):
        return None


def packages():
    installed, conda = set(), set()
    try:
        for dist in metadata.distributions():
            try:
                name, version = dist.metadata.get("Name"), dist.version
                if name and version and re.fullmatch(r"[\w.+!-]+", name+version):
                    installed.add(f"{name}=={version}"[:256])
            except (OSError, ValueError, KeyError, TypeError):
                continue
    except (OSError, ValueError):
        pass
    try:
        conda_files = list((Path(sys.prefix) / "conda-meta").glob("*.json"))
    except OSError:
        conda_files = []
    for path in conda_files:
        try:
            record = json.loads(path.read_bytes())
            if not isinstance(record, dict):
                continue
            if not all(re.fullmatch(r"[\w.+!-]*", record.get(k,"")) for k in ("name","version","build")):
                continue
            conda.add(f"{record['name']}={record['version']}={record.get('build','')}"[:256])
        except (OSError, ValueError, KeyError, TypeError):
            continue
    return {"python_packages": sorted(installed, key=str.lower), "conda_packages": sorted(conda, key=str.lower)}


def capture(dependencies=True, capture_command=True, extra=()):
    result = {"python": platform.python_version(), "executable": redact(sys.executable or ""),
              "prefix": redact(sys.prefix)}
    if capture_command:
        result["command"] = command(getattr(sys, "orig_argv", sys.argv), extra)
    commit = git("rev-parse", "--verify", "HEAD")
    if commit:
        result["commit"] = commit
        result["branch"] = redact(git("symbolic-ref", "-q", "--short", "HEAD") or "detached HEAD")
        status = git("status", "--porcelain", "--untracked-files=no")
        if status is not None:
            result["dirty"] = bool(status)
    if dependencies:
        result.update(packages())
        if len(json.dumps(result)) > 3_000_000:
            result.pop("python_packages")
            result.pop("conda_packages")
            result["dependencies_omitted"] = True
    return result
