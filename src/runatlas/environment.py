"""Compatibility imports for existing training and dashboard integrations."""
from .system import collect
from .system.gpu import gpu_info, query_gpus

__all__ = ["collect", "gpu_info", "query_gpus"]
