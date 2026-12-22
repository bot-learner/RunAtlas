"""Step-indexed media share the normal durable file transport."""
import io
import os
from pathlib import Path
from tempfile import TemporaryDirectory

from .resources import file_name


def step_number(run, step):
    if step is None:
        return max(0, run.last_step)
    if type(step) is not int or not 0 <= step < 2**53:
        raise ValueError("Invalid step")
    return step


def extension(kind, header):
    if kind == "image":
        for magic, ext in ((b"\x89PNG\r\n\x1a\n", "png"), (b"\xff\xd8\xff", "jpg"),
                           (b"GIF87a", "gif"), (b"GIF89a", "gif")):
            if header.startswith(magic):
                return ext
        if header[:4] == b"RIFF" and header[8:12] == b"WEBP":
            return "webp"
        raise ValueError("Expected a PNG, JPEG, GIF or WebP image")
    if header[4:8] == b"ftyp" and header[8:12] not in (b"avif", b"heic"):
        return "mp4"
    if header.startswith(b"\x1aE\xdf\xa3"):
        return "webm"
    raise ValueError("Expected MP4 or WebM video")


def upload(run, kind, key, value, step):
    prefix = file_name(f"media/{kind}/{file_name(key)}/{step_number(run, step)}")
    if isinstance(value, (str, os.PathLike)):
        path = Path(value).expanduser()
        if not path.is_file():
            raise ValueError("Expected a media file")
        with path.open("rb") as stream:
            ext = extension(kind, stream.read(16))
        return run.save(path, f"{prefix}.{ext}")
    if kind == "image" and hasattr(value, "save"):
        buf = io.BytesIO()
        value.save(buf, format="PNG")
        value = buf.getvalue()
    if not isinstance(value, (bytes, bytearray, memoryview)):
        raise TypeError("Use a file path, encoded bytes or an image with save(..., format='PNG')")
    ext = extension(kind, bytes(value[:16]))
    with TemporaryDirectory() as folder:
        path = Path(folder) / ("frame." + ext)
        path.write_bytes(value)
        return run.save(path, f"{prefix}.{ext}")
