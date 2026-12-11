---
phase: 108-databend-anda-enhancements
plan: "108"
type: execute
wave: 1
depends_on: ["107-databend-warehouse"]
files_modified:
  - packages/mcp-server/src/planes/databend-sources.ts
  - packages/mcp-server/src/planes/databend.ts
  - packages/mcp-server/src/planes/anda.ts
  - packages/mcp-server/src/config.ts
  - packages/mcp-server/src/fabric/
  - scripts/databend-sync.ts
  - docs/runbooks/databend-warehouse.md
  - docs/data-planes.md
  - docs/adr/0017-databend-anda-warehouse-enhancements.md
autonomous: true
requirements: [Databend & Anda enhancements, v1.13, Phase 108 W1-W5]
must_haves:
  truths:
    - "The warehouse stays derived and fail-open: authoritative stores unchanged, redactor first, Anda read-only, no deploy; rollback is unset DATABEND_URL (zero truth loss)."
    - "Every wave accepts only against the shared contract in CONTEXT.md (six new tables, five views, SUBSTRATE_DATABEND_FRESHNESS_S, warehouse_search opts {surface}; content_hash plus ingested_at on every new table)."
    - "A warehouse-sourced Anda answer is labelled derived and dated, never presented as live Anda (A4 honesty rule)."
  artifacts:
    - ".planning/phases/108-databend-anda-enhancements/CONTEXT.md and PLAN.md - the 13 enhancements (D1-D5, A1-A4, G1-G4), HITL decisions, textual-lock constraints, wave done-when checks."
    - "docs/adr/0017-databend-anda-warehouse-enhancements.md - direct Anda source decision, rejected alternatives, consequences."
    - "docs/runbooks/databend-warehouse.md section 11 and the docs/data-planes.md v1.13 section - new tables/views, Anda contract, freshness, surface filter, rebuild including the new tables."
---

# Plan 108: Databend & Anda enhancements (v1.13, waves W1-W5)

Objective: extend the v1.12 derived warehouse with graph/phase tables and
views, add Anda as a direct read-only sync source, and ship the query-surface
and governance pieces — without changing any authoritative store and without
deploying anything.
Source of truth: CONTEXT.md (D1-D5, A1-A4, G1-G4; HITL all13 / direct-anda /
quota-window / container-proof); ADR 0016 (v1.12 warehouse), ADR 0017 (Anda
direct source); runbook `docs/runbooks/databend-warehouse.md`.
Linear: parent **SPE-47816**; W1 **SPE-47817**, W2 **SPE-47818**,
W3 **SPE-47819**, W4 **SPE-47820**, W5 **SPE-47821**.
Notion v1.13 page: https://app.notion.com/p/433bc1a0c7ae8147bf8fd6f1da398ecd

Contract names (fixed; see CONTEXT.md for the confirm-at-join column rule):
tables `wh_graph_edges`, `wh_graph_steps`, `wh_phase_state`,
`wh_anda_decisions`, `wh_anda_recall_runs`, `wh_anda_formation`; views
`wh_v_memory_recent`, `wh_v_graph_open_leases`, `wh_v_steering`,
`wh_v_loop_coverage`, `wh_v_anda_formation_health`; flag
`SUBSTRATE_DATABEND_FRESHNESS_S`; search opts `{surface}`.

Wave order: W1 then W2 (graph estate + views), W3 in parallel-safe order
after W1's table registration pattern exists, W4 after W1-W3 (it reports on
their output), W5 last (ship gate). Per-enhancement done-when checks are in
CONTEXT.md; each wave below restates the checks that gate *that* wave.

## Wave W1 - graph estate tables + memory/lease views (SPE-47817)

Enhancements: **D1** (`wh_graph_edges`), **D2** (`wh_graph_steps`),
**D4** (`wh_v_memory_recent`, `wh_v_graph_open_leases`).

