# Phase 108: Databend & Anda enhancements (v1.13) — Context

**Gathered:** 2026-12-11
**Status:** Ready for planning
**Mode:** Single-pass, non-interactive. All HITL decisions below were
locked by the operator; this file does not re-open them.

## Domain

Phase 108 extends the v1.12 derived Databend warehouse (Phase 107, ADR 0016)
and adds Anda as a **new direct read-only sync source** (ADR 0017). It lands
13 enhancements — D1–D5 (Databend tables, views, freshness), A1–A4 (Anda
direct source), G1–G4 (governance views, search surface, fabric/reconcile) —
without changing any authoritative store's role. The warehouse stays
derived and rebuildable by drop-and-resync (runbook:
`docs/runbooks/databend-warehouse.md` §11; ADR 0016, ADR 0017).

Linear parent: **SPE-47816**. Waves: W1 SPE-47817, W2 SPE-47818,
W3 SPE-47819, W4 SPE-47820, W5 SPE-47821.
Notion v1.13 page: https://app.notion.com/p/433bc1a0c7ae8147bf8fd6f1da398ecd

Live estate this phase builds on (verified by the orchestrator, not by this
docs lane): Databend v1.2.881 on loopback `127.0.0.1:18000`, database
`substrate_warehouse` with the v1.12 tables `wh_events`, `wh_memory`,
`wh_graph_nodes`, `wh_resources`, `wh_docs`, `wh_anchors`, `wh_sync_runs`
(every table `content_hash STRING` + `ingested_at TIMESTAMP`).

### In scope

- Six new derived tables: `wh_graph_edges`, `wh_graph_steps`,
  `wh_phase_state`, `wh_anda_decisions`, `wh_anda_recall_runs`,
  `wh_anda_formation` (each: `content_hash STRING` + `ingested_at TIMESTAMP`,
  like every v1.12 table).
- Five warehouse views over them and the v1.12 tables: `wh_v_memory_recent`,
  `wh_v_graph_open_leases`, `wh_v_steering`, `wh_v_loop_coverage`,
  `wh_v_anda_formation_health` (confirm at join: exact view column lists may
  adapt to the synced columns; the view names are the contract).
- Anda as a direct, read-only sync source into the three `wh_anda_*` tables,
  with an honesty-labelled warehouse-view fallback (A4) — never Anda writes,
  never nexus mutations.
- Freshness flag `SUBSTRATE_DATABEND_FRESHNESS_S` and a `surface` search
  filter (`warehouse_search` opts `{surface}`) (D5, G3).
- Fabric visibility for the new tables/views and a warehouse↔source
  reconcile pair (G4).

### Out of scope

- Any Anda write, nexus mutation, or Anda-as-authority promotion (rejected;
  ADR 0017). Reads go through the existing Anda plane client only.
- Replacing GreptimeDB, TimescaleDB, or any other authoritative store
  (rejected in ADR 0016; reaffirmed in ADR 0017).
- Promoting the warehouse into an authoritative read path (brief, recall,
  governance, leases stay on their planes).
- Deploy: no container, service, timer, or VPS change in this phase
  (HITL: container-proof only — live proof is run later by the orchestrator
  against the already-live loopback container).
- Outstanding GSD phases 46, 61, 66, 67, 68, 71, 74, 78: unchanged,
  operator-gated.

## The 13 enhancements

Audiences: **Core** (substrate core planes/tools), **Realm** (planning /
phase realm), **Ultrathink** (planning-graph consumers), **Swarm**
(coordination / multi-agent surfaces).

### D1 — `wh_graph_edges` (Core)

- **What:** sync graph edges (from the TimescaleDB index `graph_edges`) into
  the warehouse, so edge questions ("who points at X, under what kind") are
  one SQL read next to `wh_graph_nodes`.
- **Audience:** Core (primary), Swarm.
- **File targets:** `packages/mcp-server/src/planes/databend-sources.ts`
  (new source reader), `packages/mcp-server/src/planes/databend.ts`
  (table/SQL builders), `scripts/databend-sync.ts` (table registration —
  must stay clean of the store-lock textual patterns; reads go through
  `planes/databend-sources.ts`).
