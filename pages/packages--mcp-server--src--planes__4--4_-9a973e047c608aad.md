<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (4/4)","sourcesHash":"ba4c82d08944c0f30e089bbdbf9e13f8c958084204e3474fe4a32ec8be04c612","sourceSha":"b128a95d61b4f4f78008cae3ef044cf2c984f6e9","sources":["packages/mcp-server/src/planes/qdrant.ts","packages/mcp-server/src/planes/redpanda.ts","packages/mcp-server/src/planes/relations-graph.ts","packages/mcp-server/src/planes/relations.ts","packages/mcp-server/src/planes/spacetime.ts","packages/mcp-server/src/planes/superset.ts","packages/mcp-server/src/planes/tei.ts","packages/mcp-server/src/planes/timescale-cloud.ts"]} -->
# packages/mcp-server/src/planes (4/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module contains the MCP server's external data-plane adapters, in-memory fakes, and deterministic relation extraction and graph projection.

## Interface

- `packages/mcp-server/src/planes/qdrant.ts` exports `QdrantPlane`, `QdrantPort`, `CollectionSpec`, `CollectionInfo`, `VectorPoint`, `SearchRequest`, `SearchHit`, `QdrantArgumentError`, `QDRANT_MAX_SEARCH_LIMIT`, `QDRANT_MAX_UPSERT_BATCH`, `parseQdrantMode`, `createFakeQdrantPort`, `createQdrantPort`, and `startQdrantPlane`. Plane methods wrap every port method and return `PlaneCallResult`.
- `packages/mcp-server/src/planes/redpanda.ts` exports `RedpandaPlane`, `RedpandaPort`, `ProduceRecord`, `RedpandaRecord`, `OffsetCommit`, `ConsumeOutcome`, `RedpandaArgumentError`, `REDPANDA_TOPIC_PREFIX`, `REDPANDA_MAX_POLL`, `REDPANDA_FAKE_PARTITIONS`, `assertFabricTopic`, `parseRedpandaMode`, `createFakeRedpandaPort`, `createRedpandaPort`, and `startRedpandaPlane`. `RedpandaPlane` provides `publish`, `poll`, `commit`, `consumeBatch`, and `lastPublish`.
- `packages/mcp-server/src/planes/relations.ts` exports `RelationKind`, `Relation`, `RelationEdge`, `RelationDiff`, `relationBank`, `extractTsImports`, `extractMdLinks`, `extractPhaseDeps`, `extractRelations`, `relationDocumentId`, `toRetainItems`, `diffRelations`, `edgesFromRelationHits`, and `syncRelations`.
- `packages/mcp-server/src/planes/relations-graph.ts` exports `RELATIONS_GRAPH_PRODUCER`, `RELATIONS_GRAPH_GOAL`, `RelationsGraphOptions`, and `projectRelationsToGraph`.
- `packages/mcp-server/src/planes/spacetime.ts` exports `SPACETIME_MODES`, `SpacetimeMode`, `SPACETIME_URL`, `SPACETIME_DEADLINE_MS`, `SPACETIME_TEXT_MAX`, `SPACETIME_MAX_PENDING`, `SpacetimeSettings`, `SpacetimeFetch`, `loadSpacetimeSettings`, and `SpacetimePlane`. Its public writes are `publishPresence`, `clearPresence`, `openHuddle`, `post`, `closeHuddle`, `drain`, and `close`.
- `packages/mcp-server/src/planes/superset.ts` exports `SupersetSettings`, `SupersetDatabase`, `SupersetChart`, `SupersetDashboard`, `GuestView`, `SupersetPort`, `SUPERSET_DEADLINE_MS`, `loadSupersetSettings`, `createSupersetPort`, `SupersetPlaneOptions`, and `SupersetPlane`. The plane itself exposes `guestView`; other operations exist only on `SupersetPort`.
- `packages/mcp-server/src/planes/tei.ts` exports the closed `TEI_REASONS`, `TEI_PLANES`, and `TEI_MODEL_SOURCES` lists, result and snapshot types, limits and backoff constants, `teiOp`, `clampText`, `parseTeiInfo`, `parseVectors`, `backoffMs`, and `createTeiClient`. The client exposes `configured`, `embed`, `info`, `health`, `probe`, and `snapshot`.
- `packages/mcp-server/src/planes/timescale-cloud.ts` exports `CloudWriteRefused`, `assertIndexRead`, `readOnlySql`, `ReadCopyPort`, `sqlReadCopyPort`, `TimescaleCloudOptions`, and `TimescaleCloudPlane`, whose public read operation is `readIndex`.

## Contracts

