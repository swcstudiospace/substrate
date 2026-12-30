<!-- openwiki:v1 {"module":"packages/mcp-server/src (28/52)","sourcesHash":"ecc3490145239f2595067e13f0ce71c2be59ae7854dad0d0c7386c4314dddb88","sourceSha":"afc0f5e2d2dca2d98d2289ff5f7b68c9a8e5f140","sources":["packages/mcp-server/src/loop-anchor-economics.ts","packages/mcp-server/src/loop-anchor-submit.ts","packages/mcp-server/src/loop-anchor-verify.ts","packages/mcp-server/src/loop-board.ts","packages/mcp-server/src/loop-budget.ts","packages/mcp-server/src/loop-canary.ts","packages/mcp-server/src/loop-clock.ts","packages/mcp-server/src/loop-conformance-seed.ts","packages/mcp-server/src/loop-conformance.fixtures.ts"]} -->
# packages/mcp-server/src (28/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice provides deterministic loop-operations logic for anchor economics and submission, board queries, budgets, canary checks, clock aggregation, and conformance fixtures in `packages/mcp-server/src`.

## Interface

- `packages/mcp-server/src/loop-anchor-economics.ts` exports `anchorLag`, `anchorBacklogAlarm`, `anchorCost`, `hasAnchorGap`, `anchorGapAlert`, `anchorAutomation`, and `anchorEconomicsSection`, plus constants for lag SLO, backlog limit, anchor-gap limit and subject, and the economics heading.
- `packages/mcp-server/src/loop-anchor-submit.ts` exports `submitAnchorBatch`, which calls an injected `AnchorSubmitter` with `record.rootHex`, and `verifyAnchorHistory`, which reconciles table rows against injected chain checks.
- `packages/mcp-server/src/loop-anchor-verify.ts` exports `proveInBatch`, `proveOutBatch`, `shipCitation`, and `mapChainVerdict`; both proof functions delegate to an internal `prove` helper.
- `packages/mcp-server/src/loop-board.ts` exports `boardNode`, `boardStuckNodes`, `boardHotNodes`, `boardSlowestGates`, `boardAnchorBacklog`, `boardIngestLag`, `boardHtilQueue`, `boardHtilExpired`, `boardPendingSteering`, `boardExpiredDirectives`, `steeringSection`, `composeBriefSectionsInOrder`, `boardConformanceFailures`, and `boardCorpusRollups`, with threshold and list-limit constants.
- `packages/mcp-server/src/loop-budget.ts` exports `budgetSessionOf`, `loopBudgetFromEnv`, `parseBudgetInput`, `foldBudgets`, `evaluateBudget`, and `budgetHaltSignature`.
- `packages/mcp-server/src/loop-canary.ts` exports `canaryGate`, `canarySplit`, `isLoopCanaryStore`, `evaluateLoopCanary`, `formatLoopCanaryReport`, `parseLoopCanaryFixture`, and `main`; its module-main block invokes `main` when run directly.
- `packages/mcp-server/src/loop-clock.ts` exports `percentileNearestRank`, `aggregateClock`, `ingestLagAlarm`, and `computeSlaBurn`.
- `packages/mcp-server/src/loop-conformance-seed.ts` exports corpus-registration data, substrate state mappings, mapping notes, and `substrateMappedTable`; `packages/mcp-server/src/loop-conformance.fixtures.ts` exports pinned digests and the `UT_CONFORMANCE_CORPUS`, `UT_LOOP_CONTRACT`, and `UT_GUARD_CATALOGUE` records. No external callers are shown in the given sources.

## Contracts

- Boundaries are strict where coded: backlog alarms when `oldestAgeMs > sloMs` or `count > batchLimit`; `hasAnchorGap` requires `lagHours > 2`; stuck nodes require `ageMs > thresholdMs`; ingest breach requires `p95Ms > breachThresholdMs`; budgets are `exceeded` at `used >= 1` and `warn` at `used >= 0.8`; HTIL burn is `breached` when `waitMs > thresholdMs` and `approaching` at ratio `>= 0.8`.
- `anchorAutomation` returns `submit` only after enabled, closed, not-landed, not rate-limited, not backlog-alarmed, and `lastFailure === null`; rate-limit and backlog blocks produce one `warn` finding, failure produces one `error` finding, and caught exceptions or null state produce `skip` with no findings. `anchorEconomicsSection` returns `""` for null input or on throw.
- `submitAnchorBatch` returns `{dryRun: true}` without calling the submitter when `dryRun` is set or the flag parses off, and converts submitter throws into `{error, dryRun: false}`. `verifyAnchorHistory` lets chain values override table values, preserves table values for chain gaps, sorts hours, and returns an empty history on throw.
- Proof functions return `proof: null` for absent leaves; present leaves are checked against both `rootHex` and leaf count. Unknown chain verdicts fall through `mapChainVerdict` to `backlog`.
- Board lists sort by descending measure with ascending id tie-breaks, clamp limits to non-negative integers, and skip non-finite numeric entries in Map/Record tables. `foldBudgets` ignores non-`loop.budget.set` rows and unreadable scopes, applies rows in input order, and deletes scopes on `clear`. `evaluateLoopCanary` records duplicate ids, unknown stores, and missing link endpoints as failures.

## Connections

- `packages/mcp-server/src/loop-anchor-submit.ts` imports `envFlag` from `packages/mcp-server/src/env-flag.ts` and the `LoopAnchorRecord` type from `packages/mcp-server/src/loop-notary.ts`; `packages/mcp-server/src/loop-budget.ts` also imports `envFlag`.
- `packages/mcp-server/src/loop-anchor-verify.ts` imports `merkleProofHex`, `verifyMerkleProofAgainstCommitment`, and types from `@​substrate/ledger`.
- `packages/mcp-server/src/loop-board.ts` imports `TERMINAL_STATES` from `packages/graph/src/frontier.ts` and `LoopGraphNode` from `packages/mcp-server/src/loop-graph.ts`. `packages/mcp-server/src/loop-clock.ts` imports `LOOP_PHASES` from `packages/mcp-server/src/loop-event.ts`.
- `packages/mcp-server/src/loop-conformance-seed.ts` imports `publisherDigest`, fixture constants, and phase-state tables from sibling modules. `packages/mcp-server/src/loop-canary.ts` imports `readFileSync` from `node:fs` only for its module-main fixture reader.

## Review notes

- Check every changed threshold for `>` versus `>=`, especially backlog, gap, stuck, ingest, budget, and SLA-burn boundaries.
- Check fail-open paths: silent `skip`, empty section/history, and degraded steering output can mask malformed inputs.
- Preserve deterministic ordering, tie-breaks, limit clamping, Map/Record handling, and per-project separation in `boardCorpusRollups`.
- For anchor changes, verify flag-off and dry-run paths never invoke the submitter, chain precedence in history correction, and proof binding to batch count.
- For canary changes, verify FNV bucket stability, percentage clamping, duplicate detection, CLI exit codes `0`/`1`/`2`, and fixture-field validation.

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
