# Runbook — loop flags: flipping one `SUBSTRATE_LOOP_*` flag at a time is measure, flip, measure, rollback

| | |
| --- | --- |
| Question | A loop feature flag is being enabled (or disabled) one at a time. What do we measure before the flip, what do we never do, and how do we roll back? |
| Trigger | Any of: enabling one `SUBSTRATE_LOOP_*` toggle during a staged rollout; investigating whether a loop phase's gated path is responsible for drift, backlog, or telemetry noise |
| Who | An operator. **Automation measures and prepares plans only; flipping a flag is an operator action (HITL-approved).** No agent flips or unflips a flag on its own. |
| Scope | The nine `SUBSTRATE_LOOP_*` toggles in `packages/mcp-server/src/flag-registry.ts` and their phase producers/consumers. Other substrate planes (brief, recall, index, ledger) are out of scope. |
| Blast radius | One flag at a time. The flip changes only that flag's code path; the other eight stay exactly as they were. |

## The stance (read this first)

- **One flag at a time, never a batch.** Every `SUBSTRATE_LOOP_*` flag gates a different producer/consumer pair. Flipping two at once makes a regression impossible to attribute, so the order is strictly: measure, flip one, measure, roll back-or-keep, then the next.
- **Every flag is a toggle that fails open.** Each gated path returns its pre-flag answer when the flag is off and returns an error name (never throws) when its own work fails. A flip therefore cannot break the loop; the worst case is a no-op path answering as before, and the worst case of the flipped path is the same no-op answer.
- **Flips happen in the unit env or drop-in, not in a shell export.** The value lives in the substrate-mcp unit environment (or a systemd drop-in) and takes effect on restart. A value exported in one shell affects no running process.
- **Rollback is setting the flag back and restarting.** The values in the table below are the registry's recorded defaults; restoring them restores the exact code path from before the flip. What the flipped path already wrote (clock rows, anchors, fanout deliveries) is not reverted — rollback stops future work, it does not rewrite history (see `docs/runbooks/loop-rollback.md`).

## The nine flags

Names, defaults, and allowed values are transcribed from `packages/mcp-server/src/flag-registry.ts`; the same rows are generated into `docs/config-reference.md`.

| Flag | Default (registry) | Allowed | What it gates |
| --- | --- | --- | --- |
| `SUBSTRATE_LOOP_EVENTORDER` | on | `1 \| true \| yes \| on` (case- and space-insensitive; anything else is off) | Gap-aware seq ordering on the replay/accept path (`mcp-server/loop-event-order-wire.ts`). Off: byte-identical to before, no ordering. On: events fed through the orderer and returned in seq order, dead-lettered seqs listed, fail-open on orderer throw. |
| `SUBSTRATE_LOOP_FANOUT` | on | `1 \| true \| yes \| on` (case- and space-insensitive; anything else is off) | Fan-out of each accepted `loop.transition` event to the clock/firehose/graph/hotstate/notary writers after the primary emit (`mcp-server/loop-fanout-wire.ts`). Off: emit path unchanged. On: fail-open fan-out. |
| `SUBSTRATE_LOOP_GRAPHSEARCH` | on | `1 \| true \| yes \| on` (case- and space-insensitive; anything else is off) | `searchGraphGated`: `blastRadius`/`shortestPath` over the loop graph (`mcp-server/loop-graph-search-wire.ts`). Off: `searched: false` without running the search. On: the search runs, fail-open with the error name on any throw. |
| `SUBSTRATE_LOOP_WAVES` | on | `1 \| true \| yes \| on` (case- and space-insensitive; anything else is off) | `planWavesGated`: layering the graph into waves, each wave run in order through the injected `execute` (`mcp-server/loop-wave-wire.ts`). Off: plans nothing, never calls `execute`. On: fail-open on a cycle. |
| `SUBSTRATE_LOOP_ANCHOR` | on | `1 \| true \| yes \| on` (case-insensitive; anything else is off) | `submitAnchorBatch`: anchoring one gate batch per call through the memo path (`mcp-server/loop-anchor-submit.ts`). Off: the submitter is never called and the answer is `dryRun: true`. On: one submission per call. |
| `SUBSTRATE_LOOP_CLOCK` | off | `on \| off` (`1/0`, `true/false`, `yes/no`; anything else is off) | Live `loop.transition` writes into the `loop_transitions` Timescale hypertable (`mcp-server/loop-clock-write.ts`). Off: `insertClockEvent` returns `applied: false` without touching the store. On: parameterized insert, store errors fail open as `applied: false` with the error name. Nothing calls it in production yet and no boot path creates the table. |
| `SUBSTRATE_LOOP_CACHE` | on | `on \| off` (case- and space-insensitive; anything else is off) | The frontier hint cache in `graph_frontier` (`mcp-server/loop-graph-query.ts`). Off: answers come from the projected truth exactly as before, no cache reads or writes. On: a fresh hint is served and a stale or missing hint is replaced from truth (cache errors fall back to truth). |
| `SUBSTRATE_LOOP_RECALL` | on | `on \| off` (`1/0`, `true/false`, `yes/no`; anything else is off) | The loop recall section in briefs (`mcp-server/brief-loop-recall.ts`). Off: no loop recall section, brief byte-identical to before. On: discuss and plan briefs carry the section built from the injected recall pack. |
| `SUBSTRATE_LOOP_FIREHOSE` | off | `on \| off` | Span and log firehose ingest into Greptime (`mcp-server/loop-firehose-ingest.ts`). Off: `ingestSpanLog` is a no-op that never touches the Greptime client. On: span/log records are ingested as metric samples. Nothing calls it in production yet. |

