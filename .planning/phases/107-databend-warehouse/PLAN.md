---
phase: 107-databend-warehouse
plan: "107"
type: execute
wave: 1
depends_on: []
files_modified:
  - docs/runbooks/databend-warehouse.md
  - docs/adr/0016-databend-derived-warehouse.md
  - docs/data-planes.md
autonomous: true
requirements: [Databend derived warehouse, Phase 107 W1-W6]
must_haves:
  truths:
    - "Databend is a derived warehouse only: authoritative stores unchanged, fail-open everywhere, redactor first, no secrets or URLs logged."
    - "Every wave accepts only against the shared contract in CONTEXT.md (database substrate_warehouse, seven tables, content_hash plus ingested_at on every table)."
    - "Rollback for the whole phase is unset DATABEND_URL (databendFromEnv answers null); zero truth loss at every wave."
  artifacts:
    - "docs/runbooks/databend-warehouse.md - spin-up, verify, sync, coverage, backup, rebuild, rollback, security, disk guard, troubleshooting."
    - "docs/adr/0016-databend-derived-warehouse.md - decision, consequences, rejected replacement of Greptime and Timescale."
    - ".planning/phases/107-databend-warehouse/CONTEXT.md and PLAN.md - HITL decisions, constraints, wave acceptance."
---

# Plan 107: Databend derived warehouse (waves W1-W6)

Objective: land Databend v1.2.881 as a derived, fail-open warehouse over the
six-plane estate, wave by wave, without changing any authoritative store.
Source of truth: CONTEXT.md (D-107-1 to D-107-8); ADR 0016; runbook
docs/runbooks/databend-warehouse.md. Linear: pending creation by the
orchestrator. Notion build plan:
https://app.notion.com/p/3e4bc1a0c7ae81baafffd1ebd773123d

## Wave W1 - infra

Tasks: digest-pinned container (datafuselabs/databend at sha256:847b20b0cfbadaa8dd87fc5c023db1d07042e9be6231dfc8303e75feefd94bf8, v1.2.881), loopback ports 127.0.0.1:18000 to 8000 (HTTP query API POST /v1/query/), 127.0.0.1:13307 to 3307, 127.0.0.1:18080 to 8080, volume databend-data at /var/lib/databend, memory cap 3GiB. Verify curl SELECT version() answers Succeeded after the leader wait.

Acceptance (W1):
- Image digest, ports and volume in the runbook match the live container exactly.
- Version probe answers Succeeded; no port bound beyond loopback; disk guard (92 percent warning) recorded in the runbook.

## Wave W2 - plane plus fabric

Tasks: DatabendConfig{url, user, password?, database, timeoutMs}; databendFromEnv answers null when DATABEND_URL unset (DATABEND_USER default root, DATABEND_PASSWORD may be empty, SUBSTRATE_DATABEND_DB default substrate_warehouse, SUBSTRATE_DATABEND_TIMEOUT_MS); DatabendClient query, probe (version, latencyMs), search (WarehouseHit kind, id, title, snippet, source, contentHash, updatedAt), coverage (WarehouseCoverage database, tables, totalRows); closed error kinds not-configured, breaker-open, timeout, unavailable, bad-response, auth via databendOp; pure escapeDatabendString, buildSearchSql, buildCoverageSql. Fabric: AUX plane databend, FABRIC_RESOURCES insert after tei, FabricDatabendDetail{version, database, latencyMs}.

Acceptance (W2):
- Unset DATABEND_URL constructs nothing and probes nothing (not-configured, fail-open).
- probe and coverage answer against the live container; fabric row reports ok, degraded, unavailable or unconfigured, never ok when unconfigured.

## Wave W3 - ETL (sync)

Tasks: one-way sync from GreptimeDB, the TimescaleDB index, Hindsight and LightRAG into substrate_warehouse tables wh_events, wh_memory, wh_graph_nodes, wh_resources, wh_docs, wh_anchors; every row content_hash STRING plus ingested_at TIMESTAMP; redactor first; dedupe by content_hash (v1); one wh_sync_runs row per run (run_id, started_at, finished_at, source, rows_seen, rows_written, rows_skipped, status). Dry-run writes nothing. Skipped or failed rows are recorded (DLQ path in the runbook) and repaired by re-sync from source, never by hand-editing the warehouse. Column shapes per table are fixed in CONTEXT.md and ADR 0016.

Acceptance (W3):
- Dry-run reports seen, written and skipped counts with zero warehouse writes; a real run lands one wh_sync_runs row with matching counts.
- Re-running the same sync writes zero changed rows (dedupe by content_hash); a source change rewrites exactly that row.
- No secret, credentialed URL or transcript reaches the warehouse (redactor first); authoritative stores receive no writes from the sync.

## Wave W4 - query surface

Tasks: read-only MCP tools warehouse_status, warehouse_search, warehouse_coverage on the W2 client. warehouse_search delegates to DatabendClient.search (buildSearchSql, limit bounded) and returns WarehouseHit rows (kind, id, title, snippet, source, contentHash, updatedAt) labelled derived. warehouse_coverage delegates to coverage() (WarehouseCoverage: database, tables with rows and newestIngestedAt, totalRows). All three fail open: not-configured, breaker-open, timeout, unavailable, bad-response and auth answer the degraded shape, never throw into a caller.

Acceptance (W4):
- Each tool answers against the live warehouse and answers degraded (not an exception) with DATABEND_URL unset and with the container stopped.
- Search hits carry source, contentHash and updatedAt; coverage totals equal the runbook section 5 counts for the same database.

## Wave W5 - cross-agent parity

Tasks: prove the same contract from every surface. Each agent surface (claude-code, hermes, omp, muse, grok-build, cursor) calls warehouse_search and warehouse_coverage through substrate-mcp with its own bearer; results are compared across surfaces for the same query and the same database state. Provenance stays attached (source store, contentHash, updatedAt) so a hit from any surface cites the same origin. No surface gets a private warehouse, a private database name, or a bypass around the redactor.

Acceptance (W5):
- Identical query from two surfaces returns the same hit set (same ids, contentHash values and updatedAt) for the same sync state.
- A hit a surface cannot attribute to its source store carries source and contentHash anyway; unattributed hits are a defect, not a parity exception.

## Wave W6 - gaps and ship

Tasks: close the gaps the earlier waves recorded, then ship the docs set. Rebuild drill per the runbook (drop substrate_warehouse, resync, coverage counts match source counts); backup tarball note with digest recorded (convenience only, rebuild is the recovery of record); disk guard exercised (92 percent warning path named); ADR 0016, runbook and data-planes section landed and cross-linked; ROADMAP v1.12 bullet and STATE v1.12 section present. Rollback proof: unset DATABEND_URL, restart substrate-mcp, confirm every authoritative answer unchanged.

Acceptance (W6):
- Rebuild drill passes: warehouse dropped and resynced, coverage counts equal source counts, no authoritative store written at any point.
- Rollback proof passes: DATABEND_URL unset gives not-configured everywhere and zero truth loss; container stop changes nothing authoritative.
- Docs set (ADR 0016, runbook, data-planes warehouse section, CONTEXT, PLAN, ROADMAP, STATE) exists and names the same contract: substrate_warehouse, seven tables, loopback ports 18000, 13307, 18080, volume databend-data, digest-pinned v1.2.881 image.