Tasks: source readers for edges/steps in
`packages/mcp-server/src/planes/databend-sources.ts`; table + view SQL
builders in `packages/mcp-server/src/planes/databend.ts`; registration and
view creation in `scripts/databend-sync.ts` (store-lock clean — reads only
through `databend-sources.ts`). Views are created after the tables sync, in
the same run.

Done-when (W1):
- SQL: `SELECT count(*) FROM substrate_warehouse.wh_graph_edges` and the
  `wh_graph_steps` equivalent equal their source counts for the synced
  scope; `content_hash` + `ingested_at` present on every row of both tables.
- `SELECT ... FROM wh_v_memory_recent` returns newest-first bounded rows;
  `SELECT ... FROM wh_v_graph_open_leases` returns exactly the
  live-claimed nodes (spot-check vs the index).
- Re-sync with no source change writes zero changed rows; dry-run writes
  nothing and creates no view rows to trust.
- One `wh_sync_runs` row per real run names the new sources honestly
  (including source-unavailable runs, per D1/D2 reader behaviour).

## Wave W2 - phase state, steering and loop-coverage views (SPE-47818)

Enhancements: **D3** (`wh_phase_state`), **G1** (`wh_v_steering`),
**G2** (`wh_v_loop_coverage`).

Tasks: phase-state source reader (read-only planning source) in
`databend-sources.ts`; `wh_phase_state` registration in the sync; the two
views' DDL in `databend.ts`, created by the sync after its source tables
(`wh_events` for steering, D1/D2 tables for loop coverage) are synced.

Done-when (W2):
- SQL: `wh_phase_state` count + spot-checked statuses match the source
  phase-state rows for the synced scope.
- `SELECT ... FROM wh_v_steering` returns exactly the in-scope steering
  rows (spot-check vs source); empty source ⇒ empty view.
- `SELECT ... FROM wh_v_loop_coverage`: a fully synced graph reports full
  coverage; a deliberately partial sync (skip one source table) makes the
  view name that graph/table as a gap — never a false full-coverage row.
- Rebuild path includes `wh_phase_state` (drop database + resync recreates
  it; see W5/runbook §11).

## Wave W3 - Anda direct read-only source (SPE-47819)

Enhancements: **A1** (`wh_anda_decisions`), **A2** (`wh_anda_recall_runs`),
**A3** (`wh_anda_formation` + `wh_v_anda_formation_health`),
**A4** (fallback honesty). Decision record: ADR 0017.

Tasks: Anda source readers in `databend-sources.ts` calling the existing
Anda plane client (`packages/mcp-server/src/planes/anda.ts`) read ops only —
the durable read path is discovered from that client at build time (confirm
at join); registration in `scripts/databend-sync.ts` (no Anda/store literals
in the script); health view DDL in `databend.ts`; A4 labelling at the Anda
read seam + fabric Anda row. Redactor-first on every synced field (A2
query text per CONTEXT.md).

Done-when (W3):
- SQL: counts in `wh_anda_decisions`, `wh_anda_recall_runs`,
  `wh_anda_formation` equal the Anda-side counts for the synced scope;
  `SELECT ... FROM wh_v_anda_formation_health` splits anchored/unanchored
  exactly as the source does.
- Zero Anda writes from any lane (client op labels / request log reads-only);
  no nexus mutation path is called or added.
- Anda unconfigured/stopped: the three tables sync zero rows with an honest
  `wh_sync_runs` status, and A4 reads answer from the warehouse labelled
  derived + dated — never `ok`-from-Anda (fabric row agrees).
- Anda reachable: the same reads answer live and are labelled live; the
  fallback label never upgrades warehouse data.

## Wave W4 - query surface: freshness, surface filter, fabric + reconcile (SPE-47820)

Enhancements: **D5** (`SUBSTRATE_DATABEND_FRESHNESS_S`), **G3**
(`warehouse_search` opts `{surface}`), **G4** (fabric rows + reconcile pair).

