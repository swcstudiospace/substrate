<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (3/5)","sourcesHash":"61e9c999ba8adf7c4087e7ef040f75b70c2a2a492d38d69d72b610a55d46005d","sourceSha":"4ff4faecd308796fc8db05dcd9b6992a0aee28cc","sources":["packages/mcp-server/src/planes/iceberg.ts","packages/mcp-server/src/planes/lightrag-bulk.ts","packages/mcp-server/src/planes/lightrag.ts","packages/mcp-server/src/planes/nats-stream.ts"]} -->
# packages/mcp-server/src/planes (3/5)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the Iceberg lakehouse, LightRAG retrieval and ingest, LightRAG bulk corpus ingest, and NATS JetStream stream setup for `packages/mcp-server/src/planes`.

## Interface

- `packages/mcp-server/src/planes/iceberg.ts` exports `IcebergError`, `loadIcebergSettings`, `createRestCatalog`, `Lakehouse`, `batchProperty`, `SNAPSHOT_MAX_AGE_MS`, `KEEP_SNAPSHOTS`, `COMPACT_TARGET_BYTES`, `COMPACT_MIN_FILES`, and the `IcebergCatalog`, `TableState`, `Snapshot`, `AppendOutcome`, `MaintenancePlan`, `TableReferences`, and `SnapshotRows` types. `Lakehouse` provides `health`, `table`, `batches`, `history`, `references`, `rewrite`, `append`, `planMaintenance`, and `applyMaintenance`.
- `packages/mcp-server/src/planes/lightrag.ts` exports the single-request client used by `packages/mcp-server/src/planes/lightrag-bulk.ts` and other callers in the shown code: `lightragCall`, `retrieveChunks`, `queryWithGraph`, `retrieveForSearch`, `uploadDocument`, `storePlanningPage`, `scanDocuments`, `parseDocuments`, `pollParseStatus`, `resolveDocumentIds`, `deleteDocuments`, `findDocumentIdByName`, `probeLightrag`, `queryForTool`, plus query-mode, timeout, and size constants.
- `packages/mcp-server/src/planes/lightrag-bulk.ts` exports `createLightragBulkPlane`, `bulkTimeoutMs`, `isAcceptableFileSource`, request-size constants, and the `LightragBulkPlane`, `BulkTextDocument`, `BulkDocumentOutcome`, and `PlaneListing` types. The plane provides `insertBatch`, `deleteDocuments`, `listDocuments`, `lookupDocument`, and optional `holdsDocument`.
- `packages/mcp-server/src/planes/nats-stream.ts` exports `FABRIC_STREAM_NAME`, `FABRIC_STREAM_TEMPLATE`, `streamDrift`, `ensureFabricStreamTemplate`, `jetStreamStreamAdmin`, and the `StreamAdmin`, `StreamConfigView`, and `EnsureStreamResult` types.

## Contracts

- `packages/mcp-server/src/planes/iceberg.ts` throws `IcebergError` with rule `unavailable`, `conflict`, `schema`, `batch`, `unsupported`, or `storage`. `append` and `rewrite` return `present` when the stored `substrate.batch.<​key>` digest matches, throw `batch` when that key holds another digest, return `planned` without writing when `commit` is false, and return `committed` after `commitSnapshot`. Empty `append` input returns `present` with zero rows. `commitSnapshot` writes the data file, manifest, and manifest list before calling `catalog.commit` with `assert-table-uuid` and `assert-ref-snapshot-id` requirements; the REST catalog maps HTTP 409 to `conflict`. Tables are rejected for non-v2 format, partition fields, unknown column types, delete files, objects outside `[link removed]`, schema mismatch, or a data-file row count differing from its manifest. `applyMaintenance` commits compaction and snapshot removal and performs no object deletion in the shown code.
- `packages/mcp-server/src/planes/lightrag.ts` returns `{ ok: false, reason }` results from its `call` choke point instead of throwing for transport, HTTP, and business-status failures. `isClearAllRequest` blocks `DELETE /documents` under multiple path spellings before network I/O. Queries are capped by `boundQuestion`, empty queries fail without a call, and empty chunk results fail as an unexpected shape. Uploads with `:`, `/`, or `\` in the name, or a 404 from multipart upload, use `/documents/text`.
- `packages/mcp-server/src/planes/lightrag-bulk.ts` returns per-document outcomes instead of throwing in the shown paths. `insertBatch` rejects unacceptable, empty, or oversized documents, marks duplicate input names `conflict`, splits requests by `BULK_MAX_DOCUMENTS_PER_REQUEST` and `BULK_MAX_BYTES_PER_REQUEST`, retries a whole-batch 409 singly and a 413 in halves, then polls track status until `processed`, `failed`, `unknown-document`, or `timeout`. `listDocuments` reports `truncated` when page, time, or readability bounds cut the read. `deleteDocuments` deduplicates ids, sends at most 50 per request, and counts a chunk deleted only after the pipeline reads idle.
- `packages/mcp-server/src/planes/nats-stream.ts` creates a missing `FABRIC` stream, leaves a matching stream unchanged, updates mutable drift, and returns `drift` without updating when `storage`, `retention`, or `num_replicas` differ. A non-not-found `info` error is rethrown; a failed `add` after a not-found `info` re-reads the stream before failing.

## Connections

- `packages/mcp-server/src/planes/iceberg.ts` depends on `S3Like`, `canonicalJson`, Avro/Parquet helpers in `packages/mcp-server/src/planes/iceberg-format.ts`, schema comparison in `packages/mcp-server/src/planes/iceberg-schema.ts`, and plane configuration helpers in `packages/mcp-server/src/planes/plane-kit.ts`.
- `packages/mcp-server/src/planes/lightrag.ts` depends on `LightragConfig`, `planningPageKey`, `redact`, shared types, and `DocsChunk`.
- `packages/mcp-server/src/planes/lightrag-bulk.ts` depends on `@​substrate/corpus` name rules and on `packages/mcp-server/src/planes/lightrag.ts` for `lightragCall`, `deleteDocuments`, and `pollParseStatus`.
- `packages/mcp-server/src/planes/nats-stream.ts` depends on `@​nats-io/jetstream` enums and `JetStreamManager`.

## Review notes

- Check that Iceberg object writes still precede catalog commits, batch digests survive expiry and compaction, wide snapshot ids round-trip through `parseWide`/`stringifyWide`, and pinned, current, and newest snapshots stay excluded from expiry.
- Check that LightRAG reasons stay closed and redacted, the clear-all guard covers new path spellings, and `track_id` is never treated as a document id.
- Check bulk absent-document timing, duplicate-content mapping to an original that failed in the same batch, and that truncated listings are never treated as proof of absence.
- Check NATS update merging preserves broker fields outside the template while stripping read-only fields before `streams.update`.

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
- `packages/mcp-server/src/planes/lightrag.ts`
- `packages/mcp-server/src/planes/nats-stream.ts`
