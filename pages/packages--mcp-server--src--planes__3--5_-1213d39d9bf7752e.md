<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (3/5)","sourcesHash":"5ff641e592368109709bc97c38a234b85ff36abd90762dd4ae9517c01970d594","sourceSha":"153bc0b4c9d00f748a31786ff495d0e8f575f06e","sources":["packages/mcp-server/src/planes/iceberg.ts","packages/mcp-server/src/planes/lightrag-bulk.ts","packages/mcp-server/src/planes/lightrag-graph.ts","packages/mcp-server/src/planes/lightrag.ts","packages/mcp-server/src/planes/nats-stream.ts"]} -->
# packages/mcp-server/src/planes (3/5)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

These modules provide the MCP server's external data-plane clients for Iceberg, LightRAG, and NATS JetStream, including batch ingest, graph reads, retrieval, and stream setup.

## Interface

`packages/mcp-server/src/planes/iceberg.ts` exports `Lakehouse` (`health`, `table`, `batches`, `history`, `references`, `append`, `rewrite`, `planMaintenance`, `applyMaintenance`), `createRestCatalog`, `loadIcebergSettings`, `IcebergError`, and types and constants including `IcebergCatalog`, `TableState`, `Snapshot`, `AppendOutcome`, `MaintenancePlan`, `batchProperty`, `SNAPSHOT_MAX_AGE_MS`, `KEEP_SNAPSHOTS`, `COMPACT_TARGET_BYTES`, and `COMPACT_MIN_FILES`. `packages/mcp-server/src/planes/lightrag.ts` exports the shared LightRAG choke point `lightragCall` and typed operations `retrieveChunks`, `queryWithGraph`, `retrieveForSearch`, `queryForTool`, `uploadDocument`, `storePlanningPage`, `scanDocuments`, `parseDocuments`, `pollParseStatus`, `resolveDocumentIds`, `deleteDocuments`, `findDocumentIdByName`, `probeLightrag`, plus mode, query-bounding, and clear-all helpers. `packages/mcp-server/src/planes/lightrag-bulk.ts` exports `createLightragBulkPlane`, `lightragDocumentStatus`, `bulkTimeoutMs`, size and page limits, and the `LightragBulkPlane`, `BulkTextDocument`, `BulkDocumentOutcome`, and `PlaneListing` types. `packages/mcp-server/src/planes/lightrag-graph.ts` exports `graphKeywords`, `graphContext`, `parseGraphContext`, `graphFileSource`, `graphSourceDataset`, `relatedLines`, and graph limits. `packages/mcp-server/src/planes/nats-stream.ts` exports `ensureFabricStreamTemplate`, `streamDrift`, `jetStreamStreamAdmin`, `FABRIC_STREAM_NAME`, `FABRIC_STREAM_TEMPLATE`, and the `StreamAdmin` port. Internal callers include the bulk and graph modules calling `lightrag.ts`; outside callers are not shown.

## Contracts

`iceberg.ts` rejects non-format-version-2, partitioned, delete-file, outside-bucket, and unsupported-column tables; validates live columns with `schemaDiffProblem`; encodes data before committing; writes objects before catalog commits; and uses `assert-table-uuid` plus `assert-ref-snapshot-id` requirements. `append` returns `present` for an empty or digest-identical batch, `planned` without writes when `commit` is false, and throws `IcebergError` with rule `batch` for a reused key with different content; catalog 409 becomes `conflict`, bucket failures become `storage`, and catalog failures become `unavailable`. `lightrag.ts` never throws from `call`: transport, HTTP, business-status, and shape failures return `{ok:false, reason}`, and `isClearAllRequest` refuses `DELETE /documents` before network I/O. Query text is capped at 2,000 code points with a visible truncation suffix, `topK` is clamped to 1–10, and only `X-API-Key` is sent. `lightrag-bulk.ts` returns per-document outcomes rather than throwing, maps failures to closed reasons, splits requests by count and bytes, polls only each batch's track status for inserts, and reports truncated or unreadable listings explicitly. `lightrag-graph.ts` returns an empty context with `degraded` on failure and omits chunk text and descriptions. `nats-stream.ts` creates an absent `FABRIC` stream, updates mutable drift, and returns `drift` without updating when storage, retention, or replicas differ.

## Connections

`iceberg.ts` depends on `S3Like`, `canonicalJson`, Avro and Parquet codecs, schema diffing, and plane configuration parsing. `lightrag-bulk.ts` and `lightrag-graph.ts` depend on `lightrag.ts`; bulk also uses corpus name rules, and graph also uses redaction. `lightrag.ts` depends on server config, redaction, planning page keys, shared types, and `DocsChunk`. `nats-stream.ts` depends on `@​nats-io/jetstream` types and enums through the `StreamAdmin` port.

## Review notes

Check that Iceberg snapshot IDs remain exact across JSON round-trips, manifest field IDs and inheritance stay aligned, batch properties survive maintenance, and `references` reads every retained snapshot. Check that LightRAG reason strings remain exactly matched by bulk callers, clear-all spellings stay refused, duplicate-content handling preserves original IDs, and listing absence is not inferred from failed or shifted pages. Check graph keyword, source-filter, and byte limits. Check NATS drift comparison, immutable-field handling, race recovery after `add`, and preservation of non-template fields during stream updates.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/anchor-divergence.ts`
- `packages/mcp-server/src/anchor-run.ts`
- `packages/mcp-server/src/anchor-verify-deps.ts`
- `packages/mcp-server/src/anchor.ts`
- `packages/mcp-server/src/anda-docs-producer.ts`
- `packages/mcp-server/src/anda-docs.ts`
- `packages/mcp-server/src/anda-write-journal.ts`
- `packages/mcp-server/src/canary-golden-ports.ts`
- `packages/mcp-server/src/canary-golden.ts`
- `packages/mcp-server/src/cdc-relay.ts`
- `packages/mcp-server/src/clickhouse-migrations.ts`
- `packages/mcp-server/src/cognition-settings.ts`
- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/consistency-run.ts`
- `packages/mcp-server/src/corpus/census.ts`
- `packages/mcp-server/src/corpus/extraction-audit.ts`
- `packages/mcp-server/src/corpus/index-plane.ts`
- `packages/mcp-server/src/corpus/ingest.ts`
- `packages/mcp-server/src/corpus/recall-suites.ts`
- `packages/mcp-server/src/corpus/reconcile.ts`

## Files

- `packages/mcp-server/src/planes/iceberg.ts`
- `packages/mcp-server/src/planes/lightrag-bulk.ts`
- `packages/mcp-server/src/planes/lightrag-graph.ts`
- `packages/mcp-server/src/planes/lightrag.ts`
- `packages/mcp-server/src/planes/nats-stream.ts`
