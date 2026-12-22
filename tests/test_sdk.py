"""Exercise SDK recovery against a real local server and isolated disk cache."""
import hashlib
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

import runatlas
from runatlas.delivery import Unavailable
from runatlas.server import make_server
from runatlas.storage import Store


class SDKTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.cache = self.root / "cache"
        self.store = Store(self.root / "dashboard")
        self.token = "not-for-disk"
        self.server = None
        self.port = 0
        self.start()
        self.addCleanup(self.stop)
        self.url = f"http://127.0.0.1:{self.port}"
        env = patch.dict(os.environ, RUNATLAS_URL=self.url, RUNATLAS_TOKEN=self.token,
                         RUNATLAS_CACHE_DIR=str(self.cache), RUNATLAS_MODE="auto",
                         RUNATLAS_PROJECT="robot", CUDA_VISIBLE_DEVICES="")
        env.start()
        self.addCleanup(env.stop)
        self.client = runatlas.Client()
        self.path = "/api/projects/robot/runs/trial"

    def start(self):
        self.server = make_server("127.0.0.1", self.port, self.store, self.token)
        self.port = self.server.server_port
        self.thread = threading.Thread(target=self.server.serve_forever, args=(.025,), daemon=True)
        self.thread.start()

    def stop(self):
        if self.server:
            self.server.shutdown()
            self.thread.join()
            self.server.server_close()
            self.server = None

    def wait_for_replay(self, run):
        until = time.monotonic() + 6
        while run.pending and time.monotonic() < until:
            time.sleep(.05)
        self.assertEqual(run.pending, 0)

    def test_module_api_and_nested_contexts(self):
        self.assertIsNone(runatlas.run)
        with self.assertRaisesRegex(RuntimeError, "init"):
            runatlas.log({"loss": 1})
        with runatlas.init(run_id="trial", capture_environment=False) as outer:
            self.assertIs(runatlas.run, outer)
            self.assertEqual(runatlas.log({"a": 1}), 0)
            with runatlas.init(run_id="inner", capture_environment=False) as inner:
                self.assertIs(runatlas.run, inner)
                runatlas.log({"b": 2})
            self.assertIs(runatlas.run, outer)
            self.assertEqual(runatlas.log_batch([{"metrics": {"a": 3}}]), 1)
            runatlas.finish()
            runatlas.finish()
        self.assertIsNone(runatlas.run)
        self.assertFalse(self.cache.exists())
        self.assertEqual(self.client.request("GET",self.path)["series"], {"a": [[0,1],[1,3]]})
        self.assertEqual(self.client.request("GET","/api/projects/robot/runs/inner")["series"], {"b": [[0,2]]})

    def test_outage_before_init_automatic_replay_and_file_snapshot(self):
        self.stop()
        source = self.root / "model.bin"
        source.write_bytes(b"before")
        with runatlas.init(run_id="trial", name="断网", capture_environment=False) as run:
            self.assertEqual(runatlas.log({"loss": 4}), 0)
            runatlas.log_console("one\ntwo")
            with patch("runatlas.gpu.sample", return_value={"0": {"temperature_c": 57}}):
                from runatlas.gpu import GPUMonitor
                GPUMonitor(run.client,run.path,5,send=run._send).tick()
            self.assertTrue(runatlas.save(source, "models/checkpoint.bin")["queued"])
            source.write_bytes(b"after")
            self.assertEqual(runatlas.log({"loss": 2}), 1)
            self.assertEqual(run.pending, 6)
        self.assertEqual(run.pending, 7)
        self.assertNotIn(self.token.encode(),run._box.db.read_bytes())
        self.start()
        self.wait_for_replay(run)
        info = self.client.request("GET", self.path)
        self.assertEqual(info["name"], "断网")
        self.assertEqual(info["status"], "finished")
        self.assertEqual(info["series"], {"loss":[[0,4],[1,2]]})
        self.assertEqual(self.client.request("GET",self.path+"/gpu")["samples"][0][1]["0"]["temperature_c"],57)
        files = self.client.request("GET",self.path+"/files")
        self.assertEqual(files["lines"],2)
        self.assertEqual(files["files"][0]["sha256"],hashlib.sha256(b"before").hexdigest())
        self.assertEqual(runatlas.sync(),0)

    def test_disconnect_while_training_continues_without_another_log(self):
        with runatlas.init(run_id="trial",capture_environment=False) as run:
            runatlas.log({"val":8},step=12)
            self.stop()
            self.assertEqual(runatlas.log({"val":7}),13)
            self.assertEqual(runatlas.log({"val":6}),14)
            self.start()
            self.wait_for_replay(run)
            self.assertEqual(self.client.request("GET",self.path)["last_step"],14)
            self.assertEqual(runatlas.log({"val":5}),15)
        self.assertEqual(self.client.request("GET",self.path)["series"],
                         {"val":[[12,8],[13,7],[14,6],[15,5]]})

    def test_replay_after_process_exit_and_offline_resume(self):
        cmd = [sys.executable, "-B", "-c", """import runatlas
with runatlas.init(run_id='trial', mode='offline', capture_environment=False, console=True):
    print('cached')
    runatlas.log({'x':1},step=12)
"""]
        subprocess.run(cmd,check=True,capture_output=True)
        self.assertEqual(self.store.projects(),[])
        with runatlas.init(run_id="other",capture_environment=False):
            runatlas.log({"test":1})
        self.assertEqual([r["id"] for r in self.store.runs("robot")],["other"])
        cmd = [sys.executable,"-B","-m","runatlas","sync"]
        result = subprocess.run(cmd,check=True,capture_output=True,text=True)
        self.assertIn("Synced 4 ", result.stdout)
        self.assertEqual(self.client.request("GET",self.path+"/files")["lines"],1)
        with runatlas.init(run_id="trial",resume=True,mode="offline",capture_environment=False) as run:
            runatlas.log({"x":2})
        self.assertEqual(run.sync(),3)
        self.assertEqual(self.client.request("GET",self.path)["series"],{"x":[[12,1],[13,2]]})

    def test_auto_mode_picks_up_previous_process_cache(self):
        self.stop()
        subprocess.run([sys.executable, "-B", "-c", """import runatlas
with runatlas.init(run_id='trial', capture_environment=False):
    runatlas.log({'loss':0.25})
"""],check=True,capture_output=True)
        self.start()
        with runatlas.init(run_id="new",capture_environment=False) as new:
            until = time.monotonic() + 5
            while new._box.count() and time.monotonic() < until:
                time.sleep(.05)
            self.assertEqual(new._box.count(),0)
        info = self.client.request("GET",self.path)
        self.assertEqual(info["status"], "finished")
        self.assertEqual(info["series"], {"loss":[[0,.25]]})

    def test_lost_ack_does_not_duplicate_any_operation(self):
        source = self.root / "file.txt"
        source.write_text("demo")
        original = runatlas.Client.request
        lost = set()
        def unreliable(client, method, path, *args, **kwargs):
            result = original(client,method,path,*args,**kwargs)
            if method != "GET" and path not in lost:
                lost.add(path)
                raise Unavailable("reply lost")
            return result
        with patch.object(runatlas.Client,"request",unreliable):
            run = runatlas.init(run_id="trial",capture_environment=False)
            runatlas.log({"loss":1})
            runatlas.log_console("once")
            runatlas.save(source)
            runatlas.finish()
            # Drop the first response for each distinct write endpoint.
            for _ in range(6):
                try:
                    run.sync()
                except Unavailable:
                    continue
                break
        self.assertEqual(len(lost),5)
        self.assertEqual(run.pending,0)
        self.assertEqual(self.client.request("GET",self.path)["series"],{"loss":[[0,1]]})
        self.assertEqual(self.client.request("GET",self.path)["revision"],2)
        info = self.client.request("GET",self.path+"/files")
        self.assertEqual((info["lines"],len(info["files"])),(1,1))

    def test_hard_errors_are_visible_and_offline_batches_are_validated(self):
        with self.assertRaisesRegex(RuntimeError,"401"):
            runatlas.init(token="invalid",capture_environment=False)
        self.assertFalse(self.cache.exists())
        with runatlas.init(run_id="trial",mode="offline",capture_environment=False) as run:
            with self.assertRaises(ValueError):
                run.log({"bad":"input"})
            self.assertEqual(run.pending,1)
            self.assertEqual(run.log({"good":1}),0)
        self.assertEqual(runatlas.sync(url=self.url+"1"),0)
        self.assertEqual(runatlas.sync(),3)
        self.stop()
        with self.assertRaises(Unavailable):
            runatlas.init(mode="online",capture_environment=False)