- **Acceptance:** after a sync, `SELECT count(*) FROM
  substrate_warehouse.wh_graph_edges` equals the source edge count for the
  synced graphs; every row carries `content_hash` + `ingested_at`; a second
  sync with no source change writes zero changed rows (dedupe by
  `content_hash`); dry-run writes nothing.

### D2 — `wh_graph_steps` (Core)

- **What:** sync graph steps (from the index `graph_steps`) the same way, so
  step/attempt history joins to nodes and edges in SQL.
- **Audience:** Core (primary), Swarm.
- **File targets:** same three files as D1.
- **Acceptance:** as D1, against `wh_graph_steps` and the source
  `graph_steps` count; steps join to `wh_graph_nodes` on the graph/node keys
  with no orphaned graph id in the synced set.

### D3 — `wh_phase_state` (Realm)

- **What:** a derived table of phase/loop state rows (graph id, phase id,
  status, surface, updated timestamp — confirm at join) so Realm and
  Ultrathink consumers can read current phase state from one SQL surface
  instead of per-graph fan-out.
- **Audience:** Realm (primary), Ultrathink, Core.
- **File targets:** `packages/mcp-server/src/planes/databend-sources.ts`,
  `packages/mcp-server/src/planes/databend.ts`, `scripts/databend-sync.ts`;
  planning-state source reader stays in the planning plane (read-only).
- **Acceptance:** `wh_phase_state` rows match the source phase-state rows
  for the synced scope (count + spot-checked status per row); stale rows are
  refreshed by re-sync, never hand-edited; provenance columns
  (`content_hash`, `ingested_at`) present on every row.

### D4 — Recent-memory and open-lease views (Core)

- **What:** `wh_v_memory_recent` (newest `wh_memory` rows, bounded) and
  `wh_v_graph_open_leases` (nodes with a live claim/lease, from
  `wh_graph_nodes` + `wh_graph_steps`/`wh_graph_edges` as confirm-at-join
  allows) as warehouse **views**, so consumers stop re-deriving "recent" and
  "currently leased" in client code.
- **Audience:** Core (primary), Realm, Swarm.
- **File targets:** `packages/mcp-server/src/planes/databend.ts` (view DDL
  builders), `scripts/databend-sync.ts` (view creation after table sync);
  consumers: `warehouse_coverage` / `warehouse_status` reporting.
- **Acceptance:** `SELECT ... FROM wh_v_memory_recent ORDER BY ...` returns
  the newest memory rows in descending recency and never more than the
  view's bound; `wh_v_graph_open_leases` returns exactly the nodes whose
  lease columns say unexpired-and-claimed at query time (spot-check against
  the index); views answer empty (not error) on an empty warehouse.

### D5 — Freshness flag + honest staleness (Core)

- **What:** `SUBSTRATE_DATABEND_FRESHNESS_S` bounds how old warehouse data
  may be before answers are labelled stale: `warehouse_status` /
  `warehouse_coverage` (and search hits derived from it) report
  `fresh` vs `stale` from `max(ingested_at)` per table against the flag.
  Unset/invalid keeps today's behaviour (no freshness label beyond
  `ingested_at` itself) — confirm at join: exact default value is a Lane 2
  registry decision, this phase fixes only the name and semantics.
- **Audience:** Core (primary), Swarm, Ultrathink.
- **File targets:** `packages/mcp-server/src/config.ts` (flag read — **new
  env read: list it for Lane 2; do not edit `flag-registry.ts` in code
  lanes**), `packages/mcp-server/src/planes/databend.ts` (status/coverage
  shape), fabric databend detail (`packages/mcp-server/src/fabric/`).
- **Acceptance:** with the flag set, a table whose newest `ingested_at` is
  older than the bound is reported `stale` (named per table, never a blanket
  "ok"); with no recent sync the tool does not claim freshness it cannot
  prove; unset `DATABEND_URL` still answers `not-configured` (fail-open
  unchanged).

