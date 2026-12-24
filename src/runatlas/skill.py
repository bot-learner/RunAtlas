"""Install the bundled Codex skill from a wheel or a source checkout."""
from importlib.resources import files
from pathlib import Path
from tempfile import TemporaryDirectory


def skill_files():
    root = files("runatlas").joinpath("_skill_data")
    if not root.joinpath("SKILL.md").is_file():
        root = Path(__file__).resolve().parents[2] / "skills" / "runatlas"
    if not root.joinpath("SKILL.md").is_file():
        raise FileNotFoundError("This RunAtlas installation is missing the bundled Codex skill.")

    yield Path("SKILL.md"), root.joinpath("SKILL.md").read_bytes()
    for folder, suffix in (("agents", ".yaml"), ("references", ".md"), ("scripts", ".py")):
        for item in sorted(root.joinpath(folder).iterdir(), key=lambda item: item.name):
            if item.is_file() and item.name.endswith(suffix):
                yield Path(folder) / item.name, item.read_bytes()


def _matches(target, bundled):
    existing = set()
    for item in target.rglob("*"):
        if not item.is_symlink() and (item.is_dir() or
                                      (item.parent.name == "__pycache__" and item.suffix == ".pyc")):
            continue
        existing.add(item.relative_to(target))
    return existing == bundled.keys() and all(
        not (target / relative).is_symlink() and (target / relative).is_file()
        and (target / relative).read_bytes() == contents
        for relative, contents in bundled.items()
    )


def install(args):
    base = Path.home() if args.global_scope else (args.project_dir or Path.cwd()).expanduser().resolve()
    if not base.is_dir():
        raise ValueError(f"Project directory does not exist: {base}")
    target = base / ".agents" / "skills" / "runatlas"
    bundled = dict(skill_files())

    if target.is_symlink() or (target.exists() and not target.is_dir()):
        raise ValueError(f"Expected a regular skill directory: {target}")
    if target.exists():
        if _matches(target, bundled):
            print(f"RunAtlas skill is already installed at {target}")
            return
        if not args.force:
            raise FileExistsError(f"A different skill already exists at {target}. Use --force to replace it.")

    target.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix=".runatlas-skill-", dir=target.parent) as temporary:
        stage = Path(temporary) / "new"
        backup = Path(temporary) / "previous"
        for relative, contents in bundled.items():
            path = stage / relative
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(contents)
        replaced = target.exists()
        if replaced:
            if not args.force:
                raise FileExistsError(f"A skill appeared at {target}. Use --force to replace it.")
            target.rename(backup)
        try:
            stage.rename(target)
        except BaseException:
            if replaced:
                backup.rename(target)
            raise
    print(f"Installed RunAtlas skill at {target}")
