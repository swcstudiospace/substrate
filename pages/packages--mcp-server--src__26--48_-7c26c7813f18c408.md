<!-- openwiki:v1 {"module":"packages/mcp-server/src (26/48)","sourcesHash":"acd90b7eb4c1c6001b0d4f2eaa58a364695f46f39ef1d1d43aa39daaf4df9fb5","sourceSha":"80e308c5185f960b8129f3933853b4ef4b187409","sources":["packages/mcp-server/src/loop-anchor-submit.ts","packages/mcp-server/src/loop-anchor-verify.ts","packages/mcp-server/src/loop-board.ts","packages/mcp-server/src/loop-budget.ts","packages/mcp-server/src/loop-canary.ts","packages/mcp-server/src/loop-clock-write.ts","packages/mcp-server/src/loop-clock.ts","packages/mcp-server/src/loop-conformance-seed.ts","packages/mcp-server/src/loop-conformance.fixtures.ts"]} -->
# packages/mcp-server/src (26/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides largely pure loop-support logic for anchoring, clock aggregation, budgets, canary checks, board queries, and conformance data, with one gated database-write path.

## Interface

- `packages/mcp-server/src/loop-anchor-submit.ts` exports `LOOP_ANCHOR_FLAG`, `AnchorSubmitter`, `submitAnchorBatch`, `verifyAnchorHistory`, and their input/result types. The submitter is injected by the caller.
- `packages/mcp-server/src/loop-anchor-verify.ts` exports `proveInBatch`, `proveOutBatch`, `shipCitation`, `mapChainVerdict`, `AnchorBatch`, and result types. No caller is shown in the provided source.
- `packages/mcp-server/src/loop-board.ts` exports threshold/limit constants, `boardNode`, `boardStuckNodes`, `boardHotNodes`, `boardSlowestGates`, `boardAnchorBacklog`, `boardIngestLag`, `boardHtilQueue`, `boardHtilExpired`, `boardPendingSteering`, `boardExpiredDirectives`, `steeringSection`, `composeBriefSectionsInOrder`, `boardConformanceFailures`, `boardCorpusRollups`, and associated types.
- `packages/mcp-server/src/loop-budget.ts` exports `loopBudgetFromEnv`, `budgetSessionOf`, `parseBudgetInput`, `foldBudgets`, `evaluateBudget`, `budgetHaltSignature`, and budget constants/types.
- `packages/mcp-server/src/loop-canary.ts` exports `canaryGate`, `canarySplit`, `evaluateLoopCanary`, `parseLoopCanaryFixture`, `formatLoopCanaryReport`, `isLoopCanaryStore`, `main`, fixture/store constants, and `LoopCanaryUsageError`. Its module-main block calls `main` when run directly.
- `packages/mcp-server/src/loop-clock-write.ts` exports `LOOP_CLOCK_ENV`, `clockInsertSql`, `loopClockEnabled`, and `insertClockEvent`.
- `packages/mcp-server/src/loop-clock.ts` exports clock DDL constants, `HTIL_THRESHOLDS_MS`, `INGEST_LAG_THRESHOLD_MS`, `SLA_BURN_APPROACHING_RATIO`, `percentileNearestRank`, `aggregateClock`, `ingestLagAlarm`, `computeSlaBurn`, and event/aggregate types.
- `packages/mcp-server/src/loop-conformance-seed.ts` exports corpus-registration constants, `SUBSTRATE_STATE_MAPPINGS`, `SUBSTRATE_MAPPING_NOTES`, and `substrateMappedTable`.
- `packages/mcp-server/src/loop-conformance.fixtures.ts` exports digest constants plus the `UT_CONFORMANCE_CORPUS`, `UT_LOOP_CONTRACT`, and `UT_GUARD_CATALOGUE` data objects; it defines no functions.

## Contracts

