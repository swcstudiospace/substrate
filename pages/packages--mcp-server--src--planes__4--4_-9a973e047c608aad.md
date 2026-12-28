<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (4/4)","sourcesHash":"ec5c77e371426fc4dd4ae8d5c24eb65ea277dc3bdad9f4a47ff40fff85550cdf","sourceSha":"6b96feacb20ffadc8ae5af5745dd79ae32d13246","sources":["packages/mcp-server/src/planes/qdrant.ts","packages/mcp-server/src/planes/redpanda.ts","packages/mcp-server/src/planes/relations-graph.ts","packages/mcp-server/src/planes/relations.ts","packages/mcp-server/src/planes/spacetime.ts","packages/mcp-server/src/planes/superset.ts","packages/mcp-server/src/planes/tei.ts","packages/mcp-server/src/planes/timescale-cloud.ts"]} -->
# packages/mcp-server/src/planes (4/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides optional external data-plane adapters plus deterministic relation extraction and graph projection for the MCP server.

## Interface

- `packages/mcp-server/src/planes/qdrant.ts` exports `QdrantPlane`, `QdrantPort`, `CollectionSpec`, `CollectionInfo`, `VectorPoint`, `SearchRequest`, `SearchHit`, `QDRANT_MAX_SEARCH_LIMIT`, `QDRANT_MAX_UPSERT_BATCH`, `QdrantArgumentError`, `parseQdrantMode`, `createFakeQdrantPort`, `createQdrantPort`, and `startQdrantPlane`. `QdrantPlane` wraps a `QdrantPort` with `getCollection`, `createCollection`, `upsert`, `search`, `findIds`, and `deletePoints` returning `PlaneCallResult`.
- `packages/mcp-server/src/planes/redpanda.ts` exports `RedpandaPlane`, `RedpandaPort`, `ProduceRecord`, `RedpandaRecord`, `OffsetCommit`, `ConsumeOutcome`, `REDPANDA_TOPIC_PREFIX`, `REDPANDA_MAX_POLL`, `REDPANDA_FAKE_PARTITIONS`, `RedpandaArgumentError`, `assertFabricTopic`, `parseRedpandaMode`, `createFakeRedpandaPort`, `createRedpandaPort`, and `startRedpandaPlane`. Its plane methods are `publish`, `poll`, `commit`, `consumeBatch`, and `lastPublish`.
- `packages/mcp-server/src/planes/relations.ts` exports `RelationKind`, `Relation`, `RelationEdge`, `RelationDiff`, `relationBank`, `extractTsImports`, `extractMdLinks`, `extractPhaseDeps`, `extractRelations`, `relationDocumentId`, `toRetainItems`, `diffRelations`, `edgesFromRelationHits`, and `syncRelations`. Within the shown source, `syncRelations` calls `retainMemories` and `deleteDocument`.
- `packages/mcp-server/src/planes/relations-graph.ts` exports `RELATIONS_GRAPH_PRODUCER`, `RELATIONS_GRAPH_GOAL`, `RelationsGraphOptions`, and `projectRelationsToGraph`, which returns a `GraphDocument`.
- `packages/mcp-server/src/planes/spacetime.ts` exports `SPACETIME_MODES`, `SpacetimeMode`, `SPACETIME_URL`, `SPACETIME_DEADLINE_MS`, `SPACETIME_TEXT_MAX`, `SPACETIME_MAX_PENDING`, `SpacetimeSettings`, `loadSpacetimeSettings`, and `SpacetimePlane` with fire-and-forget `publishPresence`, `clearPresence`, `openHuddle`, `post`, `closeHuddle`, plus `drain` and `close`.
- `packages/mcp-server/src/planes/superset.ts` exports `SupersetSettings`, `loadSupersetSettings`, `SUPERSET_DEADLINE_MS`, `SupersetDatabase`, `SupersetChart`, `SupersetDashboard`, `GuestView`, `SupersetPort`, `createSupersetPort`, and `SupersetPlane`, whose shown plane method is `guestView`.
- `packages/mcp-server/src/planes/tei.ts` exports `TEI_REASONS`, `TEI_PLANES`, `TEI_MODEL_SOURCES`, result and snapshot types, `MAX_TEXT_CHARS`, `MAX_TEXTS_PER_CALL`, `MAX_ATTEMPTS`, `BACKOFF_BASE_MS`, `BACKOFF_CAP_MS`, `MODEL_RECHECK_MS`, `teiOp`, `clampText`, `parseTeiInfo`, `parseVectors`, `backoffMs`, and `createTeiClient` returning `embed`, `info`, `health`, `probe`, `snapshot`, and `configured`.
- `packages/mcp-server/src/planes/timescale-cloud.ts` exports `CloudWriteRefused`, `assertIndexRead`, `readOnlySql`, `ReadCopyPort`, `sqlReadCopyPort`, `TimescaleCloudOptions`, and `TimescaleCloudPlane.readIndex`.

