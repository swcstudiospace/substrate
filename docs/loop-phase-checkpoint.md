# Phase-state checkpointing (F21)

Substrate 40, SPE-51539. Every accepted loop transition snapshots the loop's state into the fabric, so any agent can resume any loop mid-phase. Scoped to the delta: `session_checkpoint` is a worktree/git checkpoint and carries no loop state, and the loop's state lived only as the graph's recorded `loop.transition` events, which a reader re-folds in full each time (`graph_state_as_of`, `graph_replay`) and cannot once a graph passes one read's 500 rows. Off by default; no Postgres migration.

| Flag | Default | Effect |
| --- | --- | --- |
| `SUBSTRATE_LOOP_CHECKPOINT` | off | `shadow`: each accepted transition counts the snapshot it would write and writes none; `graph_resume` works from the fold. `enforce`: each accepted transition writes one `loop.phase_snapshot` note. Off: no snapshot, and `graph_resume` answers `loop-checkpoint.disabled`. |

## The snapshot

After an accepted, non-deduplicated `loop.transition` (any door: `events_emit`, `POST /events`), the service queues one snapshot for that graph, serialised per graph so snapshots land in order. It folds the graph's transitions with the same projection `graph_state_as_of` uses and writes a ledger note (surface `substrate`, session `loop-snapshot:<graph>`, so it chains normally) carrying the state of every node in the existing phase-snapshot serialisation (cursor = the highest transition number reflected), each node's phase, `through_seq` and the source event id. It is fail-open: a failure is counted and logged and never reaches the emit. The note has **no `graph_id` column** (a second row per transition would halve the largest graph a graph reader can fold) and is found by its `snapshot_graph` payload pair. `loop.phase_snapshot` is a reserved action: no caller can emit one, so a resume cannot be steered by a forged snapshot.

A graph with more than 150 nodes (one note's payload) or more transitions than one read holds writes no snapshot (counted) and resume falls back to the fold. A snapshot folds the ledger as it stands when it runs, so transitions emitted faster than a snapshot is taken share one; the idempotency key (`lphase:<graph>:<cursor>`) makes a repeat a no-op.

## `graph_resume { graph_id }`

A read, repository-gated. The newest usable snapshot plus only the transitions after its cursor (`source: snapshot`); a snapshot that does not restore, names another graph or has another action is skipped. With no usable snapshot, a fold of the graph's transitions (`source: fold`), refused (`loop-checkpoint.unavailable`) when the graph is longer than one read. The reply: `nodes` (id, state, phase), `through_seq`, and `tail { applied, gap_seqs, complete }`: `complete: false` means a transition number after the cursor is missing or the tail read was capped, so the state may be partial. Resume does not claim the node: use `graph_claim`. Ids, states, phases and transition numbers only.

## Not in this unit

The design's join to `session_checkpoint` (`session_id` + `ckpt_id` selecting the snapshot at a checkpoint's time) is not built: it needs three helpers in `session-rollback.ts` exported and a checkpoint resolution this unit does not otherwise touch. Resume always answers the current state.
