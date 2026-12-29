<!-- openwiki:v1 {"module":"packages/mcp-server/src (28/51)","sourcesHash":"ecc3490145239f2595067e13f0ce71c2be59ae7854dad0d0c7386c4314dddb88","sourceSha":"a3ca0bece40bc04d64bf9be3e91187023b8aa1f8","sources":["packages/mcp-server/src/loop-anchor-economics.ts","packages/mcp-server/src/loop-anchor-submit.ts","packages/mcp-server/src/loop-anchor-verify.ts","packages/mcp-server/src/loop-board.ts","packages/mcp-server/src/loop-budget.ts","packages/mcp-server/src/loop-canary.ts","packages/mcp-server/src/loop-clock.ts","packages/mcp-server/src/loop-conformance-seed.ts","packages/mcp-server/src/loop-conformance.fixtures.ts"]} -->
# packages/mcp-server/src (28/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides pure loop telemetry, anchoring economics and verification, board queries, budgets, canary checks, clock aggregation, and conformance fixtures.

## Interface

- `packages/mcp-server/src/loop-anchor-economics.ts`: exports `ANCHOR_LAG_SLO_MS`, `ANCHOR_BACKLOG_LIMIT`, `ANCHOR_GAP_LIMIT_HOURS`, `ANCHOR_GAP_SUBJECT`, `ANCHOR_ECONOMICS_TITLE`, `anchorLag`, `anchorBacklogAlarm`, `anchorCost`, `hasAnchorGap`, `anchorGapAlert`, `anchorAutomation`, and `anchorEconomicsSection`.
- `packages/mcp-server/src/loop-anchor-submit.ts`: exports `LOOP_ANCHOR_FLAG`, `submitAnchorBatch`, and `verifyAnchorHistory`, using an injected `AnchorSubmitter`.
- `packages/mcp-server/src/loop-anchor-verify.ts`: exports `proveInBatch`, `proveOutBatch`, `shipCitation`, and `mapChainVerdict`.
- `packages/mcp-server/src/loop-board.ts`: exports `boardNode`, `boardStuckNodes`, `boardHotNodes`, `boardSlowestGates`, `boardAnchorBacklog`, `boardIngestLag`, `boardHtilQueue`, `boardHtilExpired`, `boardPendingSteering`, `boardExpiredDirectives`, `steeringSection`, `composeBriefSectionsInOrder`, `boardConformanceFailures`, `boardCorpusRollups`, related constants, and `BRIEF_SECTION_ORDER`.
- `packages/mcp-server/src/loop-budget.ts`: exports `parseBudgetInput`, `foldBudgets`, `evaluateBudget`, `loopBudgetFromEnv`, `budgetSessionOf`, and `budgetHaltSignature`.
- `packages/mcp-server/src/loop-canary.ts`: exports `canaryGate`, `canarySplit`, `evaluateLoopCanary`, `parseLoopCanaryFixture`, `formatLoopCanaryReport`, `main`, `isLoopCanaryStore`, `LOOP_CANARY_STORES`, `DEFAULT_LOOP_CANARY_FIXTURE`, and `LoopCanaryUsageError`; its module main invokes `main`.
- `packages/mcp-server/src/loop-clock.ts`: exports `percentileNearestRank`, `aggregateClock`, `ingestLagAlarm`, `computeSlaBurn`, `HTIL_THRESHOLDS_MS`, `INGEST_LAG_THRESHOLD_MS`, and `SLA_BURN_APPROACHING_RATIO`.
- `packages/mcp-server/src/loop-conformance-seed.ts`: exports registration constants, `SUBSTRATE_STATE_MAPPINGS`, `SUBSTRATE_MAPPING_NOTES`, and `substrateMappedTable`.
- `packages/mcp-server/src/loop-conformance.fixtures.ts`: exports `UT_CONFORMANCE_CORPUS`, `UT_LOOP_CONTRACT`, `UT_GUARD_CATALOGUE`, and their digest constants. No external callers are shown in the supplied source beyond internal calls and the canary module main.

