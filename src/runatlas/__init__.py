"""RunAtlas experiment tracking. Call init once before using the module shortcuts."""
__version__ = "0.9.0b1"

from .client import Client, Run, current_run, init
from .delivery import outbox

__all__ = ["Client", "Run", "init", "current_run", "run", "log", "log_batch",
           "log_console", "log_image", "log_video", "log_checkpoint", "save", "finish", "sync"]


def __getattr__(name):
    if name == "run":
        return current_run()
    raise AttributeError(name)


def _active_run():
    active = current_run()
    if active is None:
        raise RuntimeError("Call runatlas.init(project=...) before logging")
    return active


def log(metrics, step=None, *, epoch=None):
    """Log scalar metrics to the latest open SDK run in this process."""
    return _active_run().log(metrics, step, epoch=epoch)


def log_image(key, image, step=None):
    return _active_run().log_image(key, image, step)


def log_video(key, video, step=None):
    return _active_run().log_video(key, video, step)


def log_checkpoint(path, step=None):
    return _active_run().log_checkpoint(path, step)


def log_batch(rows):
    return _active_run().log_batch(rows)


def log_console(message, stream="stdout"):
    return _active_run().log_console(message, stream)


def save(path, name=None):
    return _active_run().save(path, name)


def finish(status="finished"):
    active = current_run()
    if active is not None:
        active.finish(status)


def sync(*, url=None, token=None, timeout=10):
    """Replay cached requests for a destination. With an active run, default to its server."""
    active = current_run()
    client = active.client if active and url is None and token is None else Client(url, token, timeout)
    return outbox(client).sync()
