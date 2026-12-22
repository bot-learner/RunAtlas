"""Register local-only startup for the current OS user, without privileged installers."""
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys
import tempfile

from . import platform


def unit_text(argv, cwd):
    def quoted(value):
        if any(c in value for c in "\r\n\0"):
            raise ValueError("Invalid path for systemd")
        return '"' + value.replace("\\", "\\\\").replace('"', '\\"').replace("%", "%%") + '"'

    cmd = " ".join(quoted(v).replace("$", "$$") for v in argv)
    if any(c in cwd for c in "\r\n\0"):
        raise ValueError("Invalid working directory for systemd")
    return ("[Unit]\nDescription=RunAtlas local dashboard\n\n[Service]\nType=simple\n"
            f"WorkingDirectory={cwd.replace('%', '%%')}\nExecStart={cmd}\nRestart=on-failure\n"
            "RestartSec=10\n\n[Install]\nWantedBy=default.target\n")


def write_file(path, content):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = tempfile.NamedTemporaryFile(dir=path.parent, delete=False)
    try:
        with tmp:
            tmp.write(content)
        os.replace(tmp.name, path)
    finally:
        Path(tmp.name).unlink(missing_ok=True)


def windows(action, label, argv):
    import winreg
    subkey = r"Software\Microsoft\Windows\CurrentVersion\Run"
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, subkey) as key:
        try:
            winreg.QueryValueEx(key, label)
            exists = True
        except FileNotFoundError:
            exists = False
        if action == "enable":
            exe = Path(argv[0]).with_name("pythonw.exe")
            if exe.is_file():
                argv[0] = str(exe)
            command = subprocess.list2cmdline(argv)
            if len(command) > 260:
                raise ValueError("Windows startup command exceeds 260 characters. Use a shorter install path.")
            winreg.SetValueEx(key, label, 0, winreg.REG_SZ, command)
            return True
        if exists and action == "disable":
            winreg.DeleteValue(key, label)
            return False
        return exists


def register(action, port, config):
    system = platform.name()
    label = f"org.runatlas.dashboard.{port}"
    cwd = str(Path(__file__).resolve().parents[2])
    argv = [sys.executable, "-m", "runatlas.system.autostart", str(config)]
    if system == "Windows":
        return windows(action, label, argv)
    if system == "Darwin":
        path = Path.home() / "Library/LaunchAgents" / (label + ".plist")
        if action == "enable":
            write_file(path, plistlib.dumps(dict(Label=label, RunAtLoad=True,
                                                WorkingDirectory=cwd, ProgramArguments=argv)))
        elif action == "disable":
            path.unlink(missing_ok=True)
        return path.is_file()
    if system != "Linux":
        raise RuntimeError(f"No autostart integration for {system}.")
    base = Path(os.getenv("XDG_CONFIG_HOME") or Path.home() / ".config") / "systemd/user"
    unit = base / f"runatlas-{port}.service"
    link = base / "default.target.wants" / unit.name
    if action == "status":
        return link.is_symlink() and unit.is_file()
    if unit.exists() and "runatlas.system.autostart" not in unit.read_text(encoding="utf-8"):
        raise RuntimeError(f"Refusing to replace a different service at {unit}.")
    if (link.exists() or link.is_symlink()) and (not link.is_symlink() or link.resolve() != unit.resolve()):
        raise RuntimeError(f"Another service already uses {link}.")
    if action == "enable":
        if not shutil.which("systemctl"):
            raise RuntimeError("Linux autostart requires a systemd user manager.")
        write_file(unit, unit_text(argv, cwd).encode())
        # Install for the next user-manager startup. SSH sessions and containers
        # need not have a user D-Bus connection at configuration time.
        link.parent.mkdir(parents=True, exist_ok=True)
        if not link.is_symlink():
            link.symlink_to(Path("..") / unit.name)
    else:
        link.unlink(missing_ok=True)
        unit.unlink(missing_ok=True)
    return action == "enable"


def configure(args):
    from ..service import Instance, atomic, data_path
    instance = Instance(args.port)
    action = args.mode
    config = instance.dir / f"autostart-{instance.port}.json"
    if action == "enable":
        instance.prepare()
        info = instance.read()
        if os.getenv("RUNATLAS_TOKEN") or (info and info["protected"]):
            raise ValueError("Autostart cannot persist a server token. Use dashboard accounts or a service manager.")
        root = data_path(args.data_dir or (info and info["root"]))
        if info and root != Path(info["root"]):
            raise ValueError("Choose the same data directory as the running dashboard.")
        from ..storage import project_dirs
        projects = info["projects"] if info else {k: str(v) for k, v in project_dirs().items()}
        from ..access import rules, settings
        rules()
        security = info.get("security", {}) if info else settings()
        atomic(config, dict(port=instance.port, root=str(root), projects=projects, security=security))
    enabled = register(action, instance.port, config)
    if action == "disable":
        config.unlink(missing_ok=True)
    print(f"Autostart {'enabled' if enabled else 'disabled'} · 127.0.0.1:{instance.port}")
    if enabled:
        print("Local only. Starts at the next user login.")
        if platform.name() == "Linux":
            print("For boot before login, the user systemd manager must have lingering enabled.")


def launch(path):
    import json
    from ..service import Instance
    settings = json.loads(path.read_bytes())
    os.environ["RUNATLAS_STATE_DIR"] = str(path.parent)
    os.environ["RUNATLAS_PROJECT_DIRS"] = json.dumps(settings["projects"])
    os.environ.pop("RUNATLAS_TOKEN", None)
    from ..access import OPTIONS
    os.environ.update({k: v for k, v in settings.get("security", {}).items() if k in OPTIONS})
    instance = Instance(settings["port"])
    if not instance.read():
        instance.foreground(settings["root"])


if __name__ == "__main__":
    launch(Path(sys.argv[1]))
