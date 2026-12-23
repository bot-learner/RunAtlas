"""Exercise the installed CLI contract without changing the user's settings."""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import plistlib
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

from runatlas import Client
from runatlas.system import autostart


class ServiceTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            self.port = str(s.getsockname()[1])
        self.local = Client("http://127.0.0.1:" + self.port, token="", timeout=2)
        self.data = self.home / "training data"
        self.env = {k: v for k, v in os.environ.items() if not k.startswith("RUNATLAS_")}
        self.env.update(RUNATLAS_STATE_DIR=str(self.home / "state"), RUNATLAS_PORT=self.port,
                        RUNATLAS_DATA_DIR=str(self.data), RUNATLAS_CONFIG=str(self.home / "sdk.json"),
                        RUNATLAS_CACHE_DIR=str(self.home / "cache"), XDG_CONFIG_HOME=str(self.home / "cfg"))
        self.addCleanup(self.cli, "stop")

    def cli(self, *args, code=0):
        r = subprocess.run([sys.executable, "-m", "runatlas", *args], env=self.env,
                           capture_output=True, text=True, timeout=35)
        if r.returncode != code:
            logs = (self.home / "state").glob("*.log")
            self.fail(r.stderr + "".join(f.read_text(errors="replace")[-1000:] for f in logs))
        return r.stdout + r.stderr

    def test_local_launch_resume_stop_restart(self):
        first = self.cli("serve", "--background")
        self.assertIn(self.local.url, first)
        self.assertEqual(first, self.cli("serve", "-d"))
        self.assertIn("Local", self.cli("status", "--port", self.port))
        self.assertIn("another --port", self.cli("serve", "-d", "--data-dir", str(self.home), code=1))
        self.local.request("POST", "/api/projects/demo/runs", {"id": "trial"})
        self.cli("stop")
        self.assertIn("No managed", self.cli("stop"))
        with self.assertRaises(RuntimeError):
            self.local.request("GET", "/api/health")
        self.cli("serve", "--background")
        self.assertEqual(self.local.request("GET", "/api/projects")[0]["id"], "demo")

    def test_port_selection_and_live_blocks(self):
        del self.env["RUNATLAS_PORT"]
        self.cli("serve", "--background", "-p", self.port, "--block-ip", "192.0.2.3")
        self.addCleanup(self.cli, "stop", "--port", self.port)
        self.assertIn(self.local.url, self.cli("status", "--port", self.port))
        self.assertIn(self.local.url, self.cli("login", "-p", self.port))
        self.assertIn("Finished", self.cli("demo", "-p", self.port, "--steps", "1"))
        self.assertNotIn("--share", self.cli("serve", "--help"))
        self.assertIn("unrecognized", self.cli("serve", "--share", code=2))
        self.assertIn("unrecognized", self.cli("stop", "--share", code=2))
        self.assertIn("unrecognized", self.cli("status", "--show-key", code=2))
        self.assertIn("changed", self.cli("serve", "-d", "-p", self.port, "--rate-limit", "10", code=1))
        self.cli("blocklist", "add", "127.0.0.1", "-p", self.port)
        self.assertIn("127.0.0.1/32", self.cli("blocklist", "list", "--port", self.port))
        time.sleep(1.05)
        with self.assertRaisesRegex(RuntimeError, "403"):
            self.local.request("GET", "/api/projects")
        self.cli("stop", "-p", self.port)
        self.cli("serve", "-d", "-p", self.port)
        with self.assertRaisesRegex(RuntimeError, "403"):
            self.local.request("GET", "/api/projects")
        self.cli("blocklist", "remove", "127.0.0.1", "--data-dir", str(self.data))
        time.sleep(1.05)
        self.assertTrue(self.local.request("GET", "/api/health")["ok"])

    def test_foreground_control(self):
        p = subprocess.Popen([sys.executable, "-m", "runatlas", "serve"], env=self.env, stdout=subprocess.DEVNULL)
        try:
            for _ in range(60):
                if "Local" in self.cli("status", "--port", self.port):
                    break
                time.sleep(.05)
            self.assertTrue(self.local.request("GET", "/api/health")["ok"])
            self.cli("stop")
            self.assertEqual(p.wait(5), 0)
        finally:
            if p.poll() is None:
                p.terminate()
                p.wait(5)

    def test_foreign_listener_and_stale_record(self):
        path = self.home / "state" / (self.port + ".json")
        path.parent.mkdir(mode=0o700)
        path.write_text(json.dumps({"pid":os.getpid(), "session":"stale"}))
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", int(self.port)))
            sock.listen()
            self.assertIn("No managed", self.cli("stop"))
            self.assertIn("Could not start", self.cli("serve", "-d", code=1))
            self.assertIn("No managed", self.cli("stop"))
            self.assertEqual(sock.getsockname()[1], int(self.port))

    @unittest.skipUnless(sys.platform.startswith("linux") and shutil.which("systemctl"), "systemd user service")
    def test_login_service_uses_absolute_directory_and_security(self):
        self.cli("serve", "-d", "--block-ip", "192.0.2.0/24", "--rate-limit", "35")
        del self.env["RUNATLAS_DATA_DIR"]
        self.cli("autostart", "enable")
        self.assertIn("enabled", self.cli("autostart", "status"))
        unit = self.home / "cfg/systemd/user" / f"runatlas-{self.port}.service"
        self.assertNotIn("--share", unit.read_text())
        if shutil.which("systemd-analyze"):
            subprocess.run(["systemd-analyze", "verify", str(unit)], check=True, timeout=12)
        cfg = self.home / "state" / f"autostart-{self.port}.json"
        self.assertEqual(json.loads(cfg.read_text())["root"], str(self.data.resolve()))
        self.assertEqual(json.loads(cfg.read_text())["security"]["RUNATLAS_RATE_LIMIT"], "35")
        self.cli("stop")
        p = subprocess.Popen([sys.executable, "-m", "runatlas.system.autostart", str(cfg)],
                             env=self.env, stdout=subprocess.DEVNULL)
        try:
            for _ in range(60):
                if "Local" in self.cli("status", "--port", self.port):
                    break
                time.sleep(.05)
            self.assertTrue(self.local.request("GET", "/api/health")["ok"])
            self.cli("autostart", "disable")
            self.assertIn("disabled", self.cli("autostart", "status"))
            self.assertFalse(unit.exists())
            self.cli("stop")
            self.assertEqual(p.wait(5), 0)
        finally:
            if p.poll() is None:
                p.terminate()
                p.wait(5)

    def test_macos_launch_agent(self):
        with patch.object(autostart.platform, "name", return_value="Darwin"), patch.object(Path, "home", return_value=self.home):
            cfg = self.home / "profiles" / "1.json"
            self.assertTrue(autostart.register("enable", 1, cfg))
            plist = next(self.home.rglob("*.plist"))
            self.assertEqual(plistlib.loads(plist.read_bytes())["ProgramArguments"][-1], str(cfg))
            self.assertFalse(autostart.register("disable", 1, cfg))

    def test_windows_registry(self):
        values = {}
        class Registry:
            HKEY_CURRENT_USER = REG_SZ = 1

            @staticmethod
            @contextmanager
            def CreateKey(*_):
                yield None

            @staticmethod
            def QueryValueEx(_, name):
                if name not in values:
                    raise FileNotFoundError()
                return values[name]

            @staticmethod
            def SetValueEx(_, name, flags, kind, value):
                values[name] = value

            @staticmethod
            def DeleteValue(_, name):
                del values[name]
        with patch.object(autostart.platform, "name", return_value="Windows"), patch.dict(sys.modules, winreg=Registry):
            cfg = Path("C:/My Profiles/1.json")
            self.assertTrue(autostart.register("enable", 1, cfg))
            command, = values.values()
            self.assertIn("runatlas.system.autostart", command)
            self.assertIn('"' + str(cfg) + '"', command)
            self.assertFalse(autostart.register("disable", 1, cfg))
            self.assertFalse(values)
