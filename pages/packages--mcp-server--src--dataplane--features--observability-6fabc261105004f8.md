<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/observability","sourcesHash":"43fc53d2b8c4ae0bd5d649fd881a48afbbf8ff56b31e0a41636eb0d4fdc0a11c","sourceSha":"9b097148c709f1a02b5623f67d0b5259e12d346a","sources":["packages/mcp-server/src/dataplane/features/observability/capture.ts","packages/mcp-server/src/dataplane/features/observability/cardinality.ts","packages/mcp-server/src/dataplane/features/observability/cost.ts","packages/mcp-server/src/dataplane/features/observability/drops.ts","packages/mcp-server/src/dataplane/features/observability/fixtures.testkit.ts","packages/mcp-server/src/dataplane/features/observability/index.ts","packages/mcp-server/src/dataplane/features/observability/recall.ts","packages/mcp-server/src/dataplane/features/observability/recorder.ts","packages/mcp-server/src/dataplane/features/observability/rollups.ts","packages/mcp-server/src/dataplane/features/observability/sampling.ts","packages/mcp-server/src/dataplane/features/observability/shared.ts","packages/mcp-server/src/dataplane/features/observability/stuck.ts","packages/mcp-server/src/dataplane/features/observability/trace.ts","packages/mcp-server/src/dataplane/features/observability/turns.ts"]} -->
# packages/mcp-server/src/dataplane/features/observability

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the observability features of the data plane, deriving capture, cost, trace, sampling, recall, dwell, drop, and incident records from ledger events and exposing them as feature modules.

## Interface

`packages/mcp-server/src/dataplane/features/observability/index.ts` exports `OBSERVABILITY_MODULES`, aggregating `TRACE_MODULES` from `packages/mcp-server/src/dataplane/features/observability/trace.ts`, `samplingModule()`, `ROLLUP_MODULES`, `CAPTURE_MODULES`, `dropLedgerModule()`, `turnTraceModule()`, `RECALL_MODULES`, `STUCK_MODULES`, `COST_MODULES`, `flightRecorderModule()`, and `METRIC_CARDINALITY.module`.

Other exported entry points include `missingRanges` and `CaptureData` in `packages/mcp-server/src/dataplane/features/observability/capture.ts`; `cardinality`, `Cardinality`, `OTHER`, and `METRIC_CARDINALITY` in `packages/mcp-server/src/dataplane/features/observability/cardinality.ts`; `usageReport` in `packages/mcp-server/src/dataplane/features/observability/cost.ts`; `dropLedgerModule` in `packages/mcp-server/src/dataplane/features/observability/drops.ts`; `shingles` and `attribute` in `packages/mcp-server/src/dataplane/features/observability/recall.ts`; `alertName` and `flightRecorderModule` in `packages/mcp-server/src/dataplane/features/observability/recorder.ts`; `rollupOf` in `packages/mcp-server/src/dataplane/features/observability/rollups.ts`; `keepingRule` and `samplingModule` in `packages/mcp-server/src/dataplane/features/observability/sampling.ts`; and `turnSpans` and `turnTraceModule` in `packages/mcp-server/src/dataplane/features/observability/turns.ts`. `packages/mcp-server/src/dataplane/features/observability/shared.ts` exports the ledger, key, validation, and session-ownership helpers used across these files. `packages/mcp-server/src/dataplane/features/observability/fixtures.testkit.ts` exports test actors, clocks, and event builders; no production caller is shown in the given sources.

## Contracts

Ledger read failures are represented as `null` by `readLedger`, `readAll`, and `findEvent` in `packages/mcp-server/src/dataplane/features/observability/shared.ts`; many guards then return `LEDGER_DOWN` and block the action. Several reads refuse to judge partial data, including truncated turn reads in `packages/mcp-server/src/dataplane/features/observability/turns.ts`, window reads in `packages/mcp-server/src/dataplane/features/observability/drops.ts`, and session-scoped span reads in `packages/mcp-server/src/dataplane/features/observability/sampling.ts`.

Create and action inputs are validated with `zod`, record keys are built by `recordKey`, and state changes are limited by declared `from` states, roles, and guards. Capture reconciliation in `packages/mcp-server/src/dataplane/features/observability/capture.ts` returns a string reason when no conclusion is available, including when neither `harnessCalls` nor `lastSeq` is present. Rollups deduplicate by receipt id and require minimum sample counts before burn is judged. Cardinality folds excess series by replacing guarded label values with `_other`. Cost projection requires at least three priced lines and a readable graph. Recall attribution requires confidence at least `ATTRIBUTION_THRESHOLD` before a signal is stored as an outcome. Recorder bundles cap body size, spool size, and store attempts before discard is allowed.

## Connections

The features depend on the engine types and record store in `packages/mcp-server/src/dataplane/features/observability/shared.ts` callers, on `deps.ledger`, `walkLedger`, `deps.substrate`, `deps.sql`, and `deps.config` supplied through that engine surface, and on catalogue types from the observability catalogue. Individual files also use `@​substrate/observability`, `zod`, receipt parsing and construction helpers, `redact`, the Langfuse trace exporter factory, Node filesystem APIs for recorder spooling, and `PostgresToolReceiptStore` for receipt backfill.

## Review notes

Check changes to paging and truncation limits (`LEDGER_PAGE`, `HISTORY_MAX`, `MAX_PAGES`, sweep limits), deduplication keys, role and scope guards (`foreignSession`, `scopedGraphRefusal`, `scopedRepoRefusal`, writer checks), and any change that turns a `null` ledger result into a zero, empty, or passing result. Check in-memory state in `packages/mcp-server/src/dataplane/features/observability/cardinality.ts`, `packages/mcp-server/src/dataplane/features/observability/drops.ts`, `packages/mcp-server/src/dataplane/features/observability/recorder.ts`, and `packages/mcp-server/src/dataplane/features/observability/turns.ts`, since those maps and counters are process-local. Check redaction, attribute length caps, spool file modes, and artefact export paths when recorder or turn export code changes.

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
