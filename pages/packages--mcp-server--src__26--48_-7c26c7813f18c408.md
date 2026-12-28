<!-- openwiki:v1 {"module":"packages/mcp-server/src (26/48)","sourcesHash":"f6ed0fe26d4cf5dfeb9db28c15622ae840057b3fc59b17a89b065abdf7c868fc","sourceSha":"01b24dcecb195ca3d5d85743b2ff76a7c23f634d","sources":["packages/mcp-server/src/loop-admission.ts","packages/mcp-server/src/loop-anchor-batch.ts","packages/mcp-server/src/loop-anchor-economics.ts","packages/mcp-server/src/loop-anchor-submit.ts","packages/mcp-server/src/loop-anchor-verify.ts","packages/mcp-server/src/loop-board.ts","packages/mcp-server/src/loop-budget.ts","packages/mcp-server/src/loop-canary.ts","packages/mcp-server/src/loop-clock-write.ts","packages/mcp-server/src/loop-clock.ts","packages/mcp-server/src/loop-conformance-seed.ts"]} -->
# packages/mcp-server/src (26/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This collection provides pure loop admission, anchor, board, budget, canary, and clock logic for the GSPL loop in `packages/mcp-server/src`.

## Interface

- `packages/mcp-server/src/loop-admission.ts`: exports `hostPressure`, `loopAdmission`, `recordOnlyReason`, `laneLeaseFence`, `laneLeaseLedgerNote`, `laneRollbackRefusal`, threshold constants, and admission, pressure, and lane-fence types. No external call sites are shown in the given sources.
- `packages/mcp-server/src/loop-anchor-batch.ts`: exports `recommendBatchSize`, `anchorBatchPlan`, `BatchSizeInput`, `AnchorBatchPlan`, `BATCH_GROW_LAG_MS`, and `BATCH_SHRINK_LAG_MS`.
- `packages/mcp-server/src/loop-anchor-economics.ts`: exports `anchorLag`, `anchorBacklogAlarm`, `anchorCost`, `hasAnchorGap`, `anchorGapAlert`, `anchorAutomation`, `anchorEconomicsSection`, related types, and lag, backlog, gap, subject, and title constants.
- `packages/mcp-server/src/loop-anchor-submit.ts`: exports `submitAnchorBatch`, `verifyAnchorHistory`, `LOOP_ANCHOR_FLAG`, `AnchorSubmitter`, and submission and history types.
- `packages/mcp-server/src/loop-anchor-verify.ts`: exports `proveInBatch`, `proveOutBatch`, `shipCitation`, `mapChainVerdict`, and batch, proof, citation, and verdict-mapping types.
- `packages/mcp-server/src/loop-board.ts`: exports `boardNode`, `boardStuckNodes`, `boardHotNodes`, `boardSlowestGates`, `boardAnchorBacklog`, `boardIngestLag`, `boardHtilQueue`, `boardHtilExpired`, `boardPendingSteering`, `boardExpiredDirectives`, `steeringSection`, `composeBriefSectionsInOrder`, `boardConformanceFailures`, `boardCorpusRollups`, board constants, and result/input types.
- `packages/mcp-server/src/loop-budget.ts`: exports `budgetSessionOf`, `loopBudgetFromEnv`, `parseBudgetInput`, `foldBudgets`, `evaluateBudget`, `budgetHaltSignature`, budget constants, and budget, spent, and status types.
- `packages/mcp-server/src/loop-canary.ts`: exports `canaryGate`, `canarySplit`, `isLoopCanaryStore`, `evaluateLoopCanary`, `formatLoopCanaryReport`, `parseLoopCanaryFixture`, `main`, `LoopCanaryUsageError`, canary constants, the default fixture, and related types.
- `packages/mcp-server/src/loop-clock-write.ts`: exports `clockInsertSql`, `loopClockEnabled`, `insertClockEvent`, `LOOP_CLOCK_ENV`, `LoopClockStore`, and `InsertClockResult`.
- `packages/mcp-server/src/loop-clock.ts`: exports `aggregateClock`, `percentileNearestRank`, `ingestLagAlarm`, `computeSlaBurn`, clock DDL strings, HTIL and ingest constants, and transition, gate, aggregate, and SLA types.
- `packages/mcp-server/src/loop-conformance-seed.ts`: exports corpus registration data, source data, state mappings, mapping notes, seed constants, and `substrateMappedTable`.

## Contracts