### A1 — `wh_anda_decisions` from a direct Anda source (Core)

- **What:** Anda becomes a direct **read-only** sync source: decisions are
  read from the durable Anda read path the existing plane client already
  uses (`packages/mcp-server/src/planes/anda.ts` — discover the exact read
  path from code at build time; confirm at join) and synced into
  `wh_anda_decisions`. No Anda write endpoint is called by any lane.
- **Audience:** Core (primary), Ultrathink.
- **File targets:** `packages/mcp-server/src/planes/databend-sources.ts`
  (Anda source reader, via the Anda plane client — never a raw store query
  from the sync), `packages/mcp-server/src/planes/databend.ts`,
  `scripts/databend-sync.ts` (registration only, store-lock clean).
- **Acceptance:** `wh_anda_decisions` row count equals the Anda-side
  decision count for the synced scope; re-sync dedupes by `content_hash`;
  the sync performs zero Anda writes (request log / client op labels show
  reads only); Anda unconfigured ⇒ the table syncs zero rows and records
  `status` honestly in `wh_sync_runs`, never a fabricated success.

### A2 — `wh_anda_recall_runs` (Ultrathink)

- **What:** sync Anda recall-run records (run id, surface?, query hash/text
  shape as the source offers it — confirm at join, timestamps, hit counts)
  into `wh_anda_recall_runs`, so recall behaviour is queryable in SQL
  instead of only in Anda-side logs.
- **Audience:** Ultrathink (primary), Core.
- **File targets:** same three files as A1; redactor-first applies to any
  query text synced (store hash or redacted form only — confirm at join
  which the source read path provides).
- **Acceptance:** recall-run rows join/spot-check against the Anda source
  for the synced window; no raw secret or credentialed text lands in the
  table (redactor first, as every sync path); dedupe + `wh_sync_runs`
  accounting as A1.

### A3 — `wh_anda_formation` + `wh_v_anda_formation_health` (Ultrathink)

- **What:** sync formation records into `wh_anda_formation` and expose
  `wh_v_anda_formation_health` (per-formation — confirm at join: latest
  state, age, anchored-or-not) so formation health is one view read.
- **Audience:** Ultrathink (primary), Swarm, Core.
- **File targets:** same three files as A1; view DDL in
  `packages/mcp-server/src/planes/databend.ts` / sync registration in
  `scripts/databend-sync.ts`.
- **Acceptance:** the health view answers one row per formation in scope
  (or empty when Anda is unconfigured) and its anchored/unanchored split
  matches the source; `wh_anda_formation` dedupes by `content_hash` on
  re-sync like every other table.

### A4 — Anda fallback honesty (Core)

- **What:** when the direct Anda source is unavailable (Anda unconfigured,
  breaker-open, timeout, auth), Anda-derived reads degrade to the
  warehouse views/tables (`wh_v_anda_formation_health`, `wh_anda_*`) and
  say so: the answer is labelled derived-from-warehouse with its
  `ingested_at`, never presented as a live Anda answer. The reverse —
  silently treating warehouse rows as live Anda truth — is the defect this
  enhancement exists to prevent.
- **Audience:** Core (primary), Ultrathink, Swarm.
- **File targets:** `packages/mcp-server/src/planes/anda.ts` (degraded
  labelling at the read seam), `packages/mcp-server/src/planes/databend.ts`
  (warehouse read used for the fallback), fabric Anda row labelling in
  `packages/mcp-server/src/fabric/`.
- **Acceptance:** with Anda stopped/unconfigured, a formation-health read
  answers from the warehouse with an explicit derived/stale label (not
  `ok`-from-Anda); with Anda reachable, the same read answers live and the
  label says so; no code path upgrades a warehouse fallback to a live claim.

### G1 — `wh_v_steering` (Swarm)

- **What:** a steering view over the synced tables (directives/commands and
  their state — confirm at join which synced columns the view projects) so
  Swarm consumers read current steering state in one SQL read.
