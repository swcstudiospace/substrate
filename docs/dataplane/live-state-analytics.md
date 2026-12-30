# Context windows, live state and analytics

Decision: [ADR 0033](../adr/0033-continuum-dataplane-v2.md), points 7, 9 and 10. `mcp/` is `packages/mcp-server/src/`.

## Context windows (Design, pilot in phase 160)

One DragonflyDB stream per (surface, session), trimmed by approximate `MAXLEN` and expired by TTL. Assembly fills a token budget in this order: pinned, steering, recall, recent output. Items are redacted before append.

A window is a working set, not a record. Losing it loses no history; with the flag off nothing is written or read. It is separate from the existing event stream `substrate:v1:stream:events` (`mcp/event-stream.ts`, off by default) and from the cache classes of `mcp/cache.ts`.

## Live state

**In code:**

- `infra/spacetime-live-board`: presence, huddle and huddle message tables; `mcp/planes/spacetime.ts` writes it and never reads it. Flag `SUBSTRATE_SPACETIME`, off (ADR 0030).
- `infra/spacetime-control-plane`: sessions, dispatches, steering commands, connector bindings and an outbox table `cp_seam_request`; references and hashes, no payloads.

**Proposed expansion (phase 163):** presence, huddle, steering and dispatch decided by reducers, with durable facts exported to TimescaleDB through an outbox. Before it, the owner must decide which system is the authority for each dataset moved; until then the current authorities stand (live-session registry in Postgres, ledger huddle chain, Delta bodies). Publishing a module is the owner’s step. Any such change amends ADR 0030 in a new record.

## Telemetry

| Signal | Path | Status |
|---|---|---|
| Metrics and traces | OTLP from `mcp/observe.ts` to GreptimeDB (separate telemetry database, ADR 0024) | Dark: no endpoint or collector recorded |
| Model traces | Langfuse (`mcp/service.ts`, `scripts/langfuse-maintain.ts`) | Deployment unverified |

Telemetry is sampled, droppable and never proof.

## Lakehouse and analytics

```mermaid
flowchart LR
  L[(GreptimeDB ledger)] --> S[databend-sync] --> D[(Databend warehouse)]
  P[(Postgres / Timescale)] --> S
  L -. Proposed .-> I[(Iceberg on R2)]
  I -.-> D
  D --> U[Superset, read-only]
```

- Databend is filled by `scripts/databend-sync.ts` and is live on the VPS; it is derived.
- Iceberg is **Proposed** for v2 use: code and a test twin exist (`infra/iceberg-twin`), no account or bucket.
- Superset reads the warehouse only (`infra/superset`), not deployed.
- A receipt feed into the warehouse is **Design**.

None of these may feed a decision that the authoritative store has not confirmed, apart from the existing `SUBSTRATE_GPC` rule that makes Databend a required record (ADR 0028).
