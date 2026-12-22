"""Forward line-oriented stdout and stderr in batches, keeping the local terminal."""
import os
import queue
import re
import subprocess
import sys
import threading
import time
import traceback

ANSI = re.compile(r"\x1b\[[0-?]*[ -/]*[@-~]")
CHUNK = 8192


class Forwarder:
    def __init__(self, run):
        self.run = run
        self.items = queue.Queue(maxsize=4096)
        self.dropped = 0
        self.worker = threading.Thread(target=self._send, daemon=True)
        self.worker.start()

    def put(self, name, text):
        try:
            self.items.put_nowait({"timestamp": time.time(), "stream": name,
                                   "message": ANSI.sub("", text).encode("utf8", "replace").decode()})
        except queue.Full:
            self.dropped += 1

    def _send(self):
        while True:
            item = self.items.get()
            if item is None:
                return
            batch = [item]
            deadline = time.monotonic() + .2
            size = len(item["message"])
            done = False
            while len(batch) < 200 and size < 200000:
                try:
                    item = self.items.get(timeout=max(0, deadline-time.monotonic()))
                except queue.Empty:
                    break
                if item is None:
                    done = True
                    break
                size += len(item["message"])
                batch.append(item)
            try:
                self.run._send("logs", {"rows": batch})
            except RuntimeError:
                self.dropped += len(batch)
            if done:
                return

    def close(self):
        self.items.put(None)
        self.worker.join()
        if self.dropped:
            print(f"RunAtlas: {self.dropped} console lines could not be delivered.", file=sys.stderr)


class Tee:
    def __init__(self, original, name, sender):
        self.original, self.name, self.sender = original, name, sender
        self.buffered = ""
        self.lock = threading.RLock()
        self.pid = os.getpid()

    def __getattr__(self, attr):
        return getattr(self.original, attr)

    def write(self, text):
        if self.pid != os.getpid():
            return self.original.write(text)
        with self.lock:
            result = self.original.write(text)
            lines = (self.buffered + text).replace("\r\n", "\n").replace("\r", "\n").split("\n")
            self.buffered = lines.pop()
            for line in lines:
                for i in range(0, max(1, len(line)), CHUNK):
                    self.sender.put(self.name, line[i:i + CHUNK])
            while len(self.buffered) >= CHUNK:
                self.sender.put(self.name, self.buffered[:CHUNK])
                self.buffered = self.buffered[CHUNK:]
            return result

    def flush(self):
        with self.lock:
            self.original.flush()
            if self.buffered:
                self.sender.put(self.name, self.buffered)
                self.buffered = ""

    def writelines(self, lines):
        for line in lines:
            self.write(line)


class Capture:
    def __init__(self, run):
        if any(isinstance(s, Tee) for s in (sys.stdout, sys.stderr)):
            raise RuntimeError("Another RunAtlas run is capturing this process")
        self.sender = Forwarder(run)
        self.tees = {}
        for name in ("stdout", "stderr"):
            stream = getattr(sys, name)
            if stream is not None:
                self.tees[name] = Tee(stream, name, self.sender)
                setattr(sys, name, self.tees[name])

    def close(self):
        for name, tee in self.tees.items():
            if getattr(sys, name) is tee:
                setattr(sys, name, tee.original)
        try:
            for tee in self.tees.values():
                tee.flush()
        finally:
            self.sender.close()

    def exception(self, exc_type, exc, tb):
        for line in "".join(traceback.format_exception(exc_type, exc, tb)).splitlines():
            for i in range(0, max(1, len(line)), CHUNK):
                self.sender.put("stderr", line[i:i+CHUNK])


def run_command(run, command):
    """Execute only the local CLI user's command. The server has no execution endpoint."""
    env = dict(os.environ, PYTHONUNBUFFERED="1", RUNATLAS_RUN_ID=run.id, RUNATLAS_PROJECT=run.project)
    print(f"RunAtlas · {run.project}/{run.id}", flush=True)
    with subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env,
                          text=True, encoding="utf-8", errors="replace") as child:
        sender = Forwarder(run)

        def read(name):
            target = Tee(getattr(sys, name), name, sender)
            for line in getattr(child, name):
                target.write(line)
                target.original.flush()
            target.flush()

        threads = [threading.Thread(target=read, args=(name,)) for name in ("stdout", "stderr")]
        for thread in threads:
            thread.start()
        try:
            code = child.wait()
        except KeyboardInterrupt:
            if child.poll() is None:
                child.terminate()
                try:
                    child.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    child.kill()
            raise
        finally:
            for thread in threads:
                thread.join()
            sender.close()
    if code:
        run.finish("failed")
    return code if code >= 0 else 128 - code
