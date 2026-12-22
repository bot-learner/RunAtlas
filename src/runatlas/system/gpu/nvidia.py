"""Read NVIDIA metrics on Windows and Linux without a CUDA runtime or a shell."""
import csv
import math
import ntpath
import os
import re
import shutil
import subprocess

from .. import platform


def _windows_smi():
    # Prefer the driver directories over PATH. Avoid implicit current-directory
    # searches and batch files, including on older versions of Python.
    root = os.getenv("SystemRoot") or os.getenv("WINDIR") or r"C:\Windows"
    directories = []
    if os.getenv("PROCESSOR_ARCHITEW6432"):
        directories.append(ntpath.join(root, "Sysnative"))
    directories.append(ntpath.join(root, "System32"))
    for key in ("ProgramW6432", "ProgramFiles"):
        base = os.getenv(key)
        if base:
            directories.append(ntpath.join(base, "NVIDIA Corporation", "NVSMI"))
    directories.extend(os.getenv("PATH", "").split(";"))
    for directory in dict.fromkeys(directories):
        directory = directory.strip('"')
        if not ntpath.isabs(directory) or not ntpath.splitdrive(directory)[0]:
            continue
        candidate = ntpath.join(directory, "nvidia-smi.exe")
        if os.path.isfile(candidate):
            return candidate
    return None


def _linux_smi():
    # WSL exposes the Windows driver through a Linux executable.
    executable = shutil.which("nvidia-smi")
    if executable:
        return executable
    wsl = "/usr/lib/wsl/lib/nvidia-smi"
    return wsl if os.path.isfile(wsl) and os.access(wsl, os.X_OK) else None


def _executable():
    system = platform.name()
    if system not in ("Windows", "Linux"):
        return None
    override = os.getenv("RUNATLAS_NVIDIA_SMI")
    if override:
        path = ntpath if system == "Windows" else os.path
        if not path.isabs(override) or not os.path.isfile(override):
            return None
        if system == "Windows":
            return override if override.lower().endswith(".exe") and ntpath.splitdrive(override)[0] else None
        return override if os.access(override, os.X_OK) else None
    return _windows_smi() if system == "Windows" else _linux_smi()


def _mask():
    value = os.getenv("CUDA_VISIBLE_DEVICES", os.getenv("NVIDIA_VISIBLE_DEVICES", "all")).strip()
    return "" if value.lower() in {"-1", "none", "void"} else value


def available():
    return bool(_mask() and _executable())


def diagnostic(exc):
    """Keep driver diagnostics, not subprocess arguments or environment dumps."""
    if isinstance(exc, subprocess.CalledProcessError):
        reason = f"exit code {exc.returncode}"
    elif isinstance(exc, subprocess.TimeoutExpired):
        reason = f"timed out after {exc.timeout}s"
    elif isinstance(exc, OSError):
        reason = exc.strerror or type(exc).__name__
    else:
        reason = str(exc) or type(exc).__name__
    # NVML errors can be printed to stdout instead of stderr, even on failure.
    for stream in ("stderr", "stdout"):
        text = getattr(exc, stream, None)
        if isinstance(text, bytes):
            text = text.decode("utf-8", "replace")
        if text and text.strip():
            reason += " · " + text.strip()
            break
    reason = re.sub(r"\x1b\[[0-?]*[ -/]*[@-~]", "", reason)
    reason = " ".join("".join(c if c.isprintable() else " " for c in reason).split())
    reason = re.sub(r"(?i)\b(token|api[_-]?key|password|secret|bearer)\b[\s:=]+\S+", r"\1 [redacted]", reason)
    return ("nvidia-smi: " + reason)[:512]


def query_gpus(fields):
    """Keep physical indices and respect the training process's device mask."""
    mask = _mask()
    if not mask:
        return []
    executable = _executable()
    if not executable:
        return []
    # Avoid a flashing console window every sampling interval on Windows.
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000) if platform.name() == "Windows" else 0
    output = subprocess.check_output(
        [executable, "--query-gpu=index,uuid," + fields, "--format=csv,noheader,nounits"],
        stderr=subprocess.PIPE, encoding="utf-8", errors="replace", timeout=2, creationflags=flags,
    )
    width = 3 + fields.count(",")
    devices = [[cell.strip() for cell in row] for row in csv.reader(output.splitlines(), skipinitialspace=True)
               if len(row) == width and row[0].strip().isdigit()]
    if not devices and output.strip() and not output.strip().startswith("No devices were found"):
        raise ValueError(output.strip() if "NVML" in output or "NVIDIA-SMI" in output
                         else "Unexpected GPU query output")
    if mask.lower() != "all":
        selected = []
        for spec in mask.split(","):
            spec = spec.strip()
            if spec == "-1":
                break
            matches = [d for d in devices if d[0] == spec or (spec.startswith("GPU-") and d[1].startswith(spec))]
            if len(matches) != 1 or matches[0] in selected:
                return []  # Unknown device layout, e.g. MIG.
            selected.append(matches[0])
        devices = selected
    return devices


# nvidia-smi reports memory.used and memory.total in MiB, independently of
# utilization.memory (the fraction of time memory was being read/written).
FIELDS = {
    "utilization_pct": "utilization.gpu",
    "temperature_c": "temperature.gpu",
    "memory_used_mib": "memory.used",
    "memory_total_mib": "memory.total",
    "memory_io_pct": "utilization.memory",
    "power_w": "power.draw",
    "fan_pct": "fan.speed",
    "clock_mhz": "clocks.current.graphics",
}


def sample():
    devices = {}
    for index, _, *raw in query_gpus(",".join(FIELDS.values())):
        values = {}
        for key, text in zip(FIELDS, raw):
            try:
                value = float(text)
            except ValueError:
                continue  # e.g. [N/A] for a passively cooled card
            if math.isfinite(value):
                values[key] = value
        if values.get("memory_total_mib", 0) > 0 and "memory_used_mib" in values:
            values["memory_used_pct"] = round(100 * values["memory_used_mib"] / values["memory_total_mib"], 2)
        if values:
            devices[index] = values
    if not devices and _mask():
        if not _executable():
            raise FileNotFoundError(2, "Executable missing or not executable on training host")
        raise ValueError("No usable readings for visible GPUs")
    return devices
