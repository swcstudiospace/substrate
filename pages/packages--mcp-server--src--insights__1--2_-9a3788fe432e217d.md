<!-- openwiki:v1 {"module":"packages/mcp-server/src/insights (1/2)","sourcesHash":"784deda8cc6a6d2375139155f95d020da4c9185389a8db350f86da7dd185555e","sourceSha":"affd89186974e332051bc73284587a1ff6cda136","sources":["packages/mcp-server/src/insights/batch1.ts","packages/mcp-server/src/insights/batch2.ts","packages/mcp-server/src/insights/batch3.ts","packages/mcp-server/src/insights/batch4.ts","packages/mcp-server/src/insights/batch5.ts","packages/mcp-server/src/insights/batch6.ts","packages/mcp-server/src/insights/flag.ts","packages/mcp-server/src/insights/html.ts","packages/mcp-server/src/insights/reads.ts","packages/mcp-server/src/insights/registry.ts","packages/mcp-server/src/insights/route.ts","packages/mcp-server/src/insights/serve.ts"]} -->
# packages/mcp-server/src/insights (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements a registry of cross-source insight queries that read from multiple Substrate data sources and return bounded, tabular answers through a shared execution pipeline.

## Interface

- `packages/mcp-server/src/insights/batch1.ts` exports `BATCH1` (10 insights over loops, gates, coordination, memory and skills); `packages/mcp-server/src/insights/batch2.ts` exports `BATCH2` (9 over coordination and graphs); `packages/mcp-server/src/insights/batch3.ts` exports `BATCH3` (9 over memory, docs, retrieval and drift); `packages/mcp-server/src/insights/batch4.ts` exports `BATCH4` (8 over operations and cost); `packages/mcp-server/src/insights/batch5.ts` exports `BATCH5` (7 over governance and platform); `packages/mcp-server/src/insights/batch6.ts` exports `BATCH6` (8 over golden sets, tools, embeddings, cross-repo, steering, projects, sessions and budgets). Each insight is an `Insight` object with `id`, `title`, `sources`, `requires` (`"surface"` or `"operator"`) and an async `run(ctx, args)`.
- `packages/mcp-server/src/insights/registry.ts` exports `INSIGHTS` (concatenation of all six batches), `MAX_INSIGHT_ROWS` (50), `DEFAULT_INSIGHT_ROWS` (20), `INSIGHT_TIMEOUT_MS` (15,000), `listInsights(caller, insights?)`, `runInsight(id, rawArgs, deps)`, and the types `InsightSummary`, `InsightAnswer` and `InsightRunDeps`. Within the provided sources, `packages/mcp-server/src/insights/serve.ts` is the caller: `runHostInsight` calls `runInsight`, `insightIndexResponse` calls `listInsights`, and `insightResponse` calls `runHostInsight`.
- `packages/mcp-server/src/insights/reads.ts` exports `Reads` (`take`, `gap`, `done`, `unavailable`) and `mapBounded(items, run, width = 4)`; every batch file imports both.
- `packages/mcp-server/src/insights/html.ts` exports `renderInsightIndex(insights)` and `renderInsight(answer)`, called by `packages/mcp-server/src/insights/serve.ts`, which also exports `InsightResponse`, `insightIndexResponse(caller, accept)` and `insightResponse(host, caller, id, query, accept)`.
- `packages/mcp-server/src/insights/flag.ts` exports `insightsFromEnv(raw)`. `packages/mcp-server/src/insights/route.ts` exports `INSIGHT_ROUTE` (`"/insights/:id"`), `routeKey(pathname)` and `insightIdOf(pathname)`. No caller of `route.ts` or `flag.ts` appears in the provided sources.

## Contracts

