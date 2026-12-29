"""Dispatch the Coffee Lab setup command to an explicit deployment target."""

from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path

from deploy import dependencies, remote, wizard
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

    cli.add_argument(
        "--with-tailscale", action="store_true", help="include Tailscale in dependency setup"
    )

    modes = cli.add_mutually_exclusive_group()
    modes.add_argument(
        "--dependencies",
        action="store_const",
        const="dependencies",
        dest="action",
        help="install missing host packages",
    )
    modes.add_argument("--check", action="store_const", const="check", dest="action")
    modes.add_argument("--start", action="store_const", const="start", dest="action")
    modes.add_argument("--stop", action="store_const", const="stop", dest="action")
    cli.set_defaults(action="install")

    return cli


def configuration_fields(target: str, action: str = "install") -> tuple[wizard.Field, ...]:
    if action == "dependencies":
        networking = wizard.Field(
            "with_tailscale",
            "Install Tailscale",
            "no",
            "Left/right or Space to change",
            choices=("no", "yes"),
        )
        if target == "ssh":
            return (
                wizard.Field("host", "Trusted SSH host", hint="SSH alias or user@hostname"),
                wizard.Field(
                    "checkout",
                    "Remote repository path",
                    hint="Absolute path to an existing checkout",
                ),
                networking,
            )
        return (networking,)

    port = wizard.Field(
        "port", "Private web port", str(container.DEFAULT_PORT), "Loopback port, 1024–65535"
    )
    if target == "pi":
        return (
            wizard.Field(
                "config", "Private setup file", str(pi.DEFAULT_SETTINGS), "Root-owned setup.toml"
            ),
        )
    if target == "docker":
        return (
            wizard.Field(
                "state_dir",
                "Private state directory",
                str(container.DEFAULT_STATE),
                "Outside the repository",
            ),
            port,
        )

    return (
        wizard.Field("host", "Trusted SSH host", hint="SSH alias or user@hostname"),
        wizard.Field(
            "checkout", "Remote repository path", hint="Absolute path to an existing checkout"
        ),
        wizard.Field(
            "state_dir",
            "Remote private state directory",
            hint="Blank uses remote default",
            required=False,
        ),
        port,
    )


def validate_selection(selection: wizard.Selection) -> None:
    """Validate entered values before showing the confirmation screen."""
    values = selection.values
    if selection.action == "dependencies":
        if values.get("with_tailscale") not in ("no", "yes"):
            raise ValueError("Select whether to install Tailscale")
        if selection.target == "ssh":
            remote.validate(values["host"], values["checkout"], None)
        return
    if selection.target == "pi":
        if not values["config"]:
            raise ValueError("Private setup file is required")
        return

    try:
        port = int(values["port"])
    except ValueError as error:
        raise ValueError("Web port must be a number") from error
    if not 1024 <= port <= 65535 or port == container.RELAY_PORT:
        raise ValueError("Choose an unprivileged port other than 4105")

    if selection.target == "docker":
        container.ContainerSettings(Path(values["state_dir"]), port)
    else:
        remote.validate(values["host"], values["checkout"], values["state_dir"] or None)


def selection_arguments(selection: wizard.Selection) -> list[str]:
    arguments = ["--target", selection.target]
    if selection.action != "install":
        arguments.append(f"--{selection.action}")
    for key, value in selection.values.items():
        if key == "with_tailscale":
            if value == "yes":
                arguments.append("--with-tailscale")
        elif value:
            arguments.append(f"--{key.replace('_', '-')}={value}")
    return arguments


def interactive(cli: argparse.ArgumentParser) -> None:
    entry = Path(__file__).resolve().parents[1] / "setup.py"

    def command_for(selection: wizard.Selection) -> list[str]:
        arguments = selection_arguments(selection)
        cli.parse_args(arguments)
        return [sys.executable, "-u", str(entry), *arguments]

    wizard.run(configuration_fields, validate_selection, command_for)


def dispatch(args: argparse.Namespace) -> None:
    # Existing command-line Pi invocations remain valid. New targets are explicit.
    target = args.target or "pi"

    if args.with_tailscale and args.action != "dependencies":
        raise ValueError("--with-tailscale requires --dependencies")
    if args.action == "dependencies":
        if args.config or args.state_dir:
            raise ValueError("Host dependency setup does not use deployment configuration")
        if target == "ssh":
            if not args.host or not args.checkout:
                raise ValueError("SSH setup requires --host and --checkout")
            remote.deploy(
                args.host,
                args.checkout,
                None,
                args.port,
                args.action,
                with_tailscale=args.with_tailscale,
            )
        else:
            if args.host or args.checkout:
                raise ValueError("Choose the SSH target for a remote host")
            dependencies.install(target, args.with_tailscale)
        return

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
            interactive(cli)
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
