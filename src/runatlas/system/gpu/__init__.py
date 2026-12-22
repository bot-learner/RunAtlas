"""Select a local sampler independently of which machine hosts the dashboard."""
from .. import platform
from . import fallback, nvidia

# Keep the ingestion schema available even on non-NVIDIA dashboard hosts.
FIELDS = nvidia.FIELDS
METRICS = set(FIELDS) | {"memory_used_pct"}


def _backend():
    return nvidia if platform.name() in ("Linux", "Windows") else fallback


def can_monitor(metadata):
    # A resumed run may have been recorded on a different host.
    return metadata.get("gpu_count") != 0 and _backend().available()


def query_gpus(fields):
    return _backend().query_gpus(fields)


def gpu_info(*, diagnose=False):
    devices = query_gpus("name,driver_version")
    if not devices:
        if diagnose and _backend() is nvidia and nvidia._mask() and not nvidia.available():
            return {"gpu_count": 0, "gpu_error": "nvidia-smi: Executable missing or not executable on training host"}
        return {"gpu_count": 0}
    return {"gpu_count": len(devices), "gpu_type": ", ".join(dict.fromkeys(d[2] for d in devices)),
            "driver_version": devices[0][3]}


def sample():
    return _backend().sample()
