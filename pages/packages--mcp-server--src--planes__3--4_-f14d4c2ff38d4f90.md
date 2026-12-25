<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (3/4)","sourcesHash":"eccc82a157ea1e7425345232177301057101fb30ad103eb624411dde24bb00a4","sourceSha":"affd89186974e332051bc73284587a1ff6cda136","sources":["packages/mcp-server/src/planes/lightrag-bulk.ts","packages/mcp-server/src/planes/lightrag.ts","packages/mcp-server/src/planes/nats-stream.ts","packages/mcp-server/src/planes/nats.ts","packages/mcp-server/src/planes/plane-kit.ts","packages/mcp-server/src/planes/plane-settings.ts"]} -->
# packages/mcp-server/src/planes (3/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/planes` implements the LightRAG bulk and single-document clients, the NATS JetStream plane and stream template, and the shared mode, deadline, breaker, and settings machinery used by the other data planes.

### Interface

- `packages/mcp-server/src/planes/lightrag-bulk.ts` exports `createLightragBulkPlane(config, deps)`, returning `insertBatch`, `deleteDocuments`, `listDocuments`, and `lookupDocument` from the `LightragBulkPlane` interface; it also exports `BulkTextDocument`, `BulkDocumentOutcome`, `PlaneListedDocument`, `PlaneListing`, `bulkTimeoutMs`, the `BULK_*` limits, and re-exports `isAcceptableFileSource`. The interface declares optional `holdsDocument`, which the shown factory does not implement.
- `packages/mcp-server/src/planes/lightrag.ts` exports the choke point `lightragCall`, retrieval `retrieveChunks`, `queryWithGraph`, `retrieveForSearch`, `queryForTool`, ingest `uploadDocument`, `storePlanningPage`, `scanDocuments`, `parseDocuments`, polling and identity `pollParseStatus`, `resolveDocumentIds`, `findDocumentIdByName`, deletion `deleteDocuments`, `probeLightrag`, and helpers `isLightragQueryMode`, `resolveQueryMode`, `isGraphMode`, `lightragOp`, `isClearAllRequest`, `documentName`, and `readGraphDetail`.
- `packages/mcp-server/src/planes/nats-stream.ts` exports `FABRIC_STREAM_NAME`, `FABRIC_STREAM_TEMPLATE`, `streamDrift`, `ensureFabricStreamTemplate`, `jetStreamStreamAdmin`, and the `StreamAdmin`, `StreamConfigView`, and `EnsureStreamResult` types.
- `packages/mcp-server/src/planes/nats.ts` exports `NatsPlane`, `FabricRelay`, `parseNatsMode`, `assertFabricSubject`, `natsConnectOptions`, `connectNatsPort`, `startNatsPlane`, `natsPublisher`, the `NatsPort` and result types, and `NatsConfigError`, `NatsSubjectError`, `NatsArgumentError`, `NatsConnectError`, and `NatsPublishError`.
- `packages/mcp-server/src/planes/plane-kit.ts` exports `parsePlaneMode`, `parsePlaneUrl`, `bounded`, `PlaneBreaker`, `PlaneCore`, `FakeGate`, and the `DataPlane`, `PlaneSnapshot`, and `PlaneCallResult` types. `packages/mcp-server/src/planes/plane-settings.ts` exports `loadExtraPlaneSettings` and `anyExtraPlane`.

### Contracts

