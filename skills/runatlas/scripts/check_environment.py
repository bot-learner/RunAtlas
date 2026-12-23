#!/usr/bin/env python3
import platform
from _common import main, parser, runatlas


def check(client):
    parser("只读核对 Python、RunAtlas SDK 和服务端版本。").parse_args()
    info = client.request("GET", "/api/client")
    sdk, server = runatlas.__version__, info["version"]
    return {"python": platform.python_version(), "sdk": sdk, "server": server,
            "issues": [] if sdk == server else ["版本不同，请核对本次所需功能。"]}


if __name__ == "__main__":
    main(check)
