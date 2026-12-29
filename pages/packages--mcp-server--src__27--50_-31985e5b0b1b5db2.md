<!-- openwiki:v1 {"module":"packages/mcp-server/src (27/50)","sourcesHash":"9f7828f7370b352045f05d316ffb1daa0728025ad2ee1863024eaf3b3fa17611","sourceSha":"5cc60aa12e9404d78ebb4df63415d4b206d71eb7","sources":["packages/mcp-server/src/loop-anchor-economics.ts","packages/mcp-server/src/loop-anchor-submit.ts","packages/mcp-server/src/loop-anchor-verify.ts","packages/mcp-server/src/loop-board.ts","packages/mcp-server/src/loop-budget.ts","packages/mcp-server/src/loop-canary.ts","packages/mcp-server/src/loop-clock-write.ts","packages/mcp-server/src/loop-clock.ts","packages/mcp-server/src/loop-conformance-seed.ts","packages/mcp-server/src/loop-conformance.fixtures.ts"]} -->
# packages/mcp-server/src (27/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides pure loop telemetry, anchoring, budgeting, canary, and conformance logic, plus gated writes and a canary CLI.

## Interface

- `packages/mcp-server/src/loop-anchor-economics.ts` exports `anchorLag`, `anchorBacklogAlarm`, `anchorCost`, `hasAnchorGap`, `anchorGapAlert`, `anchorAutomation`, `anchorEconomicsSection`, and constants including `ANCHOR_LAG_SLO_MS`, `ANCHOR_BACKLOG_LIMIT`, `ANCHOR_GAP_LIMIT_HOURS`, `ANCHOR_GAP_SUBJECT`, and `ANCHOR_ECONOMICS_TITLE`. Inputs and `nowMs` are supplied by callers.
- `packages/mcp-server/src/loop-anchor-submit.ts` exports `submitAnchorBatch`, `verifyAnchorHistory`, `LOOP_ANCHOR_FLAG`, and the injected `AnchorSubmitter` type. `packages/mcp-server/src/loop-anchor-verify.ts` exports `proveInBatch`, `proveOutBatch`, `shipCitation`, and `mapChainVerdict`.
- `packages/mcp-server/src/loop-board.ts` exports deterministic query functions `boardNode`, `boardStuckNodes`, `boardHotNodes`, `boardSlowestGates`, `boardAnchorBacklog`, `boardIngestLag`, `boardHtilQueue`, `boardHtilExpired`, `boardPendingSteering`, `boardExpiredDirectives`, `steeringSection`, `composeBriefSectionsInOrder`, `boardConformanceFailures`, and `boardCorpusRollups`. Items carry a `query` id and the `inputs` used.
- `packages/mcp-server/src/loop-clock.ts` exports the `loop_transitions` DDL constants, `aggregateClock`, `percentileNearestRank`, `ingestLagAlarm`, `computeSlaBurn`, `HTIL_THRESHOLDS_MS`, and `INGEST_LAG_THRESHOLD_MS`. `packages/mcp-server/src/loop-clock-write.ts` exports `clockInsertSql`, `loopClockEnabled`, `insertClockEvent`, and `LOOP_CLOCK_ENV`.
- `packages/mcp-server/src/loop-budget.ts` exports `parseBudgetInput`, `foldBudgets`, `evaluateBudget`, `loopBudgetFromEnv`, `budgetSessionOf`, `budgetHaltSignature`, and budget constants. `packages/mcp-server/src/loop-canary.ts` exports `canaryGate`, `canarySplit`, `evaluateLoopCanary`, `parseLoopCanaryFixture`, `formatLoopCanaryReport`, `main`, the default fixture, and store constants.
- `packages/mcp-server/src/loop-conformance.fixtures.ts` exports pinned digests and the `UT_CONFORMANCE_CORPUS`, `UT_LOOP_CONTRACT`, and `UT_GUARD_CATALOGUE` objects. `packages/mcp-server/src/loop-conformance-seed.ts` exports registration data, `SUBSTRATE_STATE_MAPPINGS`, `SUBSTRATE_MAPPING_NOTES`, and `substrateMappedTable`.

## Contracts

