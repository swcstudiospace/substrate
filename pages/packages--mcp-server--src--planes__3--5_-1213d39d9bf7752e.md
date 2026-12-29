<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (3/5)","sourcesHash":"f760a52cf641641656c65243a17e9ca0599345c09865e74f543f321a0ee4eb7a","sourceSha":"d8fb36e46a6dd14ab516d355bad51b6ebfc2364a","sources":["packages/mcp-server/src/planes/iceberg-format.ts","packages/mcp-server/src/planes/iceberg-ledger-periods.ts","packages/mcp-server/src/planes/iceberg-schema.ts","packages/mcp-server/src/planes/iceberg-test-support.ts","packages/mcp-server/src/planes/iceberg.ts","packages/mcp-server/src/planes/lightrag-bulk.ts","packages/mcp-server/src/planes/lightrag-graph.ts"]} -->
# packages/mcp-server/src/planes (3/5)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements Iceberg lakehouse storage primitives and LightRAG bulk and graph planes.

## Interface

`packages/mcp-server/src/planes/iceberg-format.ts` exports `IcebergFormatError`, `AvroSchema`/`AvroField`/`AvroRecord`, `encodeAvro`/`decodeAvro`, `Column`/`ColumnType`/`Cell`/`Row`, and `encodeParquet`/`decodeParquet`. `packages/mcp-server/src/planes/iceberg.ts` exports `IcebergError`/`IcebergRule`, `loadIcebergSettings`, `createRestCatalog` implementing `IcebergCatalog`, and `Lakehouse` with `health`, `table`, `batches`, `history`, `references`, `append`, `rewrite`, `planMaintenance`, and `applyMaintenance`. `packages/mcp-server/src/planes/iceberg-schema.ts` exports `LEDGER_PERIODS`, `LEDGER_EVENTS`, `RECALL_EVENTS`, `ICEBERG_TABLES`, and `schemaDiffProblem`; `packages/mcp-server/src/planes/iceberg-ledger-periods.ts` exports `ledgerPeriodRows`, `writeLedgerPeriods`, `IcebergTablePort`, `NonDevnetAnchorError`, and verdict constants, called via its own `writeLedgerPeriods`. `packages/mcp-server/src/planes/iceberg-test-support.ts` exports `MemoryBucket` and `fakeCatalog`. `packages/mcp-server/src/planes/lightrag-bulk.ts` exports `createLightragBulkPlane`, `lightragDocumentStatus`, `bulkTimeoutMs`, size/time constants, and the `LightragBulkPlane` interface; `packages/mcp-server/src/planes/lightrag-graph.ts` exports `graphKeywords`, `graphFileSource`, `graphSourceDataset`, `parseGraphContext`, `graphContext`, and `relatedLines`. Within the shown files, `iceberg.ts` calls the format and schema exports, and `iceberg-test-support.ts` calls `createRestCatalog`.

## Contracts

`encodeAvro` writes codec `null`; `decodeAvro` accepts only `null`/`deflate`, validates magic and block sync markers, and throws `IcebergFormatError` for truncation, unknown union branches, undefined named types, unsupported codecs, and non-record blocks. Avro record keys use `field-id` when present, otherwise the field name. `encodeParquet` gzip-compresses PLAIN pages for `string`/`long`/`timestamptz` only; `decodeParquet` requires the `PAR1` markers and the exact `CREATED_BY` value, rejects values past 2^53, supplies nulls for missing optional columns, and throws for a missing required column. `ledgerPeriodRows` throws `TypeError` unless periods are exact hour-aligned, non-empty-root, non-negative safe-integer counts, and `NonDevnetAnchorError` for non-devnet anchors; mismatched anchor root/count yields `unanchored` with null transaction fields. `schemaDiffProblem` rejects duplicate ids/names, dropped, renamed, retyped, or nullability-changed released columns, reused ids, and required new columns. `Lakehouse.append`/`rewrite` return `present` for an identical batch digest under `batchProperty(key)`, throw a `batch` `IcebergError` for different content under a used key, and return `planned` without writes when `commit` is false; catalog 409 becomes `conflict`, bucket failures become `storage`, and objects outside the configured bucket or manifests with delete files become `unsupported`. Maintenance expires snapshots only after `SNAPSHOT_MAX_AGE_MS`, keeps `KEEP_SNAPSHOTS`, excludes current and pinned snapshots, and compacts only at least `COMPACT_MIN_FILES` files fitting `COMPACT_TARGET_BYTES`. Bulk ingest rejects unacceptable names, empty text, oversized documents, and in-batch duplicate names before submission, splits at `BULK_MAX_DOCUMENTS_PER_REQUEST`/`BULK_MAX_BYTES_PER_REQUEST`, and resolves outcomes per document; graph reads cap entities, relations, sources, and `relatedLines` output.

## Connections

The Iceberg files depend on `node:zlib`, `node:crypto`, `S3Like` from `packages/mcp-server/src/blob-store-s3.ts`, `canonicalJson`, `plane-kit.ts`, `AnchorRow` from `packages/mcp-server/src/greptime.ts`, and `assertDevnetRpcUrl`/`ChainVerdict` from `@​substrate/ledger`. The LightRAG files depend on `LightragConfig`, `lightrag.ts` helpers, `redact.ts`, and `@​substrate/corpus` name rules. `fakeCatalog` exercises the real REST client against an in-memory handler.

## Review notes

Check Avro field-id keying and Parquet footer field ids when schemas change, the 64-bit snapshot-id text handling in `parseWide`/`stringifyWide`, manifest tallies after `append`/`rewrite`/compaction, and that batch digests survive expiry. Check hour-flooring joins and the `pending`/`chain-unreachable` transaction-cluster pairing in `ledgerPeriodRows`. For bulk changes, verify 409 single-retry, 413 halving, absent-document grace, duplicate-content handling when the original failed, and truncated listing semantics; for graph changes, verify keyword fallback and dataset source filtering.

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
- `packages/mcp-server/src/claude-mem-governance.ts`
- `packages/mcp-server/src/clickhouse-migrations.ts`
- `packages/mcp-server/src/cognition-settings.ts`
- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/consistency-run.ts`
- `packages/mcp-server/src/corpus/census.ts`
- `packages/mcp-server/src/corpus/extraction-audit.ts`
- `packages/mcp-server/src/corpus/index-plane.ts`
- `packages/mcp-server/src/corpus/ingest.ts`
- `packages/mcp-server/src/corpus/recall-suites.ts`

## Files

- `packages/mcp-server/src/planes/iceberg-format.ts`
- `packages/mcp-server/src/planes/iceberg-ledger-periods.ts`
- `packages/mcp-server/src/planes/iceberg-schema.ts`
- `packages/mcp-server/src/planes/iceberg-test-support.ts`
- `packages/mcp-server/src/planes/iceberg.ts`
- `packages/mcp-server/src/planes/lightrag-bulk.ts`
- `packages/mcp-server/src/planes/lightrag-graph.ts`
