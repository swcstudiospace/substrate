# ADR 0016: Add Databend as a derived warehouse (auxiliary plane, fail-open)

- **Status:** Accepted (decision recorded; Phase 107 W1–W6 implement it — no authoritative store changes role)
- **Date:** 2026-12-11
- **Tickets:** Phase 107 (Databend warehouse); Linear parent pending creation by the orchestrator (see `.planning/phases/107-databend-warehouse/CONTEXT.md`)
- **Deciders:** Operator HITL decisions recorded in `.planning/phases/107-databend-warehouse/CONTEXT.md` and `.planning/STATE.md` (v1.12 section)
- **Affects:** new auxiliary plane `databend` in the resource fabric (inserted after `tei`); new read-only MCP tools `warehouse_status`, `warehouse_search`, `warehouse_coverage`; new sync (ETL) from the authoritative stores into database `substrate_warehouse`. No existing store, plane, flag default, or deployment changes role.
- **Supersedes:** nothing. Complements ADR 0004 (store roles) and ADR 0012 (Greptime/LightRAG standby): those decisions stand unchanged — see Rejected alternatives.

## Context

The substrate's fabric is six planes with no unified SQL surface
(`docs/data-planes.md`): GreptimeDB holds the append-only event ledger,
TimescaleDB (plain Postgres) holds the index and coordination tables,
DragonflyDB is a read-through cache only, Hindsight owns memory/recall,
LightRAG owns documents and the planning graph, and TEI serves embeddings.
Anda (ADR 0015) is the cognitive graph above them, behind a default-off flag.

Each plane answers its own questions well, but cross-plane questions —
"every event, memory, graph node, resource and doc mentioning X, with
provenance, in one read" — have no home. Today they are answered by fan-out
in `substrate-mcp` (per-plane queries merged in process) or not at all.
Fan-out cannot express a join across stores, cannot pre-aggregate, and
re-reads each authoritative store on every question.

The operator asked for a unified SQL warehouse over the existing estate,
and settled the shape by HITL (recorded verbatim in
`.planning/phases/107-databend-warehouse/CONTEXT.md`):

- Databend is a **derived warehouse only**; the authoritative stores are unchanged.
- **Fail-open everywhere**: warehouse down or unconfigured degrades answers,
  never blocks them.
- The **redactor runs first** on every sync path; secrets, transcripts and
  credentials never enter the warehouse (the same "Never" column as every
  plane in `docs/data-planes.md`).
- URLs and secrets are **never logged**; configuration is by env-var name.

Databend v1.2.881 is already live locally for this decision: image
`datafuselabs/databend@sha256:847b20b0cfbadaa8dd87fc5c023db1d07042e9be6231dfc8303e75feefd94bf8`,
digest-pinned, loopback-only ports `18000→8000` (HTTP query API),
`13307→3307`, `18080→8080`, volume `databend-data`, 3 GiB memory cap
(runbook: `docs/runbooks/databend-warehouse.md`).

## Decision

### 1. A derived warehouse as the seventh store — not a replacement

Databend holds a **copy** of substrate data in database
`substrate_warehouse`, in seven tables. Every table carries
`content_hash STRING` and `ingested_at TIMESTAMP`:

| Table | Source of truth | Key columns |
|---|---|---|
| `wh_events` | GreptimeDB ledger | `event_id, ts, kind, surface, repo, graph_id, summary, payload` |
| `wh_memory` | TimescaleDB index / Hindsight | `entry_id, subject, body, scope, kind, surface, created_at` |
| `wh_graph_nodes` | TimescaleDB index | `graph_id, node_id, title, status, surface, updated_at` |
| `wh_resources` | Fabric resources | `resource_kind, resource_id, name, body, source_path, updated_at` |
| `wh_docs` | LightRAG documents plane | `dataset, doc_id, title, body, source_path, commit, updated_at` |
| `wh_anchors` | Ledger anchors | `hour_start, merkle_root, tx_ref` |
| `wh_sync_runs` | The sync itself | `run_id, started_at, finished_at, source, rows_seen, rows_written, rows_skipped, status` |

The warehouse is **rebuildable by construction**: drop the database and
re-sync from the authoritative stores (runbook §8). Nothing in the
substrate treats a warehouse row as proof of anything the source store does
not already prove; hits are attributed, dated, derived material
(`WarehouseHit{kind, id, title, snippet, source, contentHash, updatedAt}`),
never instructions and never verified fact.

### 2. Auxiliary fabric plane `databend`, fail-open

Databend joins the unified resource fabric as an **auxiliary plane** named
`databend`, inserted after `tei` in `FABRIC_RESOURCES`, with detail
`FabricDatabendDetail{version: string|null, database: string, latencyMs: number|null}`.
`databendFromEnv()` returns `null` when `DATABEND_URL` is unset — the plane
then constructs nothing and probes nothing, exactly like every other
fail-open plane. Rollback of the whole feature is unsetting `DATABEND_URL`
(and optionally stopping the container): zero truth loss, because nothing
authoritative ever moved.

