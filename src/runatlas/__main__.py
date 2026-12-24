import argparse
import json
import os
from pathlib import Path

from . import __version__, onboarding, sync
from .client import Client, init
from .console import run_command
from .importer import import_log
from . import service


def main():
    cli = argparse.ArgumentParser(prog="runatlas")
    cli.add_argument("--version", action="version", version="RunAtlas " + __version__)
    commands = cli.add_subparsers(required=True, dest="action")
    onboarding.add_commands(commands)
    server = commands.add_parser("serve", help="Start the local API and dashboard")
    server.add_argument("--host", default="127.0.0.1")
    server.add_argument("-p", "--port", type=int, default=os.getenv("RUNATLAS_PORT", "5093"),
                        help="Local port, 1–65535 (default: RUNATLAS_PORT or 5093)")
    server.add_argument("--data-dir", help="Experiment directory (default: RUNATLAS_DATA_DIR or ./runatlas_data)")
    server.add_argument("--background", "-d", action="store_true", help="Run detached and wait for startup")
    server.add_argument("--block-ip", action="append", metavar="IP_OR_CIDR", help="Block an address or subnet (repeatable)")
    server.add_argument("--trusted-proxy", action="append", metavar="IP_OR_CIDR", help="Trust this proxy for X-Forwarded-For")
    server.add_argument("--rate-limit", type=int, metavar="RPS", help="Sustained requests per second per IP")
    server.add_argument("--max-connections", type=int, help="Maximum simultaneous connections")
    stop = commands.add_parser("stop", help="Stop a managed local dashboard")
    stop.add_argument("-p", "--port", type=int)
    blocklist = commands.add_parser("blocklist", help="Update persistent IP blocks without a restart")
    blocklist.add_argument("mode", choices=["add", "remove", "list"])
    blocklist.add_argument("address", nargs="?", metavar="IP_OR_CIDR")
    blocklist.add_argument("-p", "--port", type=int)
    blocklist.add_argument("--data-dir")
    auto = commands.add_parser("autostart", help="Manage local-only startup for this OS user")
    auto.add_argument("mode", choices=["enable", "disable", "status"])
    auto.add_argument("-p", "--port", type=int)
    auto.add_argument("--data-dir", help="Experiment directory to use on startup")
    skill = commands.add_parser("skill", help="Install the bundled RunAtlas skill for Codex")
    skill_commands = skill.add_subparsers(dest="skill_action", required=True)
    install = skill_commands.add_parser("install", help="Install the skill in the current project")
    scope = install.add_mutually_exclusive_group()
    scope.add_argument("--global", dest="global_scope", action="store_true",
                       help="Install for all projects of the current user")
    scope.add_argument("--project-dir", type=Path, help="Install in an existing project directory")
    install.add_argument("--force", action="store_true", help="Replace a different installed copy")
    replay = commands.add_parser("sync", help="Send cached SDK requests, including offline runs")
    replay.add_argument("--url", help="Dashboard URL used when recording")
    run = commands.add_parser("run", help="Capture a local command's stdout and stderr")
    run.add_argument("--project")
    run.add_argument("--run-id")
    run.add_argument("--name")
    run.add_argument("--resume", action="store_true")
    run.add_argument("command", nargs=argparse.REMAINDER)
    upload = commands.add_parser("upload", help="Attach a file to an existing run")
    upload.add_argument("--project", default=os.getenv("RUNATLAS_PROJECT", "default"))
    upload.add_argument("--run-id", required=True)
    upload.add_argument("--name")
    upload.add_argument("file", type=Path)
    load = commands.add_parser("import", help="Upload one or more metrics.jsonl files")
    load.add_argument("files", nargs="+", type=Path)
    load.add_argument("--project")
    load.add_argument("--name")
    load.add_argument("--run-id")
    load.add_argument("--url")
    load.add_argument("--console-log", help="Import a console log relative to each metrics file")
    load.add_argument("--metadata", type=Path, help="Original training environment and timing JSON")
    load.add_argument("--follow", action="store_true", help="Follow one live JSONL file until Ctrl+C")
    args = cli.parse_args()
    try:
        if args.action in ("login", "demo") and args.port is not None:
            args.url = f"http://127.0.0.1:{service.port_number(args.port)}"
        if args.action == "login":
            onboarding.login(args)
        elif args.action == "logout":
            onboarding.logout()
        elif args.action == "status":
            service.status(args)
        elif args.action == "demo":
            onboarding.demo(args)
        elif args.action == "serve":
            service.start(args)
        elif args.action == "stop":
            service.stop(args)
        elif args.action == "blocklist":
            service.blocklist(args)
        elif args.action == "autostart":
            from .system.autostart import configure
            configure(args)
        elif args.action == "skill":
            from .skill import install
            install(args)
        elif args.action == "sync":
            print(f"Synced {sync(url=args.url)} cached request(s)")
        elif args.action == "run":
            command = args.command
            if command[:1] == ["--"]:
                command = command[1:]
            if not command:
                cli.error("Expected a local command after --")
            with init(args.project, args.name or Path(command[0]).name, run_id=args.run_id,
                      resume=args.resume, console=False, metadata={"program":Path(command[0]).name}) as active:
                code = run_command(active, command)
            raise SystemExit(code)
        elif args.action == "upload":
            print(Client().upload(args.project, args.run_id, args.file, args.name))
        else:
            if len(args.files) > 1 and (args.name or args.run_id or args.follow or args.metadata):
                cli.error("--name, --run-id, --metadata and --follow require a single file")
            meta = json.loads(args.metadata.read_text(encoding="utf-8")) if args.metadata else {}
            if not isinstance(meta, dict):
                cli.error("--metadata needs a JSON object")
            for path in args.files:
                import_log(path, args.project, name=args.name, run_id=args.run_id,
                           follow=args.follow, url=args.url, console_log=args.console_log, run_metadata=meta)
    except KeyboardInterrupt:
        raise SystemExit(130)
    except (RuntimeError, ValueError, OSError) as e:
        cli.exit(1, f"RunAtlas: {e}\n")


if __name__ == "__main__":
    main()
