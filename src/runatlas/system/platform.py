"""Runtime metadata belongs to the reporting process, never to the dashboard host."""
import getpass
import os
import platform
import socket
import subprocess
import sys
from pathlib import Path


def name():
    return platform.system()


def compose_identity():
    """Let Docker Desktop handle Linux ownership when the host has no Unix IDs."""
    if not hasattr(os, "getuid") or not hasattr(os, "getgid"):
        return {}
    return {"RUNATLAS_UID": str(os.getuid()), "RUNATLAS_GID": str(os.getgid())}


def os_label():
    system = name()
    if system == "Linux":
        try:
            return platform.freedesktop_os_release()["PRETTY_NAME"]
        except (AttributeError, KeyError, OSError):
            pass
    if system == "Darwin":
        return ("macOS " + platform.mac_ver()[0]).strip()
    return platform.platform()


def info():
    data = {"python_version": platform.python_version(), "python_executable": sys.executable,
            "program": Path(sys.argv[0]).name if sys.argv else ""}
    for key, getter in (("author", getpass.getuser), ("hostname", socket.gethostname), ("os", os_label)):
        try:
            data[key] = getter()
        except (KeyError, OSError, ImportError, ValueError, subprocess.SubprocessError):
            pass
    return data
