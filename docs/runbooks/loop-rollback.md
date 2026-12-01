# Runbook — loop rollback and degradation: ceasing emission and consumption is the disable switch

| | |
| --- | --- |
| Question | The GSPL loop feature is misbehaving (bad projections, runaway telemetry, anchor backlog, stuck loops). What do we stop, what do we never do, and when is the system safe to re-enable? |
| Trigger | Any of: loop projection drift or frontier errors; firehose ingest flooding Greptime; anchor backlog alarming; stuck/SLA escalation packs firing across loops; host under pressure (disk/load) with loop writes consuming resources |
| Who | An operator. **Automation prepares plans only; disabling a loop phase is an operator action (HITL-approved).** No agent disables or re-enables a loop phase on its own. |
| Scope | The GSPL loop module family (`packages/mcp-server/src/loop-*.ts` and its phase producers/consumers). Other substrate planes (brief, recall, index, ledger) are out of scope. |
| Blast radius | Recorded transition events in the ledger are never touched. Rollback stops future emission and consumption; it does not rewrite history. |

## The stance (read this first)

- **There are no loop feature flags yet.** No `SUBSTRATE_LOOP_*` switch
  exists in `packages/mcp-server/src/config.ts`, and no loop module reads
  one. Rollback therefore means **ceasing emission and consumption** per
  phase, as detailed below — not flipping a flag. Any future flag is a
  separate change; this runbook is written for the code as it stands.
- **The universal fallback is record-only admission.** Host pressure
  (`hostPressure`, `packages/mcp-server/src/loop-admission.ts`: free disk
  below 10% or load average above 8) with `AdmissionMode` `enforce`
  degrades the loop write paths: `record` still allows (transitions keep
  being recorded), `recall`/`anchor` become `record-only` — paused, never
  corrupted, never halted. `off` allows everything; `shadow` allows
  everything but marks the verdict and keeps the pause flags observable.
  Force this path (see section 1) when in doubt; it is the one degradation
  mode that is already implemented, tested, and reversible by construction.
- **An unreachable chain is a backlog, never an error.** When anchoring
  cannot reach Solana devnet, batches keep waiting (see
  `docs/runbooks/loop-reanchor.md` section 3 and
  `docs/runbooks/anchor-chain-outage.md`). Rollback of the anchor phases
  means letting the backlog sit and draining it when the chain answers —
  never failing, deleting, or re-signing batches.
- **No FSM writes to unwind.** Loop node state is derived from
  `loop.transition` events (`packages/mcp-server/src/loop-event.ts`) projected
  by `loop-graph.ts`. Projections are recomputed, not patched: rolling back
  stops new projection and query traffic, and the ledger's events remain the
  truth. There is no state machine store to roll forward or back.

## 1. Universal fallback: record-only via loop admission

This is the first step for any loop incident, regardless of phase.

1. Confirm pressure and mode: read the host signals through
   `hostPressure({ diskFreePct, loadAvg })` (high when `diskFreePct < 10`
   or `loadAvg > 8`; exactly 10 / 8 is normal) and the current
   `AdmissionMode` (`off` / `shadow` / `enforce`).
2. Set mode to `enforce` under high pressure. Under high pressure,
   `loopAdmission` returns `allow` for `record` and `record-only` for
   `recall` and `anchor`, with `pauseRecall` and `pauseAnchor` true. The
   message from `recordOnlyReason` tells the operator, per operation, why
   the policy applies.
3. Observe: transitions keep being recorded with pause flags set; recall
   packs and anchor prepares stop. Use `shadow` mode first if you want
   the would-be degradation visible without enforcing it.
4. Release: when pressure returns to normal (or the incident is over),
   `enforce` under normal pressure allows everything again. No state
   needs repair; the paused work resumes where it left off.

## 2. Per-phase rollback steps

Each phase's producer and consumer are stopped independently. Stop the
earliest affected phase first, then work forward.

### Phase 1 — event model (`loop-event.ts`, `event-buffer.ts`)

- **Stop emitting** `loop.transition` payloads at the producer (whichever
  loop FSM or dispatcher emits them). The parser stays as-is; nothing new
  is parsed.
- **Stop ingesting/ordering**: cease feeding the event buffer the loop
  transitions. Events already recorded stay in the ledger.
- **Never**: delete or edit recorded transitions, widen `EVENT_KINDS`
  (`loop.transition` is an existing kind with a payload action, never a
  new kind), or upgrade `schema_version` defensively.

### Phase 2 — graph projection and queries (`loop-graph.ts`, `loop-graph-query.ts`, `packages/graph/src/frontier.ts`)

- **Stop projecting**: cease building loop-graph deltas from transitions.
- **Stop serving queries**: take loop graph / frontier MCP query traffic
  off the serving path. The pure frontier functions (`frontier`,
  `loopBacks`, `graphHealth`) hold no store access, so nothing to unwind.
