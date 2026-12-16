# ADR 0022: Qdrant, Redpanda and ClickHouse as derived dataplanes (v1.18 phase 119)

- **Status:** Accepted (decision recorded; every flag defaults off, no deploy, no live broker or store)
- **Date:** 2026-12-16
- **Tickets:** Linear parent SPE-50867 (v1.18), phase issue SPE-50872 (Phase 119, NF1-NF9); predecessors ADR 0016 (derived warehouse), ADR 0017 (Anda read-only), ADR 0021 (NATS JetStream plane)
- **Deciders:** Operator HITL, 2026-12-16: scope = 30 new enhancements (NF1-NF30); new planes = Qdrant, ClickHouse, Redpanda; gate = Muse Review 5/5 plus green CI, merge to `main` by PR; Anda/Hindsight writes only behind default-off flags
- **Affects:** `packages/mcp-server/src/planes/{plane-kit,qdrant,redpanda,clickhouse,plane-settings}.ts`, `extra-planes.ts`, `cdc-relay.ts`, `embedding-sync.ts`, `vector-collections.ts`, `dataplane-router.ts`, `fabric/status.ts` (plane rows), `flag-registry.ts`, `index-store.ts` (one read-only cursor method)
- **Supersedes:** nothing

## Context

v1.17 made NATS JetStream the durable event plane and added an outbox, signed receipts, and learning loops. Three gaps keep the
fabric from getting smarter:

1. Recall has no dense/sparse vector index. LightRAG and Hindsight each embed internally; nothing lets the substrate fuse,
   rerank, cluster, or measure drift over its own memory entries.
2. Committed changes are not replayable. NATS is a queue with bounded retention, so a recall policy can not be re-run against
   history (counterfactual replay) and analytics must read live stores.
3. Recall telemetry has no columnar home. Databend is a derived warehouse for coordination data; high-cardinality per-recall,
   per-source cost and latency series are a different workload.

## Decision

Add three derived, non-authoritative planes, each built the same way as the NATS plane: a port with an in-memory fake, a plane
class that never rejects on a transport fault, a deadline and a breaker on every call, a `SUBSTRATE_<PLANE>=off|shadow|enforce`
mode that defaults to `off`, a URL guard (`https://`, or `http://` to a loopback host only), and a status row that reads
`unknown` until a probe has answered.

| Plane | Role | Not |
|---|---|---|
| Qdrant | Dense vector index over memory entries, one collection per bank, rebuildable from Postgres plus TEI. | A system of record. It holds nothing Postgres does not. |
| Redpanda | Ordered, keyed, replayable CDC log of outbox changes (`fabric-cdc.<table>`), consumed by analytics and replay. | A replacement for NATS or the outbox, or a ledger writer. It receives what the outbox already committed. |
| ClickHouse | Insert-only columnar sink for recall telemetry and attribution; read-only guarded SELECTs. | Authoritative, a Databend replacement, or writable beyond `substrate_*` tables. |

### Shared kit

`planes/plane-kit.ts` holds the mode parser, URL guard, `bounded` (deadline), `PlaneBreaker`, `PlaneSnapshot`, and `PlaneCore`
(off = skipped, breaker, deadline, counters, probe, close). The NATS plane keeps its private copies and is not refactored; the
conformance suite (`planes/conformance.test.ts`, NF9) holds all four planes to one behavior.

### Where each plane touches the estate

- **Qdrant (NF1, NF2, NF8).** `SUBSTRATE_VECTOR_SYNC=on` runs `runEmbeddingSync`: read live memory entries by keyset cursor
  (`IndexStore.memoryEntriesAfterCursor`, read-only), de-duplicate by `content_hash` against the collection, embed through TEI,
  upsert with a point id derived from the hash. The cursor advances only after the upsert; it is in memory, so a restart
  re-scans and the content-hash check, not the cursor, is the guarantee that nothing is embedded twice.
- **Redpanda (NF3, NF4).** `SUBSTRATE_CDC_RELAY=on` composes a second sink behind the NATS publish. Under `shadow` a Redpanda
  failure is logged and the row is still marked published; under `enforce` it throws, the outbox keeps the row, and NATS dedupes
  the retry by message id. Records are keyed by `<graph_id>:<node_id>` so one entity stays ordered. Consumers commit only after
  the handler succeeded and drop a redelivered dedupe key. The relay exists only while the outbox exists (NATS not off).
- **ClickHouse (NF5).** Tables must match `substrate_*`. The query helper accepts one `SELECT`/`WITH` statement and refuses
  every DDL/DML word; it always sends `readonly=1`, a row cap and an execution-time cap. Values go through `{name:Type}`
  parameters. `BatchInserter` buffers per table, flushes on size or age, and on failure keeps a capped buffer and counts drops.
- **Status (NF6).** `qdrant`, `redpanda`, `clickhouse` rows appear in `fabric_status` only when the plane is configured.
  With every plane off the output is byte-identical to v1.17.
- **Router (NF7).** `routeDataClass` returns today's route unless `SUBSTRATE_DATAPLANE_ROUTER=on` and the candidate plane's row
  is `ok`; then the plane is prepended and today's stores stay as fallbacks. `ledger` and `cache` are never routed. The router
  is a pure function; this phase does not make any read path consult it (phase 120 does, behind the same toggle).

## Consequences

- Positive: recall, replay and analytics get purpose-built stores with no change to what is authoritative; each plane is
  independently killable by setting its mode to `off`; the conformance suite makes the fourth, fifth and sixth plane cheap.
- Negative: three more things to run and watch. Mitigated: nothing is deployed by this ADR, and an off plane costs nothing.
- Negative: the Redpanda live adapter speaks the HTTP Proxy, which is slower and less featureful than the Kafka protocol; chosen
  to avoid a native client dependency. A Kafka client is a separate ADR if throughput demands it.
- Negative: live behavior of all three adapters is not exercised in CI (fakes only). Live tests are gated on
  `SUBSTRATE_TEST_QDRANT_URL`, `SUBSTRATE_TEST_REDPANDA_PROXY_URL`, `SUBSTRATE_TEST_CLICKHOUSE_URL` and were not run.

## Rejected alternatives

- **Replace NATS with Redpanda.** Rejected: NATS carries the outbox, leases and prefetch today (ADR 0021); replay is the new
  need, not a new queue.
- **Qdrant as the memory system of record.** Rejected: Postgres holds memory, governance and receipts; a derived index can be
  dropped and rebuilt, a record can not.
- **ClickHouse instead of Databend.** Rejected: Databend is the derived warehouse with sync, parity and restore drills
  (ADR 0016-0020); ClickHouse takes the high-cardinality telemetry workload beside it.
- **A Kafka client dependency.** Rejected for this phase (see Consequences).
- **Auto-dropping a collection on a schema mismatch.** Rejected: a mismatch is reported, an operator migrates.

## Operator gates (nothing in this ADR crosses them)

- Setting any plane mode, `SUBSTRATE_VECTOR_SYNC`, `SUBSTRATE_CDC_RELAY` or `SUBSTRATE_DATAPLANE_ROUTER` in a running estate.
- Provisioning Qdrant, Redpanda or ClickHouse, or opening any of their ports beyond loopback or a private network.
- Dropping or migrating a Qdrant collection, a Redpanda topic, or a ClickHouse table.
- Promoting any of the three into an authoritative read or write path (a new ADR).
- Claiming a live proof, a Muse score, or a deploy that did not run.
