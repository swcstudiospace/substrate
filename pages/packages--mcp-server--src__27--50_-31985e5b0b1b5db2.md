<!-- openwiki:v1 {"module":"packages/mcp-server/src (27/50)","sourcesHash":"de096e46d52958ca3980f43a533cf449131548cfb38f87befb1235ebcea113eb","sourceSha":"84bbdea8ee991650bc1e376679bd39b18d9a6321","sources":["packages/mcp-server/src/loop-board.ts","packages/mcp-server/src/loop-budget.ts","packages/mcp-server/src/loop-canary.ts","packages/mcp-server/src/loop-clock-write.ts","packages/mcp-server/src/loop-clock.ts","packages/mcp-server/src/loop-conformance-seed.ts","packages/mcp-server/src/loop-conformance.fixtures.ts"]} -->
# packages/mcp-server/src (27/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides pure loop telemetry, budgeting, clock aggregation, canary checks, and conformance fixtures for the MCP server.

## Interface

`packages/mcp-server/src/loop-board.ts` exports stamped query functions `boardStuckNodes`, `boardHotNodes`, `boardSlowestGates`, `boardAnchorBacklog`, `boardIngestLag`, `boardHtilQueue`, `boardHtilExpired`, `boardPendingSteering`, `boardExpiredDirectives`, `boardConformanceFailures`, and `boardCorpusRollups`, plus `boardNode`, `steeringSection`, `composeBriefSectionsInOrder`, threshold/limit constants, and `BoardQueryId`. `packages/mcp-server/src/loop-budget.ts` exports `parseBudgetInput`, `foldBudgets`, `evaluateBudget`, `loopBudgetFromEnv`, `budgetSessionOf`, and `budgetHaltSignature`. `packages/mcp-server/src/loop-clock.ts` exports `aggregateClock`, `computeSlaBurn`, `percentileNearestRank`, `ingestLagAlarm`, `ClockAggregates`, thresholds, and `LOOP_CLOCK_DDL_STATEMENTS`. `packages/mcp-server/src/loop-clock-write.ts` exports `clockInsertSql`, `loopClockEnabled`, and `insertClockEvent`. `packages/mcp-server/src/loop-canary.ts` exports `canaryGate`, `canarySplit`, `evaluateLoopCanary`, `parseLoopCanaryFixture`, `formatLoopCanaryReport`, `main`, `LoopCanaryUsageError`, and `DEFAULT_LOOP_CANARY_FIXTURE`. `packages/mcp-server/src/loop-conformance-seed.ts` exports `substrateMappedTable`, `UT_CORPUS_REGISTRATION`, `SUBSTRATE_STATE_MAPPINGS`, and `SUBSTRATE_MAPPING_NOTES`; `packages/mcp-server/src/loop-conformance.fixtures.ts` exports digest pins and the `UT_CONFORMANCE_CORPUS`, `UT_LOOP_CONTRACT`, and `UT_GUARD_CATALOGUE` objects. No external callers are shown in the given source.

## Contracts

Board results carry `query` and `inputs`; ordering is deterministic, with descending measure then ascending text id, except directives are oldest-first and corpus projects are name-ascending. Limits pass through `clampLimit` as floored non-negative integers, non-finite becoming `0`. Stuck and ingest-breach checks use strict `>`; hot uses `>= min`; null or non-finite times and counts are skipped. `boardAnchorBacklog.count` counts all finite enqueue times while `enqueuedAtMs` is truncated. `boardCorpusRollups` always appends a totals item after at most `limit` project items. Steering treats delivered status/`deliveredAtMs` as delivered, expiry at or before `nowMs` as expired, and unreadable or null lists as empty; `steeringSection` returns a degraded two-line section on throwing thunks, non-arrays, or projection errors. Budget parsing rejects non-positive, oversized, or non-integer values where required, rejects limits with `clear`, and requires at least one limit otherwise; `foldBudgets` ignores non-`loop.budget.set` rows, unreadable scopes, and all-null limits, with later rows replacing and `clear` deleting a scope. `evaluateBudget` picks the highest `used` ratio as binding, `warn` at `>=0.8`, `exceeded` at `>=1` with `halt_at: "next-seam"`. `canaryGate` uses FNV-1a modulo 100 with `pct` clamped to 0..100 and non-finite as 0. `evaluateLoopCanary` fails duplicate ids, unknown stores, and missing link endpoints; verdict is `green` only with zero failures. `main` in `loop-canary.ts` returns 0 for green/help, 1 for red, and 2 for argument or fixture errors. `aggregateClock` groups by graph/node, orders by `ts` then `seq`, derives same-phase deltas, phase-decrease loop-backs, nearest-rank percentiles returning `null` when empty, and gate breach by strict `>`. `computeSlaBurn` yields `not-due`, `unknown`, `healthy`, `approaching` at ratio `>=0.8`, or `breached` on strict threshold excess. `insertClockEvent` returns `{applied:false}` without calling the store when the flag is off, and converts store rejections to `{applied:false, error}` using the error name.

## Connections

`packages/mcp-server/src/loop-board.ts` imports `TERMINAL_STATES` from `../../graph/src/frontier.ts` and the `LoopGraphNode` type from `loop-graph.ts`, deliberately consuming narrow local input types rather than importing the clock module. `packages/mcp-server/src/loop-budget.ts` and `packages/mcp-server/src/loop-clock-write.ts` depend on `envFlag` from `env-flag.ts`; the latter also types events via `LoopTransition` from `loop-clock.ts`. `packages/mcp-server/src/loop-clock.ts` depends on `LOOP_PHASES` from `loop-event.ts`. `packages/mcp-server/src/loop-canary.ts` imports `readFileSync` from `node:fs` only for its `import.meta.main` entry. `packages/mcp-server/src/loop-conformance-seed.ts` depends on `publisherDigest` from `loop-contract-registry.ts`, fixtures from `loop-conformance.fixtures.ts`, and `LOOP_PHASE_STATES`/`PHASE_TRANSITIONS` from `loop-phase-states.ts`.

## Review notes

Check boundary changes (`>` versus `>=`), tie-break ordering, and `inputs` stamps when thresholds or sorts change. Verify Map and Record inputs, non-finite values, and null timestamps remain skipped consistently. For budget or clock changes, preserve scope validation, clear semantics, rounding in `limitStatus`, and DDL statement order in `LOOP_CLOCK_DDL_STATEMENTS`. For canary changes, test duplicate ids, unknown stores, missing endpoints, and exit codes. For seed or fixture changes, confirm digest pins match the embedded `digest` fields and that edges absent from `EVENT_FOR_EDGE` remain omitted from `substrateMappedTable`.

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
