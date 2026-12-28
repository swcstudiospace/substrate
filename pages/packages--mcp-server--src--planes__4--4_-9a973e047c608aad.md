<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (4/4)","sourcesHash":"6631eabd9c9a610db4f0723f8b2e0af74fcd6c782202eadd4c50b7da569b2a67","sourceSha":"60f1e523059a58a4dfc532912cdf553f097e2bd0","sources":["packages/mcp-server/src/planes/qdrant.ts","packages/mcp-server/src/planes/redpanda.ts","packages/mcp-server/src/planes/relations-graph.ts","packages/mcp-server/src/planes/relations.ts","packages/mcp-server/src/planes/spacetime.ts","packages/mcp-server/src/planes/superset.ts","packages/mcp-server/src/planes/tei.ts","packages/mcp-server/src/planes/timescale-cloud.ts"]} -->
# packages/mcp-server/src/planes (4/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides the MCP server's external data-plane adapters and relation projections, with validation, in-memory fakes, and HTTP or SQL transports.

## Interface

- `packages/mcp-server/src/planes/qdrant.ts` exports `QdrantPlane`, `QdrantPort`, `CollectionSpec`, `VectorPoint`, `SearchRequest`, `SearchHit`, `createFakeQdrantPort`, `createQdrantPort`, `startQdrantPlane`, `parseQdrantMode`, `QDRANT_MAX_SEARCH_LIMIT`, and `QDRANT_MAX_UPSERT_BATCH`. The plane exposes collection lookup and creation, upsert, search, payload-filtered ID lookup, deletion, probe, and close through `PlaneCore.run`.
- `packages/mcp-server/src/planes/redpanda.ts` exports `RedpandaPlane`, `RedpandaPort`, `ProduceRecord`, `RedpandaRecord`, `OffsetCommit`, `ConsumeOutcome`, `assertFabricTopic`, `createFakeRedpandaPort`, `createRedpandaPort`, and `startRedpandaPlane`. Its methods are `publish`, `poll`, `commit`, `consumeBatch`, and `lastPublish`.
- `packages/mcp-server/src/planes/relations.ts` exports `Relation`, `RelationKind`, `RelationEdge`, `relationBank`, `extractTsImports`, `extractMdLinks`, `extractPhaseDeps`, `extractRelations`, `relationDocumentId`, `toRetainItems`, `diffRelations`, `edgesFromRelationHits`, and `syncRelations`.
- `packages/mcp-server/src/planes/relations-graph.ts` exports `RELATIONS_GRAPH_PRODUCER`, `RELATIONS_GRAPH_GOAL`, `RelationsGraphOptions`, and `projectRelationsToGraph`, which builds a `GraphDocument` without performing I/O in that file.
- `packages/mcp-server/src/planes/spacetime.ts` exports `SpacetimePlane`, `loadSpacetimeSettings`, mode and limit constants, and fire-and-forget methods `publishPresence`, `clearPresence`, `openHuddle`, `post`, `closeHuddle`, `drain`, and `close`.
- `packages/mcp-server/src/planes/superset.ts` exports `loadSupersetSettings`, `createSupersetPort`, `SupersetPlane`, and associated settings and result types. The plane itself exposes only `guestView`; the port also defines probe, database, dataset, dashboard, and dataset-row operations.
- `packages/mcp-server/src/planes/tei.ts` exports `createTeiClient`, `TeiClient`, result and reason types, `parseTeiInfo`, `parseVectors`, `clampText`, `backoffMs`, `teiOp`, and size, batch, retry, and recheck constants.
- `packages/mcp-server/src/planes/timescale-cloud.ts` exports `CloudWriteRefused`, `assertIndexRead`, `readOnlySql`, `sqlReadCopyPort`, `ReadCopyPort`, and `TimescaleCloudPlane.readIndex`.

## Contracts

- `QdrantPlane` and `RedpandaPlane` throw their `PlaneArgumentError` subclasses for invalid sizes, names, topics, keys, limits, groups, and timeouts before delegating to their ports. `startQdrantPlane` and `startRedpandaPlane` return `null` when mode is `off`.
- `RedpandaPlane.consumeBatch` commits only after the handler resolves for the whole batch; poll, handler, and commit failures return distinct `ConsumeOutcome` statuses, and non-`ok` poll results are mapped to `skipped` or `poll-failed`.
- Relation extractors deduplicate within their scope. `diffRelations` keys edges by `relationDocumentId`; `syncRelations` retains additions before deleting stale documents and returns the first unsuccessful retain or delete result.
- `projectRelationsToGraph` sorts paths and relation pairs, emits one document node per distinct path, creates ordered `child` edges using the sorted index, and collapses multiple relation kinds between one pair into one `depends_on` edge with sorted `relation_kinds` metadata.
- `SpacetimePlane.write` returns immediately, queues writes serially, increments `dropped` once 100 writes are pending, and suppresses queued-path observer failures. Closing prevents later writes and abandons queued writes after the shutdown drain is bounded.
- `SupersetPlane.guestView` rejects a non-slug dashboard or empty username with `PlaneArgumentError`.
- `createTeiClient` represents failures as closed `TeiReason` values, retries selected statuses and transport errors, verifies the model against its pin, rechecks periodically, and refuses vectors whose dimensions differ from the pinned or learned dimension.
- `assertIndexRead` accepts only one statement beginning with `SELECT` or `WITH` after stripping literals, quoted identifiers, and comments, and rejects refused words, semicolon-separated statements, and unterminated constructs. `readOnlySql` checks template and `unsafe` calls, refuses other function-valued client methods when called, hides listed secret-bearing properties, and rejects mutation.

## Connections

- Most planes depend on `packages/mcp-server/src/planes/plane-kit.ts` for `PlaneCore`, mode and URL parsing, breaker and deadline settings, errors, call results, observers, and `FakeGate`.
- `packages/mcp-server/src/planes/relations.ts` depends on `packages/mcp-server/src/planes/hindsight.ts`; `packages/mcp-server/src/planes/relations-graph.ts` depends on the graph-model canonical and type modules and on `packages/mcp-server/src/planes/relations.ts`.
- `packages/mcp-server/src/planes/spacetime.ts` depends on `packages/mcp-server/src/redact.ts`; `packages/mcp-server/src/planes/superset.ts` depends on `packages/mcp-server/src/env-flag.ts`; `packages/mcp-server/src/planes/tei.ts` uses observability and configuration types.
- `packages/mcp-server/src/planes/timescale-cloud.ts` depends on Bun `SQL`, the index store, database endpoint types, and `packages/mcp-server/src/planes/cloud.ts`.

## Review notes

- Check live and fake ports for equivalent errors and edge cases, especially missing collections, dimension mismatches, consumer-instance replacement, held-record delivery, and commit filtering.
- Check argument validation remains before port calls and that changes to limits update both implementation bounds and exported constants.
- Check relation extraction against duplicate, malformed, and overlapping syntax, and verify graph node and edge identities remain stable for unchanged inputs.
- Check Superset pagination, response-shape validation, concurrency, authentication, CSRF handling, and guest-token arguments.
- Check TEI timeout sharing, concurrent model verification, refusal sequencing, retry classification, and dimension learning.
- Check Timescale changes for tokenizer bypasses, proxy property access, transaction read-only settings, statement timeouts, and restriction of `readIndex` to `recentGraphs`.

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