## Contracts

- `packages/mcp-server/src/planes/qdrant.ts` and `packages/mcp-server/src/planes/redpanda.ts` validate arguments by throwing their `PlaneArgumentError` subclasses before delegating to `PlaneCore.run`: Qdrant checks collection name, positive integer size, batch size 1..256, non-empty ids/vectors, and search limit 1..200; Redpanda checks `fabric-` topics, non-empty keys, and poll size 1..1000.
- `packages/mcp-server/src/planes/redpanda.ts` `consumeBatch` commits only after the handler resolves for the whole batch; handler failure returns `handler-failed` with `handled: 0`. Its live port re-checks poll bounds, buffers fetched records in `held`, and removes held records only when they were delivered and covered by committed offsets.
- `packages/mcp-server/src/planes/tei.ts` returns closed `TeiReason` values instead of rejecting in the shown paths; empty embed input returns an empty success without sending, oversize input returns `input-refused`, and mismatch checks cover model pin, learned/pinned dimension, vector count, finite narrowed values, and mixed vector lengths.
- `packages/mcp-server/src/planes/timescale-cloud.ts` `assertIndexRead` accepts only one statement beginning with `SELECT` or `WITH` after stripping strings, quoted identifiers, and comments, and refuses listed write/lock/session words, semicolon-separated statements, escape strings, and dollar quotes. `readOnlySql` checks tagged-template and `unsafe` calls, refuses other function-valued client methods at call time, hides listed secret-bearing properties, and throws on mutation.
- `packages/mcp-server/src/planes/spacetime.ts` queues writes serially through `tail`, increments `dropped` instead of queueing beyond `SPACETIME_MAX_PENDING`, applies `redact` and a 4000-character slice via the JSON replacer, and makes `close` idempotent through a single `closing` promise.
- `packages/mcp-server/src/planes/relations-graph.ts` derives nodes and edges through `makeNode`/`makeEdge`, sorts paths and pair keys with `compareText`, emits one `depends_on` edge per distinct ordered pair, and stores all observed kinds only in edge `meta.relation_kinds`.
- `packages/mcp-server/src/planes/superset.ts` and `packages/mcp-server/src/planes/timescale-cloud.ts` throw `PlaneConfigError` or `CloudWriteRefused` for configuration or refused statements rather than returning a `PlaneCallResult` for those checks.

## Connections

- Most planes depend on `packages/mcp-server/src/planes/plane-kit.ts` for `PlaneCore`, argument/config errors, mode and URL parsing, breaker settings, observers, and result types. `packages/mcp-server/src/planes/timescale-cloud.ts` additionally extends `CloudPlane` from `packages/mcp-server/src/planes/cloud.ts`.
- `packages/mcp-server/src/planes/relations.ts` depends on `packages/mcp-server/src/planes/hindsight.ts`; `packages/mcp-server/src/planes/relations-graph.ts` depends on `../graph-model/canonical.ts`, `../graph-model/types.ts`, and the `Relation` types.
- `packages/mcp-server/src/planes/spacetime.ts` depends on `../redact.ts`; `packages/mcp-server/src/planes/tei.ts` depends on `@​substrate/observability` types and `../config.ts`; `packages/mcp-server/src/planes/timescale-cloud.ts` depends on `bun` `SQL`, `../db-endpoints.ts`, and `../index-store.ts`.

## Review notes

- Check argument validation stays before `PlaneCore.run` delegation, and that thrown argument errors are not later converted into swallowed results.
- Check live and fake ports keep the same observable behaviour for missing collections, dimension mismatches, filtering, ordering, and offset or scroll limits.
- Check any change to TEI model refusal sequencing, batch splitting, retry statuses, or timeout sharing, since later results depend on `checkSeq`, `refusedBySeq`, and `refusalCount`.
- Check relation extraction regexes and dedupe keys together with `diffRelations`, because document ids determine what resync retains or deletes.
- Check Superset response-shape helpers and pagination termination, and Timescale read-only checks against new Bun `SQL` properties or call forms.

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