- `packages/mcp-server/src/planes/qdrant.ts`: `createCollection`, `upsert`, `search`, `findIds`, and `deletePoints` throw `QdrantArgumentError` for invalid sizes, names, empty IDs or vectors, empty batches or deletes, and out-of-range limits before delegating to the port.
- `packages/mcp-server/src/planes/redpanda.ts`: topics must match the `fabric-` pattern; keys, dedupe keys, and consumer groups must be non-empty; poll size must be 1..`REDPANDA_MAX_POLL` and timeout positive. `consumeBatch` commits only the maximum offset per topic-partition after the handler resolves; handler failure commits nothing.
- `packages/mcp-server/src/planes/relations.ts`: extractors deduplicate by target or by `(kind, from, to)`; markdown extraction skips `http(s)` and `mailto` targets; phase extraction skips `Nothing`. `diffRelations` keys edges by `relationDocumentId`; `syncRelations` skips retain when nothing was added and returns the first failed retain or delete result.
- `packages/mcp-server/src/planes/relations-graph.ts`: output ordering follows UTF-16 `compareText` sorting; document nodes are deduplicated by path; `depends_on` edges are deduplicated by ordered `(from, to)` pair using a JSON pair key; `relation_kinds` is stored only in edge `meta`.
- `packages/mcp-server/src/planes/spacetime.ts`: writes return immediately, execute serially through `tail`, scrub every string argument with `redact` and a `SPACETIME_TEXT_MAX` slice, and drop new writes once `SPACETIME_MAX_PENDING` are waiting, incrementing `dropped`. `close` is idempotent via `closing`, waits bounded time for `drain`, then sets `abandoned`.
- `packages/mcp-server/src/planes/superset.ts`: `loadSupersetSettings` returns null unless the flag is on, then throws `PlaneConfigError` for missing user or password and for a malformed webhook secret. `guestView` throws `PlaneArgumentError` for a non-slug dashboard or empty username.
- `packages/mcp-server/src/planes/tei.ts`: `embed` returns an empty success for empty input, refuses more than `MAX_TEXTS_PER_CALL` texts, truncates texts with `clampText`, and returns closed `TeiReason` values for timeout, unavailable, bad response, model or dimension mismatch, input refusal, breaker, and configuration failures. Model refusals persist until a later check that started after the refusing check names the expected model.
- `packages/mcp-server/src/planes/timescale-cloud.ts`: `assertIndexRead` accepts only one statement beginning with `SELECT` or `WITH` after stripping strings, quoted identifiers, and comments, and refuses escape strings, dollar quotes, unterminated constructs, semicolon-separated statements, and listed writing, locking, session, or function words by throwing `CloudWriteRefused`. `readOnlySql` checks tagged-template and `unsafe` calls, refuses other function-valued client methods at call time, hides listed secret-bearing properties, and throws on mutation.

## Connections

- `packages/mcp-server/src/planes/qdrant.ts`, `packages/mcp-server/src/planes/redpanda.ts`, `packages/mcp-server/src/planes/spacetime.ts`, `packages/mcp-server/src/planes/superset.ts`, and `packages/mcp-server/src/planes/timescale-cloud.ts` depend on `./plane-kit.ts` for `PlaneCore`, argument or config errors, mode and URL parsing, breaker and deadline handling, and call observation; the first two also use `FakeGate` for fakes.
- `packages/mcp-server/src/planes/relations.ts` depends on `./hindsight.ts` for `bankForSurface`, `RELATION_BANK_SURFACE`, `retainMemories`, `deleteDocument`, and Hindsight types.
- `packages/mcp-server/src/planes/relations-graph.ts` depends on `../graph-model/canonical.ts` and `../graph-model/types.ts`, and on `Relation` types from `./relations.ts`.
- `packages/mcp-server/src/planes/spacetime.ts` depends on `../redact.ts`.
- `packages/mcp-server/src/planes/superset.ts` depends on `../env-flag.ts`.
- `packages/mcp-server/src/planes/tei.ts` depends on `PlaneFetch` from `@​substrate/observability` and `TeiConfig` from `../config.ts`.
- `packages/mcp-server/src/planes/timescale-cloud.ts` depends on `bun` `SQL`, `../db-endpoints.ts`, `../index-store.ts`, and `./cloud.ts`.

## Review notes

- Check plane argument validation against both live and fake ports; fakes diverge where noted in code, including Qdrant dimension checks, Redpanda partition hashing and unpolled-commit refusal, and scroll behaviour for missing collections.
- Check Redpanda consumer-instance replacement, `held` and `delivered` retention, and offset `+1` conversion together; poll, commit, and close share that state.
- Check TEI model-check sequencing, refusal counts, timeout-keyed in-flight checks, batch limits, and vector parsing after `Float32` narrowing.
- Check Timescale lexer changes against nested block comments, doubled quotes, quoted identifiers, and multi-statement input.
- Check Superset pagination termination, duplicate-page detection, the `MAX_PAGES` failure, and per-call sign-in and CSRF handling.
- Check Spacetime queue accounting so `pending`, `dropped`, `abandoned`, and repeated `close` remain consistent under failing writes and observers.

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

- `packages/mcp-server/src/planes/qdrant.ts`
- `packages/mcp-server/src/planes/redpanda.ts`
- `packages/mcp-server/src/planes/relations-graph.ts`
- `packages/mcp-server/src/planes/relations.ts`
- `packages/mcp-server/src/planes/spacetime.ts`
- `packages/mcp-server/src/planes/superset.ts`
- `packages/mcp-server/src/planes/tei.ts`
- `packages/mcp-server/src/planes/timescale-cloud.ts`
