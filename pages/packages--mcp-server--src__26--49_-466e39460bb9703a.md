<!-- openwiki:v1 {"module":"packages/mcp-server/src (26/49)","sourcesHash":"80b3ca52f8e74e9491281d4c4a7e26d6e3ea5c190a66029cbedd1791054c93f5","sourceSha":"b128a95d61b4f4f78008cae3ef044cf2c984f6e9","sources":["packages/mcp-server/src/loop-admission.ts","packages/mcp-server/src/loop-anchor-batch.ts","packages/mcp-server/src/loop-anchor-economics.ts","packages/mcp-server/src/loop-anchor-submit.ts","packages/mcp-server/src/loop-anchor-verify.ts","packages/mcp-server/src/loop-board.ts","packages/mcp-server/src/loop-budget.ts","packages/mcp-server/src/loop-canary.ts","packages/mcp-server/src/loop-clock-write.ts","packages/mcp-server/src/loop-clock.ts","packages/mcp-server/src/loop-conformance-seed.ts"]} -->
# packages/mcp-server/src (26/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides pure policy, aggregation, and read-only query logic for the GSPL loop's admission, anchoring, budgeting, clock, board, canary, and conformance-seed data.

## Interface

- `packages/mcp-server/src/loop-admission.ts` exports `hostPressure`, `loopAdmission`, `recordOnlyReason`, `laneLeaseFence`, `laneLeaseLedgerNote`, `laneRollbackRefusal`, pressure thresholds, and related types. No external callers are shown; `laneLeaseFence` internally calls the other two refusal/note helpers.
- `packages/mcp-server/src/loop-anchor-batch.ts` exports `recommendBatchSize` and `anchorBatchPlan`, plus `BATCH_GROW_LAG_MS` and `BATCH_SHRINK_LAG_MS`.
- `packages/mcp-server/src/loop-anchor-economics.ts` exports `anchorLag`, `anchorBacklogAlarm`, `anchorCost`, `hasAnchorGap`, `anchorGapAlert`, `anchorAutomation`, `anchorEconomicsSection`, and lag, backlog, gap, and title constants.
- `packages/mcp-server/src/loop-anchor-submit.ts` exports `submitAnchorBatch`, `verifyAnchorHistory`, `LOOP_ANCHOR_FLAG`, and `AnchorSubmitter`.
- `packages/mcp-server/src/loop-anchor-verify.ts` exports `proveInBatch`, `proveOutBatch`, `shipCitation`, and `mapChainVerdict`.
- `packages/mcp-server/src/loop-board.ts` exports `boardNode`, `boardStuckNodes`, `boardHotNodes`, `boardSlowestGates`, `boardAnchorBacklog`, `boardIngestLag`, `boardHtilQueue`, `boardHtilExpired`, `boardPendingSteering`, `boardExpiredDirectives`, `steeringSection`, `composeBriefSectionsInOrder`, `boardConformanceFailures`, `boardCorpusRollups`, limits, `STEERING_TITLE`, and `BRIEF_SECTION_ORDER`.
- `packages/mcp-server/src/loop-budget.ts` exports `parseBudgetInput`, `foldBudgets`, `evaluateBudget`, `loopBudgetFromEnv`, `budgetSessionOf`, `budgetHaltSignature`, and budget constants.
- `packages/mcp-server/src/loop-canary.ts` exports `canaryGate`, `canarySplit`, `isLoopCanaryStore`, `evaluateLoopCanary`, `formatLoopCanaryReport`, `parseLoopCanaryFixture`, `main`, `LoopCanaryUsageError`, `DEFAULT_LOOP_CANARY_FIXTURE`, and store/threshold/usage constants; it also runs `main` when `import.meta.main`.
- `packages/mcp-server/src/loop-clock-write.ts` exports `clockInsertSql`, `loopClockEnabled`, and `insertClockEvent`.
- `packages/mcp-server/src/loop-clock.ts` exports `aggregateClock`, `percentileNearestRank`, `ingestLagAlarm`, `computeSlaBurn`, HTIL/ingest thresholds, and `loop_transitions` DDL constants.
- `packages/mcp-server/src/loop-conformance-seed.ts` exports `substrateMappedTable`, `UT_CORPUS_REGISTRATION`, `UT_CORPUS_SOURCE`, `SUBSTRATE_STATE_MAPPINGS`, `SUBSTRATE_MAPPING_NOTES`, and contract/corpus constants.

## Contracts

