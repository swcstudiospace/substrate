# Loop health (J1: F10, F25, F40)

Substrate 40 Phase 6. One ledger computation, three surfaces: F10 loop-health telemetry (convergence, churn and cost per agent and per loop), F25 convergence telemetry (iteration budgets, finding churn, non-convergence detection with a halt) and F40 the estate observatory (loop SLOs). `SUBSTRATE_LOOP_HEALTH=on` registers `loop_health` and `loop_observatory`. Off by default; no migration.

## The fold

For one loop (graph) the service reads its events (in keyset pages, at most 2,500) and folds its `loop.transition` events and the usage any event carried (`payload.usage`, the dialects `extractUsage` already reads). Vocabulary, from the phase state machine: a node is *executed* each time it enters `PHASE_EXECUTING`; a *rework* is a review sent back (`PHASE_IN_REVIEW` to `PHASE_EXECUTING`), which is the finding churn; a *block* is an entry into `PHASE_BLOCKED`; a node has *landed* at `PHASE_MERGED`, `PHASE_AUDITED` or a generic terminal state. The gate pass rate is passes (`PHASE_IN_REVIEW` to `PHASE_MERGED`) over passes plus reworks.

| Verdict | Rule (strictest first) | Halt advised |
| --- | --- | --- |
| `exhausted` | a node not landed was executed more than `max_iterations` times (default 5) | yes |
| `churning` | a node not landed was reworked at least `churn_limit` times (default 3) | yes |
| `stalled` | work unfinished and no transition for more than `stall_s` (default 3600) | yes |
| `converged` | every node landed | no |
| `progressing` | otherwise | no |
| `empty` | no transitions | no |

Exactly at a limit is not a breach. Defaults come from `SUBSTRATE_LOOP_HEALTH_MAX_ITERATIONS`, `_CHURN_LIMIT` and `_STALL_S`; a caller can override them per call.

## Tools

- **`loop_health {graph_id, advise?, max_iterations?, churn_limit?, stall_s?}`** (F10, F25): per node (executions, reworks, blocks, landed, tokens, cost), per loop (totals, gate pass rate, wall and idle time, spend, spend by surface) and the verdict with the halt advice. The graph's repository must be granted under repository scope. With `advise: true` and a halt advised, one `loop.halt.advised` warning is written under the session `loop-halt:<graph>` (service-attributed and reserved, so a surface cannot forge it) once per loop, rule and node; a repeat answers `existing`. **The substrate advises; the runner halts.** Core's consumer reads the advice and stops the loop, asks the human and records the answer.
- **`loop_observatory {window_days?, limit?, repo?}`** (F40): the loops touched in the last `window_days` (default 7, max 90), at most `limit` (25, max 50), newest first: convergence rate (converged over decided loops), cost per landed node, gate pass rate, spend, counts by verdict and the loops needing attention. Under repository scope only granted repositories are counted (`out_of_scope` says how many were not); a loop too large to judge is `skipped`.

## Limits

- A graph with more than 2,500 events is refused (`loop-health.too-large`), never judged on a prefix.
- Cost is only what events reported; an event with no `usage` adds nothing, and node attribution needs `payload.node_id`.
- `stalled` is judged at read time against the clock; it is a rule, not a history, so the advice note records the moment it was first seen.
- The observatory is a point-in-time rollup, not a time series; the metric history is unchanged.
- Not exercised against a live ledger or index.
