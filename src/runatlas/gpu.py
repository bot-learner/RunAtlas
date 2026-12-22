"""Schedule and deliver samples. Platform-specific probes live in system.gpu."""
from collections import deque
import csv
from http.client import HTTPException
import math
import os
import subprocess
import sys
import threading
import time

from .system.gpu import FIELDS, METRICS, query_gpus, sample


def interval_seconds(value=None):
    try:
        interval = float(os.getenv("RUNATLAS_GPU_INTERVAL", "5") if value is None else value)
    except (TypeError, ValueError):
        return 0
    return min(86400, max(1, interval)) if math.isfinite(interval) and interval > 0 else 0


class GPUMonitor:
    """One sampler per live run. Never uses the training step counter or CUDA."""
    def __init__(self, client, path, interval, *, send=None):
        from .client import Client
        self.client = Client(client.url, client.token, timeout=min(3, client.timeout))
        self.send = send
        self.path = path + "/gpu"
        self.interval = interval
        self.stop = threading.Event()
        self.worker = threading.Thread(target=self._loop, name="runatlas-gpu", daemon=True)
        self.pending = deque(maxlen=120)

    def start(self):
        self.worker.start()
        return self

    def close(self):
        self.stop.set()
        self.worker.join(timeout=5)

    def tick(self):
        devices = sample()
        if devices:
            self.pending.append([int(time.time()), devices])
        if self.pending:
            payload = {"samples": list(self.pending)}
            if self.send:
                self.send("gpu", payload)
            else:
                self.client.request("POST", self.path, payload)
            self.pending.clear()

    def _loop(self):
        warned = False
        while not self.stop.is_set():
            start = time.monotonic()
            try:
                self.tick()
                warned = False
            except FileNotFoundError:
                return
            except (OSError, HTTPException, subprocess.SubprocessError, RuntimeError, ValueError, csv.Error) as exc:
                if not warned:
                    print(f"[RunAtlas] GPU sampling interrupted ({exc}). Retrying.", file=sys.stderr)
                    warned = True
            self.stop.wait(max(.5, self.interval - (time.monotonic() - start)))
