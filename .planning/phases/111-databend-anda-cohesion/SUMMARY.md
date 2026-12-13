# Phase 111 SUMMARY — Cohesive Databend + Anda specializations (v1.16, 20 features)

**Status:** Shipped — PR #347 merged `71d466d2`, deployed `release-20261213-71d466d2`; fabric/healthz proofs green, prod Greptime latency_ms landed, journals live and mirrored, gen bumped in Dragonfly. Record: STATE.md v1.16 deploy record + runbook §14.10.
**Linear:** parent SPE-48201; W1 SPE-48202, W2 SPE-48203, W3 SPE-48204, W4 SPE-48205.
**Notion:** https://app.notion.com/p/435bc1a0c7ae814e8d9fdc9131c3df34
**ADR:** docs/adr/0020-databend-anda-cohesion-v116.md · Runbook §14 · Plan: PLAN.md in this dir.

## The 20 features

### Warehouse cohesion (WH-1..WH-10)
1. **Missing v1.15 views built** — `wh_v_anda_sessions` (session.start/end kinds, NULL-open), `wh_v_anda_decisions_daily`, `wh_v_swarm_handoffs` (kind `handoff`). Live counts: sessions 8, decisions_daily 1, handoffs 0 (valid empty).
2. **Dragonfly warehouse-result cache** — cache class `warehouse` (TTL 300, gen key `substrate:v1:gen:warehouse`); sync bumps gen fail-soft at successful non-dry-run end (`warehouse_gen: bumped` observed live); service warehouse replies cached fail-open (keys via `warehouseCacheKey`).
3. **Shadow-parity compliance gate** — `warehouse-shadow-parity` check (PASS/NA only; no fact distinguishes disagreement from unavailability, counts in evidence). F2/F3 defaults unchanged (HITL gate-only).
4. **Cross-store reconciliation probe** — parity `warehouseReconciliation` (status table totals vs sampled kind counts, `sampled <= total` semantics documented). Live: `match:true` (41/41 surfaces probed).
5. **Sync DLQ mirror** — `wh_sync_dlq` + `wh_v_sync_dlq_trend` + `dlq` sync source (bounded, malformed counted, DLQ-audit excluded from prune). Live trend rows: 3 (incl. this milestone's two ALTER-failure entries — the mirror caught its own bring-up).
6. **Graph progress rollup** — `wh_v_graph_progress` (11 graphs; blocked_count documented as currently-unwritten vocabulary).
7. **Resource staleness** — `wh_v_resource_stale` (>90d per kind; live 0 rows).
8. **Corpus lag** — `wh_v_corpus_lag` per dataset (2 datasets).
9. **Anchor trend** — `wh_v_anchor_trend` over `wh_anchors` (8 rows).
10. **Brief provenance** — `WarehouseBriefSnapshot.docsProvenanceMissing` + brief line when >0 (service composition).

### Anda Nexus cohesion (NX-1..NX-10)
1. **Formation queue journal** — wiring appends enqueued/replayed/full/resolved/dead JSONL (`$SUBSTRATE_ANDA_FORMATION_QUEUE_PATH`, fail-soft) → `wh_anda_formation_queue`. Live queue now has a durable read path.
2. **Salience mirror** — journal at the `salienceFromReceipt` site → `wh_anda_salience`.
3. **Anda×Hindsight agreement probe** — parity `andaHindsightAgreement` (overlap@5, identity documented; live recorded null on probed surfaces where the anda leg returned 0 hits — logic unit-proven with fakes).
4. **FSM cohesion** — transition journal in `anda/fsm.ts` (synchronous append after flake fix; only actual state changes) → `wh_anda_fsm_transitions`; `wh_anda_fsm_snapshots` sampled from loopback `/healthz` anda entry by sync; `wh_v_anda_nexus_trend` over snapshots (no anda.* event kinds exist — verified).
5. **Error-budget compliance** — `anda-operations-budget` (gauge `ANDA_ERROR_BUDGET_MAX=0.05`).
6. **Handoff→formation linkage** — `wh_v_handoff_formation` (best-effort graph_id join, documented).
7. **Recall latency** — `latency_ms` measured in wiring compose path; Greptime `anda_recall_runs` gains the column (CREATE + fail-soft ALTER in migrate; syntax proven live on a scratch table pre-deploy); warehouse ALTER (split — Databend rejects combined ADD COLUMN; proven live) + `wh_v_anda_recall_perf`.
8. **Anda×LightRAG fusion probe** — parity `andaLightragOverlap` (same live-null caveat as NX-3).
9. **Settlement lag** — `wh_v_anda_settlement_lag` (cumulative backlog approximation documented).
10. **Nexus trend** — see NX-4 (`wh_v_anda_nexus_trend`).

Schema: **23 tables + 5 ALTER statements + 29 views = 58 statements** (combined latency+hit_count ALTER split after live rejection — the DLQ mirror recorded both failures).

## Verification (orchestrator, post-last-edit)
- `bunx tsc --noEmit` (env-scrubbed): clean. `bunx biome lint .`: 2 pre-existing infos.
- Targeted suites: **1810 pass**; only failures are the 4 sandbox-dropins offline-exposure tests that also fail locally on v1.15 (local systemd-analyze scoring artifact; CI passed them on PRs #345/#346 — CI is the arbiter).
- `bun run check:phase-close`: **PASS**.
- Live: sync all (2657 seen / 226 written / 0 failed, gen bumped); parity 41/41 with v3 fields recorded (`warehouseReconciliation.match=true`, operations flowing); all spot-checked views SELECT with real counts; Greptime ALTER syntax scratch-proven (200 + column present, scratch dropped).
- Join fixes applied during verification: entity-mangled generics in wiring.ts, fsm env type, dropped recall-floor import, sync test import clobber, TTL test expectations for the constant latency ALTER, NX-4 synchronous append (load flake), ALTER split, adjacency assertion.

## HITL locked (2026-12-13)
scope=all20 · gate=score-or-quota-fallback (enforce Code Actions score when it runs; quota resets Dec 14 — merge on green CI if infra-fail recurs, recorded, never a fake score) · F2/F3 gate-only (no default flip).

## Honest remainders
- Post-merge only: deploy release (Greptime migrate runs the latency ALTER at boot — watch warnings), fabric proof, journal files begin filling from the deployed wiring.
- NX-3/NX-8 live overlap values pending surfaces where the anda leg returns hits; probes record nulls honestly until then.
- `wh_v_anda_nexus_trend` reads snapshots, not events (no anda.* event kinds emitted).