- In `submitAnchorBatch`, a truthy `dryRun` or a flag not matching `1|true|yes|on` case-insensitively returns `{ dryRun: true }` without calling the submitter. Otherwise it calls the submitter once with `record.rootHex`; rejection is caught and returned as `{ error, dryRun: false }`.
- `verifyAnchorHistory` skips rows without `hour`, lets later duplicates overwrite earlier map entries, sorts the union of hours, and prefers chain values when present. Missing chain entries become `gaps` and retain table values. Any thrown error is caught and returns empty `hours`/`gaps` with `everLanded: false`.
- `proveInBatch` returns `proof: null` for an absent leaf. For a present leaf it generates a proof and verifies it against `rootHex` and leaf count; failed verification still returns that proof with `inBatch: false`. `proveOutBatch` distinguishes absence from failed verification by `reason`. `shipCitation` excludes `graphId` from its formatted text. `mapChainVerdict` maps `ok`, `reset-suspected`, `chain-unreachable`, and `signature-missing`, with any other value falling through to `backlog`.
- Board queries clamp limits to non-negative integers, discard non-finite measures where specified, and use deterministic descending-measure ordering with ascending identifiers for ties. Stuck and ingest-breach tests are strictly greater-than; hot-node inclusion is greater-than-or-equal. `steeringSection` returns a degraded two-line section when its input or thunk is unavailable, invalid, or throws.
- `parseBudgetInput` rejects invalid phase node ids, non-positive or over-cap limits, limits combined with `clear`, and a non-clear request with no limits. `foldBudgets` ignores non-budget actions, invalid scopes, and records with no positive limits; later records replace earlier ones and `clear` deletes a scope. `evaluateBudget` selects the highest `used` ratio as binding, marks `warn` at `>=0.8`, `exceeded` at `>=1`, and sets `halt_at: "next-seam"` only when exceeded.
- `canaryGate` uses FNV-1a modulo 100 and treats non-finite percentages as 0 after clamping other values to 0–100. `evaluateLoopCanary` records duplicate node/link ids, unknown stores, and missing link endpoints as failures. `main` returns 0 for green, 1 for red, and 2 for argument or fixture errors.
- `insertClockEvent` does not call the store when its flag is off. Store failures return `applied: false` with only the error name. `clockInsertSql` returns a fixed SQL string and nine positional parameters.
- `aggregateClock` orders each node’s events by parsed timestamp then `seq`, places unparseable timestamps last, excludes them from duration and lag samples, counts a loop-back when phase order decreases from the previous distinct phase, and marks gate/HTIL breaches only when wait exceeds threshold. `computeSlaBurn` returns `unknown` for missing or future gate-entry times and `not-due` when `dueState` is null or empty.
- `substrateMappedTable` omits substrate transitions lacking an entry in its event map, merges duplicate mapped transitions, and computes `digest` with `publisherDigest`.

## Connections

- `packages/mcp-server/src/loop-anchor-submit.ts` imports only the `LoopAnchorRecord` type from `packages/mcp-server/src/loop-notary.ts`.
- `packages/mcp-server/src/loop-anchor-verify.ts` imports Merkle and verdict types/functions from `@​substrate/ledger`.
- `packages/mcp-server/src/loop-board.ts` imports `TERMINAL_STATES` from `packages/graph/src/frontier.ts` and `LoopGraphNode` from `packages/mcp-server/src/loop-graph.ts`.
- `packages/mcp-server/src/loop-clock.ts` imports `LOOP_PHASES` from `packages/mcp-server/src/loop-event.ts`; `packages/mcp-server/src/loop-clock-write.ts` imports its `LoopTransition` type.
- `packages/mcp-server/src/loop-conformance-seed.ts` imports `publisherDigest`, fixture constants, and planning-phase states/transitions from sibling modules in `packages/mcp-server/src`.
- `packages/mcp-server/src/loop-canary.ts` imports `readFileSync` from `node:fs` only for its module-main fixture reader. Several modules read caller-supplied environment maps or default to `process.env`.

## Review notes

- Check flag-semantics changes carefully: anchor and clock writes accept `1|true|yes|on`, while `loopBudgetFromEnv` accepts only `on`.
- Preserve boundary behaviour for thresholds, burn ratios, percentile ranks, sorting ties, and limit slicing.
- Review changes to catch blocks in `verifyAnchorHistory`, `steeringSection`, `submitAnchorBatch`, and `insertClockEvent`, because they convert failures into degraded or empty results.
- When editing conformance fixtures, check the exported digest constants against the embedded `digest` fields and against the corpus, contract, and guard data.
- When changing seed mappings, check both state mappings and the event map, since unmapped substrate edges are silently omitted from `substrateMappedTable`.
- When changing clock SQL or DDL, verify parameter order, statement order, timestamp parsing, and handling of unparseable timestamps.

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

- `packages/mcp-server/src/loop-anchor-submit.ts`
- `packages/mcp-server/src/loop-anchor-verify.ts`
- `packages/mcp-server/src/loop-board.ts`
- `packages/mcp-server/src/loop-budget.ts`
- `packages/mcp-server/src/loop-canary.ts`
- `packages/mcp-server/src/loop-clock-write.ts`
- `packages/mcp-server/src/loop-clock.ts`
- `packages/mcp-server/src/loop-conformance-seed.ts`
- `packages/mcp-server/src/loop-conformance.fixtures.ts`
