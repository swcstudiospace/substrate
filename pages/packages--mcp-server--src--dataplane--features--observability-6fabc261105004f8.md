<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/observability","sourcesHash":"e8066e2596ca09f5a43b583d91e8859477999d40034da6648f5205fe8e5f5a46","sourceSha":"a3ca0bece40bc04d64bf9be3e91187023b8aa1f8","sources":["packages/mcp-server/src/dataplane/features/observability/capture.ts","packages/mcp-server/src/dataplane/features/observability/cardinality.ts","packages/mcp-server/src/dataplane/features/observability/cost.ts","packages/mcp-server/src/dataplane/features/observability/drops.ts","packages/mcp-server/src/dataplane/features/observability/fixtures.testkit.ts","packages/mcp-server/src/dataplane/features/observability/index.ts","packages/mcp-server/src/dataplane/features/observability/recall.ts","packages/mcp-server/src/dataplane/features/observability/recorder.ts","packages/mcp-server/src/dataplane/features/observability/rollups.ts","packages/mcp-server/src/dataplane/features/observability/sampling.ts","packages/mcp-server/src/dataplane/features/observability/shared.ts","packages/mcp-server/src/dataplane/features/observability/stuck.ts","packages/mcp-server/src/dataplane/features/observability/trace.ts","packages/mcp-server/src/dataplane/features/observability/turns.ts"]} -->
# packages/mcp-server/src/dataplane/features/observability

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements the data plane's observability features as stateful feature modules that derive telemetry, alerts, and exports from ledger events and substrate state.

## Interface

- `packages/mcp-server/src/dataplane/features/observability/index.ts` exports `OBSERVABILITY_MODULES`, aggregating modules from the other files in this directory.
- `packages/mcp-server/src/dataplane/features/observability/capture.ts` exports `CAPTURE_MODULES`, `CaptureData`, and `missingRanges`; `packages/mcp-server/src/dataplane/features/observability/cardinality.ts` exports `METRIC_CARDINALITY`, `cardinality`, `OTHER`, and `CardinalityData`; `packages/mcp-server/src/dataplane/features/observability/cost.ts` exports `COST_MODULES`, `CostData`, and `usageReport`.
- `packages/mcp-server/src/dataplane/features/observability/drops.ts` exports `dropLedgerModule`, `DropData`, `DropLedgerOptions`, `ReceiptTarget`, and `BankReplayTarget`; `packages/mcp-server/src/dataplane/features/observability/recall.ts` exports `RECALL_MODULES`, `RecallData`, `ATTRIBUTION_THRESHOLD`, `shingles`, and `attribute`; `packages/mcp-server/src/dataplane/features/observability/recorder.ts` exports `flightRecorderModule`, `RecorderData`, `alertName`, and `CAPTURE_WINDOW_SECONDS`.
- `packages/mcp-server/src/dataplane/features/observability/rollups.ts` exports `ROLLUP_MODULES`, `RollupData`, and `rollupOf`; `packages/mcp-server/src/dataplane/features/observability/sampling.ts` exports `samplingModule`, `SamplingData`, `DEFAULT_SAMPLING_RULES`, `BUFFER_CAPACITY`, and `keepingRule`; `packages/mcp-server/src/dataplane/features/observability/stuck.ts` exports `STUCK_MODULES`, `StuckData`, and `DWELL_CEILING_SECONDS`.
- `packages/mcp-server/src/dataplane/features/observability/trace.ts` exports `TRACE_MODULES`, `TraceData`, and `ExemplarData`; `packages/mcp-server/src/dataplane/features/observability/turns.ts` exports `turnTraceModule`, `TurnData`, `SpanSink`, and `turnSpans`.
- `packages/mcp-server/src/dataplane/features/observability/shared.ts` exports helpers used across these files, including `readLedger`, `readAll`, `findEvent`, `recordKey`, `sha`, `foreignSession`, `sessionOwner`, and `percentile`. `packages/mcp-server/src/dataplane/features/observability/fixtures.testkit.ts` exports test actors, clock, and event builders. The engine invokes each module's `create`, `actions`, `queries`, `observe`, and `sweep` definitions.

## Contracts

