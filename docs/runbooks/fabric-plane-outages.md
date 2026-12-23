# Runbook — fabric plane outages (phase 137, XFD-90)

| | |
| --- | --- |
| Scope | The data planes that exist on main: the derived v1.18 planes (Qdrant, Redpanda, ClickHouse), NATS, Databend, Hindsight, LightRAG, TEI, Dragonfly (cache), the Greptime ledger and the TimescaleDB index |
| Not covered | Cloud, R2 and catalog planes: no such plane exists on main, so there is no outage to runbook (see the phase 137 summary). When one lands, it gets a row here before it is flagged on |
| Reads | Report-only: every action below is a flag change and a restart in an operator window; nothing here deletes data |

Parent: [`substrate-red.md`](substrate-red.md). Derived planes (see
`docs/runbooks/plane-failover.md`) fail open by design — losing one changes
nothing a caller can see. The ledger and the index are authoritative; losing
one is an incident, not a failover.

## Detection: the exact fabric status rows

Read the fabric status payload (`fabric_status`) before touching a flag:

| Plane | Row to read | Down reads as |
| --- | --- | --- |
| Qdrant / Redpanda / ClickHouse | `planes[]` entry with `resource` `qdrant` / `redpanda` / `clickhouse` (`mode`, `breaker`, `state`) | `state` `degraded` (breaker not closed), `unavailable` (failed probe/call), or `unknown` (never probed) — never `ok` on a guess |
| NATS | `nats` row (`mode`, `breaker`, `state`) | `unknown` while off or unprobed, `degraded` while the breaker is not closed, `unavailable` after a failed probe/call |
| Databend | `resources[]` entry `databend` | `unavailable` / `degraded`; unconfigured when `DATABEND_URL` is unset |
| Hindsight / LightRAG | `resources[]` entries `hindsight` / `lightrag` (and `/healthz` `planes.<name>.ok`) | `ok: false` on `/healthz`; recalls and docs searches answer degraded, retains warn, `/healthz` itself stays 200 |
| TEI (embeddings) | `resources[]` entry `tei` | `unavailable` / `degraded` |
| Dragonfly (cache) | `resources[]` entry `dragonfly` and `/healthz` `cache.mode` | `degraded` mode with `cooldownUntil` set; reads bypass to the source |
| Greptime (ledger) | `resources[]` entry `greptime`; `/healthz` `eventsWritable` | `eventsWritable: false` → HTTP 503; emits fail open, claims fail closed |
| TimescaleDB (index) | `resources[]` entry `timescaledb-index`; `/healthz` `index` | `index: false`; the brief composes from the ledger alone, claims and memory writes refuse |
| Ledger archive | `archive` row (`lastVerifiedPeriod`, `ageS`) | `unknown` until a period has verified — never read a stale archive as fresh |

## Flag-off rollback (per plane)

Set the flag off in the unit env, restart `substrate-mcp` in an approved
window, then re-read the row above: it must read `unconfigured`/`unknown`
with `mode: "off"`, never `ok`.

| Plane | Flag-off |
| --- | --- |
| Qdrant | `SUBSTRATE_QDRANT=off` |
| Redpanda | `SUBSTRATE_REDPANDA=off` |
| ClickHouse | `SUBSTRATE_CLICKHOUSE=off` |
| NATS | `SUBSTRATE_NATS=off` |
| Databend | unset `DATABEND_URL` |
| Hindsight | unset `HINDSIGHT_URL` |
| LightRAG | unset `LIGHTRAG_URL` (and any `SUBSTRATE_LIGHTRAG_URL` override) |
| Dragonfly / TEI / Greptime / TimescaleDB | No flag-off in this runbook: they are boot planes. Follow [`substrate-red.md`](substrate-red.md) — wait, roll the store, or roll the release (`infra/vps/deploy-release.sh rollback`) |

Derived-plane flag-off is safe to leave off: the next sync rebuilds the
mirror. For Databend specifically, see
[`databend-warehouse.md`](databend-warehouse.md); for the retention/archive
discipline behind the ledger, see
[`ledger-retention-live.md`](ledger-retention-live.md).

## Evidence to record

One row per incident: date (UTC), plane, the fabric row read (`resource`,
`state`, `mode`, `breaker`), the flag change made (name only, never a
value), and the row after restart. No credential value, URL or error text
belongs in the record — counts and enums only.
