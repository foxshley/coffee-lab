"""Prepare host packages without creating a Coffee Lab deployment."""

from __future__ import annotations

import os
import platform
import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import urlopen

from deploy.pi import provision as pi
from deploy.pi.install import assert_root_controlled

ROOT = Path(__file__).resolve().parents[1]
APT_SOURCES = Path("/etc/apt/sources.list.d")
APT_KEYS = Path("/etc/apt/keyrings")
PI_PACKAGES = (
    "ca-certificates",
    "curl",
    "git",
    "libssl3t64",
    "libncurses6",
    "libstdc++6",
    "libsctp1",
    "postgresql-17",
    "postgresql-client-17",
)
DOCKER_PACKAGES = (
    "docker-ce",
    "docker-ce-cli",
    "containerd.io",
    "docker-buildx-plugin",
    "docker-compose-plugin",
)


@dataclass(frozen=True)
class Repository:
    name: str
    url: str
    key_url: str
    key_extension: str
    suite: str
    component: str

    @property
    def key_path(self) -> Path:
        return APT_KEYS / f"coffee-lab-{self.name}.{self.key_extension}"

    @property
    def source_path(self) -> Path:
        return APT_SOURCES / f"coffee-lab-{self.name}.sources"

    def source(self) -> bytes:
        return (
            f"Types: deb\nURIs: {self.url}\nSuites: {self.suite}\n"
            f"Components: {self.component}\nSigned-By: {self.key_path}\n"
        ).encode()


def linux_distribution(target: str) -> tuple[str, str]:
    """Restrict automatic apt setup to maintained, known package layouts."""
    release = platform.freedesktop_os_release()
    distribution = release.get("ID", "")
    suite = release.get("VERSION_CODENAME", "")
    supported = (distribution, suite) in (("debian", "trixie"), ("ubuntu", "noble"))
    if not supported or (target == "pi" and (distribution, suite) != ("debian", "trixie")):
        raise ValueError("Automatic dependencies support Debian 13 and Ubuntu 24.04 (Docker only)")

    architecture = platform.machine()
    if architecture not in ("aarch64", "x86_64") or (target == "pi" and architecture != "aarch64"):
        raise ValueError("Unsupported host architecture for automatic dependencies")

    return distribution, suite


def installed(package: str) -> bool:
    result = subprocess.run(
        ["dpkg-query", "-W", "-f=${db:Status-Status}", package],
        capture_output=True,
        text=True,
        check=False,
    )
    return result.returncode == 0 and result.stdout.strip() == "installed"


def apt(*arguments: str) -> None:
    environment = {**os.environ, "DEBIAN_FRONTEND": "noninteractive"}
    subprocess.run(["apt-get", *arguments], env=environment, check=True, stdin=subprocess.DEVNULL)


def apt_install(packages: tuple[str, ...]) -> None:
    missing = tuple(package for package in packages if not installed(package))
    if missing:
        apt("install", "-y", "--no-install-recommends", "--no-remove", "--no-upgrade", *missing)


def repository_key(repository: Repository) -> bytes:
    """Fetch the vendor's public signing key over HTTPS, not an installation script."""
    with urlopen(repository.key_url, timeout=20) as response:
        location = urlsplit(response.geturl())
        if location.scheme != "https" or location.netloc != urlsplit(repository.key_url).netloc:
            raise ValueError("Package key redirected to an unexpected host")
        key = response.read(65537)
    if not key or len(key) > 65536:
        raise ValueError("Invalid vendor signing key size")
    return key


