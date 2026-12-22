"""Allowlisted, best-effort metadata. Do not send the environment or command line."""
import csv
import subprocess

from . import cpu, gpu, memory, platform


def collect():
    info = {**platform.info(), **cpu.info(), **memory.info()}
    try:
        info.update(gpu.gpu_info(diagnose=True))
    except (OSError, subprocess.SubprocessError, ValueError, csv.Error) as exc:
        # A busy driver can recover on a later background sample.
        info["gpu_error"] = gpu.nvidia.diagnostic(exc)
    return {k: v[:512] if isinstance(v, str) else v for k, v in info.items()
            if (isinstance(v, str) and v.strip()) or (isinstance(v, int) and v >= 0)}