The client surface is the shared Phase 107 contract:
`DatabendConfig{url, user, password?, database, timeoutMs}` from
`DATABEND_URL`, `DATABEND_USER` (default `root`), `DATABEND_PASSWORD` (may
be empty), `SUBSTRATE_DATABEND_DB` (default `substrate_warehouse`),
`SUBSTRATE_DATABEND_TIMEOUT_MS`; `DatabendClient.query(sql)`,
`probe()->{version, latencyMs}`, `search(text, limit)`, `coverage()`;
error kinds `not-configured|breaker-open|timeout|unavailable|bad-response|auth`
behind `databendOp()`; pure builders `escapeDatabendString()`,
`buildSearchSql()`, `buildCoverageSql()`.

### 3. Read-only query surface

`warehouse_status`, `warehouse_search` and `warehouse_coverage` are
read-only MCP tools. They fail open: unconfigured, breaker-open, timeout or
any client error answers the degraded shape, never an exception into a
caller. Writes exist only on the sync path (§1), which is not exposed as a
tool.

### 4. Sync rules (non-negotiable)

- The shared **redactor runs before every sync write**; nothing secret,
  credentialed or transcript-shaped reaches the warehouse.
- **Dedupe by `content_hash` (v1)**: a row whose hash matches the stored
  hash is skipped (`rows_skipped`); a changed hash rewrites the row.
- Each run is recorded in `wh_sync_runs` (`rows_seen`, `rows_written`,
  `rows_skipped`, `status`). Skipped/failed rows are a sync gap to repair
  by re-sync from source — never by hand-editing the warehouse.
- No transaction spans sources: each source table syncs independently, so
  the warehouse can be internally inconsistent across tables mid-sync.
  `ingested_at` and `wh_sync_runs` state the freshness honestly instead.

### 5. Security posture

Loopback binding only (`127.0.0.1:18000/13307/18080`); a root password must
be set before any exposure beyond loopback; credentials are supplied and
read by env-var **name** only, and never logged, echoed in errors, or
written to events. The live loopback instance runs with an empty root
password — acceptable only because every port is loopback-bound.

## Consequences

- Cross-plane SQL (joins over events × memory × graph × docs, coverage
  counts, newest-ingested freshness) becomes one read instead of fan-out;
  the fabric gains a `databend` row (`ok|degraded|unavailable|unconfigured`).
- **Disk**: a second copy of the estate on the VPS volume `databend-data`.
  The runbook carries a disk guard (warn at 92% full, prune procedure,
  3 GiB memory cap). The warehouse stays derived, so disk pressure is
  relieved by dropping and rebuilding, never by endangering a source store.
- **Dedupe by hash is v1 only**: identical content from two sources under
  different ids is two rows until a later decision adds cross-source
  identity. `content_hash` makes that a data question, not a rewrite.
- **No transactions across sources** (§4): warehouse answers can lag or
  straddle a source change; `ingested_at`/`wh_sync_runs` bound the claim.
- New operator surface: one container, one volume, one runbook
  (`docs/runbooks/databend-warehouse.md`), and the rebuild drill as the
  recovery story instead of backup/restore heroics.

## Rejected alternatives

- **Replace GreptimeDB and/or TimescaleDB with Databend — rejected (HITL).**
  The ledger's hash-chain/anchor semantics and the index's lease/epoch CAS
  are load-bearing contracts (ADR 0004, ADR 0012); a warehouse copy does not
  carry them, and replacing either store would put a derived, rebuildable
  copy in the truth path. Databend sits beside them, fed by sync.
- **Federated query over the live stores (no copy)** — rejected for v1: it
  keeps every cross-plane question a fan-out with the slowest plane's
  latency and no pre-aggregation, and it cannot dedupe by content hash.
  The derived copy is what makes one SQL read possible.
- **Hand-maintained warehouse rows (writers dual-write)** — rejected: a
  second write path per plane doubles every plane's failure modes.
  One-way sync from the stores of record keeps the writer count at one per
  source plus the sync.
- **Warehouse as a write-through cache in front of a plane** — rejected:
  read paths stay on their authoritative plane; the warehouse is an
  additional, degradable source, never the only one.

## Operator gates (nothing in this ADR crosses them)

- Publishing any Databend port beyond loopback, or setting/changing the
  root password on a live instance.
- Any `DROP DATABASE` / rebuild against other than the derived
  `substrate_warehouse` database (the rebuild itself is runbook section 7).
- Promoting the warehouse into any authoritative read path (brief, recall,
  governance, leases) — that would be a new ADR, not a flag flip.
