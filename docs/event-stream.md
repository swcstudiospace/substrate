# The event stream hot tier (G8)

"Guaranteeing the telling", item 8, built on the owner's call (2026-12-20) after it was flagged that it overlaps the NATS JetStream plane. `SUBSTRATE_EVENT_STREAM=on` appends each stored event's identity to a capped Dragonfly Stream and registers `events_stream_read`. Needs `DRAGONFLY_URL` on the cache endpoint. No migration. `SUBSTRATE_EVENT_STREAM_MAXLEN` (default 10000, 100..1000000) is the ring's approximate length.

Where it sits among the announcement paths:

| Path | What it is | Survives a reader being away? |
| --- | --- | --- |
| Dragonfly pub/sub hint (`SUBSTRATE_EVENT_BUS`) | wakes a connected reader | no |
| **This stream** | the last N stored events in ingest order, read by position | yes, until the ring trims past the reader |
| Dataplane outbox → NATS JetStream (G1) | durable announcements to the fabric's subscribers | yes, per the JetStream stream's retention |
| The ledger | the authority | always |

- **What it gives that the others do not**: a position in ingest order, and a cheap tail for a consumer that reads Dragonfly and not NATS. `events_query`'s cursor (G9) is `ts`-ordered browse position, not ingest position.
- **`events_stream_read {after?, count?}`**: events after a position (default from the oldest entry), at most 100. Each ring entry is an id, a kind and a time; the event is resolved through the ledger under the caller's repository scope, and one the caller may not see is skipped (`skipped`) while the position moves past it, so the ring grants no visibility the ledger does not. Pass back `next_position` as `after`.
- **`gap: true`** means `after` is older than the oldest entry the ring holds, so events between may have been trimmed (conservatively also when the trimmed entry was the immediate predecessor). Resync from the ledger (`consumer_onboard`, `events_query`).
- **Fire-and-forget appends**: a failed `XADD` is counted (`eventStreamStats`) and never fails the emit. The ring can therefore miss an event the ledger has (a Dragonfly outage); it is a hot tier, not a source of truth. The G19 drills and the G2 sweep do not cover the ring.
- **Commands**: only `XADD` (approximate `MAXLEN ~`) and `XRANGE`, through the same `send` pattern as the presence client, in its own file; the cache's command lock is untouched.

Not covered: no consumer-group semantics (no `XREADGROUP`, no per-consumer pending list: positions are the consumer's own, see G7 checkpoints); the ring is not reconciled against the ledger; not exercised against a live Dragonfly from here.
