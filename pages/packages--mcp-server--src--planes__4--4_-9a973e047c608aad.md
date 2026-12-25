<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (4/4)","sourcesHash":"7f75565b3c19e5da9268e5bee2e99a4ac2bf34cd053e45df442213c432341a92","sourceSha":"affd89186974e332051bc73284587a1ff6cda136","sources":["packages/mcp-server/src/planes/qdrant.ts","packages/mcp-server/src/planes/redpanda.ts","packages/mcp-server/src/planes/relations-graph.ts","packages/mcp-server/src/planes/relations.ts","packages/mcp-server/src/planes/spacetime.ts","packages/mcp-server/src/planes/superset.ts","packages/mcp-server/src/planes/tei.ts","packages/mcp-server/src/planes/timescale-cloud.ts"]} -->
# packages/mcp-server/src/planes (4/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements optional external data planes plus deterministic relation extraction and graph projection for the MCP server.

## Interface

- `packages/mcp-server/src/planes/qdrant.ts`: exports `parseQdrantMode`, `QDRANT_MAX_SEARCH_LIMIT`, `QDRANT_MAX_UPSERT_BATCH`, `QdrantArgumentError`, `CollectionSpec`, `CollectionInfo`, `VectorPoint`, `SearchRequest`, `SearchHit`, `QdrantPort`, `QdrantPlaneOptions`, `QdrantPlane`, `FakeQdrantPort`, `createFakeQdrantPort`, `createQdrantPort`, and `startQdrantPlane`. `QdrantPlane` wraps each `QdrantPort` operation through its inherited `run` method; `startQdrantPlane` constructs the live port and plane unless mode is `off`.
- `packages/mcp-server/src/planes/redpanda.ts`: exports `parseRedpandaMode`, topic and poll constants, `RedpandaArgumentError`, record and offset types, `RedpandaPort`, `assertFabricTopic`, `RedpandaPlane`, `ConsumeOutcome`, `FakeRedpandaPort`, `createFakeRedpandaPort`, `createRedpandaPort`, and `startRedpandaPlane`. `RedpandaPlane.consumeBatch` internally calls its own `poll`, the supplied handler, then `commit`.
- `packages/mcp-server/src/planes/relations.ts`: exports `RelationKind`, `Relation`, `RelationEdge`, `relationBank`, `extractTsImports`, `extractMdLinks`, `extractPhaseDeps`, `extractRelations`, `relationDocumentId`, `toRetainItems`, `RelationDiff`, `diffRelations`, `edgesFromRelationHits`, and `syncRelations`. `syncRelations` calls `diffRelations`, `toRetainItems`, `retainMemories`, and `deleteDocument`.
- `packages/mcp-server/src/planes/relations-graph.ts`: exports `RELATIONS_GRAPH_PRODUCER`, `RELATIONS_GRAPH_GOAL`, `RelationsGraphOptions`, and `projectRelationsToGraph`, which builds nodes and edges via imported canonical graph helpers.
- `packages/mcp-server/src/planes/spacetime.ts`: exports mode, URL, deadline, text, and pending constants, `SpacetimeSettings`, `loadSpacetimeSettings`, `SpacetimeFetch`, and `SpacetimePlane` with `publishPresence`, `clearPresence`, `openHuddle`, `post`, `closeHuddle`, `drain`, and `close`.
- `packages/mcp-server/src/planes/superset.ts`: exports `SupersetSettings`, `loadSupersetSettings`, `SUPERSET_DEADLINE_MS`, database/chart/dashboard/guest types, `SupersetPort`, `createSupersetPort`, `SupersetPlaneOptions`, and `SupersetPlane`. In the shown code, `SupersetPlane` exposes only `guestView`; other `SupersetPort` methods are implemented by the live port but not wrapped by the plane.
- `packages/mcp-server/src/planes/tei.ts`: exports reason/plane/model-source constants and types, `TeiEmbedResult`, `TeiInfo`, result types, `TeiSnapshot`, `TeiEmbedOptions`, `TeiClient`, `TeiDeps`, limits, `teiOp`, `clampText`, `parseTeiInfo`, `parseVectors`, `backoffMs`, and `createTeiClient`.
- `packages/mcp-server/src/planes/timescale-cloud.ts`: exports `CloudWriteRefused`, `assertIndexRead`, `readOnlySql`, `ReadCopyPort`, `sqlReadCopyPort`, `TimescaleCloudOptions`, and `TimescaleCloudPlane.readIndex`.

## Contracts

