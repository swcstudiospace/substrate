# Lease fencing for non-lease writes (F23)

Substrate 40, SPE-51541. Leases with a monotonic epoch, `lease_id` fencing on claim, heartbeat, release and complete, and automatic stale reaping already ship. The delta is the fence on everything else a driver writes: a driver that stalled, was reaped and displaced could still append ledger events for its node, and nothing marked the write as made under a superseded lease. Off by default; no Postgres migration.

| Flag | Default | Effect |
| --- | --- | --- |
| `SUBSTRATE_LEASE_FENCE` | off | `shadow`: a fence on `events_emit` is evaluated and stamped, and the event is always stored. `enforce`: an emit whose fence is stale is refused and stores nothing. Off: `graph_fence` answers `lease-fence.disabled` and an emit carrying a fence is refused (a writer must not believe a write is fenced when it is not). |

## The fence

The writer presents the **epoch** it was granted (its claim reply's `lease.epoch`) and its `session_id`; `lease_id` is optional, so an emit need not carry the secret. The verdict is decided in this order: `session-required`, `unheld` (released or reaped), `not-holder` (another surface), `expired` (the lease lapsed unrenewed), `epoch-stale` (the node was claimed again since the grant, even by the same session), `lost` (the epoch matches but the holder is not this writer, or a supplied lease id is not the node's). A verdict never contains a lease id.

## Tools

- `graph_fence { graph_id, node_id, session_id, epoch, lease_id? }`: read-only. `fence: current` (seconds left) or `stale` with the reason, the node's current epoch and holder. It does not extend the lease (a heartbeat does), so a driver can check before an external side effect such as a push or a PR. The graph's repository must be granted.
- `events_emit { ..., fence: { epoch, lease_id? } }`: needs `graph_id`, `node_id` and `session_id` on the emit. The server stamps `payload.lease_fence = { epoch, verdict }` (a caller-supplied key of that name is overridden), and in shadow mode the reply carries `fence: { verdict, would_refuse }`. Under enforce, a stale fence answers `fence.stale` (naming the node's epoch and holder) and an index that cannot be read answers `fence.unavailable`; shadow fails open there. An emit without `fence` is unchanged in every mode, so observers and collectors that write with a `graph_id` while another agent holds the node are unaffected.

## Limit

The ledger and Postgres are separate planes, so check-then-append is not atomic: the window is one index read. Only writes that are themselves index statements (claim, release, complete) are atomically fenced. The epoch stamp is what lets a reader discount a stale write afterwards. Reaping is unchanged (30 s sweep, 900 s default TTL, no epoch bump on reap): a reaped node reads as `unheld` and the next claim bumps the epoch.
