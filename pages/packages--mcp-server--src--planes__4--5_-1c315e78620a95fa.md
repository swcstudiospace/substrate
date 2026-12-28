<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (4/5)","sourcesHash":"3a9d6652f78179a26555deaea39691e71c3d8d91a92348ef64cb900b911b6786","sourceSha":"9b097148c709f1a02b5623f67d0b5259e12d346a","sources":["packages/mcp-server/src/planes/nats.ts","packages/mcp-server/src/planes/plane-kit.ts","packages/mcp-server/src/planes/plane-settings.ts","packages/mcp-server/src/planes/qdrant.ts","packages/mcp-server/src/planes/redpanda.ts","packages/mcp-server/src/planes/relations-graph.ts","packages/mcp-server/src/planes/relations.ts","packages/mcp-server/src/planes/spacetime-control.ts","packages/mcp-server/src/planes/spacetime-exporter-run.ts","packages/mcp-server/src/planes/spacetime-exporter.ts","packages/mcp-server/src/planes/spacetime.ts","packages/mcp-server/src/planes/superset.ts"]} -->
# packages/mcp-server/src/planes (4/5)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides the optional external data-plane adapters and deterministic relations projections for `packages/mcp-server`, each isolated behind a port, deadline, circuit breaker, and mode flag so a disabled or failing plane does not block the core server.

## Interface

- `packages/mcp-server/src/planes/plane-kit.ts`: exports `parsePlaneMode`, `parsePlaneUrl`, `bounded`, `PlaneInFlight`, `PlaneBreaker`, `PlaneCore`, `PlaneConfigError`, `PlaneArgumentError`, `FakeGate`, and the `DataPlane`, `PlaneSnapshot`, `PlaneCallResult` types. `QdrantPlane`, `RedpandaPlane`, `SupersetPlane`, and `SpacetimeWriter` extend `PlaneCore`; concrete planes call its protected `run`.
- `packages/mcp-server/src/planes/nats.ts`: exports `NatsPlane`, `FabricRelay`, `parseNatsMode`, `assertFabricSubject`, `natsConnectOptions`, `connectNatsPort`, `startNatsPlane`, `natsPublisher`, plus mode, stream, deadline, and relay constants. `natsPublisher` adapts `NatsPlane.publish` to the `Publish` signature; `FabricRelay.tick` calls `FabricOutbox.drainOnce`.
- `packages/mcp-server/src/planes/plane-settings.ts`: exports `loadExtraPlaneSettings` and `anyExtraPlane`, returning Qdrant, Redpanda, and ClickHouse modes and URLs plus `vectorSync`, `cdcRelay`, and `router` booleans.
- `packages/mcp-server/src/planes/qdrant.ts`: exports `QdrantPlane`, `createQdrantPort`, `createFakeQdrantPort`, `startQdrantPlane`, `parseQdrantMode`, and collection, point, and search types.
- `packages/mcp-server/src/planes/redpanda.ts`: exports `RedpandaPlane`, `createRedpandaPort`, `createFakeRedpandaPort`, `startRedpandaPlane`, `assertFabricTopic`, and `consumeBatch` on the plane.
- `packages/mcp-server/src/planes/relations.ts`: exports `extractTsImports`, `extractMdLinks`, `extractPhaseDeps`, `extractRelations`, `relationDocumentId`, `toRetainItems`, `diffRelations`, `edgesFromRelationHits`, `syncRelations`, and `relationBank`.
- `packages/mcp-server/src/planes/relations-graph.ts`: exports `projectRelationsToGraph`, `RELATIONS_GRAPH_PRODUCER`, and `RELATIONS_GRAPH_GOAL`.
- `packages/mcp-server/src/planes/spacetime.ts`: exports `SpacetimeWriter`, `SpacetimePlane`, `loadSpacetimeSettings`, and `spacetimeRequest`. `packages/mcp-server/src/planes/spacetime-control.ts` exports `SpacetimeControlPlane`, `loadSpacetimeControlSettings`, `parseSqlRows`, and `spacetimeSql`, which the seam in `packages/mcp-server/src/planes/spacetime-exporter.ts` also uses.
- `packages/mcp-server/src/planes/spacetime-exporter.ts`: exports `exportRound`, `spacetimeSeam`, `dataplaneFeatures`, and `featureReply`; `packages/mcp-server/src/planes/spacetime-exporter-run.ts` is a top-level executable that builds those ports from environment variables and loops or runs once with `--once`.
- `packages/mcp-server/src/planes/superset.ts`: exports `SupersetPlane`, `createSupersetPort`, and `loadSupersetSettings`.

