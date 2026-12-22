"""Logical processor count and model reported by the local OS."""
import os
import platform
import subprocess


def info():
    data = {"cpu_count": os.cpu_count()}
    try:
        data["cpu_type"] = platform.processor() or platform.machine()
    except (OSError, ImportError, subprocess.SubprocessError):
        pass
    return data
