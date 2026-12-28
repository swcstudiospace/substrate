# ADR 0024: consolidated data plane — one bus, one warehouse, one telemetry store, one archive

- **Status:** Accepted (decision recorded; implementation phased, every step flag-gated, nothing deployed by this ADR)
- **Date:** 2026-12-21
- **Tickets:** Linear project P-SPE-39 (Substrate 50); Phase 0 parent SPE-53147
- **Deciders:** Operator HITL, 2026-12-21 (storage provider, dashboard host, Qdrant disposition, GreptimeDB role, live-run timing)
- **Affects:** `packages/mcp-server/src/planes/*`, `flag-registry.ts`, `plane-settings.ts`, `docs/data-planes.md`, NATS FABRIC outbox publisher, Databend warehouse sync, GreptimeDB telemetry database, Iceberg archive writer
- **Supersedes:** the Redpanda and ClickHouse parts of ADR 0022, and the NF1/NF2/NF8 vector-plane disposition in ADR 0022/0023 (Qdrant)
- **Amends:** ADR 0012 — GreptimeDB is not demoted to standby; it stays up as the telemetry store (and remains the ledger)
- **Builds on:** ADR 0021 (NATS JetStream as the one bus), ADR 0016 (Databend warehouse)

## Decision

Consolidate the estate to four roles, one implementation each:

| Role | Choice | Basis |
| --- | --- | --- |
| Event bus | NATS JetStream (stream `FABRIC`) | Already built behind a flag (ADR 0021); one small binary |
| Warehouse | Databend | Already running (`substrate-prod-databend`, ADR 0016) |
| Telemetry | GreptimeDB over OTLP | Already running; native metrics/logs/traces; separate `telemetry` database, retention apart from the ledger |
| Archive | Apache Iceberg on Cloudflare R2 | Fills the "180 days hot, then export" target; cold data leaves the host |

Rules carried over unchanged: the redactor runs before any derived store receives data; every derived plane is fail-open with a deadline; no derived row is proof of anything its source does not prove. Substrate remains the only writer of the authoritative stores (GreptimeDB ledger, Postgres index, memory planes). NATS is delivery, never authority — the Postgres outbox stays the source of truth.

## Retirements (Phase 0, before deploy)

Chosen because each overlaps a role this ADR assigns elsewhere, and none holds data:

- **Redpanda plane + CDC relay** (ADR 0022 NF3/NF4) — retired. Ordered keyed delivery and replay re-home to FABRIC consumers; history past retention reads from Iceberg.
- **ClickHouse plane** (ADR 0022 NF5) — retired. Recall telemetry, attribution, burn forecast and lineage (NF22–NF26) write to Databend marts.
- **Qdrant plane** (ADR 0022 NF1/NF2/NF8) — retired by owner decision 2026-12-21. Hybrid recall (NF10–NF15) moves to pgvector on the index Postgres.
- **Dragonfly pub/sub wake-up hints** — retired after Phase 3, once consumers wake on the stream. **Railway DragonflyDB** — idle beside loopback Redis; decommission recorded, nothing should depend on it.
- **Grafana Infinity dashboards** — regenerated over GreptimeDB SQL/PromQL in Phase 2; `/slo` stays the judge.

Retirement procedure per plane: re-home dependent features behind their existing flags first; delete the plane class, its tests/fixtures, its `fabric/status.ts` row and its `flag-registry.ts`/`plane-settings.ts`/`.env.example` entries; drop it from `planes/conformance.test.ts`; run the phase-close lock; remove runbook/doc references; one changelog line. Exit gate: no flag, status row or document names a plane that is neither running nor scheduled.

## Sequencing (from the 21 Dec 2026 build plan)

Phase 0 capacity + this ADR (disk under 70%, R2 bucket reachable, memory caps) → Phase 1 event contract v2 (typed action/outcome/item, hierarchy keys, schema registry, trace context) → Phase 2 OpenTelemetry across projects (GreptimeDB telemetry sink; trace = graph) → Phase 3 FABRIC durable bus (outbox publisher, durable consumers, bounded replay, live push) → Phase 4 Databend marts + Iceberg archive (fact/dimension tables, `wh_resources` catalogue, one SQL surface over hot+cold) → Phase 5 product dashboard (KanbanOS first, per owner decision) → Phase 6 XState statecharts as contract (ledger fold stays the authority; shadow comparison before enforce). A live end-to-end run is scheduled after Phase 4, before Phase 5 (owner decision).

## Risks recorded

- No live data: the dashboard needs real model turns flowing through Phases 1–4; Autonogrammer has recorded none since Phase 11.
- Breadth: the flag registry already carries hundreds of flags; each phase ends with its flags on enforce or removed, not left in shadow.
- Host limits (disk, swap) return without the Phase 0 prune job and memory caps.
- Two state authorities: XState must stay a reducer over ledger events; the Phase 6 shadow comparison guards this.
- Unverified at decision time: whether Databend v1.2.881 can write Iceberg (it mounts catalogs for reading; otherwise the archive writer uses a separate Iceberg library), and pgvector availability in the index Postgres image.

## Amendment 2026-12-28: Redpanda retirement reversed

The owner reversed the Redpanda retirement above on 2026-12-28. Redpanda is deployed again (`infra/vps/substrate-prod-redpanda.service`, loopback only) and holds derived analytics copies only: recall telemetry on its way to ClickHouse `substrate_recall_events`. It is never the queue (NATS JetStream stays the one bus) or the ledger, and the CDC relay stays off.
