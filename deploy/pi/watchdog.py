#!/usr/bin/env python3
"""Linux/systemd adapter for the pure Coffee Lab safety policy."""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import tempfile
from dataclasses import asdict
from datetime import datetime, timezone
from pathlib import Path

from policy import Counter, Observation, evaluate

STATE = Path("/run/coffee-lab-safety")
LATCH = Path("/var/lib/coffee-lab-safety")
SERVICES = ("coffee-lab-tunnel.service", "coffee-lab.service")

# Current undervoltage/throttling (bits 0 and 2) and their boot history (16 and 18).
STARTUP_POWER_FAULTS = 0x50005
STORAGE_PATTERN = re.compile(
    r"EXT4-fs error.*mmcblk|(?:I/O error|Buffer I/O error).*mmcblk|"
    r"mmcblk.*(?:I/O error|error -[0-9]+|timed out)",
    re.IGNORECASE,
)


def command(*args: str, timeout: int = 5) -> tuple[int, str]:
    try:
        result = subprocess.run(args, capture_output=True, text=True, timeout=timeout)
        return result.returncode, result.stdout
    except (OSError, subprocess.TimeoutExpired):
        return 1, ""


def observe() -> Observation:
    """Collect one host sample. Missing telemetry remains unknown."""
    voltage_rc, voltage = command("vcgencmd", "get_throttled")
    temp_rc, temperature = command("vcgencmd", "measure_temp")
    fs_rc, options = command("findmnt", "-n", "-o", "OPTIONS", "/")
    log_rc, kernel = command("journalctl", "-k", "-b", "--no-pager", "-n", "250")

    voltage_match = re.fullmatch(r"throttled=(0x[0-9a-fA-F]+)", voltage.strip())
    temp_match = re.fullmatch(r"temp=([0-9.]+)'C", temperature.strip())

    return Observation(
        flags=int(voltage_match.group(1), 16) if voltage_rc == 0 and voltage_match else None,
        temperature_c=float(temp_match.group(1)) if temp_rc == 0 and temp_match else None,
        filesystem_read_only="ro" in options.strip().split(",") if fs_rc == 0 else None,
        storage_error=bool(STORAGE_PATTERN.search(kernel)) if log_rc == 0 else None,
        database_ready=command("pg_isready", "-q", "-h", "127.0.0.1", "-p", "5432")[0] == 0,
    )


def load_counters(directory: Path) -> Counter:
    """Recover consecutive-fault counters, or start with an empty sample history."""
    try:
        values = json.loads((directory / "counters.json").read_text())
        keys = {"undervoltage", "database", "telemetry"}

        if set(values) != keys or any(
            type(v) is not int or not 0 <= v <= 10_000 for v in values.values()
        ):
            raise ValueError("invalid counter values")
        return Counter(**values)
    except (OSError, ValueError, TypeError):
        return Counter()


def atomic_write(path: Path, body: str) -> None:
    """Replace a state file only after its complete contents are flushed."""
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)

    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as output:
        temp = Path(output.name)
        try:
            os.fchmod(output.fileno(), 0o600)
            output.write(body)
            output.flush()
            os.fsync(output.fileno())
            os.replace(temp, path)
        finally:
            temp.unlink(missing_ok=True)


def trip(reason: str, *, stop_database: bool) -> int:
    """Persist the fault latch and stop services even if one latch write fails."""
    record = json.dumps({"reason": reason, "when": datetime.now(timezone.utc).isoformat()})
    print("Coffee Lab safety latch:", record, flush=True)

    wrote_latch = False
    for directory in (STATE, LATCH):
        try:
            atomic_write(directory / "tripped", record + "\n")
            wrote_latch = True
        except OSError:
            print("Unable to persist safety latch at", directory, flush=True)

    targets = (*SERVICES, "coffee-lab-backup.timer", "coffee-lab-backup.service")
    if stop_database:
        targets += ("postgresql.service",)
    result, _ = command("systemctl", "stop", *targets, timeout=60)
    return 0 if wrote_latch and result == 0 else 1


def gate(allow_degraded_power: bool) -> int:
    """Refuse normal startup if a safety latch or power fault is present."""
    if any((directory / "tripped").exists() for directory in (STATE, LATCH)):
        print("Coffee Lab safety latch active; manual inspection required.")
        return 1

    rc, output = command("vcgencmd", "get_throttled")
    match = re.fullmatch(r"throttled=(0x[0-9a-fA-F]+)", output.strip())
    if rc or not match:
        print("Power status unavailable; refusing startup.")
        return 1

    if int(match.group(1), 16) & STARTUP_POWER_FAULTS:
        if not allow_degraded_power:
            print("Power/throttling flags present; fix power and cold boot.")
            return 1
        print("Explicit degraded-power mode; runtime watchdog remains active.")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--gate", action="store_true")
    parser.add_argument("--allow-degraded-power", action="store_true")
    parser.add_argument(
        "--stop-database-on-trip", action="store_true", help="only for a dedicated PostgreSQL host"
    )
    args = parser.parse_args()

    if args.gate:
        return gate(args.allow_degraded_power)

    if command("systemctl", "is-active", "--quiet", "coffee-lab.service")[0] != 0:
        (STATE / "counters.json").unlink(missing_ok=True)
        return 0

    result = evaluate(observe(), load_counters(STATE))
    if result.trip_reason:
        return trip(result.trip_reason, stop_database=args.stop_database_on_trip)

    atomic_write(STATE / "counters.json", json.dumps(asdict(result.counters)) + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