- **Never**: hand-edit projected edges or node states to "fix" drift.
  Rebuild from the ledger (replay, section 7) instead.

### Phase 3 — clock, firehose, board (`loop-clock.ts`, `loop-firehose.ts`, `loop-board.ts`)

- **Clock**: stop the `loop_transitions` hypertable appends and stop
  reading aggregates (`aggregateClock` is pure — no DDL to drop, and the
  table's historical rows stay queryable).
- **Firehose**: stop `firehoseRecords` mapping and stop
  `ingestFirehose` calls to the Greptime client. Metric records already
  ingested via `recordMetricSamples` stay; span/log records were never
  forced into `agent_events` (counted as unsupported), so there is
  nothing to purge.
- **Board**: the board is API-only — stop serving its routes. No UI state
  or session data exists to roll back.

### Phase 4 — hot state and truth (`loop-hotstate.ts`, `loop-truth.ts`)

- **Stop warming**: cease frontier-cache and gate/presence TTL key writes.
  Dragonfly is cache-only (ADR 0004): a restart drops every key, and every
  read is allowed to miss, so cold cache after rollback is expected, not
  a fault.
- **Truth discipline**: with the cache cold, `loop-truth` reads from the
  ledger and serves hint-with-age answers from what the ledger says.
  Flush proof data already recorded stays as evidence.

### Phase 5 — anchors, notary, economics (`loop-notary.ts`, `loop-anchor-verify.ts`, `loop-anchor-economics.ts`)

- **Stop batching and signing**: cease gate batch prepares and
  prove-in/out settlement on devnet. Already-signed memos stay in the
  ledger's `anchors` table.
- **Backlog handling**: unanchored batches wait (see
  `docs/runbooks/loop-reanchor.md` section 3). Watch
  `anchorBacklogAlarm` (1 hour SLO, 10 batch limit) as an alarm on
  waiting time, not an error.
- **Never**: re-sign batches under a different genesis without the
  dry-run re-anchor workflow, delete superseded anchors, or treat
  `chain-unreachable` as tampering.

### Phase 6 — recall, write-back, eval (`loop-recall.ts`, `loop-writeback.ts`, `packages/corpus/src/eval-loop.ts`)

- **Stop recall packs**: cease building recall packs (the index row is the
  record; Hindsight documents are derived and rebuildable).
- **Stop write-back**: cease the ship-checklist writeback writes. The
  shared redact step is unchanged; nothing already written is edited.
- **Eval**: the blinded eval (`ScoreLoopRecall`) is deterministic,
  seeded, and offline — it holds no live state, so rollback only stops
  running it.

### Phase 7 — admission, stuck escalation, replay (`loop-admission.ts`, `loop-stuck.ts`, `loop-replay.ts`)

- **Stop escalation packs**: cease stuck/SLA escalation traffic. Escalation
  never blocks `record` under normal pressure (section 1), so stopping
  it does not lose transitions.
- **Replay**: `loop-replay` reconstructs loop state from the ledger with
  diffs and reads the Phase 5 cross-check's `verified` flag only — it
  proves nothing itself and holds nothing. Rolling it back is simply
  ceasing to run it.
- **Admission**: leave the mode as-is unless section 1 is active. This
  phase is the fallback others depend on.

### Phase 8 — this runbook and the final report

- Docs only, no code. There is nothing to roll back beyond reverting
  these two markdown files, which changes no runtime behavior.

## 3. What is never done during a rollback

- Never delete or rewrite ledger rows, anchors, or superseded anchors.
- Never fail verification because the chain is unreachable — unverified
  is not mismatch.
- Never edit FSM node state or projected graph edges directly; rebuild
  from events.
- Never invent a flag: there is no `SUBSTRATE_LOOP_*` flag to set, and
  adding one is a code change, not a runbook step.
- Never publish or execute re-anchor / rollout steps without the
  operator's explicit approval (HITL), per `loop-reanchor.md` section 2.

## 4. Verifying rollback and re-enabling

1. Confirm traffic stopped: no new `loop.transition` emission (Phase 1),
   no projection/query or board serving (Phases 2–3), no hot-state writes
   (Phase 4), no anchor prepares (Phase 5), no recall/writeback/escalation
   (Phases 6–7), as applicable to the phases stopped.
2. Confirm the fallback state: `hostPressure` and `loopAdmission` return
   the expected pressure/mode/pause flags; `recordOnlyReason` matches
   each operation.
3. Confirm the ledger is untouched: recorded transitions, anchors and
   superseded anchors are intact; verification answers unverified (chain
   down) rather than mismatch, or anchored as before.
4. Re-enable one phase at a time, earliest first: Phase 1 emission, then
   its consumer, then the next phase. After each step, confirm the
   phase's own signal (ordering intact, drift quiet, backlog within SLO,
   escalation quiet) before moving on.
5. Record the incident: which phases were stopped, the pressure/mode
   readings, backlog numbers, and the re-enable order — so the next
   rollback starts from evidence, not memory.
