# Brew log recovery

The timer generates a random 128-bit request ID and saves the exact brew
payload in the current tab's session storage before sending it. It keeps one
pending log per recipe revision. Reloading the page in that tab preserves
the pending log. Closing the tab normally removes it. This is not a permanent
offline journal or cross-device sync.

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

Do not close a tab while a save is unconfirmed. If you do, inspect the recipe's
brew history before submitting again. If session storage is unavailable, the
timer refuses to send a new request that it could not recover.

Tests cover duplicate and concurrent requests, changed payloads, revision
mismatches, validation errors, timeouts, disconnects, reloads and reset.
