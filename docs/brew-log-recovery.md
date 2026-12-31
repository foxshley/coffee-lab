# Brew log recovery

The server-backed timer stores the exact brew payload and a random request ID
in IndexedDB before sending. One attempt is kept per owner and saved database
revision, in this browser profile only. Reloading or closing a tab preserves it.
It is not synced across devices or encrypted separately from browser storage.
Clearing site data or changing the owner or signing configuration can make an
old attempt unavailable. The offline journal keeps its separate storage.

The database stores the request ID and a digest of the typed observation and
recipe revision. A unique index prevents duplicate inserts. Retrying the same
ID and observation returns the original brew. Using that ID for a different
observation or revision fails. Older rows without an ID remain valid. Internal
three-argument calls generate a new ID. Network requests must provide one.

If a response is lost or takes more than ten seconds, the timer offers
**Retry same log** without allowing edits or reset. The retry uses the original
ID and payload. Reloading does not send it automatically. A successful
confirmation remains visible until Reset. A confirmed validation error allows
a corrected submission with a new ID. An unknown outcome or ID conflict does
not. Missing measurements stay unknown.

Reopen the same timer and select **Retry same log** to reconcile a pending save.
If another tab already settled or replaced it, inspect brew history before
recording again. Storage errors block new sends rather than risk a lost save.
A pending attempt from an older app version is left untouched in its original
tab because it cannot be linked safely to the configured owner or database
revision. Check brew history before closing that tab and recording again.

Tests cover duplicate and concurrent requests, changed payloads, revision
mismatches, validation errors, timeouts, disconnects, reloads and reset.

## Measured observations

Recorded facts are separate from planned recipe values. The optional complete
measured pour schedule contains start, duration and incremental grams; its
sum must match actual water if both were recorded. Measurement timestamps
count from brew start. Surface-clear time means there is no standing water,
not the last drip. The paused/resumed timer measures active elapsed time, so it
can be shorter than a timestamp. Final beverage measurement time requires a
measured mass and cannot precede a recorded surface-clear time.

Import a scale CSV with header `time_s,grams` or JSON
`{"kind":"scale_load","samples":[{"time_s":0,"grams":0}]}`.
Explicitly identify cumulative water input, cumulative beverage output, or raw
scale load. Values remain observations; raw load does not imply either flow.
The model comparison uses a complete measured schedule, not an assumed schedule
or the raw scale trace.

Server-backed observations reference the immutable database recipe revision.
Offline observations embed that revision in a separate journal backup, including
any explicit simulation settings. No model snapshot means none was recorded.
Both adapters use the versioned measurement contract. The server still accepts
legacy partial observations and retains prior request digests. Timer logs and
offline journal entries require the timer's own start and elapsed time.

The offline journal uses the same storage write lock as recipes. A known
storage rejection does not lock the draft; export and remove older observations
if storage is full. An uncertain commit retains the original attempt ID.

## Comparing a saved brew

The timer offers optional surface-clear and beverage-time markers. They use
the current session's monotonic clock from the first Start, including paused
time. The active elapsed timer retains its existing meaning. Device sleep
can affect timing, and the marker fields can be corrected or cleared before
submission. Restored pending saves are immutable and cannot add markers.

Open **Compare with simulation** in a recorded brew's history. The comparison
requires an actual dose, a complete measured pour schedule, and at least
one measured endpoint: surface-clear time or beverage mass with its timestamp.
It uses the immutable recipe revision and recorded model version and explicit
settings. If no snapshot was saved, it uses current defaults and reports
historical settings as unknown. If measured temperature is absent, it labels
the recipe temperature as assumed. Unknown agitation is not measured absence
of agitation.

A comparison is a retrospective calculation, not validation or calibration.
It does not modify the recipe or observation. Modeled drained water excludes
dissolved solids, so the difference from measured beverage mass is
approximate. If the replay cap prevents surface clear, no modeled clear time
is reported. A partial or unsupported observation remains in history even
when comparison is unavailable.
