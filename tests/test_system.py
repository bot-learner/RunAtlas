"""Run platform probes with synthetic drivers, including on hosts without a GPU."""
import ctypes
import os
import subprocess
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from runatlas import environment, gpu
from runatlas.system import memory, platform
from runatlas.system.gpu import can_monitor, nvidia


class PlatformTests(unittest.TestCase):
    def setUp(self):
        env = patch.dict(os.environ, CUDA_VISIBLE_DEVICES="0", SystemRoot=r"D:\Windows",
                         ProgramFiles=r"D:\Program Files", PATH="")
        env.start()
        self.addCleanup(env.stop)
        for key in ("RUNATLAS_NVIDIA_SMI", "PROCESSOR_ARCHITEW6432", "ProgramW6432"):
            os.environ.pop(key, None)

    def test_windows_executable_lookup_and_silent_collection(self):
        exe = r"D:\Program Files\NVIDIA Corporation\NVSMI\nvidia-smi.exe"
        with patch.object(platform, "name", return_value="Windows"), \
                patch("os.path.isfile", side_effect=lambda path: path == exe), \
                patch("subprocess.check_output", return_value="0, GPU-abcdef, RTX 5090, 610.0\r\n") as execute:
            self.assertTrue(can_monitor({}))
            self.assertEqual(environment.gpu_info(), {
                "gpu_count": 1, "gpu_type": "RTX 5090", "driver_version": "610.0"})
            argv, = execute.call_args.args
            self.assertEqual(argv, [exe, "--query-gpu=index,uuid,name,driver_version",
                                    "--format=csv,noheader,nounits"])
            self.assertEqual(execute.call_args.kwargs["creationflags"], 0x08000000)
            self.assertFalse(execute.call_args.kwargs.get("shell", False))
            self.assertEqual(execute.call_args.kwargs["timeout"], 2)
            execute.return_value = ("0, GPU-aa, 50, 43, 1024, 4096, 77, 99, 20, 1000\r\n"
                                    "1, GPU-bb, 12, 55, 2048, 8192, N/A, [N/A], [Not Supported], 1740\r\n")
            with patch.dict(os.environ, CUDA_VISIBLE_DEVICES="GPU-b"):
                self.assertEqual(gpu.sample(), {"1": {
                    "utilization_pct": 12, "temperature_c": 55, "memory_used_mib": 2048,
                    "memory_total_mib": 8192, "memory_used_pct": 25, "clock_mhz": 1740}})

    def test_windows_driver_locations_and_override(self):
        candidates = [r"D:\Windows\System32\nvidia-smi.exe",
                      r"C:\Driver Tools\nvidia-smi.exe"]
        with patch.object(platform, "name", return_value="Windows"), \
                patch.dict(os.environ, PATH=r';.;relative;"C:\Driver Tools"'), \
                patch("os.path.isfile", side_effect=lambda path: path in candidates):
            self.assertEqual(nvidia._executable(), candidates[0])
            candidates.pop(0)
            self.assertEqual(nvidia._executable(), candidates[0])
            candidates.append(r"D:\Tools 新版\nvidia-smi.exe")
            os.environ["RUNATLAS_NVIDIA_SMI"] = candidates[-1]
            self.assertEqual(nvidia._executable(), candidates[-1])
            os.environ["RUNATLAS_NVIDIA_SMI"] = "relative.exe"
            self.assertFalse(can_monitor({"gpu_count": 1}))

    def test_windows_memory_uses_64_bit_physical_bytes(self):
        def read(output):
            self.assertEqual(output._obj.dwLength, 64)
            output._obj.ullTotalPhys = 32 * 1024**3
            return 1

        api = SimpleNamespace(kernel32=SimpleNamespace(GlobalMemoryStatusEx=read))
        with patch.object(platform, "name", return_value="Windows"), \
                patch.object(ctypes, "windll", api, create=True):
            self.assertEqual(memory.info(), {"memory_bytes": 32 * 1024**3})
            api.kernel32.GlobalMemoryStatusEx = lambda ptr: 0
            self.assertEqual(memory.info(), {})

    def test_linux_and_wsl_driver_paths(self):
        with patch.object(platform, "name", return_value="Linux"), \
                patch("shutil.which", return_value="/opt/driver/nvidia-smi") as which, \
                patch("subprocess.check_output", return_value="0,GPU-aa,A,512\n") as execute:
            self.assertEqual(environment.gpu_info()["gpu_count"], 1)
            self.assertEqual(execute.call_args.args[0][0], "/opt/driver/nvidia-smi")
            self.assertEqual(execute.call_args.kwargs["creationflags"], 0)
            which.return_value = None
            with patch("os.path.isfile", return_value=True), patch("os.access", return_value=True):
                self.assertEqual(nvidia._executable(), "/usr/lib/wsl/lib/nvidia-smi")

    def test_hidden_cards_and_unknown_platform_skip_lookup(self):
        for mask, host in (("", "Windows"), ("void", "Linux"), ("-1", "Windows"),
                           ("none", "Linux"), ("0", "Darwin"), ("0", "unknown")):
            with self.subTest(mask=mask, host=host), patch.dict(os.environ, CUDA_VISIBLE_DEVICES=mask), \
                    patch.object(platform, "name", return_value=host), patch.object(nvidia, "_executable") as lookup:
                self.assertFalse(can_monitor({"gpu_count": 1}))
                self.assertEqual(environment.gpu_info(), {"gpu_count": 0})
                self.assertEqual(gpu.sample(), {})
                self.assertEqual(environment.query_gpus("name"), [])
                lookup.assert_not_called()

    def test_missing_executable_and_transient_timeout(self):
        with patch.object(platform, "name", return_value="Windows"), \
                patch.object(nvidia, "_windows_smi", return_value=None) as find, \
                patch("subprocess.check_output", side_effect=subprocess.TimeoutExpired("smi", 2)) as call:
            self.assertEqual(environment.gpu_info(), {"gpu_count": 0})
            self.assertFalse(can_monitor({"gpu_count": 8}))
            call.assert_not_called()
            self.assertIn("Executable missing", environment.collect()["gpu_error"])
            find.return_value = "nvidia-smi.exe"
            info = environment.collect()
            self.assertIn("python_version", info)
            self.assertIn("timed out after 2s", info["gpu_error"])
            self.assertTrue(can_monitor({}))

    def test_smi_diagnostics_prefer_driver_text_and_omit_command(self):
        exc = subprocess.CalledProcessError(9, ["/private/driver"], output="fallback",
                                            stderr=b"\x1b[31mNVML failed\nToken=secret-value\x1b[0m")
        self.assertEqual(nvidia.diagnostic(exc), "nvidia-smi: exit code 9 · NVML failed Token [redacted]")
        exc.stderr = None
        self.assertIn("fallback", nvidia.diagnostic(exc))
        self.assertEqual(len(nvidia.diagnostic(ValueError("x" * 900))), 512)
