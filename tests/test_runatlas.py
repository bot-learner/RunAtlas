import csv
import hashlib
import io
import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
import zipfile
from concurrent.futures import ThreadPoolExecutor
from contextlib import redirect_stdout, redirect_stderr
from pathlib import Path
from unittest.mock import patch
from urllib.request import ProxyHandler, Request, build_opener

from runatlas import Client, environment, gpu, init, resources
from runatlas.deploy import mounts
from runatlas.importer import import_log
from runatlas.server import make_server, trash_worker
from runatlas.storage import DB, TRASH_TTL, Conflict, Store, project_dirs


class DashboardTests(unittest.TestCase):
    def test_inactivity_uses_metric_receipts(self):
        store = self.store
        def warning():
            return store.runs("idle")[0].get("inactivity")
        with patch("runatlas.storage.time.time", return_value=1000) as clock:
            store.start("idle", {"id":"trial"})
            clock.return_value = 2199
            self.assertIsNone(warning())
            store.update("idle","trial",{"notes":"still investigating"})
            store.append_gpu("idle","trial",{"samples":[[2199,{"0":{"utilization_pct":50}}]]})
            clock.return_value = 2200
            self.assertEqual(warning(), {"since":1000,"minutes":20,"threshold_seconds":1200})
            for stamp in (2200,2500,2800,3100):
                clock.return_value = stamp
                store.append("idle","trial",{"metrics":{"loss":0.3}})
                self.assertIsNone(warning())
            clock.return_value = 4300
            self.assertIsNone(warning())
            clock.return_value = 4600
            self.assertEqual(warning()["minutes"],25)
            self.assertEqual(warning()["threshold_seconds"],1500)
            store.append("idle","trial",{"step":3,"metrics":{"val":0.4}})
            self.assertIsNone(warning())
            clock.return_value = 8000
            self.assertTrue(warning())
            store.update("idle","trial",{"status":"finished"})
            self.assertIsNone(warning())
            store.start("idle",{"id":"trial","resume":True})
            self.assertIsNone(warning())

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.store = Store(self.folder / "root", {"special": self.folder / "special data"})
        server = make_server("127.0.0.1", 0, self.store, "test-token")
        self.server = server
        thread = threading.Thread(target=server.serve_forever, args=(.05,), daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)
        self.address = f"http://127.0.0.1:{server.server_port}"
        self.client = Client(self.address, "test-token")
        # Tests only query simulated GPUs, including on a shared training host.
        mask = patch.dict(os.environ, CUDA_VISIBLE_DEVICES="")
        mask.start()
        self.addCleanup(mask.stop)

    def create(self, project="robot", **kw):
        return init(project, url=self.address, token="test-token", **kw)

    def test_analysis_metric_catalog_excludes_deleted_runs_and_other_projects(self):
        for project, rid in [("robot","a"), ("robot","b"), ("special","other")]:
            with self.create(project,run_id=rid,capture_environment=False,console=False) as run:
                run.log({"loss":1},step=1)
                run.log({"loss":2,"frames":50},step=2)
        self.client.request("POST","/api/projects/robot/trash",{"runs":["b"]})
        endpoint = "/api/projects/robot/metric-keys"
        self.assertEqual(self.client.request("GET",endpoint), {"a":["frames","loss"]})
        self.client.request("POST","/api/projects/robot/restore",{"runs":["b"]})
        self.assertEqual(self.client.request("GET",endpoint), {"a":["frames","loss"],"b":["frames","loss"]})

    def test_panel_notes(self):
        notes = {"train/loss": "Mean training loss per batch."}
        with self.create(panel_notes=notes, capture_environment=False) as run:
            self.assertEqual(run.metadata["panel_notes"], notes)
        for patch, expected in [({}, notes), ({"panel_notes": {}}, {})]:
            with self.create(run_id=run.id, resume=True, capture_environment=False, **patch) as resumed:
                self.assertEqual(resumed.metadata["panel_notes"], expected)
        for bad in ([], {"": "abc"}, {"loss": " "}, {"loss": "x"*241}):
            with self.assertRaises(ValueError):
                self.create(panel_notes=bad, capture_environment=False)

    def test_shared_axis_panels(self):
        panels = {"Loss": ["train/loss", "val/loss"], "Hands": list("abcdef")}
        with self.create(panels=panels, capture_environment=False) as run:
            run.log({"train/loss": 2}, step=1)
            run.log({"train/loss": 1, "val/loss": 1.5}, step=5)
        self.assertEqual(self.store.runs("robot")[0]["metadata"]["panels"], panels)
        self.assertEqual(self.store.detail("robot", run.id)["series"]["val/loss"], [(5, 1.5)])
        with self.create(run_id=run.id, resume=True, capture_environment=False) as resumed:
            self.assertEqual(resumed.metadata["panels"], panels)
        with self.create(run_id=run.id, resume=True, panels={}, capture_environment=False) as reset:
            self.assertEqual(reset.metadata["panels"], {})
        for invalid in ([], {"": ["x"]}, {"Loss": "loss"}, {"Loss": []},
                        {"Loss": ["x", "x"]}, {"Loss": [""]}, {"Loss": list("abcdefg")}):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                self.create(panels=invalid, capture_environment=False)
        with self.assertRaisesRegex(RuntimeError, "HTTP 400"):
            self.client.request("POST", "/api/projects/robot/runs",
                                {"metadata": {"panels": {"Loss": list("abcdefg")}}})

    def test_authentication_and_page(self):
        anonymous = Client(self.address, token="")
        self.assertTrue(anonymous.request("GET", "/api/health")["ok"])
        with self.assertRaisesRegex(RuntimeError, "401"):
            anonymous.request("GET", "/api/projects")
        for page in ("/", "/style.css", "/app.js", "/chart.js", "/gpu.js", "/chart-export.js", "/panel.js", "/run.js",
                     "/i18n.js", "/theme.js", "/colors.js", "/controls.js", "/export.js", "/layout.js",
                     "/overview.js", "/run-list.js", "/trash.js", "/calculation.js", "/workspace.css", "/mark.svg",
                     "/projects.js", "/projects.css", "/hidden-panels.js"):
            with build_opener(ProxyHandler({})).open(self.address + page) as response:
                content = response.read()
                if page == "/mark.svg":
                    self.assertIn(b"<svg",content)
                else:
                    self.assertGreater(len(content), 200)
        with self.assertRaisesRegex(RuntimeError, "404"):
            self.client.request("GET", "/../storage.py")
        with self.assertRaisesRegex(RuntimeError, "400"):
            self.client.request("POST", "/api/projects/../runs", {})
        with self.assertRaisesRegex(RuntimeError, "400"):
            self.client.request("POST", "/api/projects/%2fetc/runs", {})

    def test_idle_subscription_handles_starts_between_snapshot_and_connect(self):
        def read(path):
            req = Request(self.address + path, headers={"Authorization": "Bearer test-token"})
            return build_opener(ProxyHandler({})).open(req, timeout=2)

        with read("/api/projects") as response:
            cursor = int(response.headers["X-RunAtlas-Activity"])
        watch = f"/api/activity?after={cursor}&project=robot"
        with self.assertRaisesRegex(RuntimeError, "401"):
            Client(self.address, token="").request("GET", watch)
        path = "/api/projects/robot/runs"
        self.client.request("POST", path, {"id": "trial"})
        self.assertFalse(self.server.wait_for_activity(cursor, "other", timeout=0))
        self.assertTrue(self.server.wait_for_activity(cursor, None, timeout=0))
        with read(watch) as events:
            self.assertEqual(events.headers.get_content_type(), "text/event-stream")
            self.assertIn(b"data: changed", events.read())

        current = self.server.activity
        self.client.request("POST", path + "/trial/log", {"metrics": {"loss": 1}})
        self.client.request("PATCH", path + "/trial", {"status": "finished"})
        self.assertFalse(self.server.wait_for_activity(current, "robot", timeout=0))
        with read(f"/api/activity?after={current}&project=robot") as events:
            self.assertTrue(events.readline().startswith(b"retry:"))
            self.client.request("POST", path, {"id": "trial", "resume": True})
            self.assertIn(b"data: changed", events.read())

    def test_project_lifecycle_and_legacy_database(self):
        request = self.client.request
        root = "/api/projects"
        project = request("POST", root, {"id":"special", "name":"视觉实验", "description":"拆分测试"})
        self.assertEqual((project["count"], project["running"], project["starred"]), (0, 0, False))
        self.assertTrue((self.folder / "special data" / DB).exists())
        self.assertEqual(request("GET", root + "/special/runs"), [])
        with self.assertRaisesRegex(RuntimeError, "409"):
            request("POST", root, {"id":"special", "name":"replacement"})
        for bad in [{"id":"../outside"}, {"id":"test", "path":"/tmp"}, {"id":"bad", "description":12}]:
            with self.assertRaisesRegex(RuntimeError, "400"):
                request("POST", root, bad)
        for bad in [{"id":"new"}, {"name":" "}, {"starred":1}, {"description":"a"*4001}]:
            with self.assertRaisesRegex(RuntimeError, "400"):
                request("PATCH", root + "/special", bad)
        with self.assertRaisesRegex(RuntimeError, "404"):
            request("PATCH", root + "/unknown", {"name":"oops"})
        request("PATCH", root + "/special", {"starred":True})
        request("PATCH", root + "/special", {"name":"项目二"})
        for group in ["robot", "special"]:
            with self.create(project=group, run_id="same", capture_environment=False) as run:
                run.log({"loss":1 if group=="robot" else 2})
        with self.store.connection("robot") as conn:
            conn.execute("DROP TABLE project_info")
        new_store = Store(self.store.root, self.store.overrides)
        rows = {row["id"]:row for row in new_store.projects(recent=True)}
        self.assertEqual(rows["robot"]["name"], "robot")
        self.assertEqual(rows["robot"]["created"], new_store.runs("robot")[0]["created"])
        self.assertEqual(rows["special"]["name"], "项目二")
        self.assertEqual(rows["special"]["description"], "拆分测试")
        self.assertTrue(rows["special"]["starred"])
        self.assertEqual(rows["special"]["created"], project["created"])
        self.assertEqual([new_store.detail(g,"same")["series"]["loss"][0][1]
                          for g in ["robot","special"]], [1,2])

    def test_projects_recent_runs_and_trash(self):
        request = self.client.request
        root = "/api/projects"
        for n in range(7):
            request("POST",root+"/sample/runs",{"id":str(n),"metadata":{"author":str(n%2)}})
        initial = request("GET", root)[0]
        self.assertNotIn("recent", initial)
        self.assertEqual((initial["running"],initial["contributors"]),(7,2))
        request("POST",root+"/sample/trash",{"runs":["6","5"]})
        listing = request("GET",root+"?recent=1")[0]
        self.assertEqual((listing["count"],listing["running"],listing["trash_count"]),(5,5,2))
        self.assertEqual([r["id"] for r in listing["recent"]], ["4","3","2","1","0"])
        request("POST",root+"/sample/restore",{"runs":["5"]})
        recent = request("GET",root+"?recent=1")[0]["recent"]
        self.assertEqual(len(recent),5)
        self.assertEqual(recent[0]["id"],"5")
        self.assertNotIn("config",recent[0])

    def test_lifecycle_merge_resume_and_csv(self):
        with self.create(run_id="v1", config={"lr": .1}, name="第一次训练", tags=["a"]) as run:
            self.assertEqual(run.log({"loss": 1}), 0)
            run.log({"train/loss": .6}, step=3)
            run.log({"val/loss": .5}, step=3)
            run.log({"train/loss": .4}, step=3)
            run.log({"loss": .8}, step=2)
            self.assertEqual(run.last_step, 3)
        with self.assertRaisesRegex(RuntimeError, "409"):
            self.create(run_id="v1")
        with self.assertRaisesRegex(RuntimeError, "409"):
            self.client.request("POST", run.path + "/log", {"metrics": {"loss": 0}})
        self.client.request("PATCH", run.path, {"notes": "复测"})
        with self.create(run_id=run.id, resume=True) as resumed:
            self.assertEqual(resumed.log({"loss": .3}), 4)
        result = self.client.request("GET", run.path)
        self.assertEqual(result["name"], "第一次训练")
        self.assertEqual(result["config"], {"lr": .1})
        self.assertEqual(result["tags"], ["a"])
        self.assertEqual(result["notes"], "复测")
        self.assertEqual(result["status"], "finished")
        self.assertEqual(result["series"], {"loss": [[0, 1], [2, .8], [4, .3]],
                                            "train/loss": [[3, .4]], "val/loss": [[3, .5]]})
        request = Request(self.address + run.path + "/metrics.csv",
                          headers={"Authorization": "Bearer test-token"})
        with build_opener(ProxyHandler({})).open(request) as response:
            rows = list(csv.reader(io.StringIO(response.read().decode("utf-8-sig"))))
        self.assertEqual(len(rows), 6)
        self.assertIn(["val/loss", "3", "0.5"], rows)

    def test_run_clocks_exclude_closed_sessions_and_survive_edits(self):
        with patch("runatlas.storage.time.time", return_value=100):
            self.store.start("robot", {"id":"a", "metadata":{"author":"alice"}})
        with patch("runatlas.storage.time.time", return_value=130):
            self.store.update("robot", "a", {"status":"stopped"})
        with patch("runatlas.storage.time.time", return_value=400):
            self.store.start("robot", {"id":"a", "resume":True})
        with patch("runatlas.storage.time.time", return_value=460):
            self.store.update("robot", "a", {"status":"finished"})
        self.store.update("robot", "a", {"notes":"later"})
        self.store.update("robot", "a", {"status":"finished"})
        meta = self.store.detail("robot", "a")["metadata"]
        self.assertEqual(meta["author"], "alice")
        self.assertEqual(meta["ended_at"] - meta["started_at"], 360)
        self.assertEqual(meta["tracked_seconds"], 90)
        self.assertNotIn("active_since", meta)

    def test_client_gpu_mask_and_import_provenance(self):
        cards = "0, GPU-aa, A, 512\n1, GPU-bb, B, 512\n"
        with patch("runatlas.system.platform.name", return_value="Linux"), \
                patch("runatlas.system.gpu.nvidia._executable", return_value="/test/nvidia-smi"), \
                patch("runatlas.system.gpu.nvidia.subprocess.check_output", return_value=cards), \
                patch.dict(os.environ, CUDA_VISIBLE_DEVICES="1"):
            self.assertEqual(environment.gpu_info(), {"gpu_count":1,"gpu_type":"B","driver_version":"512"})
        with patch.dict(os.environ, CUDA_VISIBLE_DEVICES=""):
            self.assertEqual(environment.gpu_info(), {"gpu_count":0})
        with patch("runatlas.environment.collect", return_value={"gpu_count":8}) as collect:
            with self.create(run_id="sdk",metadata={"author":"a"}) as sdk:
                pass
            with self.create(run_id="off",capture_environment=False) as off:
                pass
            with self.create(run_id="old", imported=True) as old:
                pass
            collect.assert_called_once()
        self.assertEqual(self.client.request("GET",sdk.path)["metadata"]["gpu_count"],8)
        self.assertNotIn("gpu_count", self.client.request("GET",off.path)["metadata"])
        self.assertEqual(self.client.request("GET",old.path)["metadata"], {"source":"import"})
        change = {"metadata":{"started_at":10, "ended_at":300, "tracked_seconds":120, "gpu_count":0}}
        self.client.request("PATCH",old.path,change)
        with self.create(run_id="old", imported=True, resume=True):
            pass
        self.assertEqual(self.client.request("GET",old.path)["metadata"], dict(change["metadata"],source="import"))
        for invalid in [{"started_at":500}, {"gpu_count":-1}, {"tracked_seconds":500}, {"token":"private"}]:
            with self.assertRaisesRegex(RuntimeError,"400"):
                self.client.request("PATCH",old.path,{"metadata":invalid})

    def test_visible_device_sampling_and_memory_semantics(self):
        cards = ("0, GPU-aa, 90, 44, 2048, 8192, 55, 200.5, [N/A], 2100\n"
                 "1, GPU-bb, 0, 60, 4096, 16384, 18, [N/A], 50, 2500\n")
        with patch("runatlas.system.platform.name", return_value="Linux"), \
                patch("runatlas.system.gpu.nvidia._executable", return_value="/test/nvidia-smi"), \
                patch("runatlas.system.gpu.nvidia.subprocess.check_output", return_value=cards) as query:
            self.assertEqual(gpu.sample(), {})
            query.assert_not_called()
            with patch.dict(os.environ, CUDA_VISIBLE_DEVICES="GPU-bb"):
                self.assertEqual(gpu.sample(), {"1": {
                    "utilization_pct": 0, "temperature_c": 60, "memory_used_mib": 4096,
                    "memory_total_mib": 16384, "memory_used_pct": 25, "memory_io_pct": 18,
                    "fan_pct": 50, "clock_mhz": 2500}})
            query.assert_called_once()

    def test_gpu_monitor_lifecycle_and_opt_out(self):
        devices = {"0": {"temperature_c": 52}}
        sampled = threading.Event()
        def take_sample():
            sampled.set()
            return devices
        with patch("runatlas.environment.collect", return_value={"gpu_count": 1}), \
                patch("runatlas.system.gpu.can_monitor", return_value=True), \
                patch("runatlas.gpu.sample", side_effect=take_sample), patch.dict(os.environ, RANK="0"):
            os.environ.pop("RUNATLAS_GPU_INTERVAL", None)
            with self.create() as run:
                worker = run.gpu_monitor
                self.assertEqual(worker.interval, 5)
                self.assertTrue(sampled.wait(2))
                self.assertEqual(run.log({"loss": 1}), 0)
            self.assertFalse(worker.worker.is_alive())
            self.assertEqual(self.client.request("GET", run.path + "/gpu")["samples"][0][1], devices)
            self.assertEqual(self.client.request("GET", run.path)["series"], {"loss": [[0, 1]]})
            for options in ({"gpu_interval": 0}, {"capture_environment": False}, {"imported": True}):
                with self.create(**options) as inactive:
                    self.assertIsNone(inactive.gpu_monitor)
            for options in ({"RANK": "1"}, {"RUNATLAS_GPU_INTERVAL": "0"}):
                with patch.dict(os.environ, **options), self.create() as inactive:
                    self.assertIsNone(inactive.gpu_monitor)

    def test_macos_skips_gpu_probes_and_workers_but_can_receive_remote_metrics(self):
        with patch.dict(os.environ, CUDA_VISIBLE_DEVICES="0", RANK="0", RUNATLAS_GPU_INTERVAL="5"), \
                patch("runatlas.system.platform.name", return_value="Darwin"), \
                patch("runatlas.system.gpu.nvidia._executable") as lookup, \
                patch("runatlas.gpu.GPUMonitor") as worker:
            with self.create() as run:
                self.assertIsNone(run.gpu_monitor)
                run.log({"loss": 1})
                run.log_console("local log")
            # --follow, resume and the live training mirror may bring prior host metadata.
            with self.create(imported=True, metadata={"gpu_count": 2}) as remote:
                remote.monitor_gpu()
                self.client.request("POST", remote.path + "/gpu",
                                    {"samples": [[100, {"1": {"utilization_pct": 56}}]]})
            lookup.assert_not_called()
            worker.assert_not_called()
            data = self.client.request("GET", run.path)
            self.assertEqual(data["metadata"]["gpu_count"], 0)
            self.assertEqual(data["series"]["loss"], [[0, 1]])
            self.assertEqual(self.client.request("GET", run.path + "/files")["lines"], 1)
            self.assertEqual(self.client.request("GET", remote.path + "/gpu")["samples"][0][1],
                             {"1": {"utilization_pct": 56}})

    def test_windows_metadata_and_background_samples(self):
        driver = r"C:\Program Files\NVIDIA Corporation\NVSMI\nvidia-smi.exe"
        sampled = threading.Event()

        def smi(argv, **kwargs):
            if argv[0] != driver:
                return ""  # Some Python versions query platform metadata via uname.
            if "driver_version" in argv[1]:
                return "0, GPU-a, RTX 5090, 610.0\r\n"
            sampled.set()
            return "0, GPU-a, 75, 56, 8192, 32768, 21, N/A, N/A, 1800\r\n"

        with patch.dict(os.environ, CUDA_VISIBLE_DEVICES="0", RANK="0", RUNATLAS_GPU_INTERVAL="1",
                        RUNATLAS_NVIDIA_SMI=""), \
                patch("runatlas.system.platform.name", return_value="Windows"), \
                patch("runatlas.system.gpu.nvidia._windows_smi", return_value=driver), \
                patch("subprocess.check_output", side_effect=smi):
            with self.create() as run:
                self.assertEqual(run.metadata["gpu_type"], "RTX 5090")
                self.assertTrue(sampled.wait(3))
            rows = self.client.request("GET", run.path + "/gpu")["samples"]
            self.assertEqual(rows[0][1]["0"]["memory_used_pct"], 25)
            self.assertNotIn("fan_pct", rows[0][1]["0"])

    def test_gpu_storage_keeps_legacy_samples_and_compresses_new_samples(self):
        legacy = {"0": {"temperature_c": 50}}
        devices = {str(index): {"temperature_c": 60 + index, "power_w": 125.5}
                   for index in range(8)}
        compact_legacy = json.dumps(legacy)
        with self.create(capture_environment=False, console=False) as run:
            with self.store.connection("robot") as conn:
                conn.execute("INSERT INTO gpu_samples VALUES(?,?,?)", (run.id, 100, compact_legacy))
            self.client.request("POST", run.path + "/gpu", {"samples": [[105, devices]]})
            self.client.request("POST", run.path + "/gpu", {"samples": [[105, legacy]]})
            self.assertEqual(self.client.request("GET", run.path + "/gpu")["samples"],
                             [[100, legacy], [105, devices]])
            self.assertEqual(self.client.request("GET", run.path + "/gpu?after=100")["samples"],
                             [[105, devices]])
            with self.store.connection("robot") as conn:
                old, new = conn.execute("SELECT typeof(devices), length(devices) FROM gpu_samples "
                                        "WHERE run=? ORDER BY timestamp", (run.id,)).fetchall()
            self.assertEqual(tuple(old), ("text", len(compact_legacy)))
            self.assertEqual(new[0], "blob")
            self.assertLess(new[1], len(json.dumps(devices, separators=(",", ":"))))
            report = self.client.request("GET", "/api/projects/robot/storage")
            self.assertEqual(report["runs"][0]["metrics"],
                             2 * (len(run.id) + 8) + len(compact_legacy) + new[1])

    def test_hidden_chart_queries_preserve_original_data_and_gpu_cursor(self):
        with self.create(capture_environment=False) as run:
            req = self.client.request
            name = "train/损失 & accuracy"
            req("POST", run.path + "/log", {"metrics": {name: 0.4, "lr": 1}, "step": 3})
            req("POST", run.path + "/log", {"metrics": {name: 0.3, "lr": 2}, "step": 5})
            req("POST", run.path + "/gpu", {"samples": [
                [101, {"0": {"power_w": 73}}], [102, {"0": {"temperature_c": 60, "power_w": 81}}]]})
            original = req("GET", run.path)
            filtered = req("POST", run.path + "/series", {"exclude": [name, "missing"]})
            self.assertEqual(filtered["series"], {"lr": [[3, 1], [5, 2]]})
            self.assertEqual(filtered["omitted"], [name])
            self.assertEqual(req("POST", run.path + "/series", {"exclude": ["lr", name]})["series"], {})
            self.assertEqual(req("GET", run.path), original)
            self.assertEqual(req("GET", run.path + "/summary.json")[name], 0.3)
            self.assertEqual(req("GET", run.path + "/gpu?after=101&exclude=temperature_c")["samples"],
                             [[102, {"0": {"power_w": 81}}]])
            self.assertEqual(req("GET", run.path + "/gpu?exclude=temperature_c,power_w")["samples"],
                             [[101, {"0": {}}], [102, {"0": {}}]])
            self.assertEqual(req("GET", run.path + "/gpu")["samples"][-1][1]["0"]["temperature_c"], 60)
            with self.assertRaisesRegex(RuntimeError, "400"):
                req("GET", run.path + "/gpu?exclude=invalid")
            for invalid in ("loss", [None], [42]):
                with self.assertRaisesRegex(RuntimeError, "400"):
                    req("POST", run.path + "/series", {"exclude": invalid})

    def test_gpu_driver_errors_reach_dashboard_and_recover_without_losing_samples(self):
        failure = subprocess.CalledProcessError(9, ["nvidia-smi"], stderr="Failed to initialize NVML")
        with patch.dict(os.environ, CUDA_VISIBLE_DEVICES="0"), \
                patch("runatlas.system.platform.name", return_value="Linux"), \
                patch("runatlas.system.gpu.nvidia._executable", return_value="/test/nvidia-smi"), \
                patch("subprocess.check_output") as query:
            def driver(argv, **kwargs):
                if argv[0] == "/test/nvidia-smi":
                    self.assertEqual(kwargs["stderr"], subprocess.PIPE)
                    raise failure
                return ""
            query.side_effect = driver
            run = self.create(gpu_interval=0)
        with run:
            def error():
                return self.client.request("GET", "/api/projects/robot/runs")[0]["metadata"].get("gpu_error")
            self.assertIn("Failed to initialize NVML", error())
            worker = gpu.GPUMonitor(self.client, run.path, 5, send=run._send)
            devices = {"0": {"temperature_c": 54}}
            with patch("runatlas.gpu.sample", return_value=devices):
                worker.tick()
            self.assertIsNone(error())
            with patch("runatlas.gpu.sample", side_effect=subprocess.TimeoutExpired("smi", 2)), \
                    patch.object(worker, "_post", wraps=worker._post) as send, redirect_stderr(io.StringIO()):
                worker.tick()
                worker.tick()
                self.assertEqual(send.call_count, 1)
            self.assertIn("timed out", error())
            self.assertEqual(len(self.client.request("GET",run.path + "/gpu")["samples"]), 1)
            self.assertEqual(run.log({"loss": 1}), 0)
            for invalid in ("", 1, "a" * 513):
                with self.assertRaisesRegex(RuntimeError, "400"):
                    self.client.request("POST", run.path + "/gpu", {"error":invalid})
            with patch("runatlas.gpu.sample", return_value=devices):
                worker.tick()
            self.assertIsNone(error())
            self.assertEqual(self.client.request("GET",run.path)["last_step"], 0)

    def test_gpu_retry_resume_and_independent_clock(self):
        device = {"3": {"temperature_c": 63}}
        with self.create(run_id="trial", capture_environment=False) as run:
            path = run.path + "/gpu"
            state = self.client.request("GET", run.path)
            worker = gpu.GPUMonitor(self.client, run.path, 5)
            # Simulate a lost reply followed by a second sample and replay.
            with patch("runatlas.gpu.sample", return_value=device):
                with patch.object(worker.client, "request", side_effect=RuntimeError("offline")), \
                        patch("runatlas.gpu.time.time", return_value=100), self.assertRaises(RuntimeError):
                    worker.tick()
                self.client.request("POST", path, {"samples": list(worker.pending)})
                with patch("runatlas.gpu.time.time", return_value=105):
                    worker.tick()
            self.assertFalse(worker.pending)
            self.assertEqual(self.client.request("GET", path)["samples"], [[100, device], [105, device]])
            self.assertEqual(self.client.request("GET", path + "?after=100")["samples"], [[105, device]])
            self.assertEqual(self.client.request("GET", run.path), state)
            for invalid in ({"x": {"fan_pct": 0}}, {"0": {"loss": 1}}, {"1": {"power_w": None}}):
                with self.assertRaisesRegex(RuntimeError, "400"):
                    self.client.request("POST", path, {"samples": [[106, invalid]]})
        with self.assertRaisesRegex(RuntimeError, "409"):
            self.client.request("POST", path, {"samples": [[110, device]]})
        with self.create(run_id="trial", resume=True, capture_environment=False) as resumed:
            self.assertEqual(resumed.log({"loss": 1}), 0)
            self.assertEqual(len(self.client.request("GET", path)["samples"]), 2)

    def test_pin_limit_is_atomic_per_project_and_persistent(self):
        ids = [f"r{i}" for i in range(14)]
        for key in ids:
            self.store.start("robot", {"id":key})
        def pin(key):
            try:
                self.client.request("PATCH", "/api/projects/robot/runs/" + key, {"pinned":True})
                return True
            except RuntimeError as error:
                self.assertIn("409", str(error))
                return False
        with ThreadPoolExecutor(6) as pool:
            self.assertEqual(sum(pool.map(pin,ids)),10)
        rows = Store(self.store.root).runs("robot")
        pinned = [r for r in rows if r["pinned_at"] is not None]
        self.assertEqual(len(pinned),10)
        first = pinned[0]
        self.assertTrue(pin(first["id"]))
        self.assertEqual(self.store.detail("robot", first["id"])["pinned_at"],first["pinned_at"])
        self.store.pin("robot", first["id"], False)
        self.assertTrue(pin(next(r["id"] for r in rows if r["pinned_at"] is None)))
        self.store.start("other", {"id":"r0"})
        self.assertIsNotNone(self.store.pin("other","r0",True)["pinned_at"])
        with self.assertRaises(ValueError):
            self.store.pin("other","r0","false")

    def test_storage_counts_versions_without_generated_downloads(self):
        path = self.folder / "weights"
        path.write_bytes(b"1234")
        with self.create(capture_environment=False) as run:
            run.log({"loss":1})
            run.log_console("你好")
            run.save(path)
            run.save(path)
        with self.create(capture_environment=False) as other:
            pass
        use = self.client.request("GET","/api/projects/robot/storage")
        self.assertEqual(use["database"],(self.store.root/"robot"/DB).stat().st_size)
        self.assertEqual((use["files"],use["versions"]),(8,2))
        by_id = {r["id"]: r for r in use["runs"]}
        self.assertGreater(by_id[run.id]["metrics"],0)
        self.assertGreater(by_id[run.id]["logs"],0)
        self.assertEqual(by_id[run.id]["files"],8)
        self.assertEqual(by_id[other.id]["files"],0)

    def test_edit_run_metadata_in_place(self):
        with self.create(run_id="a", name="Baseline") as run:
            run.log({"train/loss": .8})
        with self.create(run_id="b", name="Baseline"):
            pass
        note = "第一行\nA < B"
        self.client.request("PATCH", run.path, {"notes": note})
        self.client.request("PATCH", run.path, {"name": "Warmup"})
        with self.assertRaisesRegex(RuntimeError, "400"):
            self.client.request("PATCH", run.path, {"name": "   "})
        store = Store(self.store.root)
        rows = {r["id"]: r for r in store.runs("robot")}
        self.assertEqual((rows["a"]["name"], rows["a"]["notes"]), ("Warmup", note))
        self.assertEqual((rows["b"]["name"], rows["b"]["notes"]), ("Baseline", ""))
        self.assertEqual(rows["a"]["status"], "finished")
        self.assertEqual(store.detail("robot", "a")["series"], {"train/loss": [(0, .8)]})
        cleared = self.client.request("PATCH", run.path, {"notes": ""})
        self.assertEqual((cleared["name"], cleared["notes"]), ("Warmup", ""))

    def test_export_selected_metrics_and_zip(self):
        for key in ["a", "A", "not-selected"]:
            with self.create(run_id=key, name="同名, 实验") as run:
                run.log({"loss": .56789123, "=formula": -2.5}, step=73)
        self.client.request("PATCH", "/api/projects/robot/runs/A", {"name": "+1"})

        def export(fmt):
            req = Request(self.address + "/api/projects/robot/export",
                          data=json.dumps({"runs": ["A", "a"], "format": fmt}).encode(),
                          headers={"Authorization": "Bearer test-token", "Content-Type": "application/json"})
            with build_opener(ProxyHandler({})).open(req) as response:
                self.assertIn("robot-metrics." + fmt, response.headers["Content-Disposition"])
                data = response.read()
                self.assertEqual(len(data), int(response.headers["Content-Length"]))
                return data

        def read_csv(data):
            return list(csv.reader(io.StringIO(data.decode("utf-8-sig"))))

        rows = read_csv(export("csv"))
        self.assertEqual(rows, [
            ["run_id", "run_name", "metric", "step", "value"],
            ["A", "'+1", "'=formula", "73", "-2.5"], ["A", "'+1", "loss", "73", "0.56789123"],
            ["a", "同名, 实验", "'=formula", "73", "-2.5"], ["a", "同名, 实验", "loss", "73", "0.56789123"],
        ])
        with zipfile.ZipFile(io.BytesIO(export("zip"))) as archive:
            self.assertEqual(archive.namelist(), ["001-A.csv", "002-a.csv"])
            self.assertEqual(read_csv(archive.read("001-A.csv")), rows[:3])
            self.assertEqual(read_csv(archive.read("002-a.csv")), rows[:1] + rows[3:])

    def test_offline_report_contains_only_selected_metrics(self):
        name = "曲线</script><script>throw 42</script>"
        with self.create(run_id="keep", name=name) as run:
            run.log({"loss": .25}, step=4)
        with self.create(run_id="skip", name="excluded-secret") as run:
            run.log({"private": 42}, step=5)
        for fmt, path in (("csv", "metrics.csv"), ("zip", "001-keep.csv")):
            req = Request(self.address + "/api/projects/robot/export",
                          data=json.dumps(dict(runs=["keep"], format=fmt, report=True, language="zh-CN")).encode(),
                          headers={"Authorization":"Bearer test-token", "Content-Type":"application/json"})
            with build_opener(ProxyHandler({})).open(req) as response:
                self.assertEqual(response.headers.get_content_type(), "application/zip")
                with zipfile.ZipFile(io.BytesIO(response.read())) as archive:
                    self.assertEqual(archive.namelist(), [path, "report.html"])
                    html = archive.read("report.html").decode()
                    self.assertNotIn("excluded-secret", html)
                    self.assertNotIn("<script>throw 42", html)
                    payload = json.loads(html.split('id="snapshot">')[1].split("</script>")[0])
                    self.assertEqual(payload["runs"], [{"id":"keep","name":name,"series":{"loss":[[4,.25]]}}])

    def test_export_validates_all_ids_before_download(self):
        with self.create(run_id="one"), self.create("special", run_id="another"):
            pass
        path = "/api/projects/robot/export"
        for ids in [[], "one", ["one", "one"], ["../one"], [None]]:
            with self.assertRaisesRegex(RuntimeError, "400"):
                self.client.request("POST", path, {"runs": ids})
        with self.assertRaisesRegex(RuntimeError, "400"):
            self.client.request("POST", path, {"runs": ["one"], "format": "html"})
        with self.assertRaisesRegex(RuntimeError, "404"):
            self.client.request("POST", path, {"runs": ["one", "another"]})
        with self.assertRaisesRegex(RuntimeError, "401"):
            Client(self.address, "").request("POST", path, {"runs": ["one"]})

    def test_invalid_batch_rolls_back_and_failure_status(self):
        with self.assertRaisesRegex(RuntimeError, "400"):
            with self.create() as run:
                run.log_batch([{"metrics": {"ok": 1}}, {"metrics": {"bad": "NaN"}}])
        data = self.client.request("GET", run.path)
        self.assertEqual(data["series"], {})
        self.assertEqual(data["status"], "failed")
        self.assertEqual(data["last_step"], -1)

    def test_ids_are_independent_across_directories(self):
        with self.create("special", run_id="same") as a, self.create(run_id="same") as b:
            a.log({"x": 10})
            b.log({"x": 20})
        self.assertFalse((self.store.root / "special").exists())
        self.assertTrue((self.folder / "special data" / DB).is_file())
        persisted = Store(self.store.root, self.store.overrides)
        self.assertEqual(persisted.detail("special", a.id)["series"]["x"][0][1], 10)
        self.assertEqual(persisted.detail("robot", b.id)["series"]["x"][0][1], 20)
        self.assertEqual(len(self.client.request("GET", "/api/projects")), 2)

    def test_concurrent_step_allocation(self):
        with self.create() as run:
            def send(i):
                client = Client(self.address, "test-token")
                return client.request("POST", run.path + "/log", {"metrics": {"value": i}})
            with ThreadPoolExecutor(max_workers=6) as pool:
                list(pool.map(send, range(36)))
        data = self.client.request("GET", run.path)["series"]["value"]
        self.assertEqual([x for x, y in data], list(range(36)))
        self.assertEqual(sorted(y for x, y in data), list(range(36)))

    def test_jsonl_reimport_and_split(self):
        log = self.folder / "metrics.jsonl"
        log.write_text('{"update_step":9,"train/loss":0.3}\n'
                       '{"update_step":9,"val/loss":0.4}\n'
                       '{"update_step":8,"train/loss":0.5}\n')
        split = {"train": {"episodes": ["/private/episode"], "sft": 7, "transitions": 2},
                 "validation": ["anything"], "seed": 0}
        (self.folder / "split.json").write_text(json.dumps(split))
        with patch.dict("os.environ", RUNATLAS_TOKEN="test-token"), redirect_stdout(io.StringIO()):
            first = import_log(log, "old", url=self.address)
            second = import_log(log, "old", url=self.address)
        self.assertEqual(first, second)
        self.assertEqual(len(self.store.runs("old")), 1)
        info = self.store.detail("old", first)
        self.assertEqual(info["config"]["train_episodes"], 1)
        self.assertEqual(info["config"]["validation_episodes"], 1)
        self.assertEqual(info["config"]["train_sft"], 7)
        self.assertNotIn("/private", json.dumps(info))
        self.assertEqual(info["series"], {"train/loss": [(8, .5), (9, .3)], "val/loss": [(9, .4)]})

    def test_relative_symlink_and_override(self):
        external = self.folder / "external"
        external.mkdir()
        (self.store.root / "linked").symlink_to("../external", target_is_directory=True)
        override = project_dirs(json.dumps({"custom": str(self.folder / "some space")}))
        service = mounts(self.store.root, override)["services"]["runatlas"]
        self.assertEqual({v["target"]: v["source"] for v in service["volumes"]},
                         {"/projects/linked": str(external), "/projects/custom": str(override["custom"])})
        self.assertFalse(override["custom"].exists())
        with self.create("linked") as run:
            run.log({"x": 1})
        self.assertTrue((external / DB).is_file())
        with self.assertRaises(ValueError):
            mounts(self.store.root, {"duplicate": external})
        with self.assertRaises(ValueError):
            project_dirs('{"../../x":"/somewhere"}')

    def test_console_capture_restore_and_pagination(self):
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            with self.create() as run:
                self.assertIn("python_version", run.metadata)
                print("first")
                print("警告", file=sys.stderr)
                print("last", end="")
            self.assertIs(sys.stdout, out)
            self.assertIs(sys.stderr, err)
        self.assertEqual(out.getvalue(), "first\nlast")
        self.assertEqual(err.getvalue(), "警告\n")
        page = self.client.request("GET", run.path + "/logs?limit=2")
        self.assertTrue(page["older"])
        self.assertEqual([r["message"] for r in page["rows"]], ["警告", "last"])
        earlier = self.client.request("GET", run.path + "/logs?before=2&q=FIRST")
        self.assertEqual(earlier["rows"][0]["line"], 1)
        errors = self.client.request("GET", run.path + "/logs?stream=stderr")
        self.assertEqual(len(errors["rows"]), 1)
        self.assertEqual(errors["rows"][0]["message"], "警告")
        with self.assertRaisesRegex(ValueError, "training error"):
            with self.create(console=True) as failed:
                raise ValueError("training error")
        self.assertIn("training error", self.client.request("GET", failed.path + "/logs")["rows"][-1]["message"])
        self.assertEqual(self.client.request("GET", failed.path)["status"], "failed")

    def test_default_console_nested_opt_out_and_imports(self):
        def messages(run):
            return [row["message"] for row in self.client.request("GET", run.path + "/logs")["rows"]]
        out = io.StringIO()
        with redirect_stdout(out):
            with self.create() as outer:
                print("first")
                with self.create() as inner:
                    print("second")
                    with self.create(console=False) as private:
                        print("private")
                    print("third")
                print("last")
            self.assertIs(sys.stdout, out)
            with self.create(imported=True) as imported:
                self.assertIs(sys.stdout, out)
                print("import progress")
            with self.create(console=False) as manual:
                self.assertIs(sys.stdout, out)
                print("local")
                manual.log_console("manual")
        self.assertEqual(messages(outer), ["first", "last"])
        self.assertEqual(messages(inner), ["second", "third"])
        self.assertEqual(messages(private), [])
        self.assertEqual(messages(imported), [])
        self.assertEqual(messages(manual), ["manual"])
        self.assertEqual(out.getvalue(), "first\nsecond\nprivate\nthird\nlast\nimport progress\nlocal\n")

    def test_default_console_out_of_order_finish(self):
        out = io.StringIO()
        with redirect_stdout(out):
            with self.create() as outer, self.create() as inner:
                outer.finish()
                print("still active")
            self.assertIs(sys.stdout, out)
        rows = self.client.request("GET", inner.path + "/logs")["rows"]
        self.assertEqual([row["message"] for row in rows], ["still active"])

    def test_console_cli_exit_status_and_both_streams(self):
        result = subprocess.run([sys.executable, "-m", "runatlas", "run", "--project", "cli",
                                "--run-id", "one", "--", sys.executable, "-c",
                                "import sys; print(123); print(456,file=sys.stderr); sys.exit(7)"],
                                env=dict(os.environ, RUNATLAS_TOKEN="test-token", RUNATLAS_URL=self.address),
                                capture_output=True, text=True, timeout=10)
        self.assertEqual(result.returncode, 7, result.stderr)
        self.assertIn("123", result.stdout)
        self.assertIn("456", result.stderr)
        path = "/api/projects/cli/runs/one"
        self.assertEqual(self.client.request("GET", path)["status"], "failed")
        logs = self.client.request("GET", path + "/logs")["rows"]
        self.assertEqual(len(logs), 2)
        self.assertEqual({row["stream"]: row["message"] for row in logs}, {"stdout":"123","stderr":"456"})

    def test_imported_console_repeat_and_download(self):
        log = self.folder / "metrics.jsonl"
        log.write_text('{"loss":1}\n')
        source = self.folder / "train.log"
        source.write_text("step 1\nstep 2\n")
        with patch.dict("os.environ", RUNATLAS_TOKEN="test-token"), redirect_stdout(io.StringIO()):
            key = import_log(log, "old", url=self.address, console_log="train.log")
            source.write_text("step 1\nstep 2\nstep 3\n")
            import_log(log, "old", url=self.address, console_log="train.log")
        path = f"/api/projects/old/runs/{key}"
        self.assertEqual(self.client.request("GET",path + "/files")["lines"], 3)
        self.assertEqual(self.download(path + "/output.log"), source.read_bytes())

    def download(self, path):
        req = Request(self.address + path, headers={"Authorization":"Bearer test-token"})
        with build_opener(ProxyHandler({})).open(req) as res:
            self.assertIn("attachment", res.headers["Content-Disposition"])
            return res.read()

    def test_preview_is_paged_authenticated_and_distinct_from_download(self):
        def page(endpoint, offset=0):
            req = Request(self.address + endpoint + f"?preview=1&offset={offset}",
                          headers={"Authorization": "Bearer test-token"})
            with build_opener(ProxyHandler({})).open(req) as res:
                self.assertIsNone(res.headers.get("Content-Disposition"))
                self.assertEqual(res.headers.get_content_type(), "application/json")
                return json.load(res)

        source = self.folder / "notes.txt"
        text = "a" * (resources.PREVIEW_BYTES - 1) + "机器人\n"
        source.write_text(text)
        with self.create(config={"seed": 3}, capture_environment=False) as run:
            run.log({"loss": .4})
            run.log_console("first\nsecond")
            first = run.save(source)
            source.write_bytes(b"\x00\xff")
            second = run.save(source)
        original = run.path + "/files/" + first["id"]
        first_page = page(original)
        self.assertEqual(first_page["next"], resources.PREVIEW_BYTES - 1)
        last_page = page(original, first_page["next"])
        self.assertIsNone(last_page["next"])
        self.assertEqual(first_page["text"] + last_page["text"], text)
        self.assertEqual(self.download(original), text.encode())
        self.assertIsNone(page(run.path + "/files/" + second["id"])["text"])
        self.assertEqual(json.loads(page(run.path + "/config.json")["text"]), {"seed": 3})
        self.assertEqual(json.loads(page(run.path + "/summary.json")["text"]), {"loss": .4})
        logs = run.path + "/output.log"
        with patch.object(resources, "PREVIEW_BYTES", 1):
            start = page(logs)
            self.assertEqual(start["next"], 1)
            end = page(logs, start["next"])
            self.assertIsNone(end["next"])
            self.assertEqual(start["text"] + end["text"], self.download(logs).decode())
        with self.assertRaisesRegex(RuntimeError,"400"):
            self.client.request("GET",original + "?preview=1&offset=-1")
        with self.assertRaisesRegex(RuntimeError,"401"):
            Client(self.address, "").request("GET",original + "?preview=1")

    def test_upload_versions_isolation_and_limits(self):
        data = self.folder / "checkpoint.bin"
        data.write_bytes(os.urandom(1024*1024+9))
        expected = data.read_bytes()
        with self.create("special") as run, self.create() as other:
            first = run.save(data, "weights/模型.bin")
            self.assertEqual(first["sha256"], hashlib.sha256(expected).hexdigest())
            with patch.dict("os.environ", RUNATLAS_MAX_UPLOAD_MB="1"):
                with self.assertRaisesRegex(ValueError,"upload limit"):
                    run.save(data)
            data.write_bytes(b"v2")
            with patch.dict("os.environ", RUNATLAS_MAX_UPLOAD_MB="0"), data.open("rb") as handle:
                with self.assertRaisesRegex(RuntimeError,"413"):
                    self.client.request("POST",run.path + "/files?path=test",upload=handle)
            second = run.save(data, "weights/模型.bin")
            for invalid in ["../x", "/absolute", "folder/../x", "a\\b", "abc\nfile"]:
                with self.assertRaises(ValueError):
                    run.save(data, invalid)
            with self.assertRaisesRegex(RuntimeError, "400"), data.open("rb") as handle:
                self.client.request("POST",run.path + "/files?path=..%2Fescape",upload=handle)
            self.assertNotEqual(first["id"], second["id"])
            self.assertEqual(len(self.client.request("GET", run.path + "/files")["files"]), 2)
            self.assertEqual(self.download(run.path + "/files/" + first["id"]), expected)
            self.assertEqual(self.download(run.path + "/files/" + second["id"]), b"v2")
            with self.assertRaisesRegex(RuntimeError, "404"):
                self.client.request("GET", other.path + "/files/" + first["id"])
            with self.assertRaisesRegex(RuntimeError, "401"):
                Client(self.address, "").request("GET", run.path + "/files/" + first["id"])

    def test_trash_round_trip_and_read_write_isolation(self):
        path = self.folder / "model"
        path.write_bytes(b"weights")
        with self.create(run_id="one", notes="hello", capture_environment=False) as run:
            run.log({"loss": 2})
            run.log_console("example")
            upload = run.save(path)
        with self.create(run_id="two", capture_environment=False):
            pass
        base = "/api/projects/robot/"
        request = self.client.request
        request("PATCH",run.path,{"pinned":True})
        before = request("GET",run.path)
        self.assertEqual(request("POST",base+"trash",{"runs":["one","two"]}),{"count":2})
        self.assertEqual(request("GET",base+"runs"),[])
        project = request("GET","/api/projects")[0]
        self.assertEqual((project["count"],project["trash_count"]),(0,2))
        report = request("GET",base+"storage")
        self.assertEqual((report["runs"],report["files"]),([],7))
        for suffix in ("","/logs","/files","/output.log","/summary.json","/config.json","/metrics.csv",
                       "/files/"+upload["id"]):
            with self.assertRaisesRegex(RuntimeError,"404"):
                request("GET",run.path+suffix)
        with self.assertRaisesRegex(RuntimeError,"404"):
            request("POST",base+"export",{"runs":["one"]})
        with self.assertRaisesRegex(RuntimeError,"404"):
            request("PATCH",run.path,{"name":"changed"})
        with self.assertRaisesRegex(RuntimeError,"404"):
            request("POST",run.path+"/logs",{"message":"changed"})
        with self.assertRaisesRegex(RuntimeError,"409"):
            self.create(run_id="one", resume=True, capture_environment=False)
        self.assertEqual(len(Store(self.store.root).trash("robot")["runs"]),2)
        request("POST",base+"restore",{"runs":["one","two"]})
        self.assertEqual(request("GET",run.path),before)
        self.assertEqual(request("GET",run.path+"/logs")["rows"][0]["message"],"example")
        self.assertEqual(self.download(run.path+"/files/"+upload["id"]),b"weights")

    def test_trash_atomic_batches_and_pin_limit(self):
        for i in range(11):
            self.store.start("robot",{"id":str(i)})
        base = "/api/projects/robot/"
        for bad in ([],["1","1"],["../"],"one",None):
            with self.assertRaisesRegex(RuntimeError,"400"):
                self.client.request("POST",base+"trash",{"runs":bad})
        with self.assertRaises(Conflict):
            self.store.change_trash("robot",["1","missing"])
        self.assertEqual(len(self.store.runs("robot")),11)
        self.store.pin("robot","0",True)
        self.store.change_trash("robot",["0"])
        for i in range(1,11):
            self.store.pin("robot",str(i),True)
        with self.assertRaises(Conflict):
            self.store.change_trash("robot",["0","1"],restore=True)
        self.assertEqual(len(self.store.trash("robot")["runs"]),1)
        self.store.change_trash("robot",["0"],restore=True)
        self.assertIsNone(self.store.detail("robot","0")["pinned_at"])
        self.assertEqual(sum(r["pinned_at"] is not None for r in self.store.runs("robot")),10)

    def test_trash_expiry_boundary_and_startup_cleanup(self):
        self.assertEqual(TRASH_TTL,30*86400)
        store = self.store
        for key in ("old","young","restored"):
            store.start("special",{"id":key})
            store.append("special",key,{"metrics":{"loss":.5}})
            resources.append_logs(store,"special",key,{"message":"test"})
        store.start("robot",{"id":"old"})
        folder = resources.folder(store,"special")
        def upload(key):
            info = resources.save_file(store,"special",key,"same.bin",io.BytesIO(b"123"),3)
            return folder / info["id"]
        files = [upload(k) for k in ("old","old","young","restored")]
        unrelated = folder/"other.bin"
        unrelated.write_bytes(b"keep")
        with patch("runatlas.storage.time.time",return_value=100):
            store.change_trash("special",["old","restored"])
        with patch("runatlas.storage.time.time",return_value=101):
            store.change_trash("special",["young"])
            with self.assertRaises(Conflict):
                store.change_trash("special",["old"])
        expiry = 100 + TRASH_TTL
        with patch("runatlas.storage.time.time",return_value=expiry-.01):
            resources.purge_expired(store,"special")
            self.assertTrue(all(p.exists() for p in files))
            self.assertEqual(len(store.trash("special")["runs"]),3)
            store.change_trash("special",["restored"],restore=True)
        with patch("runatlas.storage.time.time",return_value=expiry):
            with self.assertRaises(Conflict):
                store.change_trash("special",["young","old"],restore=True)
            self.assertEqual([r["id"] for r in store.trash("special")["runs"]],["young"])
            stop = threading.Event()
            with patch.object(stop,"wait",side_effect=lambda _:stop.set()):
                trash_worker(Store(store.root,store.overrides),stop)
            self.assertEqual([p.exists() for p in files],[False,False,True,True])
            self.assertTrue(unrelated.exists())
            self.assertEqual(store.detail("robot","old")["id"],"old")
            with store.connection("special") as conn:
                for table in ["points","run_details","files","console","run_trash"]:
                    self.assertIsNone(conn.execute(f"SELECT 1 FROM {table} WHERE run='old'").fetchone())
                self.assertIsNone(conn.execute("SELECT 1 FROM pending_unlinks").fetchone())
            self.assertEqual(store.start("special",{"id":"old"})["last_step"],-1)

    def test_interrupted_cleanup_retries_only_queued_blobs_after_restart(self):
        self.store.start("robot", {"id":"one"})
        upload = resources.save_file(self.store,"robot","one","x",io.BytesIO(b"ok"),2)
        path = resources.folder(self.store,"robot") / upload["id"]
        with patch("runatlas.storage.time.time",return_value=1):
            self.store.change_trash("robot",["one"])
        with patch.object(Path,"unlink",side_effect=PermissionError), self.assertLogs(level="ERROR"):
            resources.purge_expired(self.store,"robot")
        self.assertTrue(path.exists())
        restarted = Store(self.store.root)
        restarted.start("robot",{"id":"one"})
        newer = resources.save_file(restarted,"robot","one","x",io.BytesIO(b"new"),3)
        resources.purge_expired(restarted,"robot")
        self.assertFalse(path.exists())
        self.assertEqual((path.parent/newer["id"]).read_bytes(),b"new")

    def test_trash_during_upload_does_not_attach_a_late_version(self):
        self.store.start("robot",{"id":"one"})
        store = self.store
        class Body(io.BytesIO):
            def read(self,n):
                store.change_trash("robot",["one"])
                return super().read(n)
        with self.assertRaises(KeyError):
            resources.save_file(store,"robot","one","x",Body(b"ok"),2)
        self.assertEqual(list(resources.folder(store,"robot").iterdir()),[])

    def test_partial_file_is_never_visible(self):
        with self.create() as run:
            with self.assertRaisesRegex(ValueError,"Incomplete"):
                resources.save_file(self.store, "robot", run.id, "partial.bin", io.BytesIO(b"half"), 10)
            self.assertEqual(self.client.request("GET", run.path + "/files")["files"], [])
            self.assertEqual(list(resources.folder(self.store, "robot").iterdir()), [])


if __name__ == "__main__":
    unittest.main()
