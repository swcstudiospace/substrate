<!-- openwiki:v1 {"module":"packages/mcp-server/src (28/52)","sourcesHash":"fbe8fc026b69597c5e123ea9ba7f0911aa719421727b6787cada41b8f75ae019","sourceSha":"be719f13bbfeff71c5560aeace9a615a204a9f2a","sources":["packages/mcp-server/src/loop-anchor-economics.ts","packages/mcp-server/src/loop-anchor-submit.ts","packages/mcp-server/src/loop-anchor-verify.ts","packages/mcp-server/src/loop-board.ts","packages/mcp-server/src/loop-budget.ts","packages/mcp-server/src/loop-canary.ts","packages/mcp-server/src/loop-clock.ts","packages/mcp-server/src/loop-conformance-seed.ts","packages/mcp-server/src/loop-conformance.fixtures.ts"]} -->
# packages/mcp-server/src (28/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides pure loop-operations logic for anchor economics, submission and verification, board queries, budgets, canary gating, clock aggregation, and conformance seed data.

## Interface

- `packages/mcp-server/src/loop-anchor-economics.ts` exports `ANCHOR_LAG_SLO_MS`, `ANCHOR_BACKLOG_LIMIT`, `ANCHOR_GAP_LIMIT_HOURS`, `ANCHOR_GAP_SUBJECT`, `ANCHOR_ECONOMICS_TITLE`, types `AnchorLagInput`, `PendingBatch`, `AnchorBacklog`, `AnchorCostInput`, `AnchorCost`, `AnchorGapInput`, `AnchorGapAlert`, `AnchorFindingSeverity`, `AnchorBoardFinding`, `AnchorEconomicsState`, `AnchorAutomationDecision`, `AnchorEconomicsView`, and functions `anchorLag`, `anchorBacklogAlarm`, `anchorCost`, `hasAnchorGap`, `anchorGapAlert`, `anchorAutomation`, `anchorEconomicsSection`.
- `packages/mcp-server/src/loop-anchor-submit.ts` exports `LOOP_ANCHOR_FLAG`, types `AnchorSubmitter`, `SubmitAnchorBatchInput`, `AnchorSubmitResult`, `AnchorHistoryTableRow`, `AnchorHistoryChainCheck`, `AnchorHistoryHour`, `AnchorHistory`, and functions `submitAnchorBatch`, `verifyAnchorHistory`; callers inject the submitter and chain view.
- `packages/mcp-server/src/loop-anchor-verify.ts` exports types `AnchorBatch`, `ProveInResult`, `ProveOutResult`, `ShipCitationInput`, `ShipCitation`, `ChainVerdictAction`, `ChainVerdictMapping` and functions `proveInBatch`, `proveOutBatch`, `shipCitation`, `mapChainVerdict`.
- `packages/mcp-server/src/loop-board.ts` exports threshold/limit constants, `BoardQueryId` and result/item types, plus `boardNode`, `boardStuckNodes`, `boardHotNodes`, `boardSlowestGates`, `boardAnchorBacklog`, `boardIngestLag`, `boardHtilQueue`, `boardHtilExpired`, `boardPendingSteering`, `boardExpiredDirectives`, `steeringSection`, `composeBriefSectionsInOrder`, `boardConformanceFailures`, `boardCorpusRollups`, with `STEERING_TITLE` and `BRIEF_SECTION_ORDER`.
- `packages/mcp-server/src/loop-budget.ts` exports `BUDGET_SET_ACTION`, `BUDGET_SESSION_PREFIX`, `BUDGET_WARN_RATIO`, `BUDGET_READ_LIMIT`, `budgetSessionOf`, `loopBudgetFromEnv`, `parseBudgetInput`, `foldBudgets`, `evaluateBudget`, `budgetHaltSignature` and budget types.
- `packages/mcp-server/src/loop-canary.ts` exports `canaryGate`, `canarySplit`, `LOOP_CANARY_STORES`, `DEFAULT_LOOP_CANARY_FIXTURE`, `LOOP_CANARY_MISSED_RUN_THRESHOLD_MS`, `isLoopCanaryStore`, `evaluateLoopCanary`, `formatLoopCanaryReport`, `LOOP_CANARY_USAGE`, `LoopCanaryUsageError`, `parseLoopCanaryFixture`, `main` and canary types.
- `packages/mcp-server/src/loop-clock.ts` exports `HTIL_THRESHOLDS_MS`, `INGEST_LAG_THRESHOLD_MS`, `SLA_BURN_APPROACHING_RATIO`, types for transitions, gate waits, percentiles and burn, and functions `percentileNearestRank`, `aggregateClock`, `ingestLagAlarm`, `computeSlaBurn`.
- `packages/mcp-server/src/loop-conformance-seed.ts` exports `LOOP_CONTRACT_UT_ID`, `LOOP_CONTRACT_UT_ADMISSION`, `LOOP_CONTRACT_CORPUS_VERSION`, `UT_CORPUS_SOURCE`, `UT_CORPUS_REGISTRATION`, `SUBSTRATE_STATE_MAPPINGS`, `SUBSTRATE_MAPPING_NOTES`, `substrateMappedTable`.
- `packages/mcp-server/src/loop-conformance.fixtures.ts` exports digest constants `UT_CONFORMANCE_CORPUS_DIGEST`, `UT_LOOP_CONTRACT_DIGEST`, `UT_GUARD_CATALOGUE_DIGEST` and data objects `UT_CONFORMANCE_CORPUS`, `UT_LOOP_CONTRACT`, `UT_GUARD_CATALOGUE`.

## Contracts