- `hostPressure` returns `"high"` only for `diskFreePct <​ 10` or `loadAvg > 8`. In `loopAdmission`, `off` always allows with no pauses; `shadow` always allows with `shadow: true` and pause flags set from pressure; otherwise high pressure makes `recall`/`anchor` `record-only` while `record` allows, with both pause flags true.
- `laneLeaseFence` refuses `session_rollback` before any lease check. For checkpoint actions it checks, in order, `free` → `unheld`, `expired` → `expired`, holder inequality → `holder-mismatch`, and missing or unequal presented lease id → `lease-mismatch`; success requires `lease.lease_id` and returns it in `ledgerNote`.
- `recommendBatchSize` orders inverted bounds, floors finite `pending` or falls back to the lower bound for non-finite `pending`, halves above `1_800_000` ms lag, doubles below `300_000` ms, and clamps to the ordered bounds. `anchorBatchPlan` caps `toAnchor` at `ANCHOR_BACKLOG_LIMIT` and puts the remainder in `wait`.
- `anchorBacklogAlarm` alarms when oldest age is `> sloMs` or count is `> batchLimit`. `anchorAutomation` returns `skip` with no findings for nullish state, disabled, unclosed, or already-landed inputs; returns one finding for rate-limited, alarmed, or failed due hours; returns `submit` otherwise; exceptions return `skip` with no findings. `anchorEconomicsSection` returns `""` for nullish input or on exception.
- `submitAnchorBatch` does not call `submitter` when `dryRun` is true or the flag parses off, returning `{ dryRun: true }`; submitter exceptions return `{ error, dryRun: false }`. `verifyAnchorHistory` uses the chain value where present, records disagreements as corrections, lists chain-missing hours in `gaps`, and returns an empty history on exception.
- `proveInBatch`/`proveOutBatch` return `proof: null` for an absent leaf; a present leaf is verified against `rootHex` and leaf count. `mapChainVerdict` maps `ok` → `ok`, `reset-suspected` → `reanchor-runbook`, and `chain-unreachable`, `signature-missing`, and any other value → `backlog`.
- Board functions clamp limits to non-negative integers, skip non-finite table values, and use strict `>` for stuck, ingest-breach, conformance ordering inputs where coded. `steeringSection` returns the degraded two-line form for nullish, non-array, throwing-thunk, or otherwise failing inputs.
- `parseBudgetInput` rejects invalid `node_id`, non-positive, over-maximum, or non-integer values where integers are required, `clear` with limits, and a non-clear request with no limits. `foldBudgets` skips rows whose action, scope, or limits do not parse as coded, and deletes a scope on `clear`. `evaluateBudget` uses the worst limit ratio, with `>= 1` as `exceeded`, `>= 0.8` as `warn`, and `halt_at: "next-seam"` only when exceeded.
- `canaryGate` clamps percentage to `0..100`, treats non-finite percentage as `0`, and compares FNV-1a hash modulo 100 with `<​ pct`. `evaluateLoopCanary` collects duplicate-id, unknown-store, and missing-endpoint failures, derives `missedRun` from `lastSuccessMs`, and defaults `nowMs` to `Date.now()` when not supplied.
- `clockInsertSql` returns one constant SQL string with nine positional parameters. `insertClockEvent` returns `{ applied: false }` without calling the store when disabled, and converts store exceptions to `{ applied: false, error: <​error name> }`.
- `aggregateClock` groups by graph/node, orders by parsed `ts` then `seq`, computes nearest-rank percentiles, and counts loop-backs only when phase index strictly decreases versus the previous distinct phase. `computeSlaBurn` returns `not-due` for null/empty `dueState`, `unknown` for missing or future gate entry, `breached` for wait `> threshold`, `approaching` for ratio `>= 0.8`, else `healthy`.

## Connections

