"""Build the dashboard's offline installer from an explicit list of shipped assets.

The slim image and air-gapped machines have no build backend. The installable
package is pure Python. Never walk the working directory or include user files.
"""
import base64
from functools import lru_cache
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

from . import __version__

NAME = f"runatlas-{__version__}"
WHEEL = NAME + "-py3-none-any.whl"
MODULES = ("__init__", "__main__", "accounts", "client", "console", "delivery", "deploy", "distribution",
           "environment", "gpu", "importer", "onboarding", "connection", "resources", "server", "storage",
           "service", "access", "system/autostart", "system/provenance", "media",
           "system/__init__", "system/platform", "system/cpu", "system/memory",
           "system/gpu/__init__", "system/gpu/fallback", "system/gpu/nvidia")


def _license(root):
    # The source tree, Docker/offline wheel and pip installation store it differently.
    if root.parent.name == "src":
        return (root.parents[1] / "LICENSE").read_bytes()
    if (root / "LICENSE").is_file():
        return (root / "LICENSE").read_bytes()
    from importlib.metadata import distribution
    text = distribution("runatlas").read_text("licenses/LICENSE")
    if not text:
        raise FileNotFoundError("Missing RunAtlas license in installed package metadata")
    return text.encode("utf-8")


@lru_cache(maxsize=1)
def wheel():
    from .server import STATIC

    root = Path(__file__).parent
    buf = BytesIO()
    records = []
    info = NAME + ".dist-info/"
    with ZipFile(buf, "w") as archive:
        def add(path, data):
            archive.writestr(ZipInfo(path), data, compress_type=ZIP_DEFLATED)
            digest = base64.urlsafe_b64encode(sha256(data).digest()).rstrip(b"=").decode()
            records.append(f"{path},sha256={digest},{len(data)}\n")

        for name in MODULES:
            add(f"runatlas/{name}.py", (root / f"{name}.py").read_bytes())
        for asset in sorted({a for a, _ in STATIC.values()}):
            add(f"runatlas/web/{asset}", (root / "web" / asset).read_bytes())
        # An installed dashboard can itself serve another copy of this wheel.
        license_text = _license(root)
        add("runatlas/LICENSE", license_text)
        add(info + "licenses/LICENSE", license_text)
        description = (root / "PYPI.md").read_bytes()
        add("runatlas/PYPI.md", description)
        add(info + "METADATA", ("Metadata-Version: 2.4\nName: runatlas\n"
                                "Summary: Local ML experiment tracking with a Python SDK and an interactive dashboard, built entirely on the standard library.\n"
                                f"Version: {__version__}\nRequires-Python: >=3.10\n"
                                "License-Expression: MIT\nLicense-File: LICENSE\n"
                                "Project-URL: Repository, https://github.com/bot-learner/RunAtlas\n"
                                "Description-Content-Type: text/markdown\n\n").encode() + description)
        add(info + "WHEEL", b"Wheel-Version: 1.0\nRoot-Is-Purelib: true\nTag: py3-none-any\n")
        add(info + "entry_points.txt", b"[console_scripts]\nrunatlas = runatlas.__main__:main\n")
        archive.writestr(ZipInfo(info + "RECORD"), "".join(records) + info + "RECORD,,\n")
    return buf.getvalue()
