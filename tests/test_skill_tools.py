"""Exercise the installed-skill entry points against a disposable dashboard."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import unittest

from runatlas.server import make_server
from runatlas.storage import Store

TOOLS = Path(__file__).resolve().parents[1] / "skills/runatlas/scripts"


class SkillTools(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.store = Store(root / "data")
        server = make_server("127.0.0.1", 0, self.store, "")
        worker = threading.Thread(target=server.serve_forever, args=(.02,), daemon=True)
        worker.start()
        self.addCleanup(server.server_close)
        self.addCleanup(worker.join)
        self.addCleanup(server.shutdown)
        self.env = dict(os.environ, RUNATLAS_URL=f"http://127.0.0.1:{server.server_port}",
                        RUNATLAS_CONFIG=str(root/"config"), RUNATLAS_CACHE_DIR=str(root/"cache"),
                        RUNATLAS_TOKEN="")
        for key, seed, batch in [("old",7,32), ("other",42,32), ("new",7,64)]:
            self.store.start("demo", {"id":key, "name":key,
                "metadata":{"group":"Model","seed":seed,"cpu_count":8,"memory_bytes":1024},
                "config":{"model":{"batch":batch},"token":"private-"+key}})

    def tool(self, name, *args, code=0):
        proc = subprocess.run([sys.executable,str(TOOLS/(name+".py")),*args],env=self.env,
                              capture_output=True,text=True,timeout=10)
        self.assertEqual(proc.returncode,code,proc.stderr+proc.stdout)
        return json.loads(proc.stdout)

    def test_read_only(self):
        before = self.store.runs("demo")
        self.assertFalse(self.tool("check_environment")["issues"])
        result = self.tool("audit_project","demo")
        self.assertEqual(len(result["candidates"]),3)
        self.assertEqual(len(result["seed_conflicts"]),1)
        conflict = result["seed_conflicts"][0]
        self.assertEqual({conflict["newest"],*conflict["others"]},{"new","old"})
        changes = self.tool("compare_configs","demo","old","new","--values")["changes"]
        self.assertNotIn("private-",str(changes))
        self.assertIn({"field":["model","batch"],"kind":"changed","before":32,"after":64},changes)
        self.assertEqual(before,self.store.runs("demo"))

    def test_pending_and_missing(self):
        row = self.tool("verify_run","demo","old","--wait","0",code=1)
        self.assertEqual(row["steps"],[-1,-1])
        self.assertGreaterEqual(len(row["issues"]),4)
        self.assertFalse((Path(self.env["RUNATLAS_CACHE_DIR"])).exists())
        self.assertTrue(self.tool("verify_run","demo","unknown","--wait","0",code=1)["issues"])

    def test_stage_metrics_and_imported_console_without_timestamp(self):
        from runatlas.resources import append_logs
        from unittest.mock import patch

        def log(step):
            self.store.append("demo", "old", {"step":step, "metrics":{"actor/loss":.4,"actor/lr":1e-5}})
            append_logs(self.store,"demo","old",{"import_offset":step-1,"message":"step"})

        log(1)
        detail = self.store.detail

        def next_step(*args, **kwargs):
            log(2)
            return detail(*args, **kwargs)

        with patch.object(self.store, "detail", next_step):
            result = self.tool("verify_run","demo","old","--wait","0","--gpus","none")
        self.assertEqual(result["steps"],[1,2])
        self.assertEqual(result["console_lines"],[1,2])
        self.assertEqual(result["lr"]["metric"],"actor/lr")
