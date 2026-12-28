<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (3/4)","sourcesHash":"dda5542d253cfa8345b1d878d3de773fd2998dbbb8615a675eb373a8596cb904","sourceSha":"60f1e523059a58a4dfc532912cdf553f097e2bd0","sources":["packages/mcp-server/src/planes/lightrag-bulk.ts","packages/mcp-server/src/planes/lightrag.ts","packages/mcp-server/src/planes/nats-stream.ts","packages/mcp-server/src/planes/nats.ts","packages/mcp-server/src/planes/plane-kit.ts","packages/mcp-server/src/planes/plane-settings.ts"]} -->
# packages/mcp-server/src/planes (3/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides the MCP server's LightRAG document and retrieval clients, its NATS JetStream event plane, and shared infrastructure for optional data planes.

## Interface

- `packages/mcp-server/src/planes/lightrag.ts` exports `lightragCall`, `retrieveChunks`, `queryWithGraph`, `retrieveForSearch`, `queryForTool`, `uploadDocument`, `storePlanningPage`, `scanDocuments`, `parseDocuments`, `pollParseStatus`, `resolveDocumentIds`, `deleteDocuments`, `findDocumentIdByName`, `probeLightrag`, `documentName`, `resolveQueryMode`, `isGraphMode`, `isClearAllRequest`, plus query-mode, timeout, query-length, and snippet-cap constants.
- `packages/mcp-server/src/planes/lightrag-bulk.ts` exports `createLightragBulkPlane` returning `LightragBulkPlane` (`insertBatch`, `deleteDocuments`, `listDocuments`, `lookupDocument`, optional `holdsDocument`), `bulkTimeoutMs`, bulk size/page/time limits, outcome/listing types, and re-exports `isAcceptableFileSource`.
- `packages/mcp-server/src/planes/nats.ts` exports `NatsPlane`, `FabricRelay`, `connectNatsPort`, `startNatsPlane`, `natsPublisher`, `natsConnectOptions`, `parseNatsMode`, `assertFabricSubject`, port/delivery/result/snapshot types, and mode, stream, deadline, and batch constants. `packages/mcp-server/src/planes/nats-stream.ts` exports `FABRIC_STREAM_TEMPLATE`, `streamDrift`, `ensureFabricStreamTemplate`, and `jetStreamStreamAdmin`.
- `packages/mcp-server/src/planes/plane-kit.ts` exports `parsePlaneMode`, `parsePlaneUrl`, `bounded`, `PlaneInFlight`, `PlaneBreaker`, `PlaneCore`, `DataPlane`, `FakeGate`, and shared result/snapshot types. `packages/mcp-server/src/planes/plane-settings.ts` exports `loadExtraPlaneSettings` and `anyExtraPlane`. Callers outside the supplied files are not shown.

## Contracts

- `lightrag.ts` routes requests through `call`, which refuses `DELETE /documents` clear-all spellings before network I/O, sends `X-API-Key` when configured, checks body `code`/`status` independently of HTTP status, and returns `{ok:false, reason}` for transport, auth, non-2xx, non-JSON, and business failures. Query text is capped by code points in `boundQuestion`; empty queries and empty chunk results return failure reasons. `track_id` is kept distinct from document ids returned by `resolveDocumentIds`.
- `lightrag-bulk.ts` validates names with `isAcceptableFileSource`, trims text, rejects empty/oversized/duplicate-name inputs as `rejected` or `conflict`, splits inserts by `BULK_MAX_DOCUMENTS_PER_REQUEST` and `BULK_MAX_BYTES_PER_REQUEST`, retries whole-batch 409s per document and 413s by halves, and polls each batch's own track status. `processed` ingests, ordinary `failed` becomes `pipeline-failed`, and `content_hash` duplicates ingest with the original id and `reason:"duplicate-content"` unless the original is missing or failed in the same batch. Absence becomes `unknown-document` only after `ABSENT_STATUS_READS` reads spanning `ABSENT_GRACE_MS`; budget expiry becomes `timeout`. Deletes chunk ids by 50, retry `busy` through idle waits, and count ids deleted only after an idle confirmation. Listings return only `corpus:`-named documents in `documents`, put other ids in `otherDocumentIds`, and set `truncated` when page/time bounds or unreadable entries cut the read short. `lookupDocument` returns `unknown` on failed reads or changed counts.
- `nats.ts` and `plane-kit.ts` throw typed argument/config/subject errors before mode checks, but broker calls settle to typed failures: `off` returns `skipped` without touching the port, in-flight saturation returns `overloaded`, an open breaker returns `breaker-open`, and `bounded` resolves hangs as `timeout`. `PlaneBreaker`/`NatsBreaker` allow exactly one half-open probe. `nats-stream.ts` creates an absent `FABRIC` stream, updates mutable drift, returns immutable-field drift without updating, and re-reads after a racing `add`.
- `plane-settings.ts` requires a valid URL only when a Qdrant, Redpanda, or ClickHouse mode is not `off`; `parsePlaneUrl` accepts `https:` with a host or `http:` only for loopback hosts.

## Connections

- `lightrag-bulk.ts` depends on `@​substrate/corpus`, `LightragConfig` from `../config.ts`, and `lightragCall`, `pollParseStatus`, `deleteDocuments`, and `FetchLike` from `lightrag.ts`.
- `lightrag.ts` depends on `../config.ts`, `../planning-hash-store.ts`, `../redact.ts`, `../types.ts`, `./docs-wire.ts`, and `node:crypto`.
- `nats.ts` depends on `@​nats-io/transport-node`, `@​nats-io/jetstream`, `../fabric-outbox.ts`, `../fabric/outbox-shed.ts`, `../redact.ts`, `plane-kit.ts`, and `nats-stream.ts`; `plane-settings.ts` depends on `../env-flag.ts`, `./iceberg.ts`, and `plane-kit.ts`.

## Review notes

- Check any endpoint, body-field, status-string, pagination, track-status, or duplicate-metadata change against all readers in `lightrag.ts` and `lightrag-bulk.ts`, especially `file_path` matching, processed-over-failed preference, and the post-batch failed-original correction.
- Check clear-all bypass spellings, API-key handling, redaction-before-cap ordering, code-point query truncation, and top-k clamping in `lightrag.ts`.
- Check that insert waits never become a global-idle wait, while delete confirmation still requires idle; verify listing bounds still produce `truncated`, never implied absence.
- For NATS changes, verify subject token validation, `Nats-Msg-Id` dedupe, pull grace timing, stream-template immutable fields, the full-config merge in `jetStreamStreamAdmin.update`, and that snapshots expose counts and enums only.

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

- `packages/mcp-server/src/planes/lightrag-bulk.ts`
- `packages/mcp-server/src/planes/lightrag.ts`
- `packages/mcp-server/src/planes/nats-stream.ts`
- `packages/mcp-server/src/planes/nats.ts`
- `packages/mcp-server/src/planes/plane-kit.ts`
- `packages/mcp-server/src/planes/plane-settings.ts`
