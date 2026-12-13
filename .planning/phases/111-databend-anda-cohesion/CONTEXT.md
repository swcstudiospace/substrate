# Phase 111 CONTEXT — v1.16 Databend & Anda cohesion

- **Status:** Locked planning (code waves outstanding until the orchestrator verifies at join)
- **Date:** 2026-12-13
- **Milestone:** v1.16 — 20 features: 10 warehouse cohesion features (WH-1..WH-10) + 10 nexus cohesion features (NX-1..NX-10), over the v1.15 derived warehouse/nexus estate (ADR 0019). Schema totals (contract): **23 tables + 4 ALTERs + 29 views = 57 statements**.
- **Linear:** parent SPE-48201; W1 SPE-48202 (warehouse, Databend side), W2 SPE-48203 (nexus + service wiring/compliance/brief line), W3 SPE-48204 (probes + brief field), W4 SPE-48205 (ship gate + deploy + fabric proof + live sync/journal proofs; the SPE-48025-equivalent ship wave); predecessors SPE-47693 (v1.12 line), SPE-47816 (v1.13), SPE-47878 (v1.14), SPE-48021 (v1.15)
- **Notion:** https://app.notion.com/p/435bc1a0c7ae814e8d9fdc9131c3df34
- **Decision record:** ADR [0020](../../../docs/adr/0020-databend-anda-cohesion-v116.md) (cohesive cross-resource specializations; F2/F3 gate-only, no flip; cache reuses the Dragonfly generation pattern)
- **Runbook:** `docs/runbooks/databend-warehouse.md` §14 (v1.16 views/tables, journal paths + envs, cache class/gen, compliance checks, parity v3 fields, rebuild incl. the v1.16 estate, rollback unchanged)

Per-feature acceptance below is scored at phase verification (SUMMARY), not in this file. "Done-when" SQL/log checks are the evidence each feature must produce; column projections are confirm-at-join against the synced sources — the table, view, journal, cache, compliance, probe and field **names** in this CONTEXT are the contract and do not change without a CONTEXT+ADR update. No live-proof claims are made in this file: every live check is `pending post-merge proof` until the W4 records exist.

## Locked HITL decisions

- **`all20`** — all twenty features (WH-1..WH-10, NX-1..NX-10) are in scope, none deferred without a new operator decision.
- **Gate: score-or-quota-fallback** — the ship gate **enforces the Code Actions score when it runs**; on quota/infra failure the merge proceeds on green CI under the recorded owner override. A score that did not run is never claimed or faked.
- **F2/F3 gate-only, no flip** — `SUBSTRATE_WAREHOUSE_BRIEF` / `SUBSTRATE_WAREHOUSE_MEMORY_MERGE` stay default-`off`; this wave adds the `warehouse-shadow-parity` compliance evidence (WH-3) and no warehouse-backed byte change. Default-off is unchanged from ADR 0018/0019.

## Ambiguities resolved

- **Linear is authoritative** for feature/wave identity (SPE-48201 parent, SPE-48202..SPE-48205 waves) — where any other tracker or doc disagrees, Linear wins and the doc is fixed.
- **Ultrathink = mode-only, N/A-code:** Ultrathink-mode-audience features are consumed through the existing search/brief surfaces with no Ultrathink-mode code change in this phase; their acceptance is the warehouse/nexus read being correct and labelled, not new Ultrathink code.
- **Schema confirm-at-join** for: the emit kinds (`session` / `handoff` / `step_state` / `nexus`) behind the WH-1 views and the NX-6 join, and the NX-7 `latency_ms` ALTER feasibility on both stores. If an emit kind or an ALTER proves infeasible against the synced sources, SUMMARY records the negative finding with the evidence checked — no fabricated kind, column, or view.
- **Rubric scored in SUMMARY:** per-feature acceptance is scored at phase verification, not in CONTEXT. This file states done-when checks; SUMMARY records pass/fail per feature.

## Standing constraints (all waves, all features)

