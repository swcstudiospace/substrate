<!-- openwiki:v1 {"module":"packages/mcp-server/src (27/50)","sourcesHash":"a6d6520c7ad37614389bb05d6a24dcefa8d94fcde77cd73ff70ca1817490d6c3","sourceSha":"1b1d2c0bb0e3dc693f9c562c156ec797bc651497","sources":["packages/mcp-server/src/loop-board.ts","packages/mcp-server/src/loop-budget.ts","packages/mcp-server/src/loop-canary.ts","packages/mcp-server/src/loop-clock-write.ts","packages/mcp-server/src/loop-clock.ts","packages/mcp-server/src/loop-conformance-seed.ts","packages/mcp-server/src/loop-conformance.fixtures.ts"]} -->
# packages/mcp-server/src (27/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides pure loop-board queries, budget evaluation, clock aggregation and writes, canary checks, and conformance seed data for the MCP server.

## Interface

- `packages/mcp-server/src/loop-board.ts` exports threshold/limit constants, `BoardQueryId`, result/input types, `boardNode`, `boardStuckNodes`, `boardHotNodes`, `boardSlowestGates`, `boardAnchorBacklog`, `boardIngestLag`, `boardHtilQueue`, `boardHtilExpired`, `boardPendingSteering`, `boardExpiredDirectives`, `steeringSection`, `composeBriefSectionsInOrder`, `boardConformanceFailures`, and `boardCorpusRollups`.
- `packages/mcp-server/src/loop-budget.ts` exports `BUDGET_SET_ACTION`, `BUDGET_SESSION_PREFIX`, `BUDGET_WARN_RATIO`, `BUDGET_READ_LIMIT`, `budgetSessionOf`, `loopBudgetFromEnv`, `parseBudgetInput`, `foldBudgets`, `evaluateBudget`, and `budgetHaltSignature`.
- `packages/mcp-server/src/loop-canary.ts` exports `canaryGate`, `canarySplit`, `LOOP_CANARY_STORES`, `DEFAULT_LOOP_CANARY_FIXTURE`, `isLoopCanaryStore`, `evaluateLoopCanary`, `formatLoopCanaryReport`, `LOOP_CANARY_USAGE`, `LoopCanaryUsageError`, `parseLoopCanaryFixture`, and `main`.
- `packages/mcp-server/src/loop-clock.ts` exports transition/DDL constants including `LOOP_CLOCK_DDL_STATEMENTS`, `HTIL_THRESHOLDS_MS`, `aggregateClock`, `percentileNearestRank`, `ingestLagAlarm`, `computeSlaBurn`, and `SLA_BURN_APPROACHING_RATIO`. `packages/mcp-server/src/loop-clock-write.ts` exports `LOOP_CLOCK_ENV`, `clockInsertSql`, `loopClockEnabled`, and `insertClockEvent`.
- `packages/mcp-server/src/loop-conformance-seed.ts` exports corpus-registration constants, `SUBSTRATE_STATE_MAPPINGS`, `SUBSTRATE_MAPPING_NOTES`, and `substrateMappedTable`. `packages/mcp-server/src/loop-conformance.fixtures.ts` exports digest constants and `UT_CONFORMANCE_CORPUS`, `UT_LOOP_CONTRACT`, `UT_GUARD_CATALOGUE`.

## Contracts