def write_new_file(path: Path, body: bytes) -> None:
    """Keep existing repository settings intact, including a rotated signing key."""
    assert_root_controlled(path)
    if path.exists():
        if not path.is_file() or path.read_bytes() != body:
            raise ValueError(f"Existing {path.name} differs. Review the package repository first")
        return

    path.parent.mkdir(mode=0o755, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as output:
        temporary = Path(output.name)
        try:
            os.fchmod(output.fileno(), 0o644)
            output.write(body)
            output.flush()
            os.fsync(output.fileno())
            # Publish the complete file without replacing any existing path.
            os.link(temporary, path)
        finally:
            temporary.unlink(missing_ok=True)


def check_repository(repository: Repository) -> None:
    """Reject conflicting repository configuration before installing packages."""
    # Do not add duplicate sources with conflicting Signed-By settings.
    sources = [
        Path("/etc/apt/sources.list"),
        *APT_SOURCES.glob("*.list"),
        *APT_SOURCES.glob("*.sources"),
    ]
    for path in sources:
        if path != repository.source_path and path.is_file():
            if repository.url in path.read_text(errors="replace"):
                raise ValueError(
                    f"{repository.name} already has an apt source. Use the existing repository"
                )

    for path in (repository.key_path, repository.source_path):
        assert_root_controlled(path)
    if (
        repository.source_path.exists()
        and repository.source_path.read_bytes() != repository.source()
    ):
        raise ValueError(f"Existing {repository.name} source differs. Review it before installing")


def add_repository(repository: Repository) -> None:
    write_new_file(repository.key_path, repository_key(repository))
    write_new_file(repository.source_path, repository.source())


def compose_available() -> bool:
    result = subprocess.run(["docker", "compose", "version"], capture_output=True, check=False)
    return result.returncode == 0


def install_linux(target: str, with_tailscale: bool) -> None:
    distribution, suite = linux_distribution(target)
    packages = (
        tuple(package for package in PI_PACKAGES if not installed(package))
        if target == "pi"
        else ()
    )
    needs_docker = target == "docker" and shutil.which("docker") is None
    needs_tailscale = with_tailscale and shutil.which("tailscale") is None
    if target == "docker" and not needs_docker and not compose_available():
        raise ValueError(
            "Docker exists but Compose is missing. Repair the existing Docker installation"
        )

    if not (packages or needs_docker or needs_tailscale):
        print("Requested host packages are already installed. No changes made.")
        return

    if target == "pi" and not pi.power_ok():
        raise ValueError("Unhealthy Pi power or safety latch. Package installation stopped")

    if needs_docker and any(
        installed(p) for p in ("docker.io", "podman-docker", "containerd", "runc", "docker-ce")
    ):
        raise ValueError("Existing container runtime detected. Review it before installing Docker")

    if os.geteuid() != 0:
        # Elevate only the explicitly requested package operation, never app deployment.
        command = [
            "sudo",
            "-n",
            sys.executable,
            str(ROOT / "setup.py"),
            "--target",
            target,
            "--dependencies",
        ]
        if with_tailscale:
            command.append("--with-tailscale")
        if subprocess.run(["sudo", "-n", "true"], check=False).returncode:
            raise ValueError(
                "Administrator access required. Run dependency setup on the host with sudo"
            )
        subprocess.run(command, check=True, stdin=subprocess.DEVNULL)
        return

    repositories = []
    if needs_docker:
        url = f"https://download.docker.com/linux/{distribution}"
        repositories.append(Repository("docker", url, f"{url}/gpg", "asc", suite, "stable"))
    if needs_tailscale:
        url = f"https://pkgs.tailscale.com/stable/{distribution}"
        repositories.append(
            Repository("tailscale", url, f"{url}/{suite}.noarmor.gpg", "gpg", suite, "main")
        )

    for repository in repositories:
        check_repository(repository)

    apt("update")
    apt_install(tuple(dict.fromkeys(("ca-certificates", *packages))))
    for repository in repositories:
        add_repository(repository)
    if repositories:
        apt("update")
    if needs_docker:
        apt_install(DOCKER_PACKAGES)
        print(
            "Docker installed. Configure authorized Docker access for the deployment user separately."
        )
    if needs_tailscale:
        apt_install(("tailscale", "iproute2"))
        print("Tailscale installed. Sign in separately using sudo tailscale up.")

    print("Host package setup complete. Run Check prerequisites before deployment.")


def install_macos(with_tailscale: bool) -> None:
    casks = []
    if not shutil.which("docker") and not Path("/Applications/Docker.app").exists():
        casks.append("docker-desktop")
    if (
        with_tailscale
        and not shutil.which("tailscale")
        and not Path("/Applications/Tailscale.app").exists()
    ):
        casks.append("tailscale-app")

    if not casks:
        if shutil.which("docker") and not compose_available():
            raise ValueError(
                "Docker exists but Compose is missing. Repair the existing Docker installation"
            )
        print("Requested applications are already installed. No changes made.")
        return
    if not shutil.which("brew") or os.geteuid() == 0:
        raise ValueError("Install Homebrew and run macOS package setup as a regular user")

    # Homebrew's package installer may need administrator approval. Fail promptly
    # inside a non-interactive wizard rather than waiting for a hidden prompt.
    if "tailscale-app" in casks and subprocess.run(["sudo", "-n", "true"], check=False).returncode:
        raise ValueError(
            "Tailscale needs administrator approval. Run sudo -v before reopening setup"
        )
    subprocess.run(["brew", "install", "--cask", *casks], check=True, stdin=subprocess.DEVNULL)

    print("Applications installed. Complete their onboarding and run Check prerequisites.")


def install(target: str, with_tailscale: bool) -> None:
    """Install missing packages only on the selected host."""
    system = platform.system()
    if system == "Linux":
        install_linux(target, with_tailscale)
    elif system == "Darwin" and target == "docker":
        install_macos(with_tailscale)
    else:
        raise ValueError("Automatic dependency installation is not supported on this host")