- `lightrag.ts` routes every request through `call`, which refuses a `DELETE` resolving to `/documents` via `isClearAllRequest` before network I/O, sends only `X-API-Key`, applies `AbortSignal.timeout`, checks HTTP status and body `code`/`status`, and returns `{ ok: false, reason }` rather than throwing. `failureDetail` and other message paths redact and cap detail at 200 characters.
- `lightrag-bulk.ts` maps failures onto closed reasons including `plane-unavailable`, `timeout`, `rejected`, `conflict`, `pipeline-failed`, and `unknown-document`. `insertBatch` trims text, rejects unacceptable names, empty text, oversized single documents, and duplicate names in the input, then splits accepted documents by `BULK_MAX_DOCUMENTS_PER_REQUEST` and `BULK_MAX_BYTES_PER_REQUEST`. A 409 on a multi-document request retries singly; a 413 retries in halves. Settlement polls each request's own track status, prefers a `processed` entry, treats a `content_hash` duplicate as ingested with the original id unless that original failed, and fails still-absent documents as `unknown-document` after both `ABSENT_STATUS_READS` and `ABSENT_GRACE_MS`, or `timeout` when `bulkTimeoutMs` expires.
- Bulk deletion deduplicates trimmed ids, rejects empty ids, sends at most `BULK_MAX_DELETE_IDS` per request, retries `busy` up to `DELETE_BUSY_RETRIES`, and counts ids as deleted only after a subsequent idle poll succeeds. `listDocuments` returns only names starting with `CORPUS_NAME_PREFIX`, collects other ids separately, and sets `truncated` on page, time, or unreadable-entry bounds. `lookupDocument` returns `unknown` on failed reads or a changed `total_count`, and requires a bracketing re-read before `absent`.
- `nats.ts` and `plane-kit.ts` throw argument or subject errors before the mode check, but broker calls settle through `bounded` and a breaker that opens after consecutive failures and admits one half-open probe; mode `off` returns `skipped` without touching the port. `nats-stream.ts` creates an absent stream, updates mutable drift, and returns `drift` without updating when `storage`, `retention`, or `num_replicas` differ. `plane-settings.ts` defaults every plane to `off`, requires a validated URL when not off, and accepts `http:` only for loopback hosts via `parsePlaneUrl`.

### Connections

- `lightrag-bulk.ts` depends on `CORPUS_NAME_PREFIX` and `isAcceptableFileSource` from `@​substrate/corpus`, on `LightragConfig` from `../config.ts`, and on `lightragCall`, `deleteDocuments`, `pollParseStatus`, and `FetchLike` from `lightrag.ts`.
- `lightrag.ts` depends on `../config.ts`, `../planning-hash-store.ts`, `../redact.ts`, `../types.ts`, and `./docs-wire.ts`.
- `nats.ts` depends on `@​nats-io/transport-node` and `@​nats-io/jetstream`, on `nats-stream.ts` for the template, on `../fabric-outbox.ts` and `../fabric/outbox-shed.ts`, and on `PlaneCallObserver` from `plane-kit.ts`. `plane-settings.ts` depends on `plane-kit.ts` and invokes `loadIcebergSettings` from `iceberg.ts`.

### Review notes

- Check any change to `bulkTimeoutMs`, split limits, absent-grace logic, or the duplicate settlment in `settleEntry` against both single and multi-document batches, including a duplicate whose original failed in the same batch.
- Check `closedReason` mappings and `isClearAllRequest` decoding whenever new LightRAG routes or status strings are added; a new non-2xx or business status must not fall through to the wrong closed reason.
- Check pagination changes in both `listCorpusDocuments` and `lookupDocumentId`: `has_next`, `total_pages`, and `total_count` handling decide `truncated`, `absent`, and `unknown`, and must not be conflated.
- Check breaker and `bounded` changes for the single-probe half-open rule and for absorbed late rejections; check `jetStreamStreamAdmin.update` that it still merges over the broker's current config and strips only read-only fields.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/anchor-divergence.ts`
- `packages/mcp-server/src/anchor-run.ts`
- `packages/mcp-server/src/anchor-verify-deps.ts`
- `packages/mcp-server/src/anda-docs-producer.ts`
- `packages/mcp-server/src/anda-docs.ts`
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
- `packages/mcp-server/src/corpus/service.ts`
- `packages/mcp-server/src/corpus/testkit.ts`

## Files

- `packages/mcp-server/src/planes/lightrag-bulk.ts`
- `packages/mcp-server/src/planes/lightrag.ts`
- `packages/mcp-server/src/planes/nats-stream.ts`
- `packages/mcp-server/src/planes/nats.ts`
- `packages/mcp-server/src/planes/plane-kit.ts`
- `packages/mcp-server/src/planes/plane-settings.ts`