- Board functions stamp items with `query` and `inputs`. Limits are floored and clamped at zero; non-finite measures are skipped where `entriesOf`, anchor, and ingest code filters them. Stuck requires non-terminal state, finite `lastTransitionMs`, and `ageMs > thresholdMs`. Hot requires `loopCount >= min`; ingest breach is `p95Ms > breachThresholdMs`. Orderings use descending measure with ascending id tie-breaks, except HTIL queue uses burn order `breached, approaching, unknown, healthy, not-due`, then due date and id, with unknown burn statuses treated as `unknown`.
- Steering: delivered is non-null `deliveredAtMs` or status `delivered|done|acknowledged`. Expired-undelivered excludes delivered, then matches status `expired` or `expiresAtMs <​= nowMs`. Pending excludes delivered, expired, `cancelled`, and `dropped`. Unreadable directives missing non-empty string `id`/`graphId` or finite `issuedAtMs` are filtered; null/undefined lists project to empty.
- `packages/mcp-server/src/loop-budget.ts`: `parseBudgetInput` returns `{ok:false, problem}` for invalid `node_id`, non-positive/out-of-range/non-integer limits, `clear` with limits, or no limit without `clear`. `foldBudgets` ignores non-`loop.budget.set` rows, invalid scopes, and all-null limits; `clear` deletes a scope; later rows overwrite earlier ones. `evaluateBudget` uses worst `spent/limit`: `>=1` is `exceeded` with `halt_at:"next-seam"`, `>=0.8` is `warn`.
- `packages/mcp-server/src/loop-canary.ts`: `canaryGate` is FNV-1a modulo 100 below clamped `pct`; non-finite `pct` becomes 0. `evaluateLoopCanary` is `red` on duplicate node/link ids, unknown stores, or missing link endpoints; `missedRun` requires known age strictly over threshold.
- `packages/mcp-server/src/loop-clock.ts`: `percentileNearestRank` returns `null` for empty input. `aggregateClock` groups by graph/node, orders by `ts` then `seq`, counts a loop-back when phase index decreases versus previous distinct phase, and marks gate burn when `waitMs > thresholdMs`. `computeSlaBurn` returns `not-due` for null/empty `dueState`, `unknown` for null/future gate entry, `breached` when strictly over threshold, else `approaching` at ratio `>=0.8`.
- `packages/mcp-server/src/loop-clock-write.ts`: `clockInsertSql` returns one constant SQL string with nine positional parameters. Flag-off `insertClockEvent` returns `{applied:false}` without calling `store.query`; store exceptions are caught and returned as `{applied:false, error}` using `error.name` or `"UnknownError"`.

## Connections

- `packages/mcp-server/src/loop-board.ts` imports `TERMINAL_STATES` from `../../graph/src/frontier.ts` and type `LoopGraphNode` from `packages/mcp-server/src/loop-graph.ts`.
- `packages/mcp-server/src/loop-budget.ts` and `packages/mcp-server/src/loop-clock-write.ts` depend on `packages/mcp-server/src/env-flag.ts`; the latter also uses type `LoopTransition` from `packages/mcp-server/src/loop-clock.ts`.
- `packages/mcp-server/src/loop-clock.ts` imports `LOOP_PHASES` from `packages/mcp-server/src/loop-event.ts`.
- `packages/mcp-server/src/loop-canary.ts` uses `node:fs` `readFileSync` only inside the `import.meta.main` block passed as `readFixture` to `main`.
- `packages/mcp-server/src/loop-conformance-seed.ts` imports `publisherDigest` from `packages/mcp-server/src/loop-contract-registry.ts`, fixtures from `packages/mcp-server/src/loop-conformance.fixtures.ts`, and `LOOP_PHASE_STATES`/`PHASE_TRANSITIONS` from `packages/mcp-server/src/loop-phase-states.ts`.

## Review notes

- Check strict-versus-inclusive boundaries, `clampLimit` behaviour for non-finite limits, and tie ordering in every board query.
- Check `boardCorpusRollups` still appends the totals item after slicing project rows to `limit`, and conformance `walksFailed = walksTotal - walksPassed` against input semantics.
- Check `steeringSection` degraded output on thunk throw, non-array resolution, and internal errors; it returns `## Steering` plus unavailable text instead of throwing.
- Check `substrateMappedTable` skips substrate edges absent from its event map, merges duplicate mapped `from`/`event` pairs, and recomputes `digest` via `publisherDigest`.
- Check canary CLI exit codes: 0 green/help, 1 red, 2 argument/fixture errors with no verdict line.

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

- `packages/mcp-server/src/loop-board.ts`
- `packages/mcp-server/src/loop-budget.ts`
- `packages/mcp-server/src/loop-canary.ts`
- `packages/mcp-server/src/loop-clock-write.ts`
- `packages/mcp-server/src/loop-clock.ts`
- `packages/mcp-server/src/loop-conformance-seed.ts`
- `packages/mcp-server/src/loop-conformance.fixtures.ts`
