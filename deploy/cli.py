"""Dispatch the Coffee Lab setup command to an explicit deployment target."""

from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path

from deploy import remote, wizard
from deploy.docker import provision as container
from deploy.pi import provision as pi


def parser() -> argparse.ArgumentParser:
    cli = argparse.ArgumentParser(description="Coffee Lab deployment studio")
    cli.add_argument("--target", choices=("pi", "docker", "ssh"), help="deployment target")
    cli.add_argument("--config", type=Path, help="Pi's private setup.toml")
    cli.add_argument("--state-dir", help="private Docker state directory")
    cli.add_argument("--port", type=int, default=container.DEFAULT_PORT, help="loopback web port")
    cli.add_argument("--host", help="existing trusted SSH host, e.g. user@server")
    cli.add_argument("--checkout", help="absolute repository path on the remote host")

    modes = cli.add_mutually_exclusive_group()
    modes.add_argument("--check", action="store_const", const="check", dest="action")
    modes.add_argument("--start", action="store_const", const="start", dest="action")
    modes.add_argument("--stop", action="store_const", const="stop", dest="action")
    cli.set_defaults(action="install")

    return cli


def ask(label: str, default: str | None = None) -> str:
    suffix = f" [{default}]" if default is not None else ""
    answer = input(f"{label}{suffix}: ").strip()
    return answer or (default or "")


def interactive(cli: argparse.ArgumentParser) -> argparse.Namespace | None:
    target = wizard.pick("Choose a deployment target", wizard.TARGETS)
    if target == "exit":
        return None

    action = wizard.pick(
        "Choose an operation", wizard.ACTIONS if target == "pi" else wizard.CONTAINER_ACTIONS
    )
    if action == "exit":
        return None

    arguments = ["--target", target]
    if action != "install":
        arguments.append(f"--{action}")

    print("\nCOFFEE LAB  /  CONFIGURATION\n")
    if target == "pi":
        arguments.extend(("--config", ask("Private setup file", str(pi.DEFAULT_SETTINGS))))
    else:
        if target == "ssh":
            arguments.extend(("--host", ask("Trusted SSH host")))
            arguments.extend(("--checkout", ask("Remote repository path")))
            state = ask("Remote private state directory (Enter for default)")
        else:
            state = ask("Private state directory", str(container.DEFAULT_STATE))

        if state:
            arguments.extend(("--state-dir", state))
        arguments.extend(("--port", ask("Private web port", str(container.DEFAULT_PORT))))

    parsed = cli.parse_args(arguments)
    if action != "check":
        print("\nReview before continuing")
        print(f"  Target: {target}\n  Operation: {action}")
        print("  No cloud resources will be created. Existing databases are preserved.")
        if ask("Continue? (y/N)", "n").lower() != "y":
            print("Cancelled. No changes made.")
            return None

    return parsed


def dispatch(args: argparse.Namespace) -> None:
    # Existing command-line Pi invocations remain valid. New targets are explicit.
    target = args.target or "pi"

    if target == "pi":
        if args.action == "stop" or args.host or args.checkout or args.state_dir:
            raise ValueError("Pi setup accepts --config and --check or --start only")
        pi.setup(
            pi.Settings.load(args.config or pi.DEFAULT_SETTINGS),
            check_only=args.action == "check",
            start=args.action == "start",
        )
        return

    if args.config:
        raise ValueError("--config is used only by the native Raspberry Pi target")

    if target == "docker":
        if args.host or args.checkout:
            raise ValueError("Choose the SSH target for a remote host")
        container.deploy(
            container.ContainerSettings(
                Path(args.state_dir) if args.state_dir else container.DEFAULT_STATE, args.port
            ),
            action=args.action,
        )
        return

    if not args.host or not args.checkout:
        raise ValueError("SSH deployment requires --host and --checkout")
    if not 1024 <= args.port <= 65535 or args.port == container.RELAY_PORT:
        raise ValueError("Choose an unprivileged port other than 4105")

    remote.deploy(args.host, args.checkout, args.state_dir, args.port, args.action)


def main() -> None:
    cli = parser()
    try:
        if not sys.argv[1:] and sys.stdin.isatty() and sys.stdout.isatty():
            args = interactive(cli)
            if args is None:
                return
        elif not sys.argv[1:]:
            cli.print_help()
            return
        else:
            args = cli.parse_args()

        dispatch(args)
    except (KeyboardInterrupt, EOFError):
        cli.exit(130, "\nCancelled. Active installation data was not removed.\n")
    except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError) as error:
        cli.exit(1, f"Setup stopped: {error}\n")