- `packages/mcp-server/src/loop-admission.ts` imports `AdmissionMode` from `packages/mcp-server/src/admission.ts` and `leaseState`, `sameHolder`, and lease types from `packages/mcp-server/src/lease.ts`.
- `packages/mcp-server/src/loop-anchor-batch.ts` imports `ANCHOR_BACKLOG_LIMIT` from `packages/mcp-server/src/loop-anchor-economics.ts`.
- `packages/mcp-server/src/loop-anchor-submit.ts` imports `envFlag` from `packages/mcp-server/src/env-flag.ts` and `LoopAnchorRecord` from `packages/mcp-server/src/loop-notary.ts`.
- `packages/mcp-server/src/loop-anchor-verify.ts` imports Merkle helpers and `ChainVerdict` from `@​substrate/ledger`.
- `packages/mcp-server/src/loop-board.ts` imports `TERMINAL_STATES` from `packages/graph/src/frontier.ts` and `LoopGraphNode` from `packages/mcp-server/src/loop-graph.ts`.
- `packages/mcp-server/src/loop-budget.ts` and `packages/mcp-server/src/loop-clock-write.ts` import `envFlag` from `packages/mcp-server/src/env-flag.ts`; the latter also imports `LoopTransition` from `packages/mcp-server/src/loop-clock.ts`.
- `packages/mcp-server/src/loop-clock.ts` imports `LOOP_PHASES` from `packages/mcp-server/src/loop-event.ts`.
- `packages/mcp-server/src/loop-canary.ts` imports `readFileSync` from `node:fs` only for the module-main fixture reader passed to `main`.
- `packages/mcp-server/src/loop-conformance-seed.ts` imports `publisherDigest` from `packages/mcp-server/src/loop-contract-registry.ts`, corpus/digest fixtures from `packages/mcp-server/src/loop-conformance.fixtures.ts`, and phase states/transitions from `packages/mcp-server/src/loop-phase-states.ts`.

## Review notes

- Check boundary changes explicitly: pressure thresholds, batch grow/shrink lags, backlog/SLO comparisons, budget warn/exceeded ratios, stuck and ingest thresholds, and SLA approaching/breached comparisons all use coded strict or inclusive inequalities.
- Check `loopAdmission` mode branching and `LaneLeaseFence` check order together; reordering lease checks changes the emitted `reason`.
- Check clamped and inverted bound handling in `recommendBatchSize`, `board*` limits, and `anchorBatchPlan` count coercion for arrays, non-finite numbers, and negative numbers.
- Check failure shapes: `anchorAutomation`, `anchorEconomicsSection`, `verifyAnchorHistory`, `submitAnchorBatch`, `insertClockEvent`, and `steeringSection` each convert some failures into return values rather than throws.
- Check deterministic ordering and tie-breaks in board outputs, `foldBudgets` scope replacement/deletion, and `boardCorpusRollups` totals construction.
- Check `clockInsertSql` keeps values in `params` and the SQL text unchanged; check DDL statement order in `LOOP_CLOCK_DDL_STATEMENTS`.
- Check canary CLI exit codes (`0` green/help, `1` red, `2` usage/fixture error) and fixture validation messages in `parseLoopCanaryFixture`.
- Check `substrateMappedTable` against `PHASE_TRANSITIONS`, `SUBSTRATE_STATE_MAPPINGS`, and `EVENT_FOR_EDGE`; edges without a mapped event are omitted from `transitions`.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/capsule.ts`
- `packages/cli/src/corpus/eval.ts`
- `packages/cli/src/docs/doc-refresh.ts`
- `packages/cli/src/docs/feedback.ts`
- `packages/cli/src/docs/ingest-all.ts`
- `packages/cli/src/index.ts`
- `packages/cli/src/lessons.ts`
- `packages/cli/src/migration-health.ts`
- `packages/cli/src/session/checkpoint.ts`
- `packages/cli/src/session/client.ts`
- `packages/cli/src/session/command.ts`
- `packages/cli/src/session/hook.ts`
- `packages/cli/src/session/omp-fork.ts`
- `packages/cli/src/session/pending.ts`
- `packages/cli/src/session/rollback.ts`
- `packages/cli/src/session/testkit.ts`
- `packages/cli/src/session/trigger-policy.ts`
- `packages/cli/src/worktree/command.ts`
- `packages/cli/src/worktree/merge-back.ts`
- `packages/cli/src/worktree/scope.ts`

## Files

- `packages/mcp-server/src/loop-admission.ts`
- `packages/mcp-server/src/loop-anchor-batch.ts`
- `packages/mcp-server/src/loop-anchor-economics.ts`
- `packages/mcp-server/src/loop-anchor-submit.ts`
- `packages/mcp-server/src/loop-anchor-verify.ts`
- `packages/mcp-server/src/loop-board.ts`
- `packages/mcp-server/src/loop-budget.ts`
- `packages/mcp-server/src/loop-canary.ts`
- `packages/mcp-server/src/loop-clock-write.ts`
- `packages/mcp-server/src/loop-clock.ts`
- `packages/mcp-server/src/loop-conformance-seed.ts`