- **Audience:** Swarm (primary), Core, Realm.
- **File targets:** view DDL in `packages/mcp-server/src/planes/databend.ts`,
  created by `scripts/databend-sync.ts`; source rows arrive via the v1.12
  `wh_events` sync (steering events) — no new source reader unless join
  proves one is needed.
- **Acceptance:** the view returns exactly the in-scope steering rows the
  source holds (spot-check counts), newest first if ordered (confirm at
  join); empty source ⇒ empty view, not an error.

### G2 — `wh_v_loop_coverage` (Swarm)

- **What:** a loop-coverage view: per graph/loop, what fraction of expected
  steps/nodes are present in the warehouse vs the source (confirm at join:
  exact projection), so coverage gaps are a query, not a manual count.
- **Audience:** Swarm (primary), Ultrathink, Realm.
- **File targets:** view DDL in `packages/mcp-server/src/planes/databend.ts`;
  sync registration in `scripts/databend-sync.ts`; consumes D1/D2 outputs.
- **Acceptance:** for a fully synced graph the view reports full coverage;
  after a deliberately partial sync (one table skipped) the affected loop
  reports the gap by name/table — the view never reports full coverage it
  did not check.

### G3 — `surface` search filter (Realm)

- **What:** `warehouse_search` gains an opts `{surface}` filter: when set,
  hits are restricted to rows whose `surface` column equals it (tables
  without a surface column are excluded from filtered search, or included
  surface-less — confirm at join, but the choice is documented at the seam
  and tested); unset keeps today's unfiltered behaviour byte-for-byte.
- **Audience:** Realm (primary), Swarm, Core.
- **File targets:** `packages/mcp-server/src/planes/databend.ts`
  (`buildSearchSql` gains the optional filter; pure-builder contract kept),
  the `warehouse_search` tool handler (opts plumbing),
  `packages/mcp-server/src/planes/databend.test.ts` (filter cases).
- **Acceptance:** `warehouse_search(q, {surface:"omp"})` returns only
  `surface = 'omp'` hits (same ids/content hashes as the unfiltered search
  restricted to that surface); the filter value is escaped through the
  existing pure string builder (no raw interpolation); a surface with no
  rows answers empty, not an error.

### G4 — Fabric rows + reconcile pair (Swarm)

- **What:** the `databend` fabric row reports the new estate (table/view
  counts, newest `ingested_at`, freshness per D5) and a cross-layer
  reconcile pair compares warehouse counts against source counts per table
  (report-only, like the existing reconcile pairs: drift is reported, never
  auto-repaired).
- **Audience:** Swarm (primary), Core.
- **File targets:** `packages/mcp-server/src/fabric/` (databend detail +
  suggestions/compliance readers), the reconcile-pairs module
  (`packages/mcp-server/src/cross-layer-reconcile-pairs.ts` — confirm at
  join), `packages/mcp-server/src/planes/databend.ts` (`coverage()` gains
  views + freshness).
- **Acceptance:** fabric reports `unconfigured` (never `ok`) with
  `DATABEND_URL` unset, and names stale tables when D5's bound is exceeded;
  the reconcile pair reports `match` on a clean sync and names the drifted
  table (warehouse count vs source count) after a partial sync; reconcile
  never writes to the warehouse or a source store.

## Implementation decisions (HITL, locked)

Named by the operator for this phase (recorded in STATE.md v1.13 section):

- **all13:** all thirteen enhancements (D1–D5, A1–A4, G1–G4) are in scope;
  none is deferred or descoped without a new operator decision.
- **direct-anda:** Anda enters as a direct **read-only** sync source (A1–A3)
  with the A4 honesty fallback. No new Anda writes, no nexus mutations.
  (Decision and rejected alternatives: ADR 0017.)
- **quota-window:** review runs via Code Actions when available; when the
  review quota is exhausted, the manual-merge-on-green-CI path applies
  (recorded in the ship gate, PLAN.md) — never a claim of a review that did
  not run.
- **container-proof:** live proof later, by the orchestrator, against the
  already-live loopback container (`127.0.0.1:18000`). No lane deploys,
  recreates, or rebinds the container in this phase.

