"""Build redistributable files from a checkout without copying user experiments or .env."""
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

from .distribution import MODULES, NAME, WHEEL, wheel
from .server import STATIC


def build():
    root = Path(__file__).resolve().parents[2]
    if not (root / "src/runatlas/build_bundle.py").is_file():
        raise RuntimeError("Build the deployment ZIP from the RunAtlas source tree.")
    dist = root / "dist"
    dist.mkdir(exist_ok=True)
    (dist / WHEEL).write_bytes(wheel())
    bundle = dist / f"{NAME}-deploy.zip"
    extras = ["Dockerfile", ".dockerignore", "compose.yaml", "docker/compose_start.py", "run.sh",
              "__init__.py", "src/runatlas/build_bundle.py", "src/runatlas/PYPI.md",
              "examples/multi_metric.py", ".env.example", "pyproject.toml", "README.md", "README.zh-CN.md", "CHANGELOG.md", "LICENSE"]
    skill = Path("skills/runatlas")
    extras.extend((skill / name).as_posix() for name in (
        "SKILL.md", "agents/openai.yaml", "references/usage.md", "references/python-api.md",
        "references/distributed-training.md", "references/experiment-management.md",
        "references/metric-design.md", "references/training-verification.md", "references/troubleshooting.md",
        "scripts/_common.py", "scripts/audit_project.py", "scripts/check_environment.py",
        "scripts/compare_configs.py", "scripts/verify_run.py",
        "assets/vision-demo.gif", "assets/runatlas.svg", "assets/demo-button.svg", "assets/demo-button.zh-CN.svg",
    ))
    # Both READMEs link to the local interactive demo. Ship its sources, never dist/demo or user data.
    extras.extend("demo/" + name for name in (
        "README.md", "README.zh-CN.md", "build.py", "datasets.js", "demo.css", "demo.js", "downloads.js", "mock-api.js",
        "simulation.js", "storage.js", "demo.test.mjs", "package.json",
    ))
    # Keep screenshots with the portable skill, outside the SDK wheel.
    extras.extend(p.relative_to(root).as_posix() for p in (root / skill / "assets").glob("*.png")
                  if p.is_file() and not p.is_symlink())
    sources = {f"src/runatlas/{name}.py" for name in MODULES}
    assets = {f"src/runatlas/web/{name}" for name, _ in STATIC.values()} | {"src/runatlas/web/report.html"}
    with ZipFile(bundle, "w", compression=ZIP_DEFLATED) as archive:
        for rel in sorted(assets.union(extras, sources)):
            archive.write(root / rel, "runatlas/" + rel)
        archive.write(dist / WHEEL, "runatlas/dist/" + WHEEL)
    print(bundle, dist / WHEEL, sep="\n")


if __name__ == "__main__":
    build()