- Ledger read failures are returned as `LEDGER_DOWN`, `null`, or an `unknown` status in guards and queries across the files; several paths refuse to judge truncated reads, including trace spans, turn events, drop windows, and capture paging beyond `MAX_PAGES`.
- `capture.ts` reconciles only after `session.end` or 15 minutes idle, returns `unverifiable` when neither `harnessCalls` nor `lastSeq` is present, caps listed gaps at 100, and classifies causes as `queue_drop`, `offline`, `hook_missing`, or `unknown`.
- `cardinality.ts` folds non-admitted series into `_other` for guarded labels, prunes by `windowSeconds`, keeps totals when admitted series expire, and moves `within → nearing → limiting → restored → within` only through its ratio, budget, and hold guards.
- `cost.ts` projects only with at least 3 priced lines and a readable graph, returns `totalUsd: null` when no line is priced, and restricts limit setting and graph reads by operator, owner, reported surface, or substrate scope checks.
- `drops.ts` allows backfill only for `tool-receipts` and `bank-retain`, requires the derived copy to be comparable before `settle`, and folds post-create counts into `flush` through in-memory `pending`.
- `recall.ts` stores shingle digests from input text, attributes only owner-written later output, claims a signal at confidence at least `0.8`, and records feedback only when source and intent are present.
- `recorder.ts` caps bundles at 1 MiB by halving event lines, caps the spool at 16 MiB by deleting oldest files, and allows `discard` only after 3 failed store attempts.
- `rollups.ts` deduplicates receipts by derived receipt id, returns no burn under 5 calls, and treats an unreadable or behind source as unknown. `sampling.ts` keeps at most the configured buffer capacity, evicting non-priority oldest traces first. `stuck.ts` uses a fixed ceiling below 20 samples and requires transition, heartbeat, and progress checks before clearing or confirming. `turns.ts` drops new turns at a 500-record assembling queue, exports only closed turns, and gates scores by evidence event writer and source.

## Connections

These files depend on the feature engine in `packages/mcp-server/src/dataplane/engine/types.ts`, catalogue types in `packages/mcp-server/src/dataplane/catalogue/observability.ts`, receipt and contract helpers, `zod` schemas, and substrate APIs for ledger reads, graphs, scopes, artefacts, counts, and feedback. `cost.ts`, `rollups.ts`, `sampling.ts`, and `trace.ts` use `@​substrate/observability`; `drops.ts` uses the Postgres receipt store and bank sink replay; `recorder.ts` uses filesystem spooling and artefact storage; `turns.ts` uses redaction and the Langfuse trace exporter.

## Review notes

Check role and ownership guards when actions or queries change, especially `foreignSession`, writer-based session ownership, operator-only configuration, and scoped graph or repo refusals. Check pagination and cap changes against `LEDGER_PAGE`, `HISTORY_MAX`, list limits, sweep limits, and truncated-read handling. Check in-memory state in `cardinality.ts`, `drops.ts`, `recorder.ts`, and `turns.ts`, since budgets, counters, failure counts, attempts, and drop counts are process-local. Check record key construction through `recordKey`, hashed prefixes in `cost.ts`, and session-prefixed listing in `capture.ts`. Check that exported bundles, spans, exemplars, and recall data retain only the fields the code explicitly selects, redacts, truncates, or digests.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`
- `packages/mcp-server/src/observe.ts`

## Files

- `packages/mcp-server/src/dataplane/features/observability/capture.ts`
- `packages/mcp-server/src/dataplane/features/observability/cardinality.ts`
- `packages/mcp-server/src/dataplane/features/observability/cost.ts`
- `packages/mcp-server/src/dataplane/features/observability/drops.ts`
- `packages/mcp-server/src/dataplane/features/observability/fixtures.testkit.ts`
- `packages/mcp-server/src/dataplane/features/observability/index.ts`
- `packages/mcp-server/src/dataplane/features/observability/recall.ts`
- `packages/mcp-server/src/dataplane/features/observability/recorder.ts`
- `packages/mcp-server/src/dataplane/features/observability/rollups.ts`
- `packages/mcp-server/src/dataplane/features/observability/sampling.ts`
- `packages/mcp-server/src/dataplane/features/observability/shared.ts`
- `packages/mcp-server/src/dataplane/features/observability/stuck.ts`
- `packages/mcp-server/src/dataplane/features/observability/trace.ts`
- `packages/mcp-server/src/dataplane/features/observability/turns.ts`
