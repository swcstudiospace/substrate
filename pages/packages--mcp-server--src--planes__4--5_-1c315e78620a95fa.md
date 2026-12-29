<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (4/5)","sourcesHash":"f0f024558b0c0d4f44729c6f911dc54db80e049aed2b1dc6f9e6fcafde452e62","sourceSha":"d8fb36e46a6dd14ab516d355bad51b6ebfc2364a","sources":["packages/mcp-server/src/planes/lightrag.ts","packages/mcp-server/src/planes/nats-stream.ts","packages/mcp-server/src/planes/nats.ts","packages/mcp-server/src/planes/plane-kit.ts","packages/mcp-server/src/planes/plane-settings.ts","packages/mcp-server/src/planes/qdrant.ts","packages/mcp-server/src/planes/redpanda.ts"]} -->
# packages/mcp-server/src/planes (4/5)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides the optional data-plane clients for LightRAG retrieval, NATS JetStream, Qdrant, and Redpanda, plus their shared deadline, breaker, and configuration machinery.

## Interface

- `packages/mcp-server/src/planes/lightrag.ts` exports `retrieveChunks`, `queryWithGraph`, `retrieveForSearch`, and `queryForTool` for queries; `uploadDocument`, `storePlanningPage`, `scanDocuments`, `parseDocuments`, `pollParseStatus`, `resolveDocumentIds`, `deleteDocuments`, `findDocumentIdByName`, and `probeLightrag` for ingest and lifecycle; plus `resolveQueryMode`, `isLightragQueryMode`, `isGraphMode`, `isClearAllRequest`, `lightragOp`, `documentName`, `lightragCall`, and mode, timeout, cap, and outcome types. Internally, retrieval funnels through `queryWithGraph`, and uploads through the private `call`.
- `packages/mcp-server/src/planes/plane-kit.ts` exports `PlaneCore`, `PlaneBreaker`, `PlaneInFlight`, `bounded`, `parsePlaneMode`, `parsePlaneUrl`, `FakeGate`, and the `DataPlane`, `PlaneCallResult`, `PlaneSnapshot`, and observer/auditor types. `QdrantPlane` and `RedpandaPlane` extend `PlaneCore` and call its `run` method per operation.
- `packages/mcp-server/src/planes/qdrant.ts` exports `QdrantPlane`, `createQdrantPort`, `createFakeQdrantPort`, and `startQdrantPlane`, with collection, point, search, and port types.
- `packages/mcp-server/src/planes/redpanda.ts` exports `RedpandaPlane`, `createRedpandaPort`, `createFakeRedpandaPort`, `startRedpandaPlane`, and `assertFabricTopic`; `RedpandaPlane.consumeBatch` calls its own `poll` and `commit`.
- `packages/mcp-server/src/planes/nats.ts` exports `NatsPlane`, `connectNatsPort`, `startNatsPlane`, `natsPublisher`, `FabricRelay`, `parseNatsMode`, `assertFabricSubject`, and `natsConnectOptions`. `packages/mcp-server/src/planes/nats-stream.ts` exports `ensureFabricStreamTemplate`, `jetStreamStreamAdmin`, and `streamDrift`, called by `connectNatsPort` for the `FABRIC` stream.
- `packages/mcp-server/src/planes/plane-settings.ts` exports `loadExtraPlaneSettings` and `anyExtraPlane`.

## Contracts

- `call` in `packages/mcp-server/src/planes/lightrag.ts` returns `{ ok: false, reason }` on transport, HTTP, non-JSON, and business-status failures; `isClearAllRequest` refuses `DELETE /documents` after normalizing case, encoding, query, and dot segments before network I/O. Query text is capped at 2000 code points with a truncation suffix, `top_k` is clamped to 1–10, snippets are capped at 1200, and failure details are redacted then capped at 200.
- `bounded` in `packages/mcp-server/src/planes/plane-kit.ts` resolves `timeout` or `error` rather than rejecting, aborts its signal on deadline, and drops late results. `PlaneCore.attempt` checks mode, then in-flight cap, then breaker before invoking the port; `PlaneInFlight.hold` holds its slot until work settles.
- Argument validation throws before mode checks: `QdrantPlane` enforces batch 1–256 and search limit 1–200, `RedpandaPlane` enforces topic pattern and poll 1–1000, and `NatsPlane` enforces literal `fabric.` subjects, non-empty dedupe keys, and batch 1–1000. In `off` mode, plane calls return `skipped` without touching the port.
- `pollParseStatus` and `resolveDocumentIds` in `packages/mcp-server/src/planes/lightrag.ts` stop on recovery, unknown shape, deadline, or poll exhaustion rather than looping. `deleteDocuments` deduplicates and trims ids and returns `retryable: true` only for status `busy`. `findDocumentIdByName` returns `plane-unavailable` on any unreadable page.
- `ensureFabricStreamTemplate` in `packages/mcp-server/src/planes/nats-stream.ts` creates an absent stream, updates mutable drift, and returns `drift` without updating when `storage`, `retention`, or `num_replicas` differ.

## Connections

- `packages/mcp-server/src/planes/lightrag.ts` depends on `LightragConfig`, `planningPageKey`, `redact`, shared types, and `DocsChunk` from sibling plane code, and uses `node:crypto` for query fingerprints.
- `packages/mcp-server/src/planes/nats.ts` depends on `@​nats-io/transport-node`, `@​nats-io/jetstream`, `plane-kit.ts`, `nats-stream.ts`, `redact`, and fabric outbox types. `packages/mcp-server/src/planes/qdrant.ts` and `packages/mcp-server/src/planes/redpanda.ts` depend only on `plane-kit.ts` internally and use injected `fetch`.
- `packages/mcp-server/src/planes/plane-settings.ts` depends on `envFlag`, `loadIcebergSettings`, and `plane-kit.ts` parsers; a non-`off` mode requires a URL validated by `parsePlaneUrl`.

## Review notes

- Check that any new LightRAG path goes through `call`, keeps `lightragOp` a fixed label, preserves the `X-API-Key`-only header, and never conflates `track_id` with document ids.
- Check redaction ordering in `packages/mcp-server/src/planes/lightrag.ts`: redact before capping in `failureDetail`, `readPipeline`, and delete/track paths.
- In `packages/mcp-server/src/planes/plane-kit.ts`, verify the in-flight check still precedes `breaker.allow()` so refused calls do not consume the half-open probe.
- In `packages/mcp-server/src/planes/nats-stream.ts`, verify `jetStreamStreamAdmin.update` still merges over the broker's current config and strips only the listed read-only fields.
- In `packages/mcp-server/src/planes/redpanda.ts`, check consumer-instance replacement: poll replaces on undefined/404/5xx status, commit replaces only on 404, and held records survive replacement.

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

- `packages/mcp-server/src/planes/lightrag.ts`
- `packages/mcp-server/src/planes/nats-stream.ts`
- `packages/mcp-server/src/planes/nats.ts`
- `packages/mcp-server/src/planes/plane-kit.ts`
- `packages/mcp-server/src/planes/plane-settings.ts`
- `packages/mcp-server/src/planes/qdrant.ts`
- `packages/mcp-server/src/planes/redpanda.ts`
