<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (3/4)","sourcesHash":"3c17bd9a702f9afde1ad13bf410221e6d596f0a8652d9ccd46bb8a82ab63a0fb","sourceSha":"6b96feacb20ffadc8ae5af5745dd79ae32d13246","sources":["packages/mcp-server/src/planes/lightrag-bulk.ts","packages/mcp-server/src/planes/lightrag.ts","packages/mcp-server/src/planes/nats-stream.ts","packages/mcp-server/src/planes/nats.ts","packages/mcp-server/src/planes/plane-kit.ts","packages/mcp-server/src/planes/plane-settings.ts"]} -->
# packages/mcp-server/src/planes (3/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the MCP server's LightRAG, NATS JetStream, and shared optional-plane clients, returning typed results rather than throwing on transport failures where specified.

## Interface

- `packages/mcp-server/src/planes/lightrag.ts` exports `retrieveChunks`, `queryWithGraph`, `retrieveForSearch`, `queryForTool`, `uploadDocument`, `storePlanningPage`, `scanDocuments`, `parseDocuments`, `pollParseStatus`, `resolveDocumentIds`, `deleteDocuments`, `findDocumentIdByName`, `probeLightrag`, `lightragCall`, `isClearAllRequest`, `isLightragQueryMode`, `resolveQueryMode`, `isGraphMode`, `lightragOp`, `readGraphDetail`, and `documentName`, plus query, upload, tracking, fingerprint, and probe types and limits.
- `packages/mcp-server/src/planes/lightrag-bulk.ts` exports `createLightragBulkPlane`, returning `LightragBulkPlane` with `insertBatch`, `deleteDocuments`, `listDocuments`, `lookupDocument`, and optional `holdsDocument`; also `bulkTimeoutMs`, size/count constants, outcome/listing types, and re-exported `isAcceptableFileSource`.
- `packages/mcp-server/src/planes/nats.ts` exports `NatsPlane`, `FabricRelay`, `parseNatsMode`, `assertFabricSubject`, `natsConnectOptions`, `connectNatsPort`, `startNatsPlane`, `natsPublisher`, `NatsPort`, delivery/result/snapshot types, and error classes. `packages/mcp-server/src/planes/nats-stream.ts` exports `FABRIC_STREAM_TEMPLATE`, `streamDrift`, `ensureFabricStreamTemplate`, and `jetStreamStreamAdmin`.
- `packages/mcp-server/src/planes/plane-kit.ts` exports `parsePlaneMode`, `parsePlaneUrl`, `bounded`, `PlaneInFlight`, `PlaneBreaker`, `PlaneCore`, `DataPlane`, `FakeGate`, modes, failures, and snapshot types. `packages/mcp-server/src/planes/plane-settings.ts` exports `loadExtraPlaneSettings` and `anyExtraPlane`.

## Contracts

- In `packages/mcp-server/src/planes/lightrag.ts`, internal `call` refuses `DELETE /documents` via `isClearAllRequest` before fetch, sends only `X-API-Key` when configured, applies `AbortSignal.timeout`, checks HTTP status and body `code`/`status`, redacts and caps failure detail at 200 characters, and converts transport errors to `{ok:false, reason}`. Query text is capped by code points with `…[truncated]`; empty queries and empty chunk results return reasons. Upload returns `track_id`, not a document id; HTTP 409 maps to `LIGHTRAG_SAME_NAME_CONFLICT`.
- In `packages/mcp-server/src/planes/lightrag-bulk.ts`, `insertBatch` trims text, rejects unacceptable names, empty text, oversize documents, and duplicate in-batch names, splits by 100 documents and 4,000,000 bytes, retries whole-batch 409 singly and 413 by halves, then polls each `track_id`. `processed` ingests, non-duplicate `failed` becomes `pipeline-failed`, and `content_hash` duplicates ingest with the original id and `duplicate-content` unless the original failed or is missing. Absence becomes `unknown-document` only after 3 absent reads spanning 30,000 ms; budget expiry becomes `timeout`. Deletes chunk 50 ids, retry `busy` up to 5 times, and count ids deleted only after pipeline idle. Listings return only `corpus:` names in `documents`, other ids separately, and set `truncated` on bounds or unreadable entries; `lookupDocument` returns `unknown` on failed or shifting reads.
- In `packages/mcp-server/src/planes/nats.ts`, invalid subjects, dedupe keys, batch, and deadlines throw typed errors before mode checks; `off` returns `skipped` without touching the port. Publish, pull, probe, and consumer creation run under `PlaneInFlight`, a 5-failure/30-second breaker, and deadlines. `packages/mcp-server/src/planes/plane-kit.ts` enforces the same pattern in `PlaneCore.run`; `off` increments `skipped`.
- In `packages/mcp-server/src/planes/nats-stream.ts`, missing streams are created, mutable drift is updated, and drift in `storage`, `retention`, or `num_replicas` is returned as `drift` without update.

## Connections

`packages/mcp-server/src/planes/lightrag-bulk.ts` depends on `@​substrate/corpus`, `../config.ts`, and `lightragCall`, `deleteDocuments`, `pollParseStatus` from `packages/mcp-server/src/planes/lightrag.ts`. That file depends on `../planning-hash-store.ts`, `../redact.ts`, `../types.ts`, and `./docs-wire.ts`. `packages/mcp-server/src/planes/nats.ts` depends on `@​nats-io/transport-node`, `@​nats-io/jetstream`, `../fabric-outbox.ts`, `../fabric/outbox-shed.ts`, and `packages/mcp-server/src/planes/plane-kit.ts`; `packages/mcp-server/src/planes/nats-stream.ts` depends only on `@​nats-io/jetstream`. `packages/mcp-server/src/planes/plane-settings.ts` depends on `./iceberg.ts` and `packages/mcp-server/src/planes/plane-kit.ts`, which depends on `@​substrate/observability`.

## Review notes

Check reason-string mappings in `closedReason`, redaction before caps, fresh `signal?.aborted` reads, track-status duplicate parsing, pagination `totalCount` stability, delete idle confirmation, clear-all path decoding, stream update merging and read-only field stripping, URL credential stripping in `natsConnectOptions`, breaker half-open single-probe behavior, and that `off` paths make no port or socket calls.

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
