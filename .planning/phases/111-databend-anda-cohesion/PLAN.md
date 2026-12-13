# Phase 111 PLAN — v1.16 Databend & Anda cohesion

- **Parent:** SPE-48201 · **Waves:** W1 SPE-48202 (warehouse, Databend side), W2 SPE-48203 (nexus NX-1..NX-10 + WH-2 service wiring + WH-3/NX-5 compliance + WH-10 line), W3 SPE-48204 (probes WH-4/NX-3/NX-8 + brief field), W4 SPE-48205 (ship gate + deploy + fabric proof + live sync/journal proofs — the SPE-48025-equivalent ship wave)
- **Contract:** `.planning/phases/111-databend-anda-cohesion/CONTEXT.md` (WH-1..WH-10, NX-1..NX-10, locked HITL `all20`, gate score-or-quota-fallback, F2/F3 gate-only/no-flip) and ADR [0020](../../../docs/adr/0020-databend-anda-cohesion-v116.md)
- **Predecessors:** SPE-47693 (v1.12 warehouse), SPE-47816 (v1.13 enhancements), SPE-47878 (v1.14 features), SPE-48021 (v1.15 specializations)
- **Notion:** https://app.notion.com/p/435bc1a0c7ae814e8d9fdc9131c3df34

Shared file targets across waves (confirm-at-join where noted): reads through
`packages/mcp-server/src/planes/databend.ts` / `planes/databend-sources.ts`
(Anda leg through `planes/anda.ts`, Hindsight leg through
`planes/hindsight.ts`, cache leg through the existing cache client, journal
legs reading the env-named journal paths fail-soft); registration/view
creation only in `scripts/databend-sync.ts` (store-lock clean); cache class +
`warehouseCacheKey(gen,op,argsHash)` exported from `cache.ts` (Lane 1);
gauge `ANDA_ERROR_BUDGET_MAX=0.05` in `fabric/types.ts`; any new env read
needs a `flag-registry.ts` row from the registry-owning lane. Schema totals:
23 tables + 4 ALTERs + 29 views = 57 statements.
Code lanes edit only, skip gates/formatters/tests/tsc; the orchestrator
verifies at join. No wave deploys, flips F2/F3, writes to Anda, or truncates
a journal in-wave — deploy and live proofs are W4 post-merge steps.

## W1 (SPE-48202) — Warehouse cohesion, Databend side: WH-1..WH-10

Tasks: build `wh_v_anda_sessions` / `wh_v_anda_decisions_daily` /
`wh_v_swarm_handoffs` (the v1.15 spec'd-never-built gap) plus the W1 views
(`wh_v_sync_dlq_trend` over new `wh_sync_dlq`, `wh_v_graph_progress`,
`wh_v_resource_stale`, `wh_v_corpus_lag`, `wh_v_anchor_trend`) and the
WH_VIEWS parity check in `scripts/databend-sync.ts`, after their source
tables land in the same run; source projections in `databend-sources.ts`;
WH-2's cache class/schema side in `cache.ts` (class `warehouse`, TTL 300,
gen key `substrate:v1:gen:warehouse`, `warehouseCacheKey(gen,op,argsHash)`
export); WH-3's `warehouse-shadow-parity` read surface (flags unchanged).

Per-feature done-when (full text in CONTEXT.md):

- **WH-1:** the three gap views SELECT live; WH_VIEWS parity line shows spec'd = built, zero spec-only views.
- **WH-2 (schema side):** class `warehouse` present, TTL 300, gen key `substrate:v1:gen:warehouse`; helper exported and deterministic; failed bump is fail-soft (service wiring lands in W2).
- **WH-3 (surface side):** shadow parity counts readable with both flags still default `off`; compliance row itself lands in W2.
- **WH-4:** deferred to W3 probes (probe module home confirm-at-join); W1 lands only the read surface it needs.
- **WH-5:** seeded DLQ failure is named by `wh_v_sync_dlq_trend` and held in `wh_sync_dlq`; empty DLQ ⇒ honest zero rows.
- **WH-6:** open-lease total in `wh_v_graph_progress` equals `wh_v_graph_open_leases`.
- **WH-7/WH-8:** named stale/lag rows cross-check against direct `max(ingested_at)` SELECTs; never-synced named, never fabricated zero.
- **WH-9:** trend sums equal `count()` over `wh_anchors`.
- **WH-10 (read side):** `wh_v_docs_provenance_gap` count readable through `planes/databend.ts` (brief field is W3, brief line is W2).

Exit: sync (orchestrator-verified at join) creates the W1 tables/views
in-run; `wh_sync_runs` records honest per-source statuses.

## W2 (SPE-48203) — Nexus cohesion + wiring/compliance/brief line: NX-1..NX-10, WH-2, WH-3, NX-5(compliance), WH-10 line

Tasks: journal legs in `databend-sources.ts` (formation queue NX-1,
salience NX-2, FSM transitions NX-4 — env-named paths, fail-soft,
append-only reads) through the locked file contracts; `wh_anda_fsm_snapshots`
healthz-loopback sampling extension; `wh_v_handoff_formation` (NX-6),
`wh_v_anda_settlement_lag` (NX-9), `wh_v_anda_nexus_trend` (NX-10) views;
NX-7 `latency_ms` ALTERs (Greptime `anda_recall_runs` + warehouse
`wh_anda_recall_runs`, feasibility confirm-at-join) + `wh_v_anda_recall_perf`;
WH-2 service wiring in `planes/databend.ts` (fail-open cached reads +
fail-soft generation bump in the sync); WH-3 `warehouse-shadow-parity` and
NX-5 `anda-operations-budget` (`ANDA_ERROR_BUDGET_MAX=0.05` in
`fabric/types.ts`) compliance rows; WH-10 brief line rendering
`docsProvenanceMissing`.

