"""Build a static, subpath-safe RunAtlas demo using only the standard library."""

import argparse
import hashlib
import json
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import re
import shutil
import tempfile
import sys

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(ROOT / "src"))
from runatlas.distribution import dashboard_html, report_template

WEB = ROOT / "src" / "runatlas" / "web"
SITE = ROOT / "dist" / "demo"
DEMO_FILES = ("demo.css", "storage.js", "demo.js", "mock-api.js", "datasets.js", "simulation.js", "downloads.js")
POLICY = ("default-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; "
          "form-action 'none'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'")


def render(out):
    # Only copy assets referenced by the production page. Never publish the repo,
    # a training directory, the Python server, or an old release from dist/.
    page = dashboard_html()
    assets = set(re.findall(r'(?:src|href)="/([\w.-]+)"', page))
    if not {"theme.js", "app.js", "mark.svg"} <= assets:
        raise ValueError("RunAtlas dashboard entry points changed")
    for name in assets:
        source = WEB / name
        if source.is_symlink() or source.suffix not in {".css", ".js", ".svg"}:
            raise ValueError(f"Unexpected asset {source}")
        if source.suffix == ".js":
            # Route storage through the demo namespace, including the early theme script.
            js = re.sub(r"\b(?:local|session)Storage\.", "demoStorage.", source.read_text(encoding="utf-8"))
            (out / name).write_text(js, encoding="utf-8")
        else:
            shutil.copyfile(source, out / name)
    for name in DEMO_FILES:
        if name == "mock-api.js":
            js = (HERE / name).read_text(encoding="utf-8")
            js = js.replace('"__OFFLINE_TEMPLATE__"', json.dumps(report_template()))
            (out / name).write_text(js, encoding="utf-8")
        else:
            shutil.copyfile(HERE / name, out / name)
    page = page.replace('src="/', 'src="./').replace('href="/', 'href="./')
    page = page.replace('<script src="./theme.js">',
                        f'<meta http-equiv="Content-Security-Policy" content="{POLICY}">\n'
                        '  <script src="./storage.js"></script>\n  <script src="./theme.js">')
    # The entry module loads app.js only after the in-browser backend is ready.
    page = page.replace('<script defer src="./app.js"></script>',
                        '<link rel="stylesheet" href="./demo.css">\n'
                        '  <script type="module" src="./demo.js"></script>')
    if './demo.js' not in page or './storage.js' not in page:
        raise ValueError("Check the demo script order against index.html")
    # Refresh the full asset graph together, including module imports and lazy app.js.
    digest = hashlib.sha256(page.encode())
    for asset in sorted(out.iterdir()):
        digest.update(asset.name.encode())
        digest.update(asset.read_bytes())
    revision = "?v=" + digest.hexdigest()[:12]
    page = re.sub(r'(?:src|href)="\./[\w.-]+\.(?:js|css|svg)(?=")', lambda m: m[0] + revision, page)
    for name in DEMO_FILES:
        if name.endswith(".js"):
            path = out / name
            js = re.sub(r'(?m)(?:^import .*? from |new URL\()"\./[\w.-]+\.js(?=")',
                        lambda m: m[0] + revision, path.read_text(encoding="utf-8"))
            path.write_text(js, encoding="utf-8")
    (out / "index.html").write_text(page, encoding="utf-8")


def build():
    SITE.parent.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=SITE.parent) as tmp:
        staging = Path(tmp) / "site"
        staging.mkdir()
        render(staging)
        if SITE.exists():
            if SITE.is_symlink() or not (SITE / "demo.js").is_file():
                raise ValueError(f"Refusing to overwrite unknown directory {SITE}")
            shutil.rmtree(SITE)
        staging.rename(SITE)
    print(f"Built {SITE}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--serve", action="store_true", help="Serve the generated site on localhost")
    parser.add_argument("--port", type=int, default=5094)
    args = parser.parse_args()
    build()
    if args.serve:
        handler = partial(SimpleHTTPRequestHandler, directory=str(SITE))
        with ThreadingHTTPServer(("127.0.0.1", args.port), handler) as server:
            print(f"RunAtlas demo at http://127.0.0.1:{server.server_port}/", flush=True)
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                pass


if __name__ == "__main__":
    main()
