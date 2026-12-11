# Phase 107: Databend derived warehouse - Context

**Gathered:** 2026-12-11
**Status:** Ready for planning
**Mode:** Single-pass, non-interactive. All HITL decisions below were
locked by the operator; this file does not re-open them.


## Domain

Phase 107 adds Databend v1.2.881 as a derived warehouse over the existing
six-plane estate, answering cross-plane questions in one SQL read.
Authoritative stores are unchanged; the warehouse is rebuildable by
drop-and-resync (runbook: docs/runbooks/databend-warehouse.md; ADR 0016).
Linear parent: SPE-47693 (W1 SPE-47694, W2 SPE-47695, W3 SPE-47696, W4 SPE-47697, W5 SPE-47698, W6 SPE-47699). Ultrathink graph ut-c8c19c0cb3-00ac2493 nodes SPE-47700..SPE-47706.
Notion build plan: https://app.notion.com/p/3e4bc1a0c7ae81baafffd1ebd773123d

### In scope

- W1 infra: digest-pinned loopback container, volume, disk guard.
- W2 plane plus fabric: DatabendClient contract, aux fabric plane databend after tei.
- W3 ETL: sync authoritative stores into substrate_warehouse, dedupe by content_hash, wh_sync_runs per run.
- W4 query surface: read-only warehouse_status, warehouse_search, warehouse_coverage tools, fail-open.
- W5 cross-agent parity: same answers for every surface, hits carry source, contentHash and updatedAt provenance.
- W6 gaps and ship: rebuild drill, backup note, runbook and ADR landed, no authoritative store changed.

### Out of scope

- Replacing GreptimeDB or TimescaleDB (rejected HITL; ADR 0016).
- Any authoritative read-path promotion (brief, recall, governance, leases stay on their planes).
- Publishing any Databend port beyond loopback, or setting a root password on the live instance.
- Outstanding GSD phases 46, 61, 66, 67, 68, 71, 74, 78: unchanged, operator-gated.

## Implementation decisions (HITL, locked)

- D-107-1: Databend is a derived warehouse only. Authoritative stores unchanged; every warehouse row is rebuildable from source.
- D-107-2: Fail-open everywhere. Unconfigured, breaker-open, timeout or any client error degrades to the authoritative planes, never blocks a caller. Unsetting DATABEND_URL is the full rollback.
- D-107-3: Redactor first on every sync path. No secrets, credentials, credentialed URLs or transcripts in the warehouse; never log URLs or secrets.
- D-107-4: Shared contract for all lanes: database substrate_warehouse; tables wh_events, wh_memory, wh_graph_nodes, wh_resources, wh_docs, wh_anchors, wh_sync_runs; every table carries content_hash STRING and ingested_at TIMESTAMP.
- D-107-5: Dedupe by content_hash in v1; no transactions across sources. Freshness is stated by ingested_at and wh_sync_runs, not hidden.
- D-107-6: Aux fabric plane named databend, inserted after tei; read-only MCP tools warehouse_status, warehouse_search, warehouse_coverage.
- D-107-7: Loopback only. Ports 127.0.0.1:18000 to 8000, 13307 to 3307, 18080 to 8080; volume databend-data; memory cap 3GiB. Set a root password before any exposure beyond loopback.
- D-107-8: Replacing GreptimeDB or TimescaleDB is rejected. Databend sits beside them, fed by one-way sync.

## Constraints

- Env by name only: DATABEND_URL (unset means not-configured, databendFromEnv answers null), DATABEND_USER (default root), DATABEND_PASSWORD (may be empty on loopback), SUBSTRATE_DATABEND_DB (default substrate_warehouse), SUBSTRATE_DATABEND_TIMEOUT_MS.
- Error kinds closed: not-configured, breaker-open, timeout, unavailable, bad-response, auth (via databendOp).
- Pure builders stay pure: escapeDatabendString, buildSearchSql, buildCoverageSql.
- Disk guard: warn at 92% full; prune procedure and the 3GiB cap live in the runbook. The warehouse is a second copy of the estate.
- Live evidence: Databend v1.2.881, image datafuselabs/databend at sha256:847b20b0cfbadaa8dd87fc5c023db1d07042e9be6231dfc8303e75feefd94bf8, digest-pinned, loopback ports, volume databend-data.

## References

- ADR 0016: docs/adr/0016-databend-derived-warehouse.md
- Runbook: docs/runbooks/databend-warehouse.md
- Data planes warehouse section: docs/data-planes.md (Databend derived warehouse)
- Plan: .planning/phases/107-databend-warehouse/PLAN.md (waves W1-W6)
- Linear parent SPE-47693; sub-issues W1 SPE-47694, W2 SPE-47695, W3 SPE-47696, W4 SPE-47697, W5 SPE-47698, W6 SPE-47699
- Notion v1.12 page: https://app.notion.com/p/433bc1a0c7ae8130ae40ff59a4dc976e (under Agent Substrate Build Plan)
- Notion build plan: https://app.notion.com/p/3e4bc1a0c7ae81baafffd1ebd773123d
