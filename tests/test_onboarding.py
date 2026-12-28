"""Run the CLI against a temporary dashboard, never the user's saved profile."""
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch
from urllib.request import ProxyHandler, build_opener
import zipfile

from runatlas import Client, __version__
from runatlas.distribution import WHEEL
from runatlas.connection import endpoint, save_profile
from runatlas.server import make_server
from runatlas.storage import Store


class OnboardingTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.path = self.root / "private/settings.json"
        env = patch.dict(os.environ, RUNATLAS_CONFIG=str(self.path), RUNATLAS_CACHE_DIR=str(self.root/"cache"))
        env.start()
        self.addCleanup(env.stop)
        for key in ["RUNATLAS_URL", "RUNATLAS_TOKEN", "RUNATLAS_PROJECT", "RUNATLAS_MODE"]:
            os.environ.pop(key, None)

    def server(self, token=""):
        server = make_server("127.0.0.1", 0, Store(self.root / "dashboard"), token)
        thread = threading.Thread(target=server.serve_forever, args=(.02,), daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)
        return f"http://127.0.0.1:{server.server_port}"

    def cli(self, *args, stdin="", code=0):
        result = subprocess.run([sys.executable, "-m", "runatlas", *args], text=True, input=stdin,
                                capture_output=True, timeout=12)
        self.assertEqual(result.returncode, code, result.stderr)
        return result.stdout + result.stderr

    def test_dashboard_version_badge(self):
        from runatlas.distribution import dashboard_html
        with build_opener(ProxyHandler({})).open(self.server()) as response:
            page = response.read().decode()
        self.assertIn(f'title="RunAtlas {__version__}"', page)
        self.assertNotIn("{{version", page)
        for version, label in [("0.9.0b1", "0.9 Preview"), ("0.9.0b2", "0.9 Preview 2"),
                               ("0.9.0", "0.9.0"), ("1.1.2", "1.1.2")]:
            self.assertIn(f'title="RunAtlas {version}">{label}</span>', dashboard_html(version))

    def test_first_run_through_logout(self):
        url = self.server()
        self.assertIn("Connected", self.cli("login", "--url", url + "/"))
        self.assertIn("Online", self.cli("status"))
        self.assertEqual(Client().url, url)
        self.assertIn("/charts", self.cli("demo", "--steps", "3"))
        runs = "/api/projects/runatlas-demo/runs"
        row, = Client().request("GET",runs)
        self.assertTrue(row["config"]["synthetic"])
        self.assertEqual(row["status"],"finished")
        run = runs + "/" + row["id"]
        series = Client().request("GET",run)["series"]
        self.assertEqual(set(series),{"train/loss", "train/accuracy"})
        self.assertEqual(len(series["train/loss"]),3)
        files = Client().request("GET",run + "/files")
        self.assertGreaterEqual(files["lines"],3)
        self.assertEqual(files["files"][0]["path"],"demo.json")
        self.cli("logout")
        self.assertFalse(self.path.exists())
        self.assertEqual(len(Client(url).request("GET",runs)),1)

    def test_token_privacy_and_wrong_key_preserves_login(self):
        key = "test-private-secret"
        url = self.server(key)
        self.assertIn("token-stdin",self.cli("login","--url",url,code=1))
        self.assertFalse(self.path.exists())
        output = self.cli("login","--url",url,"--token-stdin",stdin=key+"\n")
        self.assertNotIn(key,output + self.cli("status"))
        if os.name == "posix":
            self.assertEqual(self.path.stat().st_mode & 0o777,0o600)
        self.assertIn("Access denied",self.cli("login","--token-stdin",stdin="wrong",code=1))
        self.assertEqual(Client().token,key)
        self.assertEqual(Client("http://localhost:5093").token,"")
        with patch.dict(os.environ,RUNATLAS_URL="http://another.example"):
            self.assertEqual(Client().token,"")
        with patch.dict(os.environ,RUNATLAS_TOKEN="override"):
            self.assertEqual(Client().token,"override")
            self.assertEqual(Client(token="").token,"")
        self.cli("logout")
        self.assertEqual(Client().token,"")

    def test_no_login_for_invalid_server_or_offline_demo(self):
        for bad in ["ftp://localhost", "https://user:secret@localhost","http://localhost:100000",
                    "https://localhost/path?token=abc", "http://localhost/#/projects"]:
            with self.assertRaises(ValueError):
                endpoint(bad)
        save_profile("http://localhost:9000","old")
        with patch.dict(os.environ,RUNATLAS_MODE="offline"):
            self.assertIn("online connection",self.cli("demo",code=1))
        self.assertEqual(json.loads(self.path.read_text())["token"],"old")

    def test_skill_install_preserves_local_changes(self):
        command = ("skill", "install", "--project-dir", str(self.root))
        skill = self.root / ".agents" / "skills" / "runatlas"
        self.assertIn(str(skill.resolve()), self.cli(*command))
        cache = skill / "scripts" / "__pycache__"
        cache.mkdir()
        (cache / "_common.pyc").write_bytes(b"cache")
        self.assertIn("already installed", self.cli(*command))
        markdown = skill / "SKILL.md"
        original = markdown.read_bytes()
        markdown.write_bytes(original + b"\nLocal edit\n")
        self.assertIn("--force", self.cli(*command, code=1))
        self.assertTrue(markdown.read_bytes().endswith(b"Local edit\n"))
        self.cli(*command, "--force")
        self.assertEqual(markdown.read_bytes(), original)

    def test_public_wheel_has_only_package_assets(self):
        url = self.server("not-to-ship")
        opener = build_opener(ProxyHandler({}))
        with opener.open(url + "/sdk/") as page:
            self.assertIn((WHEEL + "#sha256=").encode(),page.read())
        with opener.open(url + "/sdk/" + WHEEL) as response:
            data = response.read()
        with zipfile.ZipFile(io.BytesIO(data)) as wheel:
            self.assertIsNone(wheel.testzip())
            self.assertIn("runatlas/web/projects.js",wheel.namelist())
            self.assertIn("runatlas/onboarding.py",wheel.namelist())
            self.assertIn("runatlas/service.py",wheel.namelist())
            self.assertIn("runatlas/access.py",wheel.namelist())
            self.assertIn("runatlas/skill.py", wheel.namelist())
            for asset in ("SKILL.md", "references/python-api.md", "scripts/verify_run.py"):
                self.assertIn(f"runatlas/_skill_data/{asset}", wheel.namelist())
            self.assertFalse(any(path.startswith("runatlas/_skill_data/assets/") for path in wheel.namelist()))
            for module in ("__init__", "platform", "autostart", "cpu", "memory", "gpu/__init__", "gpu/nvidia", "gpu/fallback"):
                self.assertIn(f"runatlas/system/{module}.py", wheel.namelist())
            info = f"runatlas-{__version__}.dist-info/"
            metadata = wheel.read(info + "METADATA")
            self.assertIn(b"License-Expression: MIT", metadata)
            self.assertIn(b"Project-URL: Repository, https://github.com/bot-learner/RunAtlas\n", metadata)
            self.assertIn(b"Description-Content-Type: text/markdown", metadata)
            self.assertTrue(metadata.endswith(b"\n\n" + wheel.read("runatlas/PYPI.md")))
            license_text = wheel.read(info + "licenses/LICENSE")
            self.assertTrue(license_text.startswith(b"MIT License"))
            self.assertEqual(wheel.read("runatlas/LICENSE"), license_text)
            self.assertIn("runatlas = runatlas.__main__:main",wheel.read(info+"entry_points.txt").decode())
            self.assertFalse(any(".env" in p or "sqlite" in p or "/tests/" in p for p in wheel.namelist()))
