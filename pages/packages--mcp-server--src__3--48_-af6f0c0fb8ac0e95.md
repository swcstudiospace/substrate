<!-- openwiki:v1 {"module":"packages/mcp-server/src (3/48)","sourcesHash":"5ca2f042839af5861554782283c44e0570f753f24526f6805df2060c830a8bcf","sourceSha":"80e308c5185f960b8129f3933853b4ef4b187409","sources":["packages/mcp-server/src/bridge-budget.ts","packages/mcp-server/src/brief-budget.ts","packages/mcp-server/src/brief-causal.ts","packages/mcp-server/src/brief-loop-compose.ts","packages/mcp-server/src/brief-loop-frontier.ts","packages/mcp-server/src/brief-loop-recall.ts","packages/mcp-server/src/brief-profile.ts","packages/mcp-server/src/brief-recall-intent.ts","packages/mcp-server/src/brief-sessions.ts"]} -->
# packages/mcp-server/src (3/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` composes briefs from loop, recall, session and graph sources under byte, time and daily-extraction budgets.

## Interface

- `packages/mcp-server/src/bridge-budget.ts`: `EXTRACT_CACHE_PREFIX`, `extractionCacheKey`, `ExtractionCache`, `InvalidCeilingError`, `assertCeiling`, `BudgetCounters`, `BridgeBudgetSnapshot`, `DailyBudget`, `IndexingWindowDef`, `isInWindow`, `bulkWorkAllowed`, `interactiveAdmitted`, `BUDGET_PANEL_LABELS`, `renderBudgetPanel`, and related types.
- `packages/mcp-server/src/brief-budget.ts`: `BRIEF_SECTION_ORDER`, `REQUIRED_SECTIONS`, `OPTIONAL_SHED_ORDER`, `GATEWAY_TIMEOUT_MS`, `GATEWAY_RESERVE_MS`, `DEFAULT_BUDGET_MS`, `effectiveBudgetMs`, `totalMs`, `mostExpensiveOptional`, `shedToBudget`, `timeSections`, `buildBriefBudgetRecord`, `composeBudgetedBrief`, `computeSectionPercentiles`, `warmMarkerFor`, `isWarmMarkerFresh`, `receiveBriefWithinGateway`, and timing/record/marker types.
- `packages/mcp-server/src/brief-causal.ts`: `CAUSAL_MAX_HOPS`, `MAX_BECAUSE_BYTES`, `CAUSAL_MAX_ROOTS`, `CAUSAL_DEADLINE_MS`, `CausalRoot`, `CausalNode`, `CausalChain`, `CausalReader`, `buildCausalChain`, `renderBecauseLines`, `fitBecauseUnits`.
- `packages/mcp-server/src/brief-loop-compose.ts`: `composeBriefSections`, `composeGraphLoopBrief`, `historySection`, `burnSection`, `htilSection`, `driftSection`, section titles, `DEFAULT_GRAPH_BRIEF_BUDGET_MS`, and input/result types. It calls `frontierSection`, `steeringSection`, `composeBriefSectionsInOrder` and `computeSlaBurn`.
- `packages/mcp-server/src/brief-loop-frontier.ts`: `FRONTIER_TITLE`, `frontierSection` and its input/option types.
- `packages/mcp-server/src/brief-loop-recall.ts`: `LOOP_RECALL_TITLE`, `loopRecallSection`, `composeLoopRecallSection`.
- `packages/mcp-server/src/brief-profile.ts`: `BRIEF_SECTION_PRIORITY`, `loadBriefProfileConfig`, `briefProfileConfigWarnings`, `parseBriefProfile`, `resolveBriefProfile`, `utf8Bytes`, `renderFullBrief`, `briefStateLine`, `foldLine`, `clipBytes`, `renderCompactBrief`, `encodeSections`, `parseSections`, `decodeSections`, compact limits and section/item types. It re-exports profile types from `@​substrate/observability`.
- `packages/mcp-server/src/brief-recall-intent.ts`: `RECALL_INTENTS`, `RECALL_SOURCE_NAMES`, `DEFAULT_ROUTED_LIMIT`, `BANDIT_READ_MS`, `classifyIntent`, `staticSourceMix`, `shareLimit`, and intent/source/mix types.
- `packages/mcp-server/src/brief-sessions.ts`: `coarseAge`, `isFreshnessStale`, `sessionsSection`, `steeringSection`, `handoffsSection`, `digestSection`, `worktreesSection`, `lateSection`, `composeLiveSections`, size/window constants and input types.

## Contracts