- `runInsight` in `packages/mcp-server/src/insights/registry.ts` resolves the id first (unknown id returns `ok: false, status: 404, reason: "unknown-insight"`), then the authority gate: a null `caller.surface` returns 401 `"unauthenticated"`, and an `"operator"` insight with a non-operator caller returns 403 `"operator-required"`. Only after both checks does it build sources via `deps.sources`. Arguments are validated with a strict Zod object: `repo` must match `owner/name`, `scope`/`ref`/`graph_id`/`pr_url` are length-bounded strings, and `limit` is coerced to an integer in 1..50 defaulting to 20; failures return 400 `"invalid-args"`. A non-null `sources.repoRefusal(repo)` returns 403 `"repo-not-granted"`.
- Execution races `insight.run` against a timer that aborts the deadline signal and resolves a synthetic `unavailable` output; thrown errors are caught and converted to the same shape, so a failed run still returns `ok: true` with `state: "unavailable"`, empty columns/rows and summary `"The insight did not finish."`. Output rows are sliced to `limit` after the run, `truncated` records whether more rows existed, and `cleanRow` applies `redact` before slicing each string cell to 300 chars; `reason` and `summary` get the same redact-then-slice treatment.
- `Reads.take` returns `null` and records a gap when `loaded.ok` is false, and records `loaded.partial` as a gap when present. `done` returns `state: "ok"` only when no gap was recorded, otherwise `"partial"` with a `"; "`-joined `source: why` reason; `unavailable` returns empty rows. Gaps are stored in a `Map` keyed by source, so a second gap for the same source overwrites the first.
- Per-batch caps are local constants, not shared: `GRAPH_CAP` is 15 in batch1/2/3, `FAN_CAP` is 15 in batch6, plus batch-specific bounds such as `LESSON_CAP` 200 and `SIMILAR` 0.4 (batch1), `NODE_CAP` 30, `MEMORY_WINDOW` 500 and `RELATED` 0.5 (batch3), `WINDOW` 500 (batch4), `OPERATION_CAP` 50 and `REPLAY_CAP` 200 (batch6). The shared `capped` helpers record a `capped-at-*` gap only when the caller's limit exceeds the cap and more items exist than the cap.
- Individual insights return `reads.unavailable(columns)` when a source their rows are built from is missing, and substitute `null` fields (or `?? []` fallbacks, varying by insight) for missing secondary sources. Several insights short-circuit before any source read when a required argument is absent — e.g. `drift-dead-letter-link`, `programme-critical-path`, `planning-ledger-divergence`, `forget-blast-radius`, `scale-suggestion-slo-evidence`, `session-replay-risk-overlay` and `project-health-card` — recording an `args`/`ref` gap and returning unavailable.
- `insightsFromEnv` in `packages/mcp-server/src/insights/flag.ts` returns true only when the trimmed, lowercased value is exactly `"on"`. `insightIdOf` in `packages/mcp-server/src/insights/route.ts` accepts only `/insights/<​slug>` where the slug matches `[a-z0-9-]{1,64}`; `routeKey` maps any pathname starting with `/insights/` to `INSIGHT_ROUTE` regardless of slug validity.
- `packages/mcp-server/src/insights/html.ts` builds both pages with a fixed inline `STYLE` string and no script element in the provided code; title, caption, column names, cell values, sources and refusal text are passed through `escapeHtml`, ids through `encodeURIComponent`, and missing cell values render as `—`.

## Connections

- All batches depend on `packages/mcp-server/src/insights/reads.ts` (`Reads`, `mapBounded`), `packages/mcp-server/src/insights/types.ts` (`Insight`, `InsightArgs`, `InsightContext`, `Row` and related types) and `packages/mcp-server/src/insights/sources.ts` (`GraphRef`, `CrewPhaseFacts`, `MemoryFacts`, `EventFacts` and the `ctx.sources` port surface). The contents of `types.ts` and `sources.ts` are not in the provided sources, so their definitions are not described here.
- Sibling modules imported: `../gate-precedent.ts` (`contentWords`, `jaccard`), `../failure-modes.ts` (`Pattern`), `../verdict-graph.ts` (`VerdictNode`), `../lease.ts` (`DEFAULT_LEASE_TTL_SECONDS`), `../dataset-identity.ts`, `../memory-scope.ts` (`canonicalMemoryScope`), `../redact.ts`, `../diff-risk.ts` (`Observation`), `../phase-entry.ts` (`nodeSuffix`), `../anda/reliability.ts` (`PARITY_STORES`), `../brief-recall-intent.ts` (`RECALL_INTENTS`).
- `packages/mcp-server/src/insights/registry.ts` additionally imports `zod` for the argument schema and aggregates all six batch modules. `packages/mcp-server/src/insights/html.ts` imports `escapeHtml` from `@​substrate/evidence`. `packages/mcp-server/src/insights/serve.ts` is the composition point, wiring `substrateSources` from `sources.ts` into the registry and the HTML renderers.

## Review notes

- When adding or editing an insight, check the null-propagation choice for each secondary source: some insights use `reads.take(...) ?? []` (silently empty), others propagate `null` into row fields, and the choice changes whether the result is `partial` or indistinguishable from genuinely empty data.
- Check cap bookkeeping against the shared pattern: `wanted`/`capped` in batch1 and batch6 request one more than the cap so truncation is detectable; an insight that slices without recording a gap makes a capped result look complete.
- In `packages/mcp-server/src/insights/registry.ts`, preserve the ordering of authority check before `deps.sources` construction, and redact-before-slice in `cleanRow`; reversing redaction and slicing, or moving the row `limit` slice before `cleanRow`, changes observable output.
- Sorting comparators across batches coerce row values with `Number(...)` (missing values become `NaN` in several comparators); verify ordering still holds when fields are `null`.
- In `packages/mcp-server/src/insights/serve.ts`, `insightResponse` derives args from `Object.fromEntries(query)`, so duplicate query parameters collapse to the last value before validation; `insightIndexResponse` returns 401 JSON for a null surface before any content negotiation.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/admission.ts`
- `packages/mcp-server/src/config.ts`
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
