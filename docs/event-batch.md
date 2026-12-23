# Atomic batch emit (G16)

"Guaranteeing the telling", item 16. Off by default: `SUBSTRATE_EVENT_BATCH=on` registers `events_emit_batch`. No migration.

`events_emit_batch {batch_key, events[1..50]}` writes up to 50 events as one `INSERT` statement, so the ledger applies all of them or none, and one call replaces one round trip per event.

- **Gates are per event, refusal is whole.** Each event goes through the same checks as `events_emit` (surface attribution, bridge block, reserved actions, repository scope, an optional lease fence). The first refusal refuses the whole batch and names the event's index; nothing is written. A batch event carries no `idempotency_key`: the batch key is the idempotency.
- **Chained and numbered before the write.** Events of one session chain in the order given, starting from the session's stored tip, and carry `_seq` when `SUBSTRATE_EVENT_SEQ` is on. Every event is validated first; an invalid one refuses the batch with `failed_index`.
- **Idempotent as a whole.** `batch_key` (8 to 128 characters) gives each event the id `evt_` + digest of surface, session, key and position. Replay the same batch with the same key and the answer is `deduplicated: true` with the original ids, hashes and timestamps, and nothing is written. If only some of the ids are stored (it should not happen with one statement) the replay is refused as `event-batch.partial` for an operator, never guessed.
- **Unknown outcome is not parked.** A write that times out may have landed. The batch is not put in the retry buffer (that would split it); the reply says the outcome is unknown and the client retries with the same key, which settles it by the replay lookup. A session that already has parked events refuses the batch (`event-batch.session-parked`) so a batch never lands ahead of an earlier event of its session.
- **After the write** each event takes the same follow-up as a single emit: emit metrics, planning ingest, the docs canary, the wake-up hint, anchor formation, the loop checkpoint. An ingest record that could not be written is reported as a warning; replaying the batch repairs it.

Not covered: a batch is not a database transaction across tables. It is one write to the event ledger; the memory index and the other planes are untouched, as for `events_emit`.