Plus the standing v1.12 decisions that still bind every lane:

- Databend is a **derived warehouse only**; authoritative stores unchanged;
  every warehouse row is rebuildable from source (ADR 0016 D-107-1).
- **Fail-open everywhere.** Unconfigured, breaker-open, timeout or any
  client error degrades to the authoritative planes, never blocks a caller.
  Unsetting `DATABEND_URL` is the full rollback.
- **Redactor first** on every sync path — including every new Anda read.
  No secrets, credentials, credentialed URLs or transcripts in the
  warehouse; never log URLs or secrets.
- Dedupe by `content_hash`; no transactions across sources. Freshness is
  stated by `ingested_at` / `wh_sync_runs` (and, from D5, the labelled
  `fresh`/`stale` verdict), not hidden.
- Loopback only; set a root password before any exposure beyond loopback.

## Constraints (textual locks — every lane, every wave)

- **Derived warehouse:** nothing in this phase writes to an authoritative
  store. The sync is one-way, source → warehouse, and the Anda leg is
  reads-only (A1). A lane that needs a write anywhere but
  `substrate_warehouse` stops and escalates instead of inventing one.
- **Store-lock textual rules:** only files under `packages/mcp-server/src`
  may contain the store-specific env-name / SQL patterns the store-lock
  test pins; `scripts/databend-sync.ts` must stay clean of those strings —
  all source reads go through `planes/databend-sources.ts` (and, for Anda,
  through the Anda plane client). If a sync registration seems to need a
  forbidden literal, the read belongs in `databend-sources.ts`, not in the
  script.
- **Redaction lock:** no new redaction function definitions and no
  redacted-placeholder literal outside the one sanctioned redaction module;
  new code imports the redactor and the shared placeholder constant and
  uses `scrub*`-named helpers for its own pre-processing.
- **Ratchet (no casts):** no new `as unknown as` casts and no
  `JSON.parse` result casts. Warehouse/Anda rows are narrowed at runtime
  (type guards over the wire rows), exactly as the v1.12 client does.
- **New env reads need a registry row:** `SUBSTRATE_DATABEND_FRESHNESS_S`
  (D5) is read in `config.ts` by Lane 2's owner; code lanes list every new
  env read in their report and do **not** edit `flag-registry.ts` (Lane 2
  owns registry-adjacent files). Unset/invalid ⇒ documented default, never
  a crash.
- **Anda view-fallback honesty (A4):** a warehouse-sourced answer is
  labelled derived + dated; it is never upgraded to a live-Anda claim in
  text, labels, or fabric state.
- **No deploy:** no container recreate, port rebind, service restart, or
  timer install. Live proof is the orchestrator's, later, against the live
  loopback container.
- Column shapes for the six new tables and five views are **confirm-at-join**
  where marked above: lanes may adapt projections to what the sources
  actually offer, but may not rename any contract name in this file
  (tables, views, the flag, `{surface}`). A rename is a CONTEXT+ADR change
  routed through A01, not a lane decision.

## References

- ADR 0017: `docs/adr/0017-databend-anda-warehouse-enhancements.md`
  (direct Anda source decision + rejected alternatives)
- ADR 0016: `docs/adr/0016-databend-derived-warehouse.md` (v1.12 warehouse)
- ADR 0015: `docs/adr/0015-anda-cognitive-nexus.md` (Anda plane)
- Runbook: `docs/runbooks/databend-warehouse.md` (§11 v1.13)
- Data planes: `docs/data-planes.md` (Databend derived warehouse (phase 107)
  + v1.13 section)
- Plan: `.planning/phases/108-databend-anda-enhancements/PLAN.md`
  (waves W1–W5)
- Linear: parent SPE-47816; W1 SPE-47817, W2 SPE-47818, W3 SPE-47819,
  W4 SPE-47820, W5 SPE-47821
- Notion v1.13 page: https://app.notion.com/p/433bc1a0c7ae8147bf8fd6f1da398ecd