- `hostPressure` returns `"high"` only when `diskFreePct <​ 10` or `loadAvg > 8`; exact boundary values return `"normal"`. In `loopAdmission`, `off` always allows, `shadow` always allows with `shadow: true`, and `enforce` returns `record-only` only for non-`record` operations under high pressure. `pauseRecall` and `pauseAnchor` are both true exactly when pressure is high and mode is not `off`.
- `laneLeaseFence` refuses `session_rollback` before lease checks. Other actions are refused as `unheld`, `expired`, `holder-mismatch`, or `lease-mismatch` in that order; admission requires a held, unexpired lease, exact holder match, and presented lease id equal to the stored lease id.
- `recommendBatchSize` orders inverted bounds, floors finite `pending`, halves above `1_800_000` ms lag, doubles below `300_000` ms lag, and clamps to the ordered bounds; non-finite `pending` falls back to the lower bound. `anchorBatchPlan` anchors at most `ANCHOR_BACKLOG_LIMIT` and puts the surplus in `wait`.
- `anchorBacklogAlarm` alarms when oldest age exceeds `sloMs` or count exceeds `batchLimit`. `anchorGapAlert` returns null unless lag exceeds `2` hours and `nowMs` is finite. `anchorAutomation` returns `skip` with no findings for missing state, disabled automation, unclosed hours, and already-landed hours; rate limit, alarmed backlog, and non-null `lastFailure` each return `skip` with exactly one finding; exceptions return `skip` with no findings.
- `submitAnchorBatch` does not call the submitter when `dryRun` is true or `SUBSTRATE_LOOP_ANCHOR` is not `1`, `true`, `yes`, or `on` case-insensitively; submitter exceptions return `error` instead of throwing. `verifyAnchorHistory` lets chain values override table values, preserves table values for chain gaps, sorts hours, and returns an empty history on exceptions.
- `proveInBatch` and `proveOutBatch` return `proof: null` and `inBatch: false` for absent leaves; a present leaf that fails verification returns the proof with `inBatch: false`. `mapChainVerdict` maps `ok` to `ok`, `reset-suspected` to `reanchor-runbook`, `chain-unreachable` and `signature-missing` to `backlog`, and any other value to `backlog`.
- Board functions stamp results with query ids and inputs, clamp limits to non-negative integers, skip non-finite table values where implemented, and sort deterministically by descending measure then ascending id. `steeringSection` returns a degraded section for null, non-array, throwing, or otherwise failing directive inputs. `boardCorpusRollups` aggregates graphs only under their own project and always appends a totals item.
- `parseBudgetInput` rejects invalid phase node ids, non-positive or over-maximum limits, limits with `clear`, and non-clear requests with no limits. `foldBudgets` skips non-`loop.budget.set` rows, invalid scopes, and rows with no positive limits; later rows overwrite earlier rows and `clear` deletes a scope. `evaluateBudget` marks state `exceeded` at `used >= 1`, `warn` at `used >= 0.8`, and sets `halt_at: "next-seam"` only when exceeded.
- `canaryGate` uses FNV-1a modulo 100 with percentage clamped to `0..100`; non-finite percentages behave as `0`. `evaluateLoopCanary` is `red` for duplicate node or link ids, unknown stores, or missing link endpoints. `main` returns `0` for green or help, `1` for red, and `2` for argument or fixture errors.
- `clockInsertSql` returns constant SQL with nine bound parameters. `insertClockEvent` returns `{ applied: false }` without calling the store when `SUBSTRATE_LOOP_CLOCK` is off; store errors return `applied: false` with the error name. `aggregateClock` does not mutate inputs, groups by graph and node, and orders by timestamp then `seq`. `computeSlaBurn` returns `not-due` for empty due state, `unknown` for missing or future gate entry, `breached` for wait strictly over threshold, and `approaching` at ratio `>= 0.8`.

## Connections

- `packages/mcp-server/src/loop-admission.ts` imports `AdmissionMode` from `packages/mcp-server/src/admission.ts` and `leaseState`, `sameHolder`, `LeaseHolder`, and `LeaseSnapshot` from `packages/mcp-server/src/lease.ts`.
- `packages/mcp-server/src/loop-anchor-batch.ts` imports `ANCHOR_BACKLOG_LIMIT` from `packages/mcp-server/src/loop-anchor-economics.ts`.
- `packages/mcp-server/src/loop-anchor-submit.ts` imports `LoopAnchorRecord` from `packages/mcp-server/src/loop-notary.ts`.
- `packages/mcp-server/src/loop-anchor-verify.ts` imports `ChainVerdict`, `MerkleProofHex`, `merkleProofHex`, and `verifyMerkleProofAgainstCommitment` from `@​substrate/ledger`.
- `packages/mcp-server/src/loop-board.ts` imports `TERMINAL_STATES` from `packages/graph/src/frontier.ts` and `LoopGraphNode` from `packages/mcp-server/src/loop-graph.ts`.
- `packages/mcp-server/src/loop-clock-write.ts` imports `LoopTransition` from `packages/mcp-server/src/loop-clock.ts`; `packages/mcp-server/src/loop-clock.ts` imports `LOOP_PHASES` from `packages/mcp-server/src/loop-event.ts`.
- `packages/mcp-server/src/loop-canary.ts` imports `readFileSync` from `node:fs` only for the module main; `main` receives I/O through `LoopCanaryIo`.
- `packages/mcp-server/src/loop-conformance-seed.ts` imports `publisherDigest` from `packages/mcp-server/src/loop-contract-registry.ts`, corpus and digest fixtures from `packages/mcp-server/src/loop-conformance.fixtures.ts`, and phase states and transitions from `packages/mcp-server/src/loop-phase-states.ts`.

## Review notes

- Check boundary changes carefully: strict versus non-strict comparisons drive pressure, stuck, backlog, ingest, SLA, budget, and batch behaviour.
- Check that `shadow` admission keeps decision `allow` while preserving enforce-equivalent pause flags, and that lane-fence refusal ordering remains rollback, free, expired, holder, then lease id.
- Check fail-open paths in `anchorAutomation`, `anchorEconomicsSection`, `verifyAnchorHistory`, `steeringSection`, and `insertClockEvent`, since exceptions are converted into skip, empty, degraded, or not-applied results.
- Check toggle parsing differences: budget enablement requires exactly `on`, while clock and anchor submission accept `1`, `true`, `yes`, or `on`.
- Check deterministic ordering and tie-breaking in board, budget-adjacent, clock, and corpus outputs when adding fields or changing sort keys.
- Check that `substrateMappedTable` still derives transitions from `PHASE_TRANSITIONS` and omits edges without a mapped event rather than inventing transitions.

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
