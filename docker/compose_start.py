"""Initialize a new Docker-created data mount, then drop privileges before serving."""
import os
from pathlib import Path
import sys


def main():
    if os.getuid() == 0:
        data = Path("/data")
        stat = data.stat()
        uid, gid = stat.st_uid, stat.st_gid
        if uid == 0:
            if any(data.iterdir()):
                sys.exit("Existing root-owned RunAtlas data. Set RUNATLAS_UID and RUNATLAS_GID to a writable non-root user.")
            # A new Compose bind mount starts out root-owned. Match the owner's
            # checkout, without ever recursively changing any existing files.
            owner = Path("/app/compose.yaml").stat()
            uid, gid = owner.st_uid or 1000, owner.st_gid or 1000
            os.chown(data, uid, gid)
        os.setgroups([])
        os.setgid(gid or 1000)
        os.setuid(uid)
    # The supplied Compose file binds the host end to 127.0.0.1 only.
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
    from runatlas.server import serve
    serve("0.0.0.0", 5093, os.environ["RUNATLAS_DATA_DIR"], local_container=True)


if __name__ == "__main__":
    main()