**Caveat on the defaults.** The registry records `on` for all nine, but every wire parses an unset value as off (`loop-event-order-wire.ts`, `loop-fanout-wire.ts`, `loop-wave-wire.ts`, `loop-graph-search-wire.ts`, `loop-anchor-submit.ts`, `loop-clock-write.ts`, `loop-graph-query.ts`, `brief-loop-recall.ts`, `loop-firehose-ingest.ts` — each reads `1/true/yes/on` or `on` and treats anything else, unset included, as off). So the code behavior is opt-in: a flag that is not explicitly set is off, and "flipping on" means setting it to an allowed on-value in the unit env. If the registry and the wires disagree in a production substrate, the wires are the truth; file the discrepancy against `packages/mcp-server/src/flag-registry.ts` rather than trusting this table alone.

## Tools

- `scripts/loop-flag-flip.ts` — the flip tool. It validates the requested `SUBSTRATE_LOOP_*` name and value against `flag-registry.ts`, writes the unit env/drop-in, and restarts the substrate-mcp unit. Run it as an operator, with explicit approval; it never flips a flag on its own.
- `scripts/loop-canary.ts` — the measure tool. It runs the loop canary (fixture frontier oracle plus store health across the six stores) and prints the receipt: verdict `green`/`red`, per-store status, and per-step durations. The same receipt is the before/after evidence for every flip.

## Procedure: one flag through the full cycle

Work the flags in dependency order — ordering and fanout first, then the writers they feed, then the readers. Never skip ahead while a flag is mid-cycle.

1. **Measure (baseline).** Run `scripts/loop-canary.ts` with all flags untouched. Record the receipt: verdict, per-store status, frontier oracle match. This is the before picture for the flag you are about to flip.
2. **Flip exactly one flag.** Pick the next flag in order. Use `scripts/loop-flag-flip.ts` to set it: on (to an allowed on-value) when rolling a feature out, or back to the pre-flip value when rolling one back. Confirm the restart completed and the value is live in the unit env.
3. **Measure (after).** Run `scripts/loop-canary.ts` again. Compare the receipt against the baseline: the frontier oracle must still match, no store may newly report `red`, and per-step durations must stay within the baseline's shape (no order-of-magnitude regression on any step).
4. **Decide: keep or roll back.**
   - Keep: the after-receipt matches the baseline's verdict and the flag's own signal is quiet (ordering intact, drift quiet, backlog within SLO, escalation quiet — as applicable to that flag). Record the flag, the value, and both receipts, then move to the next flag.
   - Roll back: the verdict went `red`, the oracle mismatched, or a step regressed. Go to the rollback steps below now, before flipping anything else.
5. **Repeat from step 1 for the next flag**, with the baseline re-taken each time (each flag's baseline includes the previous flags kept).

Suggested order (dependency order): `SUBSTRATE_LOOP_EVENTORDER`, `SUBSTRATE_LOOP_FANOUT`, `SUBSTRATE_LOOP_CLOCK`, `SUBSTRATE_LOOP_FIREHOSE`, `SUBSTRATE_LOOP_CACHE`, `SUBSTRATE_LOOP_GRAPHSEARCH`, `SUBSTRATE_LOOP_WAVES`, `SUBSTRATE_LOOP_RECALL`, `SUBSTRATE_LOOP_ANCHOR`. The anchor flag goes last: it is the only one whose on-path touches the chain, and an unreachable chain is a backlog, never an error (see `docs/runbooks/loop-reanchor.md` section 3).

## Rollback

1. Set the single flipped flag back to its pre-flip value (unset, or the value it held before step 2) via `scripts/loop-flag-flip.ts`. Do not touch any other flag.
2. Restart the substrate-mcp unit and confirm the value is live.
3. Re-run `scripts/loop-canary.ts`. The receipt must match the baseline from step 1 (verdict, per-store status, oracle).
4. If the receipt matches: the rollback is complete. Record which flag was rolled back, to what value, and both receipts.
5. If the receipt still mismatches: a second problem is present. Stop following this runbook and switch to `docs/runbooks/loop-rollback.md`, which covers ceasing emission and consumption when flags no longer contain the fault.

## What is never done during a flip

- Never flip two flags in one cycle, even when the second looks unrelated.
- Never flip a flag to "see what happens" without the baseline canary run first.
- Never edit the unit env by hand-editing files the flip tool owns; use `scripts/loop-flag-flip.ts` so the name and value are validated against the registry.
- Never treat a canary `red` after a flip as noise; roll back and investigate from the baseline.
- Never publish or execute a flip without the operator's explicit approval (HITL). The tools prepare and measure; the operator decides.