- **Derived warehouse only.** Databend stays a rebuildable, fail-open mirror (ADR 0016/0017/0018/0019 stand unchanged). No authoritative store changes role; rollback is unset `DATABEND_URL` (zero truth loss), and F2/F3 stay exactly as v1.15.
- **F2/F3 default-off unchanged this wave.** Both flags keep mode `off|shadow|enforce`, **default `off`**; WH-3 adds gate evidence only (ADR 0020).
- **Anda read-only legs.** The nexus legs read through the existing Anda plane client and the journal files below only — no Anda writes, no nexus mutations; Anda unconfigured/down or a journal absent ⇒ zero rows for that run with an honest `wh_sync_runs` status and labelled derived fallback, never a fabricated success (ADR 0017 A4 honesty, extended).
- **Journals fail-soft and append-only.** The three journal files are side files written by their producers; the sync only appends reads. A missing/unreadable journal is an honest zero-row leg, never a sync failure, and no lane truncates or rewrites a journal.
- **Cache fail-open.** The `warehouse` cache class is a serving optimisation only: cache down/unconfigured ⇒ the underlying read runs uncached and labelled; the sync's generation bump is fail-soft (a failed bump never fails the sync).
- **Store-lock:** only `packages/mcp-server/src` may contain store-specific SQL literals; `scripts/databend-sync.ts` (and the restore-drill script) stay clean — reads go through `planes/databend.ts` / `planes/databend-sources.ts`, registration only in scripts.
- **Redaction lock:** no new redaction functions or placeholder literals outside the sanctioned module; the sync redacts first and reuses the `scrub*` helpers + imported shared constant.
- **Cast ratchet:** no new unchecked casts (runtime narrowing only).
- **Env registry:** any new env read needs a `flag-registry.ts` row + `.env.example` line from the registry-owning lane; reuse existing names (`DATABEND_URL`, `SUBSTRATE_DATABEND_FRESHNESS_S`, …) where possible. Journal paths are read by env name with the locked defaults below — never hardcoded without the env override.
- Every new table carries `content_hash STRING` + `ingested_at TIMESTAMP`, dedupes by `content_hash`, is recorded per run in `wh_sync_runs`, and is synced redactor-first. Views are created by the sync after their source tables land, in the same run.

## Contract names (verbatim — do not rename)