Per-feature done-when:

- **NX-1:** `wh_anda_formation_queue` count equals valid journal lines for the window; malformed lines skipped-and-counted in the log.
- **NX-2:** `wh_anda_salience` per-surface maxima match the journal tail; absent fields stay absent.
- **NX-3:** deferred to W3 probes (read surface only here).
- **NX-4:** `wh_anda_fsm_transitions` transition counts run live; snapshot sampling source logged as loopback healthz only.
- **NX-5:** compliance lists `anda-operations-budget` with ratio vs the 0.05 gauge; Anda down ⇒ `unavailable`.
- **NX-6:** `wh_v_handoff_formation` count reconciles with the direct WH-1 × NX-1 join; unjoined sides named.
- **NX-7:** `wh_v_anda_recall_perf` percentiles count measured rows only — or the ALTER-infeasibility negative finding is recorded and no column lands.
- **NX-8:** deferred to W3 probes (read surface only here).
- **NX-9/NX-10:** lag/trend SELECTs reconcile with direct source counts on the same sync.
- **WH-2 (wiring):** miss-then-hit with byte-identical answers; cache down ⇒ uncached labelled read; bump failure never fails sync.
- **WH-3:** `warehouse-shadow-parity` row live with honest verdict; both warehouse flags still default `off`.
- **WH-10 (line):** brief renders the `docsProvenanceMissing` line from the WH-1/W3 field when present (field itself is W3 Lane 3).

Exit: nexus estate synced read-only or honestly labelled empty per source
state; no Anda write path and no journal write/truncate in any diff
(store-lock + read-only grep at join).

## W3 (SPE-48204) — Probes + brief field: WH-4, NX-3, NX-8, WH-10 field

Tasks: parity probe modules (confirm-at-join homes) emitting parity **v3**
fields — `warehouseReconciliation` (WH-4, all 23 tables), `andaHindsightAgreement`
(NX-3), `andaLightragOverlap` (NX-8); Lane 3 adds
`WarehouseBriefSnapshot.docsProvenanceMissing` so the W2 brief line has its
field (ordering between the W2 line and the W3 field is confirm-at-join).

Per-feature done-when:

- **WH-4:** probe run lists all 23 tables once with v3 match/gap fields; a seeded stale row is named drift.
- **NX-3:** per-surface agreement verdicts with both counts; one side down ⇒ `unavailable`.
- **NX-8:** overlap reported with both denominators; either side down ⇒ `unavailable`.
- **WH-10 (field):** `WarehouseBriefSnapshot.docsProvenanceMissing` populated from `wh_v_docs_provenance_gap`; absent (never fabricated zero) when not computable; pre-v1.16 consumers unbroken.

Exit: all three probes emit v3 verdicts or honest `unavailable`; the brief
field is typed and populated or honestly absent per sync.

## W4 (SPE-48205) — Ship gate + deploy + fabric proof + live sync/journal proofs

Ship gate (in order):

1. **Review attempt (score-or-quota-fallback):** Code Actions review is attempted first on the PR. **When it runs, its score is enforced** — a failing score blocks. On quota/infra failure, merge on green CI under the recorded owner override; the fallback is recorded in STATE.md and never reported as a passed review. A score that did not run is never claimed or faked.
2. **Deploy release:** orchestrator deploys the merged release via the standing deploy path (preflight, atomic swap, health check) and records the release id in STATE.md + runbook §14.
3. **Fabric proof:** orchestrator proves the deployed estate: MCP `fabric_status` `databend` row reports the full v1.16 estate (23 tables + 29 views, counts/newest-ingest/freshness) and is `unconfigured` — never `ok` — with `DATABEND_URL` unset; compliance rows `warehouse-shadow-parity` and `anda-operations-budget` live with honest verdicts; the three probes (W3) run against the deployed release.
4. **Live sync + journal proofs:** one full sync (dry-run then real) against the live estate; the three journal legs read end-to-end (formation-queue, salience and FSM-transitions rows land in `wh_anda_formation_queue` / `wh_anda_salience` / `wh_anda_fsm_transitions`, or honest zero-row statuses are recorded when a journal is absent); WH-2 cache class serving (generation bumped by the sync); WH-1 views + WH_VIEWS parity line; NX-7 perf view (or its recorded negative finding). Until recorded here, v1.16 live claims are `pending post-merge proof`, not passed.

Rollback at any point: unset `DATABEND_URL` + restart (zero truth loss);
F2/F3 flags stay `off` throughout this wave; the journal files are
append-only side files — removal is optional and never required for
rollback (the warehouse tables simply stop gaining rows).

## Close-out

- SUMMARY scores WH-1..WH-10 and NX-1..NX-10 against their CONTEXT done-when checks (rubric scored in SUMMARY, per the locked ambiguity resolution), including any NX-7 ALTER-infeasibility outcome.
- STATE.md v1.16 section updated with the W4 records (release id, ship-gate outcome incl. enforce-vs-fallback, fabric proof, sync/journal proofs).
- Outstanding operator-gated phases (46, 61, 66, 67, 68, 71, 74, 78) are unchanged by this phase and are not planned, verified, or closed here.