## Contracts

- `anchorLag` returns `anchoredAtMs - gateAtMs` without clamping. `anchorBacklogAlarm` alarms when oldest age is strictly greater than `sloMs` or count strictly greater than `batchLimit`; empty input returns count `0`, age `0`, and no alarm. `hasAnchorGap` is true only for non-null `lagHours > 2`; `anchorGapAlert` also returns null for non-finite `nowMs`.
- `anchorAutomation` checks, in order: missing state, disabled, unclosed hour, already landed, rate-limited, alarmed backlog, then non-null `lastFailure`. The first three blocking economic conditions produce one finding with severities `warn`, `warn`, and `error` respectively; earlier skips and malformed-state exceptions produce no findings. Otherwise it returns `submit`.
- `anchorEconomicsSection` returns an empty string for nullish input or any thrown error. `submitAnchorBatch` does not call the submitter when `dryRun` is true or the flag is off; submitter errors are returned as `error`, not thrown. `verifyAnchorHistory` gives chain values precedence, keeps table values for chain gaps, sorts hours, and returns an empty history on exception.
- `proveInBatch` returns a null proof for an absent leaf and returns the generated proof even when verification fails. `proveOutBatch` distinguishes those cases by `reason`. `mapChainVerdict` maps `ok`, `reset-suspected`, `chain-unreachable`, and `signature-missing`, with any other value falling through to `backlog`.
- Board functions clamp limits to non-negative integers, skip non-finite measures where specified, and order by descending measure with ascending identifier tie-breaks. Threshold comparisons for stuck nodes, ingest breach, and HTIL burn are strict; hot nodes use `>=`.
- `parseBudgetInput` rejects invalid node ids, non-positive or over-cap limits, `clear` combined with limits, and non-clear input without limits. `evaluateBudget` marks the worst limit `exceeded` at ratio `>= 1`, `warn` at `>= 0.8`, and sets `halt_at: "next-seam"` only when exceeded.
- `canaryGate` uses FNV-1a modulo 100 and compares bucket `<​ pct`, with `pct` clamped to 0..100 and non-finite treated as 0. `evaluateLoopCanary` records duplicate nodes/links, unknown stores, and missing endpoints as failures.
- `aggregateClock` and `computeSlaBurn` do not mutate inputs. SLA burn returns `not-due` without a due state, `unknown` for missing or future gate entry, `breached` for wait strictly above threshold, and `approaching` at ratio `>= 0.8`.

## Connections

`packages/mcp-server/src/loop-anchor-submit.ts` depends on `envFlag` from `packages/mcp-server/src/env-flag.ts` and the `LoopAnchorRecord` type from `packages/mcp-server/src/loop-notary.ts`. `packages/mcp-server/src/loop-anchor-verify.ts` imports Merkle functions and types from `@​substrate/ledger`. `packages/mcp-server/src/loop-board.ts` imports `TERMINAL_STATES` from `packages/graph/src/frontier.ts` and `LoopGraphNode` from `packages/mcp-server/src/loop-graph.ts`. `packages/mcp-server/src/loop-clock.ts` imports `LOOP_PHASES` from `packages/mcp-server/src/loop-event.ts`. `packages/mcp-server/src/loop-conformance-seed.ts` imports `publisherDigest`, fixtures, and phase-state tables from sibling modules. Only `packages/mcp-server/src/loop-canary.ts` imports `node:fs`, in its module-main wiring.

## Review notes

Check boundary cases at equality for backlog, gap, budget, burn, stuck, and ingest thresholds; preserve `anchorAutomation` check precedence and exactly-one-finding behaviour; verify fail-open empty results do not hide malformed input unexpectedly; confirm chain-precedence and gap handling in `verifyAnchorHistory`; test absent-leaf versus failed-proof paths separately; keep board ordering and limit clamping deterministic; and when fixtures or phase transitions change, check digest constants and that `substrateMappedTable` still omits edges absent from `EVENT_FOR_EDGE` rather than inventing transitions.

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