- `packages/mcp-server/src/planes/qdrant.ts`: argument errors are thrown before `run` for invalid collection size/name, upsert batches outside 1..256, empty point ids or vectors, empty search vectors, search limits outside 1..200, scroll limits outside 1..1000, and empty delete lists. The fake throws on missing collections and vector-dimension mismatches; the live adapter returns `null` for a 404 collection lookup and throws on other non-2xx responses. All live requests use a 30,000 ms abort signal.
- `packages/mcp-server/src/planes/redpanda.ts`: topics must match the `fabric-` pattern; publish requires non-empty key and dedupe key; poll requires a non-empty group, valid topics, an integer size 1..1000, and positive timeout. `consumeBatch` commits only after the handler resolves, commits the highest offset per topic/partition, and returns distinct outcome statuses for skipped, poll-failed, empty, handler-failed, committed, and commit-failed cases. The fake refuses commits for offsets not previously polled.
- `packages/mcp-server/src/planes/relations.ts`: extractors dedupe within their scope; markdown extraction skips `http(s)` and `mailto:` targets; phase extraction skips empty and `Nothing` entries. `extractRelations` dedupes by kind, from, and to. `diffRelations` keys edges by `relationDocumentId`. `syncRelations` skips retain when nothing was added, returns immediately on a failed retain or delete, and otherwise returns added/removed counts.
- `packages/mcp-server/src/planes/relations-graph.ts`: output contains one root, one `document_ref` per distinct sorted path, paired `contains` and ordered `child` edges from root to each member, and one `depends_on` edge per distinct ordered pair with sorted relation kinds in edge `meta`. The shown function does not itself reject cyclic relations.
- `packages/mcp-server/src/planes/spacetime.ts`: writes are fire-and-forget, serialized on an internal promise chain, dropped with `dropped` incremented once pending reaches 100, and abandoned after close times out draining. Every string argument passes through `redact` and a 4,000-character slice in the JSON replacer.
- `packages/mcp-server/src/planes/superset.ts`: settings are `null` unless the flag is `on`; missing user or password throws `PlaneConfigError`; webhook secrets must match the shown pattern when present. `guestView` rejects non-slug dashboards and empty usernames before `run`. Port response helpers throw on unexpected shapes; database `writable` is true when any listed capability flag is not exactly `false`.
- `packages/mcp-server/src/planes/tei.ts`: calls return closed `{ ok:false, reason }` results rather than embedding failures as vectors. Empty embed input returns empty success; more than 4,096 texts returns `input-refused`; text is clamped without splitting a trailing high surrogate. `parseVectors` rejects wrong counts, non-arrays, empty vectors, non-numbers, and values non-finite after `Float32` narrowing; mixed widths yield `dim-mismatch`. Sends retry 429/5xx and transport errors up to four attempts when retry is enabled, return `input-refused` for 413/422, and do not retry timeouts. Model refusal persists until a later-started check naming the expected model succeeds.
- `packages/mcp-server/src/planes/timescale-cloud.ts`: `assertIndexRead` accepts only a single statement beginning with `SELECT` or `WITH`, rejects semicolon-separated statements and listed write/lock/session words after stripping literals, quoted identifiers, and comments, and rejects escape strings, dollar quotes, and unterminated constructs. `readOnlySql` checks tagged-template and `unsafe` calls, allows only `values` and `array` function helpers through, throws at call time for other function properties, hides listed secret-bearing properties, and throws on mutation. `TimescaleCloudPlane.readIndex` exposes only `recentGraphs` and rethrows any `CloudWriteRefused` raised inside the work callback.

## Connections

`packages/mcp-server/src/planes/qdrant.ts`, `packages/mcp-server/src/planes/redpanda.ts`, `packages/mcp-server/src/planes/spacetime.ts`, `packages/mcp-server/src/planes/superset.ts`, and `packages/mcp-server/src/planes/timescale-cloud.ts` depend on `./plane-kit.ts`; timescale also depends on `./cloud.ts`, `../index-store.ts`, `../db-endpoints.ts`, and `bun` `SQL`. `packages/mcp-server/src/planes/relations.ts` depends on `./hindsight.ts`; `packages/mcp-server/src/planes/relations-graph.ts` depends on `../graph-model/canonical.ts`, `../graph-model/types.ts`, and `./relations.ts`. `packages/mcp-server/src/planes/spacetime.ts` also imports `../redact.ts`; `packages/mcp-server/src/planes/tei.ts` imports `PlaneFetch` from `@​substrate/observability` and `TeiConfig` from `../config.ts`.

## Review notes

Check that new arguments are validated before any port call and that plane, fake, and live limits stay aligned. For Redpanda changes, verify held/delivered bookkeeping, instance replacement, and that commit still follows successful handling only. For relation changes, verify id stability, dedupe keys, and ordering. For TEI changes, probe model-refusal races, batch limits, retry classification, and dimension checks. For timescale changes, test quoted identifiers, nested comments, new `SQL` client methods, and any path bypassing `readOnlySql`. For Spacetime and Superset changes, verify caps, dropped-write accounting, slug checks, and that tokens or passwords are not placed in returned values or error messages by the shown code paths.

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

- `packages/mcp-server/src/planes/qdrant.ts`
- `packages/mcp-server/src/planes/redpanda.ts`
- `packages/mcp-server/src/planes/relations-graph.ts`
- `packages/mcp-server/src/planes/relations.ts`
- `packages/mcp-server/src/planes/spacetime.ts`
- `packages/mcp-server/src/planes/superset.ts`
- `packages/mcp-server/src/planes/tei.ts`
- `packages/mcp-server/src/planes/timescale-cloud.ts`