- `anchorBacklogAlarm` alarms when oldest age is strictly greater than `sloMs` or count is strictly greater than `batchLimit`; empty input returns count `0`, age `0`, and no alarm. `hasAnchorGap` requires a non-null lag strictly greater than 2. `anchorGapAlert` also returns `null` for non-finite `nowMs`.
- `anchorAutomation` returns quiet `skip` findings for null state, disabled automation, an unclosed hour, or an already-landed hour. A due blocked hour returns exactly one finding: `warn` for rate limiting or backlog alarm, `error` for `lastFailure`. Otherwise it returns `submit`. Exceptions return `skip` with no finding. `anchorEconomicsSection` returns `""` for null input or exceptions.
- `submitAnchorBatch` does not call the submitter when `dryRun` is set or the flag is off; submitter exceptions return `{error, dryRun: false}`. `verifyAnchorHistory` gives chain values precedence, lists unanswered hours in `gaps`, names disagreements in `correctionCause`, and returns an empty history on exceptions.
- `proveInBatch` returns `proof: null` for an absent leaf; a present leaf whose verification fails returns that proof with `inBatch: false`. `proveOutBatch` distinguishes those cases by `reason`. `mapChainVerdict` maps `ok`, `reset-suspected`, `chain-unreachable`, and `signature-missing`, with any other value falling through to `backlog`.
- Board functions clamp limits to non-negative integers, discard non-finite measures where specified, and sort by descending measure with ascending text tie-breaks. Stuck and ingest breaches use strict `>` comparisons.
- `parseBudgetInput` rejects invalid phase ids, non-positive or excessive limits, limits with `clear`, and non-clear input with no limits. `foldBudgets` ignores non-`loop.budget.set` rows, invalid scopes, and records with no positive limits; later rows replace earlier scopes and `clear` deletes them. `evaluateBudget` is `exceeded` at ratio `>= 1`, `warn` at `>= 0.8`, and sets `halt_at: "next-seam"` only when exceeded.
- `canaryGate` uses FNV-1a modulo 100 and compares bucket `<​ pct` after clamping percentage to 0–100, with non-finite treated as 0. `evaluateLoopCanary` records duplicate nodes or links, unknown stores, and missing link endpoints as failures.
- `clockInsertSql` returns one constant SQL string with nine bound parameters. `insertClockEvent` returns `{applied: false}` without calling the store when gated off, and returns the caught error name without throwing.
- `aggregateClock` and `computeSlaBurn` copy and sort their inputs rather than mutating them. SLA status is `not-due` without a due state, `unknown` for missing or future gate entry, `breached` when wait is strictly above threshold, `approaching` at ratio `>= 0.8`, otherwise `healthy`.

## Connections

- `packages/mcp-server/src/loop-anchor-submit.ts` and `packages/mcp-server/src/loop-budget.ts` depend on `envFlag` from `packages/mcp-server/src/env-flag.ts`; the former also imports the `LoopAnchorRecord` type from `packages/mcp-server/src/loop-notary.ts`.
- `packages/mcp-server/src/loop-anchor-verify.ts` imports Merkle functions and `ChainVerdict` from `@​substrate/ledger`. `packages/mcp-server/src/loop-board.ts` imports `TERMINAL_STATES` from `packages/graph/src/frontier.ts` and the `LoopGraphNode` type from `packages/mcp-server/src/loop-graph.ts`.
- `packages/mcp-server/src/loop-clock.ts` imports `LOOP_PHASES` from `packages/mcp-server/src/loop-event.ts`; `packages/mcp-server/src/loop-clock-write.ts` imports its `LoopTransition` type. `packages/mcp-server/src/loop-conformance-seed.ts` depends on `packages/mcp-server/src/loop-contract-registry.ts`, `packages/mcp-server/src/loop-conformance.fixtures.ts`, and `packages/mcp-server/src/loop-phase-states.ts`.
- Only `packages/mcp-server/src/loop-canary.ts` imports `node:fs`, and only its module-main path supplies `readFileSync` to `main`.

## Review notes

- Check boundary changes separately: board, anchor, and clock thresholds generally use `>`, while budget states, hot nodes, and SLA approaching use `>=`.
- Preserve fail-open behavior and exact finding counts in `anchorAutomation`, `anchorEconomicsSection`, `submitAnchorBatch`, `verifyAnchorHistory`, and `insertClockEvent`; several callers distinguish silent skips from findings.
- Verify deterministic ordering, duplicate handling, Map-versus-record inputs, and totals inclusion when changing `packages/mcp-server/src/loop-board.ts` or `packages/mcp-server/src/loop-canary.ts`.
- When fixture bytes or mappings change, check the pinned digests in `packages/mcp-server/src/loop-conformance.fixtures.ts` and the digest recomputed by `substrateMappedTable`.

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
- `packages/mcp-server/src/loop-clock-write.ts`
- `packages/mcp-server/src/loop-clock.ts`
- `packages/mcp-server/src/loop-conformance-seed.ts`
- `packages/mcp-server/src/loop-conformance.fixtures.ts`
