# Runbook — fabric plane outages (phase 137, XFD-90)

| | |
| --- | --- |
| Scope | The data planes that exist on main: the derived v1.18 planes (Qdrant, Redpanda, ClickHouse), NATS, Databend, Hindsight, LightRAG, TEI, Dragonfly (cache), the Greptime ledger and the TimescaleDB index, plus the v1.19 [cloud copies](#cloud-copies), [R2](#r2-archive-bucket) and the [Iceberg catalog](#iceberg-catalog) |
| Reads | Report-only: every action below is a setting change (and, for the server, a restart in an operator window); nothing here deletes data |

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

## Cloud copies

A hosted store only sits in front of a local one, and only for reads (ADR 0027):
with the copy down, the local store answers. Setup is in
[`cloud-accounts.md`](cloud-accounts.md).

`fabric_status` carries a `cloud` list with one row per configured hosted store
(`resource`, `state`, `mode`, `reason`, `endpointClass`). `state` is `ok`,
`unknown` (`reason` `not-probed`) or `degraded` (`breaker-open`, `timeout` or
`error`); it never reads `unavailable`.

| Hosted copy | Row to read | Rollback |
| --- | --- | --- |
| Index read copy | `cloud[]` entry `timescaledb-cloud` | unset `SUBSTRATE_INDEX_CLOUD_URL` |
| Warehouse twin | `cloud[]` entry `databend-cloud` | set `SUBSTRATE_DATABEND=off`, then unset `DATABEND_CLOUD_URL` (unsetting the URL alone refuses boot) |
| Cache | `cloud[]` entry `dragonfly-cloud` | set `DRAGONFLY_URL` back to the local endpoint (unsetting it turns the cache off altogether) |

Restart `substrate-mcp`, then re-read the list: the rolled-back store has no row
(with none left there is no `cloud` list).

## R2 (archive bucket)

With `SUBSTRATE_R2_BUDGET_ALERT=on`, `fabric_status` has an `r2` row; otherwise
it has none. The row counts this process's calls against the free allowance:
`degraded` means 80 percent of it is used, and `ok` does **not** mean R2 answers.

An outage shows where the bucket is used: a failed call reads `R2 refused or did
not answer`, with `SUBSTRATE_LEDGER_ARCHIVE_GATE=on` a TTL is refused, and the
`archive` row's `ageS` keeps growing.

Rollback: unset `SUBSTRATE_R2_ENDPOINT`, set `SUBSTRATE_ICEBERG=off` (the
lakehouse needs R2), and restart `substrate-mcp`. The `r2` row, if enabled, reads
`unconfigured`. The archive bucket is then reached through Bun's standard S3
environment; nothing is copied, so periods written to R2 stay there.

## Iceberg catalog

The server never opens the catalog, and `fabric_status` has no row for it. Only
the operator command does ([`iceberg-lakehouse.md`](iceberg-lakehouse.md)), so
detection is its exit code:

```sh
bun scripts/iceberg-lakehouse.ts health
```

| Exit | Reads as |
| --- | --- |
| `0` | catalog and bucket answered; with the flag off nothing was opened (the output says so), so it proves nothing |
| `1` | refused or mismatched |
| `2` | configuration |
| `3` | a service did not answer: the outage case |

Rollback: `SUBSTRATE_ICEBERG=off` in the environment file. The next command run
opens nothing and exits 0, and `check:resources` leaves its Iceberg leg off.

## Evidence to record

One row per incident: date (UTC), plane, the fabric row read (`resource`,
`state`, `mode`, `breaker`, `reason`) or the command's exit code, the flag
change made (name only, never a value), and the row after restart. No
credential value, URL or error text belongs in the record — counts and enums
only.
