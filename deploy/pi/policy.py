"""Evaluate host safety without accessing the operating system."""

from dataclasses import dataclass

# Bit 0 indicates current undervoltage. The historical flag is bit 16.
ACTIVE_UNDERVOLTAGE = 0x1


@dataclass(frozen=True)
class Observation:
    flags: int | None
    temperature_c: float | None
    filesystem_read_only: bool | None
    storage_error: bool | None
    database_ready: bool


@dataclass(frozen=True)
class Counter:
    undervoltage: int = 0
    database: int = 0
    telemetry: int = 0


@dataclass(frozen=True)
class Policy:
    max_temperature_c: float = 80.0
    undervoltage_samples: int = 8
    database_samples: int = 3
    telemetry_samples: int = 3


@dataclass(frozen=True)
class Decision:
    counters: Counter
    trip_reason: str | None = None


def evaluate(sample: Observation, previous: Counter, policy: Policy = Policy()) -> Decision:
    """Evaluate consecutive samples. Historical throttle bits never count as active faults."""
    telemetry_missing = (
        sample.flags is None
        or sample.temperature_c is None
        or sample.filesystem_read_only is None
        or sample.storage_error is None
    )
    active_undervoltage = sample.flags is not None and bool(sample.flags & ACTIVE_UNDERVOLTAGE)

    counts = Counter(
        undervoltage=previous.undervoltage + 1 if active_undervoltage else 0,
        database=0 if sample.database_ready else previous.database + 1,
        telemetry=previous.telemetry + 1 if telemetry_missing else 0,
    )

    # Storage failure and overheating require an immediate stop.
    if sample.filesystem_read_only is True:
        return Decision(counts, "root_filesystem_read_only")
    if sample.storage_error is True:
        return Decision(counts, "storage_io_error")
    if sample.temperature_c is not None and sample.temperature_c >= policy.max_temperature_c:
        return Decision(counts, "temperature_limit")

    # Brief transient faults are tolerated. Consecutive failures trip the latch.
    if counts.telemetry >= policy.telemetry_samples:
        return Decision(counts, "telemetry_unavailable")
    if counts.undervoltage >= policy.undervoltage_samples:
        return Decision(counts, "sustained_undervoltage")
    if counts.database >= policy.database_samples:
        return Decision(counts, "database_unavailable")

    return Decision(counts)