- `anchorLag` returns `anchoredAtMs - gateAtMs` without clamping. `anchorBacklogAlarm` alarms when `oldestAgeMs > sloMs` or `count > batchLimit`; empty input returns count `0`, age `0`, `alarmed: false`.
- `hasAnchorGap` is false for `null` and true only when `lagHours > ANCHOR_GAP_LIMIT_HOURS`. `anchorGapAlert` returns `null` for no gap or non-finite `nowMs`.
- `anchorAutomation` returns `submit` only when enabled, closed, not already landed, not rate-limited, backlog not alarmed, and `lastFailure` is `null`; blocked due hours return one finding, quiet skips and caught exceptions return `skip` with no findings. `anchorEconomicsSection` returns `""` for nullish input or on throw.
- `submitAnchorBatch` does not call the submitter when `dryRun` is true or `envFlag(env[LOOP_ANCHOR_FLAG])` is false; submitter exceptions become `{error, dryRun: false}`.
- `verifyAnchorHistory` lets chain values override table values, records disagreements as corrections, keeps table values for chain gaps, sorts hours, and returns an empty history on throw.
- `proveInBatch`/`proveOutBatch` return `inBatch: false` with `proof: null` for absent leaves; present leaves are checked via the ledger proof functions against `rootHex` and leaf count. `mapChainVerdict` maps `ok` to `ok`, `reset-suspected` to `reanchor-runbook`, other shown cases and the fallthrough to `backlog`.
- Board functions clamp limits to non-negative integers, skip non-finite numeric entries where coded, stamp `query` and `inputs`, and sort by descending measure with ascending id tie-breaks except where a function specifies oldest-first, burn-first, or project order. `boardStuckNodes` requires `ageMs > thresholdMs`; `boardIngestLag` breaches only when `p95Ms > breachThresholdMs`.
- `parseBudgetInput` rejects invalid phase node ids, non-positive or over-max limits, `clear` with limits, and non-clear input with no limits. `foldBudgets` skips rows whose action, scope, or limits are unreadable and deletes scopes on `clear`. `evaluateBudget` uses `used >= 1` for `exceeded`, `>= 0.8` for `warn`, and sets `halt_at: "next-seam"` only when exceeded.
- `canaryGate` uses FNV-1a modulo 100 and clamps non-finite percentage to `0`; `canarySplit` preserves duplicates and sorts both sides. `evaluateLoopCanary` fails duplicate ids, unknown stores, and missing link endpoints; `main` returns `0` green, `1` red, `2` for usage or fixture errors.
- `aggregateClock` groups by graph/node, orders by timestamp then `seq`, uses nearest-rank percentiles, and counts gate burn only when `waitMs > thresholdMs`. `computeSlaBurn` returns `not-due` for empty due state, `unknown` for missing or future gate entry, `breached` when strictly over threshold, and `approaching` at ratio `>= 0.8`.

## Connections

- `loop-anchor-submit.ts` depends on `envFlag` from `packages/mcp-server/src/env-flag.ts` and the `LoopAnchorRecord` type from `packages/mcp-server/src/loop-notary.ts`; `loop-budget.ts` also uses `envFlag`.
- `loop-anchor-verify.ts` imports `ChainVerdict`, `MerkleProofHex`, `merkleProofHex`, and `verifyMerkleProofAgainstCommitment` from `@​substrate/ledger`.
- `loop-board.ts` imports `TERMINAL_STATES` from `packages/graph/src/frontier.ts` and the `LoopGraphNode` type from `packages/mcp-server/src/loop-graph.ts`. `loop-clock.ts` imports `LOOP_PHASES` from `packages/mcp-server/src/loop-event.ts`.
- `loop-conformance-seed.ts` imports `publisherDigest` from `packages/mcp-server/src/loop-contract-registry.ts`, fixture data and digests from `packages/mcp-server/src/loop-conformance.fixtures.ts`, and `LOOP_PHASE_STATES`, `PHASE_TRANSITIONS`, `LoopPhaseState` from `packages/mcp-server/src/loop-phase-states.ts`.
- `loop-canary.ts` imports `readFileSync` from `node:fs` only for the module-main injection; its exported `main` receives I/O through `LoopCanaryIo`.

## Review notes

- Check strictness changes at thresholds: backlog, gap, stuck, ingest, budget, HTIL, and canary boundaries mix `>` and `>=`.
- Check fail-open catches in `anchorAutomation`, `anchorEconomicsSection`, `verifyAnchorHistory`, and `steeringSection` do not hide due-hour findings or convert unavailable data into success-shaped output.
- Check ordering and tie-breaks in board, clock, canary, and corpus functions remain deterministic for equal measures.
- Check `submitAnchorBatch` still calls the injected submitter exactly once with `record.rootHex` when enabled, and never when dry-run or flag-off.
- Check fixture digest constants in `loop-conformance.fixtures.ts` still match the embedded `digest` fields, and `substrateMappedTable` still derives transitions only from `PHASE_TRANSITIONS` edges present in its event map.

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

- `packages/mcp-server/src/loop-anchor-economics.ts`
- `packages/mcp-server/src/loop-anchor-submit.ts`
- `packages/mcp-server/src/loop-anchor-verify.ts`
- `packages/mcp-server/src/loop-board.ts`
- `packages/mcp-server/src/loop-budget.ts`
- `packages/mcp-server/src/loop-canary.ts`
- `packages/mcp-server/src/loop-clock.ts`
- `packages/mcp-server/src/loop-conformance-seed.ts`
- `packages/mcp-server/src/loop-conformance.fixtures.ts`