- **New tables:** `wh_sync_dlq` (WH-5), `wh_anda_formation_queue` (NX-1), `wh_anda_salience` (NX-2), `wh_anda_fsm_transitions` (NX-4). `wh_anda_fsm_snapshots` (v1.15 NX-1) is extended by NX-4's healthz-loopback sampling, not recreated.
- **New views:** `wh_v_anda_sessions`, `wh_v_anda_decisions_daily`, `wh_v_swarm_handoffs` (WH-1 — spec'd in v1.15 as NX-3/NX-4/NX-6, never built; built here), `wh_v_sync_dlq_trend` (WH-5), `wh_v_graph_progress` (WH-6), `wh_v_resource_stale` (WH-7), `wh_v_corpus_lag` (WH-8), `wh_v_anchor_trend` (WH-9), `wh_v_handoff_formation` (NX-6), `wh_v_anda_recall_perf` (NX-7), `wh_v_anda_settlement_lag` (NX-9), `wh_v_anda_nexus_trend` (NX-10). Plus **WH_VIEWS parity**: the spec'd-vs-built view set is compared every run so a spec'd-but-unbuilt view is a named finding, never silent (the WH-1 gap class).
- **ALTERs (4 total per contract):** the NX-7 `latency_ms` pair — Greptime `anda_recall_runs` + warehouse `wh_anda_recall_runs` — is named here; the remaining ALTER targets are confirm-at-join against the synced schema. Totals: **23 tables + 4 ALTERs + 29 views = 57 statements** (count reconciliation against the synced estate is confirm-at-join; it renames nothing).
- **Cache contract (WH-2):** class `"warehouse"`, TTL 300, generation key `substrate:v1:gen:warehouse`; helper `warehouseCacheKey(gen,op,argsHash)` exported from `cache.ts`; the sync bumps the generation fail-soft after a successful write run.
- **Journal contracts (NX-1/NX-2/NX-4):** formation queue `$SUBSTRATE_ANDA_FORMATION_QUEUE_PATH` else `/var/lib/substrate/anda-formation-queue.jsonl`, lines `{id,surface,action,at}` → `wh_anda_formation_queue`; salience `$SUBSTRATE_ANDA_SALIENCE_PATH` else `/var/lib/substrate/anda-salience.jsonl`, lines `{id,surface,salience,space,at}` → `wh_anda_salience`; FSM transitions `$SUBSTRATE_ANDA_FSM_TRANSITION_PATH` else `/var/lib/substrate/anda-fsm-transitions.jsonl`, lines `{from,to,reason,at}` → `wh_anda_fsm_transitions` (+ `wh_anda_fsm_snapshots` via healthz loopback sampling).
- **Compliance:** `warehouse-shadow-parity` (WH-3), `anda-operations-budget` (NX-5) with gauge `ANDA_ERROR_BUDGET_MAX=0.05` in `fabric/types.ts`.
- **Probes:** `warehouseReconciliation` (WH-4), `andaHindsightAgreement` (NX-3), `andaLightragOverlap` (NX-8) — parity **v3** fields (runbook §14).
- **Brief field (WH-10):** `WarehouseBriefSnapshot.docsProvenanceMissing` + the brief line that surfaces it.

## Warehouse features (WH-1..WH-10)

### WH-1 — Anda/swarm views built + WH_VIEWS parity — `wh_v_anda_sessions`, `wh_v_anda_decisions_daily`, `wh_v_swarm_handoffs`

- **Audience:** Realm (primary), Ultrathink-mode + Swarm (co-audiences).
- **What:** close the v1.15 gap — these three views were spec'd (v1.15 NX-3/NX-4/NX-6) but never built. Build them over the synced Anda/event estate now, and add WH_VIEWS parity: every sync compares the spec'd view set against the built view set and names any spec-only view as a finding. Emit kinds (`session`/`handoff`) confirm-at-join.
- **Resources joined:** `wh_anda_recall_runs` + `wh_anda_fsm_snapshots` + `wh_anda_decisions` (sessions/decisions-daily); `wh_events` handoff kinds (swarm handoffs, index-shaped only — packet bodies never copied).
- **File targets:** `packages/mcp-server/src/planes/databend-sources.ts` (projections, confirm-at-join), `scripts/databend-sync.ts` (view creation + WH_VIEWS parity check after source tables land).
- **Acceptance:** all three views exist after one sync; WH_VIEWS parity reports zero spec-only views; counts reconcile with direct source SELECTs for the same window.
- **Done-when:** `SELECT count(*) FROM substrate_warehouse.wh_v_anda_sessions` / `wh_v_anda_decisions_daily` / `wh_v_swarm_handoffs` run against the live estate, and the sync log's WH_VIEWS parity line lists spec'd = built views with no unbuilt entry.

### WH-2 — Dragonfly cache class `warehouse` (TTL300, generation-bumped, service fail-open)

- **Audience:** Tools (primary), Core.
- **What:** a first-class `warehouse` cache class in the existing Dragonfly cache: TTL 300s, generation key `substrate:v1:gen:warehouse`, key helper `warehouseCacheKey(gen,op,argsHash)` exported from `cache.ts`. A successful sync bumps the generation (fail-soft) so stale warehouse reads expire by generation, not just TTL; the serving path is fail-open — cache down ⇒ uncached read, labelled, never an error surface.
- **Resources joined:** Dragonfly cache plane (existing client only — no new cache infrastructure, no new Redis command beyond the generation bump) + `planes/databend.ts` warehouse reads.
- **File targets:** `cache.ts` (class + `warehouseCacheKey` export — Lane 1), `packages/mcp-server/src/planes/databend.ts` (service wiring, W2), `scripts/databend-sync.ts` (fail-soft generation bump after a write run).
- **Acceptance:** class present with TTL 300 and the locked generation key; `warehouseCacheKey` deterministic per `(gen,op,argsHash)`; cache hit serves the cached warehouse answer, cache down serves the same answer uncached; a failed bump is logged and the sync still succeeds.
- **Done-when:** sync log shows the generation bump (or its honest fail-soft skip), and two consecutive identical warehouse reads show miss-then-hit in the cache log with byte-identical answers.

### WH-3 — Compliance `warehouse-shadow-parity` (F2/F3 gate-only, no flip)

- **Audience:** Core (primary), Tools.
- **What:** a compliance check proving the F2/F3 shadow posture is honest: shadow-mode warehouse bytes are compared against the non-warehouse answers they would replace, and the parity verdict is reported — evidence for a future operator decision, **not** a flip. Both flags stay default `off`; no served byte changes this wave.
- **Resources joined:** F2/F3 shadow outputs (`SUBSTRATE_WAREHOUSE_BRIEF` / `SUBSTRATE_WAREHOUSE_MEMORY_MERGE` legs) vs their source-plane answers; warehouse estate as the compared mirror.
- **File targets:** compliance builders (confirm-at-join home), `packages/mcp-server/src/planes/databend.ts` (shadow read surface, unchanged modes).
- **Acceptance:** the `warehouse-shadow-parity` row appears in the compliance answer with an honest pass/fail and both counts; with flags `off` it reports `not-applicable`-style honesty, never a fabricated pass; no flag default changes in any diff.
- **Done-when:** MCP `fabric_compliance` (or the confirm-at-join compliance surface) lists `warehouse-shadow-parity` with its verdict, and `SUBSTRATE_WAREHOUSE_BRIEF`/`SUBSTRATE_WAREHOUSE_MEMORY_MERGE` still default `off` in the deployed config.

### WH-4 — Parity probe `warehouseReconciliation`

- **Audience:** Core (primary), Swarm.
- **What:** a parity probe reconciling warehouse counts/freshness against source-plane counts per table, emitting the parity **v3** fields (per-resource match state, both counts, newest-ingest delta) — the probe form of the runbook parity procedure, so reconciliation is a fabric-visible verdict instead of a manual SELECT diff.
- **Resources joined:** every synced `wh_*` table vs its source plane (Anda/Hindsight/cache legs read-only through their plane clients).
- **File targets:** parity probe module (confirm-at-join home; probes lane, W3), `planes/databend-sources.ts` (read surface only).
- **Acceptance:** the probe reports every table in the 23-table estate exactly once with match or a named gap (table + both counts); a down source names drift-with-honest-status, never a silent skip or a false match.
- **Done-when:** a probe run log shows `warehouseReconciliation` verdicts for all 23 tables with v3 fields populated, and a deliberately stale scratch row is named as drift.

### WH-5 — Sync DLQ table + trend — `wh_sync_dlq`, `wh_v_sync_dlq_trend`

- **Audience:** Tools (primary), Core.
- **What:** the sync dead-letter queue becomes a warehouse citizen: failed sync items land in `wh_sync_dlq` (source DLQ read through its existing path, confirm-at-join), and `wh_v_sync_dlq_trend` trends failures per source/window so a quietly-failing leg is one SELECT.
- **Resources joined:** source DLQ (existing sync DLQ artefact) + `wh_sync_runs` statuses.
- **File targets:** `planes/databend-sources.ts` (DLQ leg; store-lock clean), `scripts/databend-sync.ts` (table + view creation, DLQ ingest).
- **Acceptance:** standard table contract (`content_hash`/`ingested_at`/dedupe/`wh_sync_runs` row); DLQ empty/absent ⇒ zero rows + honest status, sync continues; no raw failed-payload secrets in the DLQ mirror (redactor-first).
- **Done-when:** after a sync with a seeded failure, `SELECT source, failures FROM substrate_warehouse.wh_v_sync_dlq_trend` names the seeded source, and `wh_sync_dlq` holds the seeded row's hash.

### WH-6 — Graph progress view — `wh_v_graph_progress`

- **Audience:** Swarm (primary), Core.
- **What:** per-graph progress over the synced graph estate: steps done/total, open leases, blocked steps — "how far along is this graph" as one warehouse read instead of a fan-out.
- **Resources joined:** `wh_graph_nodes` + `wh_graph_steps` (+ `wh_v_graph_open_leases`/`wh_v_graph_blocked` cross-checks).
- **File targets:** `planes/databend-sources.ts`, `scripts/databend-sync.ts` (view creation).
- **Acceptance:** progress figures reconcile with direct counts over `wh_graph_steps` for the same graphs; an empty graph estate ⇒ empty view, not an error.
- **Done-when:** `SELECT graph_id, done, total, open_leases FROM substrate_warehouse.wh_v_graph_progress` runs live and its open-lease total equals the `wh_v_graph_open_leases` count.

### WH-7 — Resource staleness view — `wh_v_resource_stale`

- **Audience:** Core (primary), Tools.
- **What:** resources whose newest warehouse row is older than the freshness bound, named with their age — the stale-resources counterpart to WH-8's corpus lag, over the `wh_resources` estate.
- **Resources joined:** `wh_resources` (+ `wh_sync_runs` per-source finish times, D5 bound `SUBSTRATE_DATABEND_FRESHNESS_S`).
- **File targets:** `planes/databend-sources.ts`, `scripts/databend-sync.ts` (view creation).
- **Acceptance:** every named resource cross-checks by direct `wh_resources` SELECT for its newest `ingested_at`; never-synced resources are named `never-synced`, never a fabricated zero age.
- **Done-when:** `SELECT resource_id, age_s FROM substrate_warehouse.wh_v_resource_stale ORDER BY age_s DESC` lists only resources verifiably past the bound.

### WH-8 — Corpus lag view — `wh_v_corpus_lag`

- **Audience:** Realm (primary), Core.
- **What:** corpus freshness as one read: newest corpus ingest vs now (and vs the freshness bound), so "how stale is what search would answer from" is labelled before it is served.
- **Resources joined:** corpus-bearing tables (`wh_memory` / `wh_docs` newest `ingested_at`) + `wh_sync_runs`.
- **File targets:** `planes/databend-sources.ts`, `scripts/databend-sync.ts` (view creation).
- **Acceptance:** the lag figure matches `max(ingested_at)` for the corpus tables on the same sync; an unconfigured corpus names itself, never a fabricated zero lag.
- **Done-when:** `SELECT corpus, lag_s, stale FROM substrate_warehouse.wh_v_corpus_lag` returns the live lag and the `stale` flag agrees with the D5 bound for that lag.

### WH-9 — Anchor trend view — `wh_v_anchor_trend`

- **Audience:** Core (primary), Realm.
- **What:** anchor production as a trend (anchors per window over `wh_anchors`), extending v1.14's `wh_v_anchor_coverage` from expected-vs-present counting to a time series — a slowing anchor is a trend break, not a single missing hour.
- **Resources joined:** `wh_anchors` (+ `wh_v_anchor_coverage` cross-check).
- **File targets:** `planes/databend-sources.ts`, `scripts/databend-sync.ts` (view creation).
- **Acceptance:** per-window sums reconcile with `count()` over `wh_anchors` for the same windows; an empty anchors table ⇒ empty view, not an error.
- **Done-when:** `SELECT window_start, anchors FROM substrate_warehouse.wh_v_anchor_trend` sums to `SELECT count(*) FROM substrate_warehouse.wh_anchors`.

### WH-10 — Brief `docsProvenanceMissing` field + brief line

- **Audience:** Realm (primary), Ultrathink-mode.
- **What:** the brief snapshot gains `WarehouseBriefSnapshot.docsProvenanceMissing` (the Lane-3 field) and the brief renders its line when the count is present: "N docs are missing provenance" beside the v1.15 coverage field of the same name. Additive and honest — absent when not honestly computable, never a fabricated zero.
- **Resources joined:** `wh_v_docs_provenance_gap` count (v1.15 WH-4) read through `planes/databend.ts`.
- **File targets:** `WarehouseBriefSnapshot` type home (Lane 3 adds the field, W3), brief rendering (the WH-10 line, W2), `planes/databend.ts` (count read).
- **Acceptance:** brief count equals the `wh_v_docs_provenance_gap` count on the same sync; pre-v1.16 brief consumers see no shape break (optional field).
- **Done-when:** a brief taken after a sync carries the `docsProvenanceMissing` line with the same value as `SELECT count(*) FROM substrate_warehouse.wh_v_docs_provenance_gap`.

## Nexus features (NX-1..NX-10) — Anda cohesion, read-only throughout

### NX-1 — Formation queue journal — `wh_anda_formation_queue`

- **Audience:** Realm (primary), Swarm.
- **What:** formations waiting to settle become a warehouse read: the sync tails the formation-queue journal (`$SUBSTRATE_ANDA_FORMATION_QUEUE_PATH` else `/var/lib/substrate/anda-formation-queue.jsonl`, lines `{id,surface,action,at}`) **read-only** into `wh_anda_formation_queue`. Journal absent ⇒ zero rows + honest status (fail-soft).
- **Resources joined:** formation-queue journal file (producer-owned, append-only) + `wh_v_anda_formation_health` (v1.13) cross-check.
- **File targets:** `planes/databend-sources.ts` (journal leg — env-named path, redactor-first), `scripts/databend-sync.ts` (table + registration).
- **Acceptance:** standard table contract; malformed journal lines are skipped-and-counted, never fatal and never silently invented into rows; no journal write/truncate anywhere in the diff.
- **Done-when:** after a sync with the journal present, `SELECT count(*) FROM substrate_warehouse.wh_anda_formation_queue` equals the journal's valid-line count for the window, and the sync log names skipped malformed lines.

### NX-2 — Salience journal — `wh_anda_salience`

- **Audience:** Realm (primary), Core.
- **What:** salience scores become queryable history: the sync tails the salience journal (`$SUBSTRATE_ANDA_SALIENCE_PATH` else `/var/lib/substrate/anda-salience.jsonl`, lines `{id,surface,salience,space,at}`) **read-only** into `wh_anda_salience`. Fail-soft exactly as NX-1.
- **Resources joined:** salience journal file (producer-owned, append-only) + the synced memory estate (`wh_memory` surfaces cross-check).
- **File targets:** `planes/databend-sources.ts` (journal leg — env-named path, redactor-first), `scripts/databend-sync.ts` (table + registration).
- **Acceptance:** standard table contract; salience values are stored as synced (no rescoring, no invented defaults for absent fields — absent stays absent); journal down ⇒ honest zero rows.
- **Done-when:** after a sync with the journal present, `SELECT surface, max(salience) FROM substrate_warehouse.wh_anda_salience GROUP BY surface` runs live and matches the journal tail for the window.

### NX-3 — Parity probe `andaHindsightAgreement`

- **Audience:** Realm (primary), Ultrathink-mode.
- **What:** a parity probe comparing Anda recall/settlement answers against Hindsight bank answers for the same surfaces, emitting parity **v3** agreement fields — so "the nexus and the bank agree" is a measured verdict, read through existing surfaces (Ultrathink-mode consumption is N/A-code).
- **Resources joined:** synced Anda estate (`wh_anda_recall_runs`, `wh_anda_settlements`) vs Hindsight estate (`wh_hindsight_bank_stats`), both read-only through their plane clients.
- **File targets:** parity probe module (confirm-at-join home; probes lane, W3).
- **Acceptance:** the probe names its compared surfaces and both counts per surface; with either side down it reports `unavailable` honestly, never a fabricated agreement.
- **Done-when:** a probe run log shows `andaHindsightAgreement` v3 fields per surface with a match/gap verdict, and a forced-one-side-down run reports `unavailable` instead of `match`.

### NX-4 — FSM transitions journal + snapshots — `wh_anda_fsm_transitions`, `wh_anda_fsm_snapshots`

- **Audience:** Realm (primary), Core.
- **What:** FSM *history*, not just snapshots: the sync tails the transitions journal (`$SUBSTRATE_ANDA_FSM_TRANSITION_PATH` else `/var/lib/substrate/anda-fsm-transitions.jsonl`, lines `{from,to,reason,at}`) **read-only** into `wh_anda_fsm_transitions`, and extends `wh_anda_fsm_snapshots` (v1.15) with healthz-loopback sampling — snapshots taken only from the loopback `/healthz` surface, never a guessed state. Fail-soft as NX-1.
- **Resources joined:** FSM-transitions journal file + loopback `/healthz` Anda lifecycle surface + v1.15 `wh_anda_fsm_snapshots`.
- **File targets:** `planes/databend-sources.ts` (journal + healthz-loopback legs), `scripts/databend-sync.ts` (table + registration + snapshot extension).
- **Acceptance:** transition rows land verbatim-shaped (`from`/`to`/`reason`/`at` + standard columns); healthz sampling is loopback-only (a non-loopback healthz is refused, never sampled); journal down ⇒ honest zero rows, snapshots still honest-labelled.
- **Done-when:** after a sync, `SELECT from_state, to_state, count(*) FROM substrate_warehouse.wh_anda_fsm_transitions GROUP BY from_state, to_state` runs live, and the sync log shows the snapshot sampling source as loopback healthz.

### NX-5 — Compliance `anda-operations-budget` (gauge `ANDA_ERROR_BUDGET_MAX=0.05`)

- **Audience:** Core (primary), Tools.
- **What:** the Anda operations error budget becomes a compliance gauge: `ANDA_ERROR_BUDGET_MAX=0.05` in `fabric/types.ts`, and the `anda-operations-budget` check compares the live Anda operations error ratio against it — budget breach is a named compliance verdict, not a log line nobody reads.
- **Resources joined:** Anda plane `operations` counters (success/empty/error/degraded/cancelled, as surfaced by the fabric Anda row) vs the 0.05 gauge.
- **File targets:** `packages/mcp-server/src/fabric/types.ts` (gauge), compliance builders (confirm-at-join home) reading the Anda operations surface through `planes/anda.ts` only.
- **Acceptance:** the check reports ratio, budget and verdict; with Anda down it reports `unavailable` (never pass, never fabricated zeros presented as a pass); the gauge lives exactly once, in `fabric/types.ts`.
- **Done-when:** the compliance answer lists `anda-operations-budget` with `ratio ≤ 0.05` (or its honest breach/unavailable verdict) against the deployed Anda operations counters.

### NX-6 — Handoff/formation join view — `wh_v_handoff_formation`

- **Audience:** Swarm (primary), Realm.
- **What:** handoffs joined to formations: which handoffs fed which formations, over `wh_v_swarm_handoffs` (WH-1) × `wh_anda_formation_queue` (NX-1) — emit kinds (`handoff`/`nexus`) confirm-at-join. Index-shaped only; packet bodies never copied.
- **Resources joined:** `wh_v_swarm_handoffs` (WH-1) + `wh_anda_formation_queue` (NX-1), with `wh_v_anda_sessions` as the session cross-check.
- **File targets:** `planes/databend-sources.ts`, `scripts/databend-sync.ts` (view creation after NX-1 lands).
- **Acceptance:** every joined row names its handoff id and formation id from the sources; handoffs with no formation (and vice versa) are named, never silently dropped or fabricated into a join.
- **Done-when:** `SELECT count(*) FROM substrate_warehouse.wh_v_handoff_formation` reconciles with the direct join of the two source reads for the same sync window.

### NX-7 — Recall `latency_ms` — Greptime + warehouse ALTERs, `wh_v_anda_recall_perf`

- **Audience:** Realm (primary), Tools.
- **What:** recall latency becomes measurable: `latency_ms` is added to Greptime `anda_recall_runs` and to warehouse `wh_anda_recall_runs` (the named ALTER pair), synced read-only, and `wh_v_anda_recall_perf` summarises latency per window/source. ALTER feasibility on both stores is confirm-at-join — an infeasible ALTER records a negative finding in SUMMARY and lands no fake column.
- **Resources joined:** Greptime `anda_recall_runs` (source) → `wh_anda_recall_runs` (mirror) → `wh_v_anda_recall_perf`.
- **File targets:** `planes/databend-sources.ts` (Greptime leg projection incl. `latency_ms`), `scripts/databend-sync.ts` (warehouse ALTER + view creation); Greptime-side write of the column itself is the producing lane's confirm-at-join target.
- **Acceptance:** pre-ALTER rows read `latency_ms` absent/null honestly (never 0-as-measured); the perf view excludes null-latency rows from its percentiles and says so in its shape.
- **Done-when:** `SELECT window_start, p50_ms, p95_ms, n FROM substrate_warehouse.wh_v_anda_recall_perf` runs live with `n` counting only measured rows — or SUMMARY carries the ALTER-infeasibility negative finding and no `latency_ms` column exists anywhere.

### NX-8 — Parity probe `andaLightragOverlap`

- **Audience:** Realm (primary), Ultrathink-mode.
- **What:** a parity probe measuring overlap between Anda recall answers and LightRAG evidence for the same surfaces, emitting parity **v3** overlap fields — so corpus-vs-nexus agreement is measured, still read-only on both sides (Ultrathink-mode consumption is N/A-code).
- **Resources joined:** synced Anda estate (`wh_anda_recall_runs`) vs LightRAG evidence reads through its existing plane client.
- **File targets:** parity probe module (confirm-at-join home; probes lane, W3).
- **Acceptance:** overlap is reported with both denominators (Anda-side and LightRAG-side counts); either side down ⇒ `unavailable`, never a fabricated overlap figure; no new LightRAG or Anda read path is invented for the probe.
- **Done-when:** a probe run log shows `andaLightragOverlap` v3 fields per surface with both counts and the overlap verdict.

### NX-9 — Settlement lag view — `wh_v_anda_settlement_lag`

- **Audience:** Core (primary), Realm.
- **What:** settlement staleness as one read: newest Anda settlement ingest vs now (and vs the freshness bound) over `wh_anda_settlements` (v1.14) — named lag, named stale flag, never a fabricated zero.
- **Resources joined:** `wh_anda_settlements` + `wh_sync_runs` Anda-leg finish times.
- **File targets:** `planes/databend-sources.ts`, `scripts/databend-sync.ts` (view creation).
- **Acceptance:** lag matches `max(ingested_at)` over `wh_anda_settlements` on the same sync; Anda down at sync ⇒ the view names the lag honestly with the last honest status.
- **Done-when:** `SELECT lag_s, stale FROM substrate_warehouse.wh_v_anda_settlement_lag` returns the live lag and the `stale` flag agrees with the D5 bound.

### NX-10 — Nexus trend view — `wh_v_anda_nexus_trend`

- **Audience:** Realm (primary), Ultrathink-mode.
- **What:** the nexus estate as one trend: sessions/decisions/recalls/settlements per window over the synced Anda tables, so nexus activity (or its absence) is a time series instead of four separate dumps.
- **Resources joined:** `wh_anda_decisions` + `wh_anda_recall_runs` + `wh_anda_settlements` (+ `wh_v_anda_sessions` counts cross-check).
- **File targets:** `planes/databend-sources.ts`, `scripts/databend-sync.ts` (view creation).
- **Acceptance:** per-window totals reconcile with direct `count()`s over the three source tables for the same windows; an empty nexus estate ⇒ empty trend, not an error.
- **Done-when:** `SELECT window_start, decisions, recalls, settlements FROM substrate_warehouse.wh_v_anda_nexus_trend` sums per column to the source-table counts for the same windows.

## Waves

- **W1 (SPE-48202) warehouse:** WH-1..WH-10 on the Databend side (the three built views + WH_VIEWS parity, cache class/schema side, `warehouse-shadow-parity` surface, DLQ table/view, graph-progress/resource-stale/corpus-lag/anchor-trend views, brief-count read).
- **W2 (SPE-48203) nexus:** NX-1..NX-10 (journal legs + FSM transitions/snapshots, `anda-operations-budget` compliance, handoff/formation join, recall-latency ALTERs + perf view, settlement-lag and nexus-trend views) **plus** WH-2 service wiring, WH-3/NX-5 compliance surfacing, and the WH-10 brief line.
- **W3 (SPE-48204) probes:** WH-4 `warehouseReconciliation`, NX-3 `andaHindsightAgreement`, NX-8 `andaLightragOverlap` (parity v3 fields) **plus** the WH-10 `WarehouseBriefSnapshot.docsProvenanceMissing` field (Lane 3).
- **W4 (SPE-48205) ship:** ship gate (score-or-quota-fallback), deploy release, fabric proof, live sync + live journal proofs (formation/salience/FSM journals read end-to-end, cache class serving, compliance rows live) — all recorded in STATE.md/runbook §14 with honest pending states until run.

See `PLAN.md` for per-wave done-when checks and the post-merge sequence.