## Contracts

Argument validation in `NatsPlane`, `QdrantPlane`, and `RedpandaPlane` throws before the mode check, for example non-`fabric.` subjects, empty dedupe keys, batch or limit ranges, empty ids, and non-positive deadlines or timeouts. In mode `off`, `PlaneCore.attempt` and the NATS methods return `skipped` or `false` without invoking the port, and `startQdrantPlane`, `startRedpandaPlane`, and `startNatsPlane` return `null`. Port calls pass through `bounded`, `PlaneInFlight`, and a breaker: `overloaded` and `breaker-open` return without calling the port, transport failures settle to `timeout` or `error`, and the breaker allows exactly one half-open probe after `openMs`. `PlaneInFlight.hold` keeps its slot until the work settles, not until the deadline expires. `NatsPlane.pull` bounds the call at `timeoutMs + NATS_PULL_GRACE_MS` while passing `timeoutMs` as the broker wait. `RedpandaPlane.consumeBatch` commits only the maximum offset per topic and partition after the handler resolves for the whole batch. `SpacetimeWriter.write` returns immediately, queues serially, increments `dropped` past `maxPending`, and `close` stops new writes and bounds draining by one deadline. Snapshots from `PlaneCore.snapshot` and `NatsPlane.snapshot` contain only mode, enums, and counters, with byte fields omitted until measured.

## Connections

`packages/mcp-server/src/planes/nats.ts` depends on `@​nats-io/transport-node`, `@​nats-io/jetstream`, `packages/mcp-server/src/planes/nats-stream.ts`, `packages/mcp-server/src/fabric-outbox.ts`, `packages/mcp-server/src/fabric/outbox-shed.ts`, and `packages/mcp-server/src/redact.ts`. `packages/mcp-server/src/planes/qdrant.ts` and `packages/mcp-server/src/planes/redpanda.ts` depend only on `plane-kit.ts` within this set and use global `fetch` in their live adapters. `packages/mcp-server/src/planes/plane-settings.ts` depends on `packages/mcp-server/src/env-flag.ts` and `packages/mcp-server/src/planes/iceberg.ts`. `packages/mcp-server/src/planes/relations.ts` depends on `packages/mcp-server/src/planes/hindsight.ts`; `packages/mcp-server/src/planes/relations-graph.ts` depends on `packages/mcp-server/src/graph-model/canonical.ts` and `packages/mcp-server/src/graph-model/types.ts`. The Spacetime files depend on `packages/mcp-server/src/redact.ts` and each other; the exporter runner additionally depends on `@​modelcontextprotocol/sdk`.

## Review notes

Check that new plane methods validate before checking mode, route through `run` or `NatsPlane.call`, and preserve the `skipped`, `failed`, and success result shapes. Check any deadline change against `bounded` signal propagation, pull grace, and HTTP abort ceilings in the Qdrant, Redpanda, and Superset adapters. Check breaker and in-flight changes for half-open single-probe behaviour and for slots held past deadline. Check snapshot changes for omitted-versus-zero byte fields and for absence of subjects, payloads, URLs, and error text. In Redpanda, check held and delivered record handling on poll, commit, and consumer-instance replacement. In relations code, check dedupe keys, sorted ordering, and that `projectRelationsToGraph` still emits one `depends_on` edge per distinct pair.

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

- `packages/mcp-server/src/planes/nats.ts`
- `packages/mcp-server/src/planes/plane-kit.ts`
- `packages/mcp-server/src/planes/plane-settings.ts`
- `packages/mcp-server/src/planes/qdrant.ts`
- `packages/mcp-server/src/planes/redpanda.ts`
- `packages/mcp-server/src/planes/relations-graph.ts`
- `packages/mcp-server/src/planes/relations.ts`
- `packages/mcp-server/src/planes/spacetime-control.ts`
- `packages/mcp-server/src/planes/spacetime-exporter-run.ts`
- `packages/mcp-server/src/planes/spacetime-exporter.ts`
- `packages/mcp-server/src/planes/spacetime.ts`
- `packages/mcp-server/src/planes/superset.ts`
