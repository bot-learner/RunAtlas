"""Physical memory in bytes. No third-party system libraries required."""
import os

from . import platform


def _windows_bytes():
    import ctypes

    # MEMORYSTATUSEX uses two DWORDs followed by seven DWORDLONGs, also on Win64.
    class MemoryStatus(ctypes.Structure):
        _fields_ = [("dwLength", ctypes.c_uint32), ("dwMemoryLoad", ctypes.c_uint32),
                    ("ullTotalPhys", ctypes.c_uint64), ("remaining", ctypes.c_uint64 * 6)]

    status = MemoryStatus()
    status.dwLength = ctypes.sizeof(status)
    if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
        return status.ullTotalPhys


def info():
    try:
        if platform.name() == "Windows":
            size = _windows_bytes()
        else:
            size = os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES")
    except (AttributeError, ImportError, OSError, ValueError):
        return {}
    return {"memory_bytes": size} if size and 0 < size < 2**53 else {}
