# Runbook — loop dead letters: inspecting and replaying what the loop could not apply

| | |
| --- | --- |
| Question | Loop events landed in a dead-letter store (gap-aware orderer dead-letters, exhausted write budgets, overflow, chain-blocked). What do we inspect, what do we never do, and how do we replay safely? |
| Trigger | Any of: `deadLettered` seqs in a gated ordering answer; `eventBuffer.deadLetters.depth` nonzero on `/healthz`; loop recovery answers `{ recovered: false }`; `replayGraph` reports missing seqs at a gap |
| Who | An operator. **Reading and replaying dead letters are operator actions: present a token from `SUBSTRATE_OPERATOR_TOKENS`.** No agent lists or replays dead letters on its own. |
| Scope | The ledger dead-letter store (`SUBSTRATE_LEDGER_DEAD_LETTER_PATH`, else memory-only; bounded by `SUBSTRATE_LEDGER_DEAD_LETTER_MAX`, evictions named on stderr and counted — see `event-dead-letter.ts` shim re-exporting `event-buffer.ts`) and the loop event orderer's dead-lettered seqs. Anchors, recorded ledger rows, and projected graph state are out of scope. |
| Blast radius | Listing is read-only. One replay re-appends one event to the ledger through the normal delivery path. Nothing else is written. |

## The stance (read this first)

- **Nothing is dropped without a record.** Every event the substrate could neither write to the ledger nor keep in its buffer carries its hash, its cause, its attempt count, and its last error in a dead-letter record (`packages/mcp-server/src/event-buffer.ts`). The orderer's beyond-window seqs are likewise listed, never silently swallowed (`packages/mcp-server/src/loop-event-order.ts`).
- **Loop recovery never throws, so `{ recovered: false }` means the dead-letter itself failed.** `recoverFromFailure` (`packages/mcp-server/src/loop-recovery.ts`) dead-letters the failed record via `deps.apply` and then builds a recall pack via `deps.buildPack`. A throw from either dep answers `{ recovered: false }`; if `apply` throws, `buildPack` is never called. A recovery failure is therefore a dead-lettering failure first — inspect the store before anything else.
- **The orderer's dead-letters are seqs, the store's are events.** The gap-aware orderer (`createEventOrderer`, `packages/mcp-server/src/loop-event-order.ts`) dead-letters a seq more than `windowSize` (default 16) ahead of `nextExpected` on the push that saw it, and every still-buffered seq on `flush`. Those seqs name transitions that never applied; the fold stops at the contiguous prefix (`loop-replay.ts` reports them as `gaps` and never applies past them). The ledger store's records name events that never reached the ledger. Both are inspected the same way: list, group by cause, replay in seq order.
- **Replay is idempotent, never a duplicate.** Re-appending an event whose original write already landed answers `ok: true` without a second row. A failed replay re-parks the record with the new error, so the event stays listed and replayable.

## 1. Inspect (read-only)

1. List via the operator surface: `events_dead_letter_list` (MCP) or `GET /events/dead-letters`. Both need an operator token; a non-operator caller gets `operator-required`, never an empty list — a refused answer means "nothing was read", not "nothing is parked".
2. Group by `cause` (`exhausted`, `overflow`, `chain-blocked`, `abandoned` on the ledger store; `predecessor-dead-lettered` and `buffer-full` on the buffer's own dead-letters). Each record carries the event whole, its hash, `attempts`, and `last_reason` — read the event before deciding anything.
3. Cross-check the orderer side: when `SUBSTRATE_LOOP_EVENTORDER` is on, `orderEventsGated` returns `deadLettered` seqs alongside the ordered events. Compare them to the store list: a seq in the orderer list with no store record is a transition that never applied, not an event the ledger lost.
4. Cross-check the loop side: `replayGraph` (`packages/mcp-server/src/loop-replay.ts`) reports `gaps` — missing seqs where the fold stopped. The gap's missing seq is the first dead-letter to replay. A node with no entry in the replayed state simply has no entry: never invent one.
5. Check the depth gauge: `eventBuffer.deadLetters.depth` on `/healthz` is the store depth. An empty list with a nonzero depth means filtering is hiding records; clear the `session_id`/`cause` filters.

## 2. Decide (before any replay)

- `exhausted` (write budget spent): the ledger was failing for a while. Confirm the ledger answers now (`events_verify` on the affected sessions, the write probe) before replaying; replaying into the same outage re-parks everything.
- `overflow` (buffer full, oldest given up): events were lost in a burst. Replay oldest first; do not replay a later seq while an earlier seq of the same session is still parked — `predecessor-dead-lettered` records can never chain until their predecessor is back.
- `chain-blocked`: the event chained behind a dead-lettered predecessor. Resolve the predecessor first.
- `abandoned`: the process stopped with a memory-only buffer. These records existed only in memory and are gone; the list is empty by design after a restart with a memory-only store. Do not treat empty as "nothing was lost" — check `SUBSTRATE_LEDGER_BUFFER_PATH` / `SUBSTRATE_EVENT_DEAD_LETTER_PATH` configuration instead.
- Orderer `flush` dead-letters: a gap that never filled. Find the missing predecessor seq before replaying anything past the gap; replays arrive in seq order, and the orderer drains contiguous buffered seqs behind the one that fills the gap.

## 3. Replay (one at a time, in seq order)

1. Replay the earliest parked event: `events_dead_letter_replay` with its `id` from the list, or `POST /events/dead-letters/replay`. One event per call, operator token required.
2. On success the record is removed from the store. Confirm by re-listing: the depth on `/healthz` must drop by one.
3. On failure the record is re-parked with the new error. Stop and read `last_reason` before the next replay — it names what is still down.
4. For orderer-blocked transitions, replay through the normal delivery path so the events re-enter in seq order; the orderer then applies them and drains every contiguous buffered seq behind the gap-filler. Verify with `replayGraph` that the `gaps` for that seq are gone and the fold no longer stops at the old prefix.
5. After each replay, confirm the loop recovery path as well: a failure that previously answered `{ recovered: false }` should now dead-letter cleanly (`recovered: true, deadLettered: true`) or, if the failure is gone, recover with the recall pack and the lesson keyed to `{ kind, nodeId }`.

## 4. Verify and record

1. The store is empty (or holds only the records being worked), the depth gauge agrees, and re-listing shows no regression.
2. `replayGraph` folds the full stream with no `gaps` for the replayed range, and `diffReplay` against FSM truth shows no disagreement on the replayed nodes.
3. The orderer answers `deadLettered: []` for a fresh replay of the same stream (or the previously dead-lettered seqs now appear in `ordered`).
4. Record: causes seen, counts per cause, the events replayed (ids and order), any `abandoned` losses, and the before/after `gaps` — so the next dead-letter incident starts from evidence, not memory.

## What is never done with dead letters

- Never delete a dead-letter record by hand; the store's only removals are replay success and process exit on a memory-only store. A record you disagree with is still replayed or explicitly left parked, not deleted.
- Never replay out of order: an earlier seq of a session replays before any later one.
- Never replay into a ledger that is still failing; a failed replay re-parks, but a burst of them floods the retry budget.
- Never hand-edit the store file or the ledger rows to "fix" a gap; replay through the delivery path so hashes and chains stay verifiable (`events_verify` on the touched sessions must still pass).
- Never treat an orderer dead-lettered seq as tampering: beyond-window means "too far ahead of the gap", not "wrong". The transition is re-derived from the replayed stream, never invented.
