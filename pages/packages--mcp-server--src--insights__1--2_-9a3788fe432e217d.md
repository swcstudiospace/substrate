<!-- openwiki:v1 {"module":"packages/mcp-server/src/insights (1/2)","sourcesHash":"f9397f2d779f2cf7618c6560cf749e930f050003232a46ea956ad112aec2d624","sourceSha":"911a366021bced02490f8ee00aadeae907880b09","sources":["packages/mcp-server/src/insights/batch1.ts","packages/mcp-server/src/insights/batch2.ts","packages/mcp-server/src/insights/batch3.ts","packages/mcp-server/src/insights/batch4.ts","packages/mcp-server/src/insights/batch5.ts","packages/mcp-server/src/insights/batch6.ts","packages/mcp-server/src/insights/flag.ts","packages/mcp-server/src/insights/html.ts","packages/mcp-server/src/insights/reads.ts","packages/mcp-server/src/insights/registry.ts","packages/mcp-server/src/insights/route.ts","packages/mcp-server/src/insights/serve.ts"]} -->
# packages/mcp-server/src/insights (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements a registry of cross-source insight queries that aggregate operational data into bounded, tabular answers for authenticated callers.

## Interface

- `packages/mcp-server/src/insights/batch1.ts` exports `BATCH1`, ten insights including `loop-cost-per-verdict`, `risky-diff-failure-echo`, `gate-precedent-slo-burn`, `handoff-latency`, `steering-effectiveness`, `court-case-recurrence`, `htil-backlog-stall`, `verdict-explain-trail`, `lesson-skill-candidates`, and `skill-roi`.
- `packages/mcp-server/src/insights/batch2.ts` exports `BATCH2`, nine insights including `handoff-latency-heatmap`, `stale-lease-cost`, `drift-dead-letter-link`, `presence-routing-gaps`, `crew-bottleneck`, `programme-critical-path`, `cross-repo-fanout-ledger`, `worktree-conflict-forecast`, and `fleet-utilisation`.
- `packages/mcp-server/src/insights/batch3.ts` exports `BATCH3`, nine insights covering memory freshness, recall gaps, documentation staleness, phase retrieval, planning divergence, contradictions, forget impact, receipts, and brief composition.
- `packages/mcp-server/src/insights/batch4.ts` exports `BATCH4`, eight insights covering ledger gaps, outbox lag, dead letters, plane drift, warehouse parity, scale suggestions, incidents, and retention.
- `packages/mcp-server/src/insights/batch5.ts` exports `BATCH5`, seven insights covering access denials, token usage, surface adoption, collector gaps, canary trends, and flag configuration.
- `packages/mcp-server/src/insights/batch6.ts` exports `BATCH6`, eight insights covering golden coverage, tool latency, embedding parity, cross-repository compensation, steering outcomes, project health, session replay, and loop budgets.
- `packages/mcp-server/src/insights/registry.ts` exports `INSIGHTS`, `MAX_INSIGHT_ROWS`, `DEFAULT_INSIGHT_ROWS`, `INSIGHT_TIMEOUT_MS`, `listInsights`, and `runInsight`. It aggregates all six batches.
- `packages/mcp-server/src/insights/reads.ts` exports `Reads` and `mapBounded`, used by insight implementations to record source gaps and limit concurrency.
- `packages/mcp-server/src/insights/serve.ts` exports `runHostInsight`, `insightIndexResponse`, and `insightResponse`; these call the registry and HTML renderers.
- `packages/mcp-server/src/insights/html.ts` exports `renderInsightIndex` and `renderInsight`.
- `packages/mcp-server/src/insights/route.ts` exports `INSIGHT_ROUTE`, `routeKey`, and `insightIdOf`.
- `packages/mcp-server/src/insights/flag.ts` exports `insightsFromEnv`, which delegates to `envFlag`.

## Contracts

