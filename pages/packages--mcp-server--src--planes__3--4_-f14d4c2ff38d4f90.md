<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (3/4)","sourcesHash":"a5cf12546561e5e3f002ac3936305b89a46e78af09f913df78c63f2871a539be","sourceSha":"b128a95d61b4f4f78008cae3ef044cf2c984f6e9","sources":["packages/mcp-server/src/planes/lightrag-bulk.ts","packages/mcp-server/src/planes/lightrag.ts","packages/mcp-server/src/planes/nats-stream.ts","packages/mcp-server/src/planes/nats.ts","packages/mcp-server/src/planes/plane-kit.ts","packages/mcp-server/src/planes/plane-settings.ts"]} -->
# packages/mcp-server/src/planes (3/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part implements outbound data-plane clients for LightRAG document/retrieval operations, NATS JetStream messaging, and shared plane resilience and configuration used by `packages/mcp-server/src/planes`.

## Interface

- `packages/mcp-server/src/planes/lightrag.ts` exports the low-level `lightragCall`, query helpers (`resolveQueryMode`, `isLightragQueryMode`, `isGraphMode`, `retrieveChunks`, `queryWithGraph`, `retrieveForSearch`, `queryForTool`), document helpers (`uploadDocument`, `storePlanningPage`, `scanDocuments`, `parseDocuments`, `pollParseStatus`, `resolveDocumentIds`, `deleteDocuments`, `findDocumentIdByName`, `documentName`, `probeLightrag`), and constants/types including `FetchLike`, query limits, timeouts and outcomes.
- `packages/mcp-server/src/planes/lightrag-bulk.ts` exports `createLightragBulkPlane`, returning `LightragBulkPlane` with `insertBatch`, `deleteDocuments`, `listDocuments` and `lookupDocument`, plus `bulkTimeoutMs`, `isAcceptableFileSource` and `BULK_*` limits. It calls `lightragCall`, `pollParseStatus` and `deleteDocuments` from `packages/mcp-server/src/planes/lightrag.ts`.
- `packages/mcp-server/src/planes/nats.ts` exports `NatsPlane`, `parseNatsMode`, `assertFabricSubject`, `connectNatsPort`, `natsConnectOptions`, `startNatsPlane`, `natsPublisher`, `FabricRelay`, `NATS_*` constants, error classes, `NatsPort`, delivery/result types and `FABRIC_STREAM`/`FABRIC_SUBJECT_PREFIX`.
- `packages/mcp-server/src/planes/nats-stream.ts` exports `FABRIC_STREAM_TEMPLATE`, `streamDrift`, `ensureFabricStreamTemplate` and `jetStreamStreamAdmin`; `packages/mcp-server/src/planes/nats.ts` calls the latter two during connect.
- `packages/mcp-server/src/planes/plane-kit.ts` exports `parsePlaneMode`, `bounded`, `PlaneInFlight`, `PlaneBreaker`, `PlaneCore`, `parsePlaneUrl`, `FakeGate`, mode/failure/snapshot types and breaker/deadline constants; `packages/mcp-server/src/planes/nats.ts` uses `bounded`, `PlaneInFlight` and its default in-flight cap.
- `packages/mcp-server/src/planes/plane-settings.ts` exports `loadExtraPlaneSettings` and `anyExtraPlane`.

## Contracts

- `packages/mcp-server/src/planes/lightrag.ts` centralises requests in `call`: it refuses `DELETE /documents` clear-all spellings via `isClearAllRequest` before fetch, sends only `X-API-Key` when configured, applies `AbortSignal.timeout`, treats 401/403 and non-2xx as `{ok:false}`, checks business `code`/`status`, and redacts/caps failure detail; query code caps question length and top-k, and empty/unusable query responses return reasons.
- Bulk insert trims text, rejects unacceptable names, empty text, oversize documents and duplicate names in-input as `rejected`/`conflict`, splits by `BULK_MAX_DOCUMENTS_PER_REQUEST` and `BULK_MAX_BYTES_PER_REQUEST`, retries whole-batch 409 singly and 413 in halves, then polls each track status until `processed`/`failed`, absence beyond `ABSENT_STATUS_READS` and `ABSENT_GRACE_MS`, caller abort, or `bulkTimeoutMs` budget expiry. Duplicate `content_hash` failures map to the original id unless that original failed in the same batch.
- Bulk list reads id-sorted pages until `has_next` is false, page count `BULK_LIST_MAX_PAGES`, or elapsed `BULK_LIST_MAX_ELAPSED_MS`; page failure returns `{ok:false}`, while bound/unreadable termination returns `truncated:true`. `lookupDocument` binary-searches id pages and returns `unknown` on failed/changed reads rather than `absent`.
- Bulk delete dedupes/trims ids, rejects empty ids, chunks by `BULK_MAX_DELETE_IDS`, retries retryable/busy deletes up to `DELETE_BUSY_RETRIES`, and only reports deletion after `waitIdle` succeeds.
- `packages/mcp-server/src/planes/nats.ts` validates subject/dedupe/batch/deadline arguments by throwing `NatsSubjectError`/`NatsArgumentError` before mode checks; in `off` mode publish/pull/last return skipped/off without touching the port, otherwise broker faults settle to `timeout`/`error`/`breaker-open`/`overloaded`. `PlaneCore.run` in `packages/mcp-server/src/planes/plane-kit.ts` likewise returns skipped/off or failed outcomes and updates breaker/in-flight accounting.
- Stream handling in `packages/mcp-server/src/planes/nats-stream.ts` creates the stream only on not-found info errors, re-reads after add races, updates mutable drift, and returns `drift` without updating when `storage`, `retention` or `num_replicas` differ.

## Connections

- `packages/mcp-server/src/planes/lightrag-bulk.ts` depends on `@​substrate/corpus`, `../config.ts` and `packages/mcp-server/src/planes/lightrag.ts`.
- `packages/mcp-server/src/planes/lightrag.ts` depends on `node:crypto`, `../config.ts`, `../planning-hash-store.ts`, `../redact.ts`, `../types.ts` and `./docs-wire.ts`.
- `packages/mcp-server/src/planes/nats.ts` depends on `@​nats-io/transport-node`, `@​nats-io/jetstream`, `../fabric-outbox.ts`, `../fabric/outbox-shed.ts`, `../redact.ts`, `packages/mcp-server/src/planes/plane-kit.ts` and `packages/mcp-server/src/planes/nats-stream.ts`.
- `packages/mcp-server/src/planes/plane-settings.ts` depends on `../env-flag.ts`, `./iceberg.ts` and `packages/mcp-server/src/planes/plane-kit.ts`.

## Review notes

- Check any change to timeout arithmetic, absent-document thresholds, duplicate-original handling, truncated listing semantics, or re-read logic in lookup paths, since `unknown`/`truncated` must not become absence.
- Check clear-all refusal, auth-header construction, redaction/capping, mode parsing, URL validation, breaker half-open single-probe behaviour, in-flight release, and JetStream update merging before changing shared helpers.
- Check argument-validation order in NATS and plane constructors: several invalid inputs throw before `off`-mode handling.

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