- `ExtractionCache.get` returns `null` on a miss; `DailyBudget` validates ceilings with `assertCeiling`, rejects non-integer or negative values with `InvalidCeilingError`, treats `0` as unbounded, pauses only indexing at the ceiling, and always returns `true` from `liveQueryAdmitted` and `interactiveAdmitted`.
- `isInWindow` treats start as inclusive and end as exclusive, supports wrapping windows, and returns `false` for an empty list. `renderBudgetPanel` emits six labelled lines; non-success states emit no snapshot numbers, and a `null` hit rate renders as `no data`.
- In `packages/mcp-server/src/brief-budget.ts`, budgets at or below zero disable shedding and budget enforcement; `frontier` is never shed; optional sections shed in `history`, `drift`, `burn`, `steering` order. `timeSections` converts a throwing renderer to an empty section and records it in `failedSections`. `composeBudgetedBrief` appends a shed notice when shedding occurs.
- In `packages/mcp-server/src/brief-causal.ts`, `buildCausalChain` caps depth at `CAUSAL_MAX_HOPS`, returns `broken` for missing or mismatched events/decisions and for hash failures, returns `unavailable` when a read throws or misses the deadline, and never throws. `fitBecauseUnits` keeps or drops each chain's lines as a whole under the byte limit.
- `frontierSection`, `historySection`, `burnSection`, `htilSection`, `driftSection` and `loopRecallSection` return `""` for null, undefined or empty inputs where coded to do so; `frontierSection` and the loop-compose section renderers catch throws and return `""` or a degraded placeholder. `composeGraphLoopBrief` records failed source names, writes to `process.stderr` unless `onError` is supplied, and appends a degraded line when latency exceeds a positive budget.
- `renderCompactBrief` orders by `BRIEF_SECTION_PRIORITY`, never drops `heading` as a unit, drops whole lowest-priority lines to meet the UTF-8 byte cap, and appends an omitted-count line when lines are dropped. `decodeSections` returns `null` for non-strings, oversized strings, invalid JSON or schema failures.
- In `packages/mcp-server/src/brief-sessions.ts`, sections are bounded by `BRIEF_SESSIONS_SECTION_MAX_CHARS` with an omitted-count notice; `composeLiveSections` races injected reads against the caller's `race` function, substitutes `lateSection` for some late reads, and omits other late or failed sections according to source type.

## Connections

- `packages/mcp-server/src/bridge-budget.ts` depends only on `node:crypto`.
- `packages/mcp-server/src/brief-budget.ts` imports from `packages/mcp-server/src/brief-loop-compose.ts` and `packages/mcp-server/src/loop-hotstate.ts`.
- `packages/mcp-server/src/brief-causal.ts` imports from `packages/mcp-server/src/brief-profile.ts`, `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/greptime.ts` and `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/brief-loop-compose.ts` imports from `packages/mcp-server/src/brief-loop-frontier.ts`, `packages/mcp-server/src/loop-board.ts` and `packages/mcp-server/src/loop-clock.ts`; `packages/mcp-server/src/brief-loop-frontier.ts` imports `TERMINAL_STATES` from `packages/graph/src/frontier.ts`.
- `packages/mcp-server/src/brief-profile.ts` imports `@​substrate/observability`, `zod` and `packages/mcp-server/src/types.ts`; `packages/mcp-server/src/brief-sessions.ts` imports from `packages/mcp-server/src/brief-profile.ts`, `packages/mcp-server/src/brief.ts`, `packages/mcp-server/src/deadline.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/session-context.ts` and `packages/mcp-server/src/worktree-registry.ts`.

## Review notes

- Check any change to section order, shed order, priorities or caps against both full and compact rendering, including the omitted-count line and heading handling.
- Check fail-open paths per function rather than assuming uniformity: some catch throws, some propagate to a caller-side catch, and `buildCausalChain` converts failures to `unavailable`.
- Check boundary values: ceiling `0`, budget `0`, window end exclusivity and wrapping, hit-rate denominator `0`, byte caps, node caps, and deadline expiry.
- Check sorting, tie-breaking and truncation in frontier, history, worktree and percentile code, plus redaction and line-folding in session and digest rendering.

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

- `packages/mcp-server/src/bridge-budget.ts`
- `packages/mcp-server/src/brief-budget.ts`
- `packages/mcp-server/src/brief-causal.ts`
- `packages/mcp-server/src/brief-loop-compose.ts`
- `packages/mcp-server/src/brief-loop-frontier.ts`
- `packages/mcp-server/src/brief-loop-recall.ts`
- `packages/mcp-server/src/brief-profile.ts`
- `packages/mcp-server/src/brief-recall-intent.ts`
- `packages/mcp-server/src/brief-sessions.ts`