- Each insight has `id`, `title`, `sources`, `requires`, and an asynchronous `run(ctx, args)` returning columns, rows, and a summary.
- `runInsight` returns 404 for an unknown id, 401 when `caller.surface` is null, 403 when an operator-only insight is requested by a non-operator, 400 for invalid arguments, and 403 when `sources.repoRefusal` rejects the repository.
- Arguments are validated with a strict schema: `repo` must match an owner/name pattern, string fields have length bounds, and `limit` is coerced to an integer between 1 and `MAX_INSIGHT_ROWS`, defaulting to `DEFAULT_INSIGHT_ROWS`.
- Runs race against a timeout, defaulting to `INSIGHT_TIMEOUT_MS`; timeout or a thrown error produces an `unavailable` output with empty rows. A successful race returns rows truncated to `limit` and sets `truncated` when more rows exist.
- Every string cell, summary, and reason passes through `redact` before being capped at 300 characters.
- `Reads.take` returns null for a failed source and records its reason; `Reads.done` reports `partial` when any gap was recorded, otherwise `ok`. `Reads.unavailable` returns empty rows.
- Individual insights return `unavailable` when a required source is missing, but several tolerate missing secondary sources by emitting null fields or empty lists. Some record an argument gap and return `unavailable` when a required argument such as `repo`, `graph_id`, `ref`, or `scope` is absent.
- Per-insight caps limit folded items, including graph, lesson, node, memory, event, operation, and replay caps. `mapBounded` processes at most four items concurrently while preserving input order.

## Connections

- Batch modules depend on `packages/mcp-server/src/insights/reads.ts` and on types from `packages/mcp-server/src/insights/sources.ts` and `packages/mcp-server/src/insights/types.ts`.
- They also import helpers from `packages/mcp-server/src/gate-precedent.ts`, `packages/mcp-server/src/lease.ts`, `packages/mcp-server/src/dataset-identity.ts`, `packages/mcp-server/src/memory-scope.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/anda/reliability.ts`, `packages/mcp-server/src/brief-recall-intent.ts`, and `packages/mcp-server/src/phase-entry.ts`.
- `packages/mcp-server/src/insights/registry.ts` depends on `zod` and `packages/mcp-server/src/redact.ts`.
- `packages/mcp-server/src/insights/html.ts` depends on `escapeHtml` from `@​substrate/evidence`.
- `packages/mcp-server/src/insights/serve.ts` connects the registry and renderers to `substrateSources` from `packages/mcp-server/src/insights/sources.ts`.
- Insight bodies read through `ctx.sources`, including graphs, verdicts, loop health, handoffs, presence, memory, events, drift, failures, and operator-only operational sources.

## Review notes

- Check that any new insight is added to its batch export and therefore reaches `INSIGHTS`; verify its `requires` value matches the sensitivity of every source it reads, including secondary reads.
- Review cap changes and `capped` or manual slicing carefully: several paths record a gap only under specific conditions, and ordering before slicing determines which rows survive.
- Preserve the distinction between `unavailable`, `partial`, and `ok`; changing a required source to a tolerated one changes both rows and reported state.
- Verify redaction still occurs before truncation in registry output and in any insight that transforms text before grouping.
- Recheck similarity thresholds, severity rankings, closed-state sets, timestamp parsing, and case-insensitive repository comparisons when changing aggregation logic, since these determine grouping and ordering.
- Confirm HTML output still escapes every dynamic value and that route changes keep `insightIdOf` aligned with the ids exposed by the registry.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/admission.ts`
- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/dataplane/features/insights/ports.ts`
- `packages/mcp-server/src/dataplane/features/insights/testkit.ts`
- `packages/mcp-server/src/index-store.ts`
- `packages/mcp-server/src/mcp.ts`
- `packages/mcp-server/src/observe.ts`
- `packages/mcp-server/src/route-policy.ts`
- `packages/mcp-server/src/server.ts`

## Files

- `packages/mcp-server/src/insights/batch1.ts`
- `packages/mcp-server/src/insights/batch2.ts`
- `packages/mcp-server/src/insights/batch3.ts`
- `packages/mcp-server/src/insights/batch4.ts`
- `packages/mcp-server/src/insights/batch5.ts`
- `packages/mcp-server/src/insights/batch6.ts`
- `packages/mcp-server/src/insights/flag.ts`
- `packages/mcp-server/src/insights/html.ts`
- `packages/mcp-server/src/insights/reads.ts`
- `packages/mcp-server/src/insights/registry.ts`
- `packages/mcp-server/src/insights/route.ts`
- `packages/mcp-server/src/insights/serve.ts`