Tasks: flag read in `packages/mcp-server/src/config.ts` (new env read —
listed in the lane report for Lane 2's `flag-registry.ts` row; code lanes do
not edit the registry); freshness verdicts in `databend.ts`
status/coverage shapes + fabric databend detail
(`packages/mcp-server/src/fabric/`); `{surface}` in the pure
`buildSearchSql` + `warehouse_search` handler; the warehouse↔source
reconcile pair (report-only) next to the existing reconcile pairs.

Done-when (W4):
- Freshness: with `SUBSTRATE_DATABEND_FRESHNESS_S` set, a table older than
  the bound is reported `stale` per table (fabric + `warehouse_status` +
  `warehouse_coverage` agree); a fresh table inside the bound reports
  `fresh`; unset flag keeps v1.12 behaviour; `DATABEND_URL` unset still
  answers `not-configured`.
- Surface filter: `warehouse_search(q, {surface:"omp"})` ⊆ unfiltered hits
  with identical ids/`contentHash`/`updatedAt`, restricted to that surface;
  no-surface opts is byte-identical to today; filter value goes through the
  pure escaping builder only.
- Fabric rows: the `databend` row names table/view counts and newest
  `ingested_at` across the v1.12 + v1.13 estate; `unconfigured` when
  `DATABEND_URL` is unset.
- Reconcile pair: clean sync ⇒ `match` per table; partial sync ⇒ the pair
  names the drifted table with both counts; the pair writes nothing.

## Wave W5 - gaps, rebuild proof in docs, and the ship gate (SPE-47821)

Enhancements: none new — closes the gaps W1-W4 recorded and ships.

Tasks: rebuild drill text updated to include the six new tables and five
views (drop `substrate_warehouse`, resync all sources incl. the Anda
read-only leg, coverage counts match sources); runbook §11 and the
data-planes v1.13 section landed (this plan's docs); ADR 0017 landed;
rollback proof restated (unset `DATABEND_URL` ⇒ every v1.13 surface
degrades fail-open, zero truth loss); ROADMAP v1.13 bullet + STATE v1.13
section present. Live container proof is **not** run by the lanes
(container-proof HITL): the orchestrator runs it later against the live
loopback container and records the result.

Done-when (W5):
- Runbook rebuild (§11) recreates all 13 tables + `wh_sync_runs` and all
  five views from sources alone (Anda leg read-only; Anda-down rebuild
  still succeeds with the three `wh_anda_*` tables empty and labelled).
- Docs set names one contract everywhere: 13 warehouse tables
  (`wh_events`, `wh_memory`, `wh_graph_nodes`, `wh_resources`, `wh_docs`,
  `wh_anchors`, `wh_sync_runs` + the six v1.13 tables), five views,
  `SUBSTRATE_DATABEND_FRESHNESS_S`, `{surface}`, SPE-47816 / SPE-47817-47821,
  the Notion v1.13 page.
- Rollback proof (documented, orchestrator-run live): unset `DATABEND_URL`
  ⇒ `not-configured` on every warehouse tool and the fabric row; no
  authoritative answer changes.

## Ship gate (HITL: quota-window)

1. **Code Actions review attempt first.** After the PR opens, attempt the
   review via Code Actions; record the attempt and its outcome verbatim
   (score/comments, or the exact unavailable/quota result). A review that
   did not run is recorded as not run — never as a pass.
2. **Quota-window path:** if the review quota is exhausted (or Code Actions
   review is otherwise unavailable), merge is manual on green CI under the
   recorded owner override — the v1.9/v1.11/Wave-E..H precedent — with the
   skip and its reason recorded in STATE.md and the PR. Green CI is still
   required; there is no merge on red.
3. **No deploy in this phase.** Merging ships code only. The live container
   proof (sync → view SELECTs → rebuild drill against `127.0.0.1:18000`) is
   run later by the orchestrator and recorded in STATE.md; until then the
   v1.13 live claims stay `pending container-proof`, not passed.
4. Outstanding GSD phases 46, 61, 66, 67, 68, 71, 74, 78 are untouched by
   this gate and remain operator-gated.
