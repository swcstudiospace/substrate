# Roadmap: Agent Substrate

## Milestones

- ⚠️ **v1.0 build plan (phases 0-6 + 0.5)** — closed 2026-10-01 with known gaps. Archive: [milestones/v1.0-ROADMAP.md](milestones/v1.0-ROADMAP.md) · audit: [milestones/v1.0-MILESTONE-AUDIT.md](milestones/v1.0-MILESTONE-AUDIT.md)
- ✅ **v1.1 Swarm correlation, governed memory and orchestrate integrations** — Phases 7-10 with inserted 8.1, shipped 2026-10-07 (ADR 0001 S1 and S3). Archive: [milestones/v1.1-ROADMAP.md](milestones/v1.1-ROADMAP.md)
- ✅ **v1.2 Swarm leases, workspace install and lessons bank** — Phases 11-15, shipped 2026-10-08 (ADR 0001 S2, S4, SPE-5830). Archive: [milestones/v1.2-ROADMAP.md](milestones/v1.2-ROADMAP.md) · audit: [milestones/v1.2-MILESTONE-AUDIT.md](milestones/v1.2-MILESTONE-AUDIT.md)
- ⚠️ **v1.3 Build plan completion** — Phases 16–33; shipped 2026-10-11, closed 2026-10-21 with accepted debt (8 audit rows and 43 operator-gated live proofs). Closeout: [milestones/v1.3-CLOSEOUT.md](milestones/v1.3-CLOSEOUT.md) · tracking: [SPE-8292](https://linear.app/swcstudio/issue/SPE-8292/n7-final-ordered-execution-plan-in-waves)
- ✅ **v1.4 Substrate contract hardening** — Phases 34-36, completed 2026-10-24 (local, not published). Archive: [milestones/v1.4-ROADMAP.md](milestones/v1.4-ROADMAP.md) · audit: [milestones/v1.4-MILESTONE-AUDIT.md](milestones/v1.4-MILESTONE-AUDIT.md). Source: [.planning/uplift-7/MILESTONE-AUDIT.md](uplift-7/MILESTONE-AUDIT.md) rows 23-25.
- ⚠️ **v1.3.x Should-have hardening** — Phases 37-44; closed 2026-10-28 as an override closeout with accepted debt (audit status tech_debt): 44 passed; 37-43 verified in repo and still `human_needed` with live proofs pending; 40-43 accepted debt (2026-10-23); 37-39 closed by the operator's live-criteria waiver of 2026-10-25; D-D3 (restore drill and retirement of the old path) was never delivered in the repository. Archive: [milestones/v1.3.x-ROADMAP.md](milestones/v1.3.x-ROADMAP.md) · audit: [milestones/v1.3.x-MILESTONE-AUDIT.md](milestones/v1.3.x-MILESTONE-AUDIT.md)
- ⚠️ **v1.5 SOTA enhancements** — Phases 45-54; closed 2026-10-28 as an override closeout with accepted debt (audit status gaps_found). Phase 46 (verified 2026-10-28, `human_needed`): criterion 1 met in the repository; criterion 3 performed live in naive mode in Run 11 (2026-10-28); criterion 4 NOT met (no parity comparator exists); criterion 5 partial (cutover done, RAG-backend code removal gated); criteria 2 and 6 and the LightRAG graph and hybrid modes need per-run operator approval and a real LLM route. The owner accepted phase 46's open criteria (2, 4, 5, 6 and the graph and hybrid modes of 3) as debt on 2026-10-28, superseding for those items the statement of 2026-10-23 that phase 46 is not accepted as debt; SOTA-02 stays unsatisfied. Update 2026-12-24: the owner closed criterion 2 by attesting the 2026-10-25 empty-source check; the parity comparator exists (`parity-gate.ts`, no source data to gate) and the retired plane code is gone. Phases 52-54 merged to main (PRs #104 and #134, #136, #135; the drafts #109, #110 and #111 were closed and replaced). 45 and 47-50 accepted debt (2026-10-23); 51 complete (PR #108). Archive: [milestones/v1.5-ROADMAP.md](milestones/v1.5-ROADMAP.md) · audit: [milestones/v1.5-MILESTONE-AUDIT.md](milestones/v1.5-MILESTONE-AUDIT.md)
- ⚠️ **v1.6 Contextual Memory, Live Steering and Eternal Rollback** — Phases 55-62, planned 2026-10-26 (Ultrathink graph ut-mvp59le0-8815e6d1); closed 2026-10-28 as an override closeout with accepted debt (audit status gaps_found). Built 2026-10-26 and merged to main on 2026-10-28: PR #127 (phases 55 and 56), PRs #128 and #129 (phases 57 and 59-61) and PR #130 (phase 62); phase 58 merged as PR #137 (replaces #131, closed). Gap closure merged 2026-10-28: PR #147 (phase 58 criterion 2, verified passed 5/5), PR #150 (phase 59 criterion 5, verified human_needed 6/6 in the repository, live proofs operator-gated) and PRs #146 and #148 (phase 61: the checkpoint sequence lock, `substrate session hook`, trigger policy, printed host configuration); phase 61 criterion 3 stays partial because no host runs the hook until an operator installs the printed configuration (ADR 0007, D55-4), accepted as debt by the owner on 2026-10-28 together with phase 59's live proofs. Live steps (a LightRAG deploy, anchor funding and the anchor timer, any devnet send, production migrations) stay operator-gated. Discovery record: [milestones/v1.6-phases/55-migration-safety/CONTEXT.md](milestones/v1.6-phases/55-migration-safety/CONTEXT.md). Archive: [milestones/v1.6-ROADMAP.md](milestones/v1.6-ROADMAP.md) · audit: [milestones/v1.6-MILESTONE-AUDIT.md](milestones/v1.6-MILESTONE-AUDIT.md)
- 🚧 **v1.7 Docs Atlas, Self-Improving Context, Live Steering GA and Worktree Fleet** — Phases 63-70, defined 2026-10-29 (Run 14): ingest the documentation of every repository into the docs plane and keep it current, make the docs RAG learn from use, make Live Steering visible and cross-session, and manage many sessions' git worktrees. Phases 63-70 are shipped (PRs #177-#186 on 2026-10-29 and 2026-10-30; follow-ups #187-#193); phases 66, 67 and 68 are PARTIAL, every phase with a VERIFICATION record records gaps, and the milestone is not complete. Requirements: [REQUIREMENTS.md](milestones/v1.8-REQUIREMENTS.md). Audit: [milestones/v1.7-MILESTONE-AUDIT.md](milestones/v1.7-MILESTONE-AUDIT.md).
- ⚠️ **v1.8 Hardening: Multi-Session, Ledger Integrity, Degradation and Reconciliation** — Phases 71-78; closed 2026-11-22 as an override closeout with accepted debt (audit status gaps_found): 72, 73, 75 passed; 71/74/76/77/78 human_needed on operator-gated live proofs. Merged to main as PR #223 (8 Graph-Engineering features, squash b487b306). Archive: [milestones/v1.8-ROADMAP.md](milestones/v1.8-ROADMAP.md) · audit: [milestones/v1.8-MILESTONE-AUDIT.md](milestones/v1.8-MILESTONE-AUDIT.md). Known verification overrides: 50 newly acknowledged, 3 carried forward.
- ✅ **v1.9 Cross-Resource Enhancements & Quality Baseline (Wave 8)** — Phases 80-86; shipped 2026-11-28 as PR #229 (squash 4cd42fbd): DG-1a/DG-1b DragonflyDB Gate, E2 shared-context cache, E1 Live Steering multi-worktree, E3+E6 memory fabric/episodic, E4+E7 orchestration/Leader fencing, E5+E8 observability/replay-audit. All 7 verified passed (digests canonical at merge). Pre-existing full-suite reds unchanged from main; one Wave-8 regression fixed (redaction lock). Audit: [milestones/v1.9-MILESTONE-AUDIT.md](milestones/v1.9-MILESTONE-AUDIT.md). Archive: [milestones/v1.9-ROADMAP.md](milestones/v1.9-ROADMAP.md).
- ✅ **v1.10 zcode Integration** — Phases 87-91; 87/88/89 complete, 90 E2E partial (live twin leg operator-gated), 91 closeout merged as PR #235: zcode surface registration, hook-config target, projector probe, fixture tokens below secret-scan threshold.
- ✅ **v1.11 Live Fabric Interop (Wave 9) + Memory Fabric (Phases 92-99)** — Phases 92-99 merged as PR #236: projection contract, freshness, storage eval (partial: H1 caveat, Stage 2 pending), ephemeral test stack, backup + tested drill, retention governance, trace ids + drift, coverage baseline. All verified per-phase (unions green: 284/284, 842/842, 424/424, 356/356, 89/89; live off-box drill green; cold-boot verdicts deterministic). Phases 100-106 shipped 2026-11-28 as PR #232 (squash 00cba654): F1 live STATE reflection + T0 contract, F2 Hindsight relationships, F3 event-driven doc refresh, F4 multi-worktree sharing, F5 steering injection v2, F6 in-session recall, F7 15-repo ingest + steering proof. All 7 verified passed (106 via gap closure). Audit: [milestones/v1.11-MILESTONE-AUDIT.md](milestones/v1.11-MILESTONE-AUDIT.md). Archive: [milestones/v1.11-ROADMAP.md](milestones/v1.11-ROADMAP.md). Per-phase records: [milestones/v1.11-phases/](milestones/v1.11-phases/).
  Audited 2026-11-28 (milestone audit Wave 7, STATE.md): gates 94/94 + full-verify gap recorded; SVM verdict BUILT_NOT_DEPLOYED; NOT complete — 8 human_verify approvals, owner decisions (Phase 72 HARD-S2, corpus), Greptile trial-ended, and Wave-8 cleanup pending.
- 🚧 **v1.12 Databend Derived Warehouse (Phase 107)** — derived, fail-open SQL warehouse over the six-plane estate; authoritative stores unchanged (ADR 0016). Waves: W1 infra (digest-pinned loopback container, volume databend-data), W2 plane + fabric (DatabendClient contract, aux plane after tei), W3 ETL (sync into substrate_warehouse, dedupe by content_hash, wh_sync_runs), W4 query surface (warehouse_status / warehouse_search / warehouse_coverage, read-only fail-open), W5 cross-agent parity (same hits, same provenance, every surface), W6 gaps + ship (rebuild drill, rollback proof, docs set). Plan: [phases/107-databend-warehouse/PLAN.md](phases/107-databend-warehouse/PLAN.md); context: [phases/107-databend-warehouse/CONTEXT.md](phases/107-databend-warehouse/CONTEXT.md).

- 🚧 **v1.13 Databend & Anda enhancements (Phase 108)** — 13 enhancements over the v1.12 derived warehouse: D1-D5 (`wh_graph_edges`, `wh_graph_steps`, `wh_phase_state`, views `wh_v_memory_recent`/`wh_v_graph_open_leases`, freshness flag `SUBSTRATE_DATABEND_FRESHNESS_S`), A1-A4 (Anda as a **direct read-only** sync source into `wh_anda_decisions`, `wh_anda_recall_runs`, `wh_anda_formation` + `wh_v_anda_formation_health`, with labelled warehouse-view fallback — no Anda writes, no nexus mutations, ADR 0017), G1-G4 (`wh_v_steering`, `wh_v_loop_coverage`, `warehouse_search` opts `{surface}`, fabric rows + report-only reconcile pair). Authoritative stores unchanged; fail-open everywhere; no deploy (live container proof later by the orchestrator). Waves: W1 graph estate (SPE-47817), W2 phase/steering/loop views (SPE-47818), W3 Anda direct source (SPE-47819), W4 freshness + surface filter + fabric/reconcile (SPE-47820), W5 gaps + ship gate (SPE-47821); parent SPE-47816. Plan: [phases/108-databend-anda-enhancements/PLAN.md](phases/108-databend-anda-enhancements/PLAN.md); context: [phases/108-databend-anda-enhancements/CONTEXT.md](phases/108-databend-anda-enhancements/CONTEXT.md); Notion: https://app.notion.com/p/433bc1a0c7ae8147bf8fd6f1da398ecd
- 🚧 **v1.14 Databend & Anda features (Phase 109)** — 18 features over the v1.13 derived warehouse: F1/F4 new tables `wh_hindsight_bank_stats`/`wh_anda_settlements` (Hindsight and Anda read-only legs), F5-F9 views `wh_v_anda_recall_trend`/`wh_v_anchor_coverage`/`wh_v_error_burn`/`wh_v_resource_usage`/`wh_v_graph_blocked`, F2/F3 warehouse read flags `SUBSTRATE_WAREHOUSE_BRIEF`/`SUBSTRATE_WAREHOUSE_MEMORY_MERGE` (mode `off|shadow|enforce`, **default off** — default bytes unchanged), F10 search opts `{surface, kind}`, F11 coverage `docsStale`, F16 fabric rows for the 15-table + 10-view estate, F13 `substrate warehouse` CLI, F14 prune, F15 parity procedure, F12 backup units `substrate-databend-backup.service`/`.timer` (staged in-wave, **installed live post-merge**), F17 shadow telemetry + derived labelling, F18 rebuild/ship closure (ADR 0018). Authoritative stores unchanged; Anda/Hindsight read-only; fail-open everywhere; no in-phase deploy or install (post-merge proof by the orchestrator). Waves: W1 new tables (SPE-47879), W2 warehouse read flags (SPE-47880), W3 governance views (SPE-47881), W4 kind/docsStale/CLI/prune/fabric (SPE-47882), W5 backup units + parity + ship gate (SPE-47883); parent SPE-47878, predecessors SPE-47693/SPE-47816. Plan: [phases/109-databend-anda-features/PLAN.md](phases/109-databend-anda-features/PLAN.md); context: [phases/109-databend-anda-features/CONTEXT.md](phases/109-databend-anda-features/CONTEXT.md); Notion: https://app.notion.com/p/435bc1a0c7ae815a9bd4f71c69df6337
- 🚧 **v1.15 Databend & Anda specializations (Phase 110)** — 20 features over the v1.14 derived warehouse: warehouse WH-1..WH-10 (views `wh_v_ledger_chain`/`wh_v_sync_lag`/`wh_v_lease_turnover`/`wh_v_docs_provenance_gap`/`wh_v_anchor_event_gap`/`wh_v_hindsight_bank_trend`, table `wh_cache_snapshot`, coverage `docsProvenanceMissing`, prune units `substrate-databend-prune.service`/`.timer` (90d, staged in-wave, **installed live post-merge**), restore-drill script `scripts/databend-restore-drill.ts`, parity extension) and nexus NX-1..NX-10 (tables `wh_anda_fsm_snapshots` (+ conditional `wh_anda_formation_dead` if a durable sink is found at join), views `wh_v_anda_sessions`/`wh_v_anda_decisions_daily`/`wh_v_anda_recall_sources`/`wh_v_swarm_handoffs`, Hindsight loopback `:8888` repoint fail-soft either way (orchestrator post-merge), A4 honesty extension, fabric rows for the 17/18-table + 20-view estate, rebuild inclusion) (ADR 0019). Authoritative stores unchanged; Anda/Hindsight/cache read-only; F2/F3 default-off unchanged; fail-open everywhere; no in-wave deploy, install, or repoint (post-merge proof by the orchestrator). Waves: W1 warehouse (SPE-48022), W2 nexus (SPE-48023), W3 ops (SPE-48024), W4 ship + deploy + repoint + install proof (SPE-48025); parent SPE-48021, predecessors SPE-47693/SPE-47816/SPE-47878. Plan: [phases/110-databend-anda-specializations/PLAN.md](phases/110-databend-anda-specializations/PLAN.md); context: [phases/110-databend-anda-specializations/CONTEXT.md](phases/110-databend-anda-specializations/CONTEXT.md); Notion: https://app.notion.com/p/435bc1a0c7ae81e48509c2ca55fa30ea
- 🚧 **v1.16 Databend & Anda cohesion (Phase 111)** — 20 features over the v1.15 derived warehouse/nexus estate (ADR 0020): warehouse WH-1..WH-10 (views `wh_v_anda_sessions`/`wh_v_anda_decisions_daily`/`wh_v_swarm_handoffs` — v1.15 spec'd, never built, built here — plus WH_VIEWS parity, `wh_v_sync_dlq_trend` over new table `wh_sync_dlq`, `wh_v_graph_progress`, `wh_v_resource_stale`, `wh_v_corpus_lag`, `wh_v_anchor_trend`, Dragonfly cache class `warehouse` (TTL 300, gen `substrate:v1:gen:warehouse`, `warehouseCacheKey(gen,op,argsHash)`, sync bump fail-soft, fail-open serving), compliance `warehouse-shadow-parity` (F2/F3 **gate-only, no flip**, default `off` unchanged), probe `warehouseReconciliation`, brief `WarehouseBriefSnapshot.docsProvenanceMissing` + line) and nexus NX-1..NX-10 (journal legs — formation queue `$SUBSTRATE_ANDA_FORMATION_QUEUE_PATH` else `/var/lib/substrate/anda-formation-queue.jsonl` → `wh_anda_formation_queue`; salience `$SUBSTRATE_ANDA_SALIENCE_PATH` else `/var/lib/substrate/anda-salience.jsonl` → `wh_anda_salience`; FSM transitions `$SUBSTRATE_ANDA_FSM_TRANSITION_PATH` else `/var/lib/substrate/anda-fsm-transitions.jsonl` → `wh_anda_fsm_transitions` + `wh_anda_fsm_snapshots` healthz-loopback sampling — all read-only, fail-soft), compliance `anda-operations-budget` (gauge `ANDA_ERROR_BUDGET_MAX=0.05` in `fabric/types.ts`), probes `andaHindsightAgreement`/`andaLightragOverlap` (parity v3 fields), views `wh_v_handoff_formation`/`wh_v_anda_settlement_lag`/`wh_v_anda_nexus_trend`, recall `latency_ms` (Greptime + warehouse ALTERs → `wh_v_anda_recall_perf`). Schema totals: **23 tables + 4 ALTERs + 29 views = 57 statements**. Waves: W1 SPE-48202 (warehouse, Databend side), W2 SPE-48203 (nexus + WH-2 wiring + WH-3/NX-5 compliance + WH-10 line), W3 SPE-48204 (probes + brief field), W4 SPE-48205 (ship gate — score enforced when it runs, quota/infra fallback on green CI recorded — deploy + fabric proof + live sync/journal proofs). Parent SPE-48201; predecessors SPE-47693/SPE-47816/SPE-47878/SPE-48021. Plan: [phases/111-databend-anda-cohesion/PLAN.md](phases/111-databend-anda-cohesion/PLAN.md); context: [phases/111-databend-anda-cohesion/CONTEXT.md](phases/111-databend-anda-cohesion/CONTEXT.md). No live-proof claims — pending post-merge proof.
- 🚧 **v1.17 Memory fabric intelligence (Phases 112–118)** — 30 enhancements MF1–MF30 plus quality QR1–QR5 over the v1.16 estate, every behavior behind a flag that defaults off. On main: 112 (#350, dataplane foundations), 113 (#353, recall intelligence), 114 (#352, cognition wiring), 115 (#351, verifiable ledger), 116 (#354, learning loops and cache), 117 (#355, observability and self-learning; library only, not wired), 118 (#356, quality baseline, REVIEW.md), MF20 `as_of` (#357, verify-all), migration step 48 recovery (#358). MF7 closed (#372), MF8 closed (#370), MF14 closed (the MF14 producer PR, 2026-12-17). Open: partial MF16 only (the Nexus port has no exact read; closing needs a Nexus exact-read API or an owner waiver of milestone condition 3); live paths (NATS, Dragonfly Lua, Databend views, Nexus replay, devnet); 48 retained exports and the Medium and Low debt in the phase 118 review. Milestone archive on hold, pending MF16 or an explicit owner override.
- ✅ **v1.18 Memory fabric dataplanes and cognition (Phases 119–123)** — 30 new enhancements NF1–NF30 over the v1.17 estate: three derived planes (Qdrant vector, Redpanda stream, ClickHouse OLAP; ADR 0022), hybrid recall, cognition and analytics (ADR 0023), write guard, quota and a plane failover drill. Every behavior behind a flag that defaults off. On main: 119 (#361), 120 (#362), 121 (#363), 122 (#364), 123 (#365), each Muse 5/5 with green CI. 29 delivered, 1 partial (NF21: producer only). After the closeout: #367 wires MF28 and MF30 (v1.17 phase 117 remainder), #368 is the NF21 producer. Linear SPE-50867. Audit: [milestones/v1.18-MILESTONE-AUDIT.md](milestones/v1.18-MILESTONE-AUDIT.md). Archive held.
- 🚧 **v1.19 XFD cross-resource data & event fabric (Phases 129–138, PROPOSED 2026-12-21 — HITL Q1 and Q7 answered 2026-12-21: Linear spectrumwebco (SWC) parent SWC-670, phases SWC-671…SWC-680, features SWC-681…SWC-727 for XFD-01…XFD-47; merge at Muse 5/5 with green CI per `AGENTS.md`. Q2–Q6 and Q8 open.)** Audit (re-scored 2026-12-24): `gaps_found`, see [v1.19-MILESTONE-AUDIT.md](v1.19-MILESTONE-AUDIT.md) (implemented and statically verified: 68 satisfied, 14 gaps, 18 parked; phases 130–133, 135 and 137 not deployed; not completed). — 100 features XFD-01…XFD-100: NATS JetStream + outbox hardening, Apache Iceberg over Cloudflare R2, hosted TimescaleDB/DragonflyDB/Databend/SpacetimeDB placement (derived-only-to-cloud default), OpenTelemetry + Apache Superset, scoped UI-only XState (core FSM stays F22), Qdrant/Redpanda/ClickHouse live promotion incl. NF21 completion plus Solana devnet ledger events (anchoring stopped after 2026-11-28), MF16 Nexus exact-read decision, security/cost governance, Greptile-5/5-path delivery gates. Catalogue: [issue-programming/cross-resource-fabric-100.md](issue-programming/cross-resource-fabric-100.md) · audit/archive of v1.17 (MF16) and v1.18 (NF21) remain held pending XFD-71/XFD-61 or owner override. Phase 129 (event backbone, XFD-01…10) delivered 2026-12-21: `.planning/phases/129-xfd-event-backbone/SUMMARY.md`.
- 🚧 **v1.20 Huddle Continuum and operator programme (Phases 139–144 plus unnumbered programme items, opened 2026-12-24)**: in progress; nothing is verified or complete. Huddle plan: [milestones/v1.20-huddle-continuum.md](milestones/v1.20-huddle-continuum.md). See "v1.20" below.
- 🚧 **v1.21 New-host parity (Phases 145–151, opened 2026-12-27)**: status line, plane health, live steering and deploy safety after the host migration. Plan and Linear map: [milestones/v1.21-host-parity.md](milestones/v1.21-host-parity.md).
- 🚧 **v1.23 Continuum data plane v2 (Phases 156–166, opened 2026-12-28)**: tool-call receipts, three-level memory banks, context windows, hypertables, statecharts, live state, lakehouse and the 400-feature catalogue. All eleven phases are built (gap closure 2026-12-29); every VERIFICATION reads `human_needed` on owner steps, so the milestone is not complete. Plan: [milestones/v1.23-continuum-dataplane.md](milestones/v1.23-continuum-dataplane.md).
- ✅ **v1.24 Consolidated data mesh (Phases 167–171, opened 2026-12-29; completed 2026-12-30)**: ClickHouse and Redpanda tuning with a memory-fabric Superset dashboard, tool-call telemetry, `context_peek`, presence work boards with drift steering, tool nudges, dataset ownership and v1.23 debt. All five phases verified passed (170 and 171 live; 167–169 on the owner's reported owner checks of 2026-12-30). Audit: [milestones/v1.24-MILESTONE-AUDIT.md](milestones/v1.24-MILESTONE-AUDIT.md). Archive: [milestones/v1.24-ROADMAP.md](milestones/v1.24-ROADMAP.md) · phases: `milestones/v1.24-phases/`. Plan: [milestones/v1.24-consolidated-data-mesh.md](milestones/v1.24-consolidated-data-mesh.md).

<details>
<summary>⚠️ v1.0 build plan (Phases 0-6, with 0.5) — CLOSED 2026-10-01 with known gaps</summary>

- [x] Phase 0: Brief — complete and live
- Phase 0.5: Governance — closed in archive; see [MILESTONES.md](MILESTONES.md)
- Phase 1: Lane B — closed in archive; see [MILESTONES.md](MILESTONES.md)
- Phase 2: Claims and dispatch — closed in archive; see [MILESTONES.md](MILESTONES.md)
- Phase 3: Lane A — closed in archive; see [MILESTONES.md](MILESTONES.md)
- Phase 4: Skills — closed in archive; see [MILESTONES.md](MILESTONES.md)
- Phase 5: Docs and desktop — closed in archive; see [MILESTONES.md](MILESTONES.md)
- Phase 6: Ledger — closed in archive; see [MILESTONES.md](MILESTONES.md)

Phase details: [milestones/v1.0-ROADMAP.md](milestones/v1.0-ROADMAP.md) · audit: [milestones/v1.0-MILESTONE-AUDIT.md](milestones/v1.0-MILESTONE-AUDIT.md) · phase folders: `milestones/v1.0-phases/`

</details>

<details>
<summary>✅ v1.1 Swarm correlation, governed memory and orchestrate integrations (Phases 7-10, with 8.1) — SHIPPED 2026-10-07</summary>

- [x] Phase 7: Database structures (1/1 plans) — completed 2026-10-07
- [x] Phase 8: Memory structures (1/1 plans) — completed 2026-10-07
- [x] Phase 8.1: Version conflicts carry the standing version (INSERTED) (1/1 plans) — completed 2026-10-07
- [x] Phase 9: claude-ultrathink integration (1/1 plans) — completed 2026-10-07
- [x] Phase 10: Swarm orchestrate integration (1/1 plans) — completed 2026-10-07

Phase details: [milestones/v1.1-ROADMAP.md](milestones/v1.1-ROADMAP.md) · requirements: [milestones/v1.1-REQUIREMENTS.md](milestones/v1.1-REQUIREMENTS.md) · audit: [milestones/v1.1-MILESTONE-AUDIT.md](milestones/v1.1-MILESTONE-AUDIT.md) · phase folders: `milestones/v1.1-phases/`

</details>

<details>
<summary>✅ v1.2 Swarm leases, workspace install and lessons bank (Phases 11-15) — SHIPPED 2026-10-08</summary>

- [x] Phase 11: Lease authority (1/1 plans) — completed 2026-10-07
- [x] Phase 12: Swarm lease bridge (1/1 plans) — completed 2026-10-07
- [x] Phase 13: Signed handoffs (1/1 plans) — completed 2026-10-07
- [x] Phase 14: Workspace install (1/1 plans) — completed 2026-10-07
- [x] Phase 15: Lessons bank (1/1 plans) — completed 2026-10-07

Phase details: [milestones/v1.2-ROADMAP.md](milestones/v1.2-ROADMAP.md) · requirements: [milestones/v1.2-REQUIREMENTS.md](milestones/v1.2-REQUIREMENTS.md) · audit: [milestones/v1.2-MILESTONE-AUDIT.md](milestones/v1.2-MILESTONE-AUDIT.md) · phase folders: `milestones/v1.2-phases/`

</details>

### ⚠️ v1.3 Build plan completion (closed with accepted debt, 2026-10-21)

**Milestone Goal:** Land on `main` everything the Notion build plan still lacks, each part ending in a proof run for real: Linear-driven dispatch with mirrored claims, the docs and memory planes, the hourly Solana devnet anchor, the skills library with propose-only miners and Agent Cards, `desktop_run`, the Lane A host, and the deferred Phase 0 UAT.

Each phase ships as one pull request. Critical path: 16 → 18 → 19 → 20 → 23 → 24 → 31 → 32 → 33. Side chains: 18 → 21 → 22 → 25 → 26 (skills, then docs and memory); 18 → 27 → 28 → 29 (ledger, then Agent Cards, which also need 21); 17 and 18 → 30 (`desktop_run`, floating).

- [x] **Phase 16: Production parity and rehearsal harness** - Production `substrate-mcp` serves `main`, and an isolated twin exists for every later proof (completed 2026-10-08)
- [x] **Phase 17: Event vocabulary and audit policy** - Every v1.3 event source is mapped onto the existing kinds and surfaces before any of them ships (completed 2026-10-09)
- [x] **Phase 18: Guard rails and shared redactor** - One redactor, carrying the September rules and main's counter exemption, guards every publication path (completed 2026-10-09)
- [x] **Phase 19: Lane B collectors** - herdr, Muse and the Cursor `stop` hook emit from `main` under main's vocabulary, and each Muse repo carries a fresh brief (completed 2026-10-10)
- [x] **Phase 20: Production identity and Phase 0 UAT** - Every production client holds its own token, and the eight Phase 0 scenarios pass against `main` (completed 2026-10-10; rehearsal-first verified, live window operator-gated)
- [x] **Phase 21: skills_propose** - An authenticated surface can propose a skill as a PR on agent-skills, with secrets and duplicates refused (completed 2026-10-09; re-verified 2026-10-10 at e2ad4dc, 24/24, live PR deferred to Phase 22; re-verified 2026-10-11 at ed696ef, 24/24 stand)
- [x] **Phase 22: Skills sync, bridge and miners** - Mined skills reach every agent through propose, owner merge and sync, all from code on `main` (completed 2026-10-11)
- [x] **Phase 23: Claim mirror and DoD gate** - Linear and Notion follow every lease transition, and only the Definition-of-Done gate can mark an issue Done (completed 2026-10-09 via PR #36; verified 2026-10-10 at 60bd0c1, 30/30, live MIRROR-08 proof operator-gated; re-verified 2026-10-11 at ed696ef, 30/30 stand)
- [x] **Phase 24: substrate-dispatcher** - A `dispatch:hermes` label starts a lease-correct Hermes session on the issue's Graph ID in its own worktree (completed 2026-10-10 via PR #47; verified at 974557d, rehearsal scope green, live DISP-08 tail operator-gated)
- [x] **Phase 25: Docs search and ingest (RAG-backend)** - Agents get cited docs answers through the substrate, and ingest refuses secrets and unsourced pages (completed 2026-10-10 via PR #48; verified at 41cb616, rehearsal scope green, live G1-G4 tail operator-gated)
- [x] **Phase 26: Hindsight recall and Dragonfly cache** - Accepted memories are recalled across surfaces and repeated reads are cached, without slowing or staling the brief (completed 2026-10-10 via PR #49; verified at 059939e, rehearsal scope green, live G1-G4 tail operator-gated)
- [x] **Phase 27: Ledger primitives and ingest order** - Every closed hour has one deterministic Merkle root over its events in server ingest order (completed 2026-10-10 via PR #29; re-verified at 3754c6e, unit scope green, production v1.1.4 acceptance operator-gated; re-verified 2026-10-11 at ed696ef, 18/18 stand)
- [x] **Phase 28: Hourly anchor job and verify** - Each closed hour is anchored once on Solana devnet, and `verify` checks a graph against those anchors (completed 2026-10-09 via PR #35; verified at 35c8f5b, 20/20 must-haves, unit scope green, live L1-L10 tail operator-gated; re-verified 2026-10-11 at ed696ef, 20/20 stand)
- [x] **Phase 29: Agent Cards and teachable moments** - Each surface publishes a valid A2A Agent Card listing its accepted teachables, which sit inside anchored hours (completed 2026-10-11)
- [x] **Phase 30: desktop_run** - Authenticated agents drive the dedicated webtop through a closed, audited vocabulary (completed 2026-10-09 via PR #31; verified at f8af263, 12/12 must-haves, unit scope green, live pixel chain + N1 ladder operator-gated; re-verified 2026-10-11 at ed696ef, 12/12 stand, 30-06 reconciled complete-with-gated-remainder for 7/7)
- [x] **Phase 31: Lane A runtime: spike, packaging and VM host** - `substrate-host` runs from `main` with one agentos VM per Graph ID, inside the host's disk and port limits (completed 2026-10-11)
- [x] **Phase 32: Lane A host core** - A host task works its node under the `claude-code` lease, survives a restart and keeps credentials on the host (completed 2026-10-11)
- [x] **Phase 33: Lane A dispatch route and approvals** - `dispatch:claude-code` takes an issue to a gated Done through a Lane A VM, with human approval of permissions (completed 2026-10-11)

### ✅ v1.4 Substrate contract hardening (completed 2026-10-24, local, not published)

- [x] **Phase 34: Invalid-write round trip** - every client-input write surface refuses an invalid payload with zero rows persisted, proven in an isolated namespace.
- [x] **Phase 35: expected_version for skills and docs** - a stale skill or docs write is rejected with the memory contract's error; an absent field keeps today's behavior.
- [x] **Phase 36: Degraded-mode exactly-once replay** - a write carrying an idempotency key applies once across replays; the dependent client's queue is built or recorded as a decision.

### ⚠️ v1.3.x Should-have hardening (closed with accepted debt, 2026-10-28)

- [x] **Phase 37: LANEB** - graph inference from worktree path. Code in repo. Accepted as debt by the operator on 2026-10-25 (waiver); live criteria open.
- [x] **Phase 38: MIRROR** - mirror graph edges into Linear relations and outcomes into evidence. Code in repo. Accepted as debt by the operator on 2026-10-25 (waiver); live criteria open.
- [x] **Phase 39: DISPATCH** - signed handoff packet and coord drift scan before launch. Code in repo. Accepted as debt by the operator on 2026-10-25 (waiver); live criteria open.
- [x] **Phase 40: DOCS-MEMORY** - memory plane consolidation; D-D1 amends DOCS-04 to allow brief recall (decided 2026-10-21). Code on main (PR #92). Accepted as debt by the operator on 2026-10-23; live restore drill and approval open (D-D3). Criterion 3 is the narrower scope the owner accepted on 2026-10-22.
- [x] **Phase 41: ANCHOR** - anchor evidence and teachables. Code on main (PR #93, commit 3466c508). Accepted as debt by the operator on 2026-10-23; live devnet proof open.
- [x] **Phase 42: SKILL-CARD** - skills_list audit trail and the F-D4 re-ingest item. Code on main (PR #94). Accepted as debt by the operator on 2026-10-23; live host fast-forward open.
- [x] **Phase 43: LANE-A** - sandbox egress allowlist and task re-adoption. Complete (PR #97). Accepted as debt by the operator on 2026-10-23; live egress and restart proof open.
- [x] **Phase 44: UAT** - repeatable UAT script against any SUBSTRATE_URL. Complete (PR #95); verification passed.

### ⚠️ v1.5 SOTA enhancements (closed with accepted debt, 2026-10-28)

- [x] **Phase 45: Railway Resource Orchestrator** - budget ceiling $50 per month, confirmed 2026-10-21 (uplift-7/BLOCKING-UNKNOWNS.md item 8). Accepted as debt on 2026-10-23; live Railway proof open.
- [ ] **Phase 46: LightRAG hybrid RAG with Hindsight context and the RAG-backend migration** - re-scoped 2026-10-23 by operator decision; the migration waves run inside this phase and are not accepted as debt.
- [x] **Phase 47: GreptimeDB + Dragonfly Predictive Analytics & Cache** - SLO burn forecasting and pattern-based cache pre-warming. Accepted as debt on 2026-10-23; live warm-up proof open.
- [x] **Phase 48: TailscaleDB Secure Unified Proxy Layer** - zero-trust database access through one Tailscale proxy with RBAC, audit and pooling. Accepted as debt on 2026-10-23; live forwarders and cutover open.
- [x] **Phase 49: Hindsight Graph Memory with Greptime Events** - graph-structured Hindsight memory with causal recall. Accepted as debt on 2026-10-23; live ledger proof open.
- [x] **Phase 50: Dragonfly Pub/Sub for Real-time Events** - real-time event propagation and event-driven cache invalidation (event-driven cache invalidation narrowed out of scope by the owner on 2026-10-22, D50-e). Accepted as debt on 2026-10-23; live subscription and wake-up latency open.
- [x] **Phase 51: Enterprise Unified Resource Fabric** - one MCP interface across all six resources, depends on phases 45 and 48
- [x] **Phase 52: GSD-Core planning index and cross-session awareness core** - file-first index, session presence and read-only planning tools (Complete: PR #104 merged 2026-10-27 and PR #134 merged 2026-10-28)
- [x] **Phase 53: Steering, conflict control and checkpoint/resume** - audited steering inbox, conflict events and resumable checkpoints (Complete: PR #136, replaced draft #110, merged 2026-10-28)
- [x] **Phase 54: Planning observability and migration inventory** - phase-transition metrics, session STATES and the Railway migration inventory (Complete: PR #135, replaced draft #111, merged 2026-10-28)

### ⚠️ v1.6 Contextual Memory, Live Steering and Eternal Rollback (closed with accepted debt, 2026-10-28; merged to main as PRs #127-#130 and #137; only phase 61 keeps a partial criterion (3); operator-gated live steps open)

- [x] **Phase 55: Migration safety, session event vocabulary and the v1.6 baseline** - contract-tested index migrations, the checkpoint and rollback ledger vocabulary, and the milestone discovery record. Merged in PR #127 (2026-10-28); criteria 1-5 met in repo; production rehearsal operator-run.
- [x] **Phase 56: LightRAG client contract alignment and storage topology** - the client matches upstream v1.5.x and can never emit a clear-all; the hosting topology is decided. No deploy. Merged in PR #127 (2026-10-28); criteria 1-7 met in repo; a P0 clear-all hazard fixed.
- [x] **Phase 57: Tandem memory, LightRAG with Hindsight, with provenance and forget** - shared join keys, merged cited answers, a forget primitive and a cross-store consistency verifier. Merged in PRs #128 and #129 (2026-10-28); flags default off; two live-only items unverified.
- [x] **Phase 58: Live session steering for multi-day GSD-Core sessions** - durable and delivered directives, multi-day liveness, a GSD position model (depends on phases 52-54, now on main). Merged in PR #137 (replaces #131; 2026-10-28); PR #147 (2026-10-28) merged the one state model for `docs_steering_session` and the steering inbox, which closed criterion 2; VERIFICATION passed, 5 of 5, on main 2026-10-28.
- [x] **Phase 59: Eternal logging, verifiable checkpoint and rollback events on Solana devnet** - Merkle inclusion proofs against the anchored hourly root, signer rotation, devnet reset detection. Roots only. Merged in PRs #128 and #129 (2026-10-28); criterion 5 closed by PR #150 (the guarded, operator-run re-anchor executor and the verifier pointer; nothing was sent to any cluster); VERIFICATION human_needed, 6 of 6 criteria met in the repository; live anchoring, key funding, the timer and any devnet send operator-gated.
- [x] **Phase 60: Eternal Memory Knowledge Nexus** - verifiable, versioned memory records and deterministic capsules, informed by Anda and KIP concepts. Merged in PRs #128 and #129 (2026-10-28); criteria 1-4 met in repo; the `ledger-archive` bucket is operator-gated.
- [ ] **Phase 61: Session rollback to an exact chat moment with file revert** - journaled, verified restore through a CLI, memory supersession and an append-only rollback event (depends on phases 55, 57-59). Merged in PRs #128 and #129 (2026-10-28), with PR #146 (checkpoint sequence lock) and PR #148 (`substrate session hook`, trigger policy, printed host configuration, write-ahead pending journal); criterion 3 still partial: no host installs or fires the hook until an operator installs the printed configuration (ADR 0007, D55-4).
- [x] **Phase 62: Soak, runbooks and v1.6 close** - a simulated multi-day run, runbooks and ADRs, and the milestone audit. Merged in PR #130 (2026-10-28); soak, runbooks, ADRs 0004-0007 and the audit are written; completing the milestone is an operator decision.

### 🚧 v1.7 Docs Atlas, Self-Improving Context, Live Steering GA and Worktree Fleet (defined 2026-10-29; phases shipped 2026-10-29 to 2026-10-30; not complete: owner decisions open)

- [x] **Phase 63: Corpus Atlas** - scan, classify and de-duplicate the documentation of every repository on the VPS, in GitHub and in the Greptile knowledge bases, and ingest it in bulk with provenance, deletes and one manifest. Shipped in PR #177 (2026-10-29); gaps_found: no live ingest.
- [x] **Phase 64: Embedding fabric** - a TEI client with a Dragonfly cache, a fabric resource and near-duplicate detection. Shipped in PRs #179 and #183 (2026-10-29); gaps_found: TEI never contacted live.
- [x] **Phase 65: Doc Watch** - documentation changes reach the docs plane on their own: git hooks, a filesystem watcher, a reconcile timer and manifest-backed state. Shipped in PR #186 (2026-10-30); gaps_found: no reconcile timer exists, and the planning state is not yet in the manifest; operator installs the triggers (none is installed).
- [ ] **Phase 66: Docs Reflect** - retrieval telemetry, feedback, authority scores, supersession, digests and gap detection make the docs RAG learn from use. Shipped in PR #184 (2026-10-30); repo gaps closed (5f705aab, ff7a7b9f) except the per-process state bound (60s feedback / 30s manifest propagation by design); plane-score capture, live reflect and migration rehearsal are operator-gated. PARTIAL.
- [ ] **Phase 67: Live Steering GA** - a steering command and view, cross-session context digests, brief sections, durable session state, the `checkpoint_hint` reader and a long poll. Repo gaps closed (dfd7a2f0, 37e4063b; durable restart hint via step 45 in b9ecd215). PARTIAL: the host hook install and live delivery to a real session are operator-gated; the long poll has its own slots (`LongPollSlots` in admission.ts).
- [ ] **Phase 68: Worktree Fleet** - a worktree registry found through git, safe pruning, conflict forecasts, a disk floor and brief warnings for overlapping sessions. Repo gaps closed (45550f94): dispatcher roots, report entry point, disk floor, no-origin trust. `prune` and `guard` call the workspace guard, and the owner accepted the 300-pair conflict bound (2026-12-24). PARTIAL: the merge-back check-then-note can still race across worktrees or hosts.
- [x] **Phase 69: Doc Proofs** - a Merkle root over the corpus recorded in the ledger so the hourly devnet anchor covers it, with inclusion proofs and verification. Shipped in PR #181 (2026-10-29); gaps_found: no anchored hour yet.
- [x] **Phase 70: Docs SLO and eval** - a self-supervised golden set, an offline CI harness, SLO metrics, a docs lint and the operator runbook. Shipped in PR #182 (2026-10-30); gaps_found: the baseline is self-supervised and reads 1.0 on every metric, so it cannot show retrieval quality.

### ⚠️ v1.8 Hardening: Multi-Session, Ledger Integrity, Degradation and Reconciliation (closed with accepted debt, 2026-11-22)

Eight phases from the round-15 discovery. Owner decisions (2026-10-30): all eight features accepted; unkeyed steering commands keep working unchanged. Dependencies: 72 and 77 need 71; 76 shares the ledger write path with 73; 78 needs 73, 75 and 76. Operator-gated and not run by this milestone: deploy, Railway writes, devnet sends, anchor funding, hook and timer installs, the LightRAG LLM route, production bulk ingest.
Closeout: merged 2026-11-21 as PR #223 after a full green local gate (12615 pass / 0 fail). Unsatisfied: HARD-S1 (PG restart suites), HARD-R1 (migration-43 rehearsal), HARD-R3 (systemd/claim/scope), HARD-H1 (PG replay + migrations 44-45), HARD-H2 (unit install + pair-scheduling) — all recorded in v1.8-MILESTONE-AUDIT.md and STATE.md Deferred Items; resume via /gsd:verify-work 71, 74, 76, 77, 78.

- [ ] **Phase 71: Multi-Session boundary** - steering and session context bound to the owning surface
- [x] **Phase 72: Repo allowlist and scoped credentials** - a session addresses only allowlisted repositories (ported from gsd/v18-p72-rebased in merge 082e653a; verification passed 7/7, re-verified 2026-11-19)
- [x] **Phase 73: Ledger tamper evidence** - rewrites, reorders and tail truncation detected and anchored (merged to main as PR #201, 83779a1d)
- [ ] **Phase 74: Cross-repo compensating actions** - failed multi-repo writes undo completed steps. Engine landed (96d451a4): branch fan-out with durable steps and compensation. Route exists (`cross_repo_fanout` mcp.ts:1681, `POST /cross-repo/fanout` server.ts:1843, admission/route-policy/observe wired); verification human_needed only for migration step 43 rehearsal (operator-gated).
- [x] **Phase 75: DragonflyDB degradation** - the cache breaker degrades reads to the authoritative store (merged to main as PR #200, 3c465dc1)
- [x] **Phase 76: Telemetry buffer and dead-letter** - failed event writes buffered, retried and dead-lettered (f3e6798b; claim-withdrawal policy and buffer paths in systemd are operator-gated)
- [x] **Phase 77: Steering idempotency and ordering** - keyed commands apply once; unkeyed commands unchanged (c26b1ef3 in process; b9ecd215 durable via migrations 44 and 45, the rehearsal is operator-gated)
- [ ] **Phase 78: Cross-layer reconciliation** - ledger, index and cache drift reported, never auto-repaired. memory.forget pair compared and repaired via confirmed plan; graph pairs implemented in cross-layer-reconcile-pairs.ts (index->ledger detection-only, cache->index confirmed-plan repair), scheduled only when SUBSTRATE_RECONCILE_GRAPHS names graphs. Unit staged under infra/vps, not installed (operator gate).

### ✅ v1.9 Cross-Resource Enhancements & Quality Baseline (Wave 8) (shipped 2026-11-28, PR #229)

- [x] **Phase 80: DG-1a DragonflyDB Gate probe and readiness check** - readiness probe (ok/degraded/unavailable/unconfigured) as fabric dragonfly truth + healthz body (verified passed 9/10, live INFO excerpt captured)
- [x] **Phase 81: DG-1b DragonflyDB Gate implement-or-document decision** - DECISION: implement; SUBSTRATE_DRAGONFLY_GATE (off|enforce, default off, fail-open) blocks E2 serving on unavailable/unconfigured (verified passed 6/6)
- [x] **Phase 82: E2 Dragonfly shared-context cache** - namespaced context/output/recall cache, per-kind TTL, Lua claim-once, tested durable fallback (verified passed 6/6)
- [x] **Phase 83: E1 Live Steering multi-worktree sessions** - SessionRegistry view, single-operator CLI, deterministic conflict detect (verified passed 6/6)
- [x] **Phase 84: E3 unified memory fabric + E6 episodic memory** - Hindsight-owner routing, provenance-only LightRAG join, episodic supersession chains (verified passed 6/6)
- [x] **Phase 85: E4 orchestration + E7 Leader fencing** - namespaced delegation handoffs, epoch-fenced writes, TTL queue with dead-letter surfacing (verified passed 5/5)
- [x] **Phase 86: E5 observability + E8 replay/audit** - correlation threading, burn detector, read-only replay, mirrored summaries (verified passed 5/5)

### 🚧 v1.11 Live Fabric Interop (Wave 9)

- [x] **Phase 100: F1 live STATE reflection** - post-write hook ingests STATE.md + phase transitions to LightRAG; freshness SLI keeps states-as-docs current in realtime (completed 2026-11-28)
- [x] **Phase 101: F2 Hindsight relationship learning** - cross-file/markdown relations (imports, refs, phase deps) learned into Hindsight banks; recall carries relationship context (completed 2026-11-28)
- [x] **Phase 102: F3 Greptime event-driven doc refresh** - agent_events file/change events trigger debounced LightRAG re-ingest; coalesced, DLQ on failure (completed 2026-11-28)
- [x] **Phase 103: F4 multi-worktree/project state sharing** - SessionRegistry snapshot read API across worktrees/graphs for realtime cross-agent reads (completed 2026-11-28)
- [x] **Phase 104: F5 Live Session Steering injection v2** - event-driven TODO injection with subscription filters, idempotency and ordering (builds on steering + registry) (completed 2026-11-28)
- [x] **Phase 105: F6 in-session recall** - on-demand recall during sessions with provenance and latency budget (completed 2026-11-28)
- [x] **Phase 106: F7 15-repo ingest verification + steering test** - ingest all 15 repos, prove realtime markdown→state→session steering updates (completed 2026-11-28)

### 🚧 v1.20 Huddle Continuum and operator programme (opened 2026-12-24)

Huddle Continuum, phases 139–144 ([plan](milestones/v1.20-huddle-continuum.md)). Merged; verified 2026-12-28 by the SI Waves W4.1 lane (per-phase VERIFICATION records under each phase directory; STATE.md, "SI Waves W4.1 verification"): phases 140–143 pass, phase 139 is partial (its 24-hour soak was never recorded; HC-04 to HC-06 are owner steps), and phase 144 stays open:

- 139 live fabric repair: HC-01..03 merged (#536). The 24-hour probe check, the largest burn source and HC-04..06 (deploy, sign-ins) are operator steps.
- 140 Delta threads as a data plane: HC-10..13 merged (#501).
- 141 wake and steering: HC-20 (#497), HC-22 (#517), HC-21 and HC-23 (#537) merged.
- 142 huddle wake leg (runners-upgrade W1, 2026-12-28): `woken` counts turns taken, never notices held; huddle posts wake with a huddle notice naming `huddle_say`. Merged #580, deployed release-20261228-6687e3d, live-proven (huddle hd-b74fe184b432be24: omp turned with no human relay, `woken: 1`). Record: phases/142-huddle-wake-leg/.
- 145 degraded legs announce themselves (runners-upgrade W4, 2026-12-28): **DELIVERED** — PR #583 merged as ce04ef39, deployed as release-20261228-ce04ef39 (preflight enforce pass 6/4/0); live acceptance quoted in the summary: healthy docs_search backend=index degraded=false; controlled 1 ms-budget timeout served by Hindsight with backend=hindsight, degraded=true, reason naming the deadline. Review outcome stated exactly in the summary (genuine 5/5 on the original authored head; merged on all-green CI under the 2026-12-25 ruling, no 5/5 claimed for the merged head). Plan: phases/145-degraded-legs-announce/145-01-PLAN.md. Summary: phases/145-degraded-legs-announce/145-01-SUMMARY.md.
- 142 huddle continuum: HC-30..33 merged (#504).
- 143 recall: HC-40 merged (#534), behind `SUBSTRATE_HUDDLE_RECALL`.
- 144 Web3 within what can run: open (#477, #481, separate sessions); HC-52 and HC-53 are owner decisions.

Programme items merged 2026-12-24/25, each behind a flag that defaults off unless noted. Merged with CI green; where the automated review stayed below 5/5, the owner override left the remaining findings in a PR comment.

| Item | PR | Switch |
|---|---|---|
| Guest tenants with fail-closed isolation | #519 | `SUBSTRATE_GUEST_TENANTS` |
| Delta invites and operator messages | #517 | `SUBSTRATE_DELTA_INVITEES`, `SUBSTRATE_DELTA_OPERATORS` |
| LightRAG removal; corpus into the Postgres document index | #518 | `SUBSTRATE_DOCS_BACKEND=index` |
| OpenWiki ingest of the repository and planning records | #516 | `SUBSTRATE_OPENWIKI` |
| Distributed Hindsight banks with one-hop recall | #524 | `HINDSIGHT_BANK_TOPOLOGY` |
| Second-chain EVM anchoring with breakers and quorum | #521 | `SUBSTRATE_EVM_ANCHOR`, `SUBSTRATE_ANCHOR_QUORUM` |
| Agentic Langfuse maintenance | #523 | `LANGFUSE_MAINT_APPLY` |
| SpacetimeDB presence and huddle board | #520 | `SUBSTRATE_SPACETIME` |
| Cloud-account items (Iceberg legs, Superset alerts and sign-in) | #522 | see `docs/runbooks/cloud-accounts.md` |
| 51 crossover insights | #525, #527, #538 | `SUBSTRATE_INSIGHTS` |
| MF16 exact read (closes the v1.17 MF16 gap in code) | #515 | `SUBSTRATE_ANDA_EXACT_READ` |
| Durable session-provider dispatch over JetStream | #508 | `BRIDGE_NATS_URL_FILE` |
| Code quality: checked JSON boundaries; casts and suppressions down | #533 | none |

### Unison enhancements for coordinated operation of Hindsight, LightRAG, DragonflyDB, GreptimeDB and TimescaleDB (SPE-34076, SPE-34079)

Targeted at Graph Engineering for unison. References v1.5 SOTA enhancements (phases 46,47,49,50,51,57) and cross-layer work (phase 78).

#### Data flow, indexing, retrieval patterns for Graph Engineering

Data planes (from data-planes.md): GreptimeDB for events/ledger (append-only with hash/prev chain, 180d hot); TimescaleDB for index/coordination (plain Postgres tables including graph tables: graph_index, graph_nodes with claimed_by/lease_id/lease_expires_at/lease_epoch, graph_edges, graph_steps, graph_bindings, plus governance memory_*); DragonflyDB as read-through cache only (brief 300s, memory search 600s, graph view 60s; fail-open on down); Hindsight for memory/recall (sub-<surface> banks written after governance gate accepted, recalled across surfaces with source); LightRAG for documents + planning graph (indexes three sources: .planning markdown, repository docs, agent-skills SKILL.md; re-indexed on merge/change; retrieval hybrid by default with Hindsight context: `context: true`; naive mode pending real LLM for graph/hybrid).

Three coordinated graphed tagged uplifted structures (data, coordination, uplift):
- **Data graphed**: event chain (Greptime), graph tables (Timescale), docs/planning graph (LightRAG), memory banks (Hindsight), cache entries (Dragonfly).
- **Coordination graphed**: node leases and handoffs on the graph (see below); drift scan comparing tree/trail/claims; fabric aggregating status across dragonfly, timescaledb-index, greptime, lightrag, hindsight, tei, proxy, corpus.
- **Uplift graphed**: SOTA patterns (hybrid RAG+Hindsight from phase 46/57, graph memory with Greptime events phase 49, predictive analytics+cache phase 47, pub/sub phase 50, enterprise fabric phase 51); planning index (phase 52); eternal rollback/checkpoints (v1.6 phases 59,61); cross-layer reconciliation (phase 78).

Retrieval: `docs_search` from LightRAG hybrid + Hindsight context; `memory_search` merges index rows with derived Hindsight hits (plus provenance/forget); `graph_get` from Timescale graph tables; cache covers brief/memory/graph.

Indexing: LightRAG re-ingests on hash change/merge trigger; Timescale index-store migrations and sweeps; Hindsight retain after gate.

#### Coordination layers for unison

From coordination.md: Node leases (`graph_claim` etc. use lease_id fencing, epoch CAS on Postgres clock, holder=(surface,session_id), TTL 900s default, heartbeat inside TTL); signed handoff packets (goal/files/dod/blockers/prev_event_hash signed with HMAC-SHA256 over SUBSTRATE_HANDOFF_KEY, anchored to ledger); `coord_drift_scan` compares three records (git HEAD tree, ledger trail, index claims/leases) reporting findings like git.tip_unlogged, ledger.commit_unknown_to_git, lease.expired etc.

From fabric (phase 51, status.ts): one read-only view of resources including Dragonfly, timescaledb-index, greptime, lightrag, hindsight + proxy + corpus + tei; states ok/degraded/unavailable/unconfigured; deterministic suggestions in optimize, compliance checks.

Dragonfly event bus (hints for wake-up, not invalidation; ledger is source of truth); Tailscale unified proxy (phase 48) for Greptime/Dragonfly/Timescale with RBAC/audit/pooling (operator cutover gated).

#### Impact parity for long sessions

Supports multi-day GSD-Core sessions (v1.6: phases 55-62 Contextual Memory, Live Steering and Eternal Rollback). Eternal logging/verifiable checkpoints/rollback events anchored to Solana (phase 59); session steering for durable directives (phase 58); tandem LightRAG+Hindsight with provenance/forget (phase 57); parity harness (phase 16) and RAG parity gates (phase 46) for consistent behavior; cache bump scopes (legacy/narrow) and recall snapshots bound staleness for long-running impact; cross-layer reconciliation reports drift (ledger/index/cache) without auto-repair; brief recall and cache ensure cross-session context parity without slowing brief.

Adopts SOTA patterns (from 7-SOTA-ENHANCEMENTS.md and v1.5): hybrid search, graph memory, predictive cache, pub/sub, unified fabric for the coordinated planes.

#### Graceful degradation mechanisms (retry, fallback, state-preservation) for session continuity in long Graph Engineering sessions (SPE-34079)

Unison resources (Hindsight, LightRAG, DragonflyDB, GreptimeDB, TimescaleDB) provide retry, fallback and state-preservation so long-running Graph Engineering sessions (multi-day GSD from v1.6, high-volume graph ops) retain continuity when individual planes degrade. Mechanisms are implemented in the plane gates, cache, coordination primitives and fabric; they are fail-open where safe and preserve authoritative state.

- **Retry**: Per-plane `CircuitBreaker` (greptime/index/cache/hindsight/lightrag + tei aux) in `@substrate/observability` opens after `failureThreshold` consecutive failures (env `SUBSTRATE_BREAKER_FAILURES`, default 5), enters half-open after `openMs` (default 30s) to admit exactly one probe. `callPlane` returns `BreakerOpenError` with `retryAfterMs` (no call made); callers back off or surface the wait. Handoffs and outbox replays carry explicit retry with idempotency keys; no blind auto-retries (prevents storms). Cache connect uses bounded cooldown, zero reconnect retries inside one request.

- **Fallback**: On breaker open or plane error, `ReadThroughCache.getOrLoad` falls straight through to `request.load()` (authoritative store: Timescale index for graph/memory, Greptime ledger, LightRAG/Hindsight for docs/recall). Every cache miss/error, Dragonfly down (phase 75 explicit "the cache breaker degrades reads to the authoritative store"), or other plane outage degrades the answer (e.g. brief returns `""` or last-good snapshot within 1.5s budget; search/memory/graph return degraded/empty with logged reason). Fabric reports `degraded`/`unavailable`/`unconfigured` states; `fabric_optimize` suggests actions from evidence. Substrate outage never blocks a prompt (`fetchBrief` bounded). Dragonfly event bus and wake hints are best-effort only (ledger is source of truth).

- **State-preservation for continuity**: 
  - **Snapshots**: `brief-snapshot` (generation-free, last complete brief) and `recall-snapshot` serve last-good during degraded compose (SWR when enabled); restart drops them but source re-composes.
  - **Leases & handoffs** (coordination.md): `graph_claim`/`heartbeat`/`release`/`complete` use `lease_id` + epoch CAS fencing on Postgres; holder=(surface,session_id); signed handoff packets (goal/files/dod/blockers/prev_event_hash + HMAC) preserve full context across agent/session handoff; `lease_handover` recorded; lapsed leases become free without reviving stale state.
  - **Drift & reconciliation**: `coord_drift_scan` compares git/ledger/index live; cross-layer pairs report (never auto-repair) ledger/index/cache drift.
  - **Generations & tags**: bumped on writes; stale generations force bypass to source until advanced; graph/lease epochs and uplift revs tag data for verifiable parity in long sessions.
  - **Eternal + checkpoints** (v1.6): anchored rollback events, durable steering, session state in index preserve position across restarts/outages; handoff prev hash anchors the trail.

Together these ensure that when e.g. Dragonfly degrades, Graph Engineering sessions continue with authoritative data/coordination state, bounded staleness, no lost leases or unlogged work, and the same observable impact as the non-degraded path. References: cache.ts (degraded fallthrough, snapshots), breaker.ts (CircuitBreaker, BreakerOpenError), data-planes.md (fail-through contract), coordination.md (leases/handoffs/drift), phase 75 (Dragonfly degradation), fabric (status), v1.6 eternal/rollback (state preservation). Unison resources inherit the same gates and snapshots.

#### Impact parity structures for three coordinated graphed tagged uplifted structures (data, coordination, uplift) supporting long high-volume Graph Engineering sessions (SPE-34079)

Three coordinated graphed tagged uplifted structures realize impact parity (consistent observable results, state fidelity and performance under load) for long high-volume Graph Engineering sessions:

- **Data graphed (tagged uplifted)**: The event chain in GreptimeDB (append-only hash/prev, 180d hot) and graph tables in TimescaleDB (graph_* with lease/epoch tags) plus LightRAG planning/docs graph, Hindsight memory banks and Dragonfly cache entries are tagged at write (e.g. event seq, graph_epoch, uplift rev) and uplifted from prior SOTA phases. In long high-volume sessions, Merkle-anchored parity + bounded staleness (via cache TTLs and recall snapshots) ensures retrievals (docs_search, memory_search, graph_get) produce identical impact as baseline even after days and thousands of graph ops.

- **Coordination graphed (tagged uplifted)**: Node leases/handoffs (graph_claim etc with lease_id, holder=(surface,session), epoch CAS on Postgres, TTL 900s) and drift scans (coord_drift_scan comparing git/ledger/index) plus fabric status view are tagged with session/epoch and uplifted from v1.6 eternal and v1.8 cross-layer. Supports high-volume Graph Engineering by fencing concurrent claims and detecting/reporting drift (e.g. lease.expired, ledger.commit_unknown_to_git) without allowing parity loss over long sessions; heartbeats and signed packets keep coordination impact stable.

- **Uplift graphed (tagged uplifted)**: Uplift from SOTA (hybrid RAG+Hindsight, graph memory+Greptime, predictive+cache, pub/sub, enterprise fabric from phases 46-51,57), planning index (52), eternal rollback/checkpoints (59,61), cross-layer reconciliation (78) are tagged for versioned parity and applied to the data/coordination graphs. For long high-volume sessions this delivers uplifted consistent impact: no regression in recall quality, rollback fidelity or cache behavior; cross-layer reports close parity loops; enables sustained Graph Engineering without degradation.

These tagged uplifted structures (per clarif q2) together support long high-volume Graph Engineering sessions by enforcing impact parity end-to-end: data writes preserve verifiability, coordination maintains authoritative graph state, uplift carries forward proven patterns. References SPE-34079, v1.9 Unison.

## Phase Details

### Phase 16: Production parity and rehearsal harness

**Goal**: Production `substrate-mcp` serves the code on `main`, and every later proof has an isolated twin of it to rehearse against before anything live runs.
**Depends on**: Nothing (first v1.3 phase)
**Repos**: agent-substrate (rehearsal harness, `infra/vps` unit files, runbook)
**Requirements**: [FOUND-01, FOUND-03]
**Success Criteria** (what must be TRUE):

  1. One command starts main's `substrate-mcp` on a scratch port against scratch Postgres and GreptimeDB with configurable surface tokens, and one command tears it down.
  2. With `SUBSTRATE_URL` pointed at the harness, a brief, an emit and a claim succeed, and the production stores receive no row from the run.
  3. After the operator's approved window, the PID of `substrate-mcp.service` owns `127.0.0.1:7410`, the unit has stopped restarting, and `/healthz` answers from `main`.
  4. A runbook records the parity check (unit PID owns the port, `/healthz` answers) and its rollback, and running the check read-only reproduces criterion 3.

**Proof**: The harness is proven in isolation: start, brief, emit, claim, tear down, with production row counts unchanged. Parity needs the live system: the operator retires the stray process in an approved window (agents do not kill processes), and the check afterwards is read-only (`systemctl`, `ss`, `/healthz`).
**Plans**: TBD
- [x] 16-01-PLAN.md
- [x] 16-02-PLAN.md
- [x] 16-03-PLAN.md
- [x] 16-04-PLAN.md
- [x] 16-05-PLAN.md

### Phase 17: Event vocabulary and audit policy

**Goal**: Every event source v1.3 adds lands on the existing vocabulary, decided and documented once in a reviewed PR, so no later phase adds an event kind; the audit policy records whether each planned tool fails open or closed.
**Depends on**: Phase 16
**Repos**: agent-substrate (`packages/mcp-server`, `packages/audit`, `docs/`)
**Requirements**: [FOUND-02]
**Success Criteria** (what must be TRUE):

  1. A mapping document names, for each new v1.3 event source (herdr, Muse, Cursor `stop`, skills propose, docs ingest, desktop actions, anchoring, teachables), the existing kind and the surface it uses; host jobs (anchor, skills sync, dispatcher) use the one added system surface `substrate`.
  2. `EVENT_KINDS` is identical to its v1.2 value, `SURFACES` equals the v1.2 list plus `substrate` only, and against the Phase 16 harness one sample event per mapped source is stored with zero refusals.
  3. A phase-close check runs `packages/mcp-server/src/store-lock.test.ts` and diffs `EVENT_KINDS` against v1.2, and it passes on this phase and is part of every later phase's verification.
  4. `packages/audit/src/policy.ts` records fail-open or fail-closed for every MCP tool v1.3 plans to add (`skills_propose`, `docs_search`, `docs_ingest`, `graph_find`, `issue_get`, `desktop_run` and any recall tool), and a policy test fails when a planned tool has no entry or has the opposite decision.

**Proof**: Isolated, against the Phase 16 harness: the sample emits and the phase-close check. No live system.
**Plans**: TBD
- [x] 17-01-PLAN.md
- [x] 17-02-PLAN.md
- [x] 17-03-PLAN.md

### Phase 18: Guard rails and shared redactor

**Goal**: One redactor protects every v1.3 publication path: the collectors, `docs_ingest`, `skills_propose` and anything anchored all import it, and it keeps main's counter exemption.
**Depends on**: Phase 16
**Repos**: agent-substrate (`packages/mcp-server/src/redact.ts`, store-lock and repo checks)
**Requirements**: [LANEB-06]
**Success Criteria** (what must be TRUE):

  1. main's `redact.ts` redacts every September D-04 pattern, with one test per rule, and still leaves `COUNTER_KEY` counts such as `input_tokens` unredacted.
  2. The skill-content redaction and scan come from the same module, and a repo check fails when any package redacts through anything other than it, so Phases 19, 21, 25 and 28 inherit the shared redactor.

**Proof**: Isolated: `redact.test.ts` over a fixture corpus with one planted secret per rule, plus the repo check. No live system.
**Plans**: TBD

  2. A repeatable UAT script runs all eight scenarios from `milestones/v1.0-phases/00-brief/0-UAT.md` against any `SUBSTRATE_URL`, with expectations updated to today's surface, and records pass or fail with evidence per scenario.
  3. Scenario 5 passes: Claude Code's `substrate` MCP entry names its token variable, and `ultrathink-kickoff` registers each new graph through `graph_register`.
  4. Scenario 6 passes: the Cursor hooks, including `stop`, and the git post-commit collector are installed and emit live.

**Proof**: Needs the live system in an operator-approved window: token switch-on and scenarios 2, 3, 5 and 6 run against production. Scenarios 1, 4, 7 and 8 run on the Phase 16 harness; scenario 7 (outage) uses a scratch instance and never stops production.
**Plans**: TBD
- [x] 20-01-PLAN.md
- [x] 20-02-PLAN.md
- [x] 20-03-PLAN.md
- [x] 20-04-PLAN.md
- [x] 20-05-PLAN.md
- [x] 20-06-PLAN.md

### Phase 21: skills_propose

**Goal**: Any authenticated surface can propose a skill and get a reviewable PR on `swcstudiospace/agent-skills`, and nothing secret, malformed or duplicate gets through.
**Depends on**: Phase 17, Phase 18
**Repos**: agent-substrate (`packages/mcp-server` skills, `packages/cli`)
**Requirements**: [SKILL-01]
**Success Criteria** (what must be TRUE):

  1. `skills_propose` over MCP, `POST /skills/propose` and `substrate skills propose` accept a valid skill from a token-authenticated surface and open branch `skill/<surface>/<name>-<ts>-<hex>` with a PR through `gh`, after checking the origin and without force-pushing.
  2. A bad name, path or frontmatter is refused, a planted secret is refused after redaction and scan, and identical content resubmitted answers `existing`, `declined` or `unchanged` instead of opening a second PR.
  3. An anonymous call is refused, and the tool is registered in `mcp.ts`, `observe.ts` and the audit policy.

**Proof**: Isolated, against the Phase 16 harness with an injected runner and a throwaway repository. The first real PR on agent-skills is Phase 22's live proof.
**Plans**: TBD
- [x] 21-01-PLAN.md
- [x] 21-02-PLAN.md
- [x] 21-03-PLAN.md
- [x] 21-04-PLAN.md
- [x] 21-05-PLAN.md
- [x] 21-06-PLAN.md

### Phase 22: Skills sync, bridge and miners

**Goal**: A skill mined anywhere on the host becomes a PR, never a direct publish, and once the owner merges it every agent sees it within one sync tick, all from code on `main`.
**Depends on**: Phase 21 (the route before its clients), Phase 19 (Cursor transcripts), Phase 20 (production identity)
**Repos**: agent-substrate (`packages/projector`, `packages/miner`, `infra/vps`), agent-skills (dirty-tree fix); Hermes cron and skill-autonomy configuration on the host
**Requirements**: [SKILL-02, SKILL-03, SKILL-04, SKILL-05, SKILL-07]
**Success Criteria** (what must be TRUE):

  1. `substrate-skills-sync`, run from `main`, fast-forwards `/root/agent-skills` and projects symlinks for Claude Code, Grok Build, `.agents` (Cursor), Muse and the OpenClaw roots with backup and restore; a dirty, off-branch or diverged checkout is refused with a `warning` event.
  2. The Hermes bridge, every 5 minutes, drains `~/.hermes/pending/skills` and the Omp and Grok queues into `skills_propose` after 120 s of quiet and deletes a queued record only on a final reply.
  3. No miner publishes directly: skill-autonomy posts to `/skills/propose` (or stages), the Omp extension intercepts `manage_skill` and `learn`, and Hermes `skill_manage` output goes pending → bridge.
  4. The hourly Hermes miner runs main's code, skips the model run on an unchanged hour, proposes at most 3 skills, and leaves `skills.write_approval` and `memory.write_approval` true.
  5. A skill mined from a Cursor session is proposed as a PR, merged by the owner, and within one sync tick (≤ 5 min) appears in Claude Code and Grok Build with neither agent's config changed; both timers and the cron run green.

**Proof** (SKILL-07): Live, operator-approved: GitHub, the owner's merge, Hermes model quota, a real Cursor session and the production timers.
**Plans**: 4/4 plans complete

Plans:
- [x] 22-01-PLAN.md — Port the skills projector and ff-only sync gate with staged sync units
- [x] 22-02-PLAN.md — Port the Hermes bridge and monitor with staged bridge units
- [x] 22-03-PLAN.md — Make all three miners propose-only with gated host rebinds
- [x] 22-04-PLAN.md — Rehearsal smoke for the mined-to-projected loop plus the gated SKILL-07 live tail

### Phase 23: Claim mirror and DoD gate

**Goal**: Linear and Notion show who holds each node as its lease changes, the lease stays authoritative when a tracker fails, and only the Definition-of-Done gate can mark an issue Done.
**Depends on**: Phase 17, Phase 20 (production identity for attributed claims)
**Repos**: agent-substrate (`packages/mcp-server`)
**Requirements**: [MIRROR-01, MIRROR-02, MIRROR-03, MIRROR-04, MIRROR-05, MIRROR-06, MIRROR-07, MIRROR-08]
**Success Criteria** (what must be TRUE):

  1. A granted or reclaimed lease moves the Linear issue to its team's first `started` state, adds `agent:<surface>` and removes every `dispatch:*` in one update, posts one `Claimed by …` comment per session and sets the Notion `Agent`; a steal moves the label; a release, reap or forced release returns Linear to `unstarted` and clears `agent:*` and Notion `Agent`; a renewal writes nothing. A `swarm-*` holder's transitions only post the comment and never change state, labels or the Notion row, and a test pins that exception.
  2. `graph_complete` with `dod` puts the node in `started_review` and Linear in In Review and posts to `{HERMES_LINEAR_URL}/v1/complete-issue`; only the connector moves the issue to Done; on refusal or error the node stays in review with the lease kept.
  3. A failed tracker write never rolls the lease back and yields one `warning` per failed target, a losing claimant writes nothing, startup logs `mirror: linear on|off, notion on|off`, and Notion writes touch only the four allowed properties on `NOTION_TASK_GRAPH_DS` Issue rows, read-then-write.
  4. `graph_find` maps a Linear id or identifier to one node (`found: false` for zero or several), `issue_get` returns redacted, capped, untrusted-marked text, and no reply, comment or tracker field carries a `lease_id`.
  5. On a real Linear issue and its Notion row, a claim, a second surface's refused claim, a release, a complete without DoD and a complete with DoD each produce exactly the tracker state above within 60 s.

**Proof** (MIRROR-08): Rehearsed against the Phase 16 harness first; the proof itself needs the live system in an operator-approved window: Linear, Notion, hermes-linear-connector and production surface tokens.
**Plans**: TBD
- [x] 23-01-PLAN.md
- [x] 23-02-PLAN.md
- [x] 23-03-PLAN.md
- [x] 23-04-PLAN.md
- [x] 23-05-PLAN.md
- [x] 23-06-PLAN.md

### Phase 24: substrate-dispatcher

**Goal**: Labelling a Linear issue `dispatch:hermes` starts a lease-correct Hermes session on the issue's Graph ID in its own worktree, and every issue it does not dispatch says why.
**Depends on**: Phase 23
**Repos**: agent-substrate (`packages/dispatcher`, `infra/vps`)
**Requirements**: [DISP-01, DISP-02, DISP-03, DISP-04, DISP-05, DISP-06, DISP-07, DISP-08]
**Success Criteria** (what must be TRUE):

  1. `substrate-dispatcher.service`, run from `main`, reads unstarted `dispatch:*` issues every 30 s under a flock and re-reads `SUBSTRATE_DISPATCH_DISABLED` every tick; every non-dispatch leaves exactly one marker comment naming its outcome.
  2. Each Graph ID gets a worktree at `/var/lib/substrate/worktrees/<graph_id>` on `substrate/<graph_id>`, reused when present, verified by origin URL and refused below 5 GiB free; `hermes` launches headless with an allowlisted environment, `claude-code` goes to the Lane A host, and any other surface gets `not-dispatchable`.
  3. The launched agent claims with its own surface token, heartbeats inside the TTL and completes with its `lease_id` and DoD fields or releases; the dispatcher never claims for it, authenticates its own calls, and never puts issue text in the prompt (the session reads it through `issue_get` as untrusted).
  4. A claim that has not landed after 900 s stops the session (SIGTERM, then SIGKILL); an exit without a claim comments, removes the label and gives the issue up, and the given-up set survives a restart.
  5. In a bounded window, `dispatch:hermes` launches within 30 s, the claim lands under the Hermes token, Linear shows `agent:hermes` and Notion Agent hermes, a Claude Code brief names the claim within 60 s of labelling, the run ends in a gated Done or a release, and the kill switch is back on afterwards.

**Proof** (DISP-08): A `--once --dry-run` rehearsal runs isolated; the proof needs the live system in an operator-approved, bounded kill-switch-off window: Linear, Notion and Hermes model quota.
**Plans**: 4/4 plans complete

Plans:
- [x] 24-01-PLAN.md — Port the Linear poll, substrate-mcp client and worktree modules with substrate-bearer identity
- [x] 24-02-PLAN.md — Port launch, watch, route and tick modules with give-up persistence and outcome events
- [x] 24-03-PLAN.md — Port the supervised loop, package the module and stage the unit file
- [x] 24-04-PLAN.md — Rehearsal smoke for the label-to-session loop plus the gated DISP-08 live tail

### Phase 25: Docs search and ingest (RAG-backend)

**Goal**: Agents answer docs questions from RAG-backend with citations, through the substrate only, and no secret or unsourced page is ingested.
**Depends on**: Phase 18 (redactor), Phase 22 (skills-sync fast-forward drives the agent-skills refresh)
**Repos**: agent-substrate (`packages/mcp-server` RAG-backend client, `packages/cli`, `docs/data-planes.md`)
**Requirements**: [DOCS-01, DOCS-02, DOCS-03]
**Success Criteria** (what must be TRUE):

  1. `docs_search` (MCP and `POST /docs/search`) queries explicit dataset ids and returns at most 10 results, each with title, source URL, heading path, commit, a redacted snippet of at most 1,200 characters, score and ids; the reply is marked untrusted, one event lists the returned URLs, and an error yields an empty result with a reason.
  2. `docs_ingest` (MCP, `POST /docs/ingest`, `substrate docs ingest`) redacts before upload, strips remote images and is idempotent by content hash; it refuses a page without a source URL, outside the configured roots or over the size caps, and any unauthenticated caller.
  3. The datasets `docs/data-planes.md` lists exist and refresh as it says (`agent-substrate` on merge, `agent-skills` after each skills-sync fast-forward, `programming-desk`, one per product), keeping the last five versions.

**Proof**: The refusal and error-path tests run isolated against a fake; search and ingest against the deployed RAG-backend need the live system in an operator-approved window.
**Plans**: 3/3 plans complete
- [x] 25-01-PLAN.md — Substrate-only RAG-backend retrieval with citation-shaped docs_search (DOCS-01)
- [x] 25-02-PLAN.md — Fail-closed docs_ingest with six refusals plus store-lock extension (DOCS-02)
- [x] 25-03-PLAN.md — Dataset lifecycle plus degradation hook plus G1-G4 gated live map (DOCS-03)

### Phase 26: Hindsight recall and Dragonfly cache

**Goal**: Accepted memories are recallable across surfaces and repeated reads are cached, without either plane slowing the brief, hiding a fresh claim or holding a credential outside `substrate.env`.
**Depends on**: Phase 25
**Repos**: agent-substrate (`packages/mcp-server` Hindsight and Dragonfly clients, runbook)
**Requirements**: [DOCS-04, DOCS-05, DOCS-06, DOCS-07]
**Success Criteria** (what must be TRUE):

  1. Hindsight retains a memory only after the governance gate returns `accepted` with `verified_persisted`, redacted and carrying a `receipt_path` or `source`, into the writer's `sub-<surface>` bank; recall is a tool or derived-marked `memory_search` results and never runs inside the brief's 1.5 s budget.
  2. Dragonfly serves only as a read-through cache, `/healthz` reports `{enabled, connected, hits, misses, bypasses}`, the same answers come back uncached while Dragonfly is down, and a cached brief never hides a claim older than 60 s.
  3. Plane credentials live only in `substrate.env`, a plaintext non-loopback `redis://` Dragonfly URL is refused, and a runbook covers the Tailscale forwarder hop.
  4. A headless session holding only the substrate MCP answers a docs question with a source URL `docs_search` returned and readable back from its event; a memory retained by one surface is recalled by another with its source; a second identical brief is a cache hit, and with Dragonfly down it returns uncached.

**Proof** (DOCS-07): Live, operator-approved: RAG-backend, Hindsight and Dragonfly (once its private hop exists) with a headless session.
**Plans**: 3/3 plans complete
- [x] 26-01-PLAN.md — Substrate-side Hindsight recall with fake banks server plus memory_recall tool (DOCS-04 read half)
- [x] 26-02-PLAN.md — Gate-accepted retain forward plus derived-marked memory_search merge plus credential perimeter (DOCS-04 write half)
- [x] 26-03-PLAN.md — Recall cache coverage plus claims-freshness pin plus redis refusal plus G1-G4 gated live map (DOCS-05, DOCS-06, DOCS-07)

### Phase 27: Ledger primitives and ingest order

**Goal**: Every closed hour has one deterministic Merkle root over its events in server ingest order, computed without changing `agent_events`.
**Depends on**: Phase 18 (store-lock guard rails)
**Repos**: agent-substrate (`packages/ledger`, `packages/mcp-server` Greptime reads)
**Requirements**: [ANCHOR-01, ANCHOR-02]
**Success Criteria** (what must be TRUE):

  1. Which hour an event belongs to, and its position, are decided by server ingest order and recorded append-only; `agent_events` rows and hashes are unchanged, reads go through typed methods, and `store-lock.test.ts` stays green.
  2. A closed hour yields an RFC 6962 Merkle root over its event hashes in ingest order and the memo `substrate:v1:<period_start>:<root>:<count>`, and recomputing the hour gives the same root and memo.

**Proof**: Isolated: unit tests and the Phase 16 harness's scratch GreptimeDB. No live system.
**Plans**: TBD

### Phase 28: Hourly anchor job and verify

**Goal**: Each closed hour is anchored exactly once on Solana devnet, and anyone can check a graph's events against those anchors.
**Depends on**: Phase 27
**Repos**: agent-substrate (`packages/ledger`, `packages/cli`, `packages/mcp-server` `/verify`, `infra/vps`)
**Requirements**: [ANCHOR-03, ANCHOR-04, ANCHOR-05, ANCHOR-06]
**Success Criteria** (what must be TRUE):

  1. An hourly timer (`OnCalendar=hourly`, `Persistent=true`) anchors the previous hour idempotently: a re-run adopts an existing signer-checked memo, and a root mismatch raises an alarm and exits 1.
  2. The anchor is sent through the solana CLI with only the keypair path on the command line, on devnet only, and writes an `anchors` row with all ten fields; the DDL matches the table already live in production.
  3. `substrate verify <graph_id>` and `POST /verify` check the chain and, per hour, compare the recomputed root with the memo read back by `tx_sig`; an hour is `pending` for up to 3 h after it closes and `unverified` when devnet cannot be read.
  4. A closed hour is anchored on devnet with a memo root equal to the recomputed root; altering one event on a scratch ledger makes `verify` exit 1 naming that hour; an untouched graph verifies with every hour anchored; re-running the timer adopts the existing memo.

**Proof** (ANCHOR-06): The tamper test runs on a scratch ledger; the devnet anchor needs the live system in an operator-approved window and a devnet key the operator has funded.
**Plans**: TBD

### Phase 29: Agent Cards and teachable moments

**Goal**: Each agent surface publishes a spec-valid A2A Agent Card whose skills include what it has been taught, and every teachable is covered by the hourly anchor.
**Depends on**: Phase 21 (skill frontmatter), Phase 28 (hourly anchor)
**Repos**: agent-substrate (`packages/mcp-server`)
**Requirements**: [CARD-01, CARD-02, CARD-03, CARD-04]
**Success Criteria** (what must be TRUE):

  1. Each agent surface has an A2A v1.0 Agent Card on loopback at `/.well-known/agent-card.json` that validates against the spec (id, name, description, supported interfaces, capabilities, default modes, `skills[]`).
  2. A teachable moment is a tagged governed `fact` written through `memory_write`, with no new memory kind, and each accepted teachable appears as an entry in its surface's card `skills[]`.
  3. Teachable writes emit events inside the hourly anchor's coverage, and `verify` reports the hour holding a teachable as anchored.
  4. A teachable recorded from a session appears in that surface's Agent Card, and its event sits inside an anchored hour.

**Proof** (CARD-04): Card validation and teachable mapping run isolated; the anchored hour needs a devnet anchor, so the proof runs in an operator-approved window.
**Plans**: 3/3 plans complete
- [x] 29-01-PLAN.md — Teachable write path plus accepted-teachable event plus shared fixture corpus (CARD-02 gate half, CARD-03 emit half)
- [x] 29-02-PLAN.md — Per-surface A2A card builder plus fake spec validator plus loopback route (CARD-01, CARD-02 card half)
- [x] 29-03-PLAN.md — Scratch-ledger anchor-coverage proof plus card e2e plus docs plus G1/G2/G3 gated live map (CARD-03, CARD-04)

### Phase 30: desktop_run

**Goal**: An authenticated agent can drive the dedicated webtop desktop and see the result, through a closed vocabulary that leaves an audit trail and exposes nothing else on the host.
**Depends on**: Phase 17, Phase 18
**Repos**: agent-substrate (`packages/mcp-server` desktop, `infra/desktop`)
**Requirements**: [DESK-01, DESK-02, DESK-03, DESK-04, DESK-05]
**Success Criteria** (what must be TRUE):

  1. `desktop_run` accepts only click, type, key and screenshot, at most 50 actions, a 1–120 s timeout, a fixed `docker exec` argv and one run at a time; screenshots return as MCP image blocks and are kept at mode 0600 for 200 runs or 7 days.
  2. Each action produces one event under an existing kind, typed text is recorded only as its length and sha256, and no image block enters the audit record.
  3. `desktop_run` serves only surfaces on an operator-maintained allowlist: an unlisted surface holding a valid token, an anonymous caller and a VM guest are each refused, with a test for each, and `desktop_run` is fail-closed in the audit policy.
  4. The lifecycle script runs the container only with ≥ 10 GiB free, `--pull never`, loopback port 6081 behind basic auth, unprivileged and without the Docker socket, and never touches `recruitment-desktop`.
  5. A headless session's `desktop_run` returns a screenshot whose pixels show the typed marker.

**Proof** (DESK-05): Isolated, against the Phase 16 harness and the local `substrate-desktop` container; no production service or store is touched.
**Plans**: 30-01 (driver+codec), 30-02 (allowlist+dir), 30-03 (lifecycle script), 30-04 (MCP registration), 30-05 (harness flag), 30-06 (N1 spike, live-gated), 30-07 (smoke+proof+docs)
- [x] 30-01-PLAN.md
- [x] 30-02-PLAN.md
- [x] 30-03-PLAN.md
- [x] 30-04-PLAN.md
- [x] 30-05-PLAN.md
- [x] 30-06-PLAN.md
- [x] 30-07-PLAN.md

### Phase 31: Lane A runtime: spike, packaging and VM host

**Goal**: `substrate-host` runs from `main` and gives each Graph ID its own agentos VM on this host, within the disk and port limits the host actually has.
**Depends on**: Phase 24
**Repos**: agent-substrate (`packages/host` packaging and VM runtime, `infra/sandbox`, `infra/vps`)
**Requirements**: [LANEA-01, LANEA-05]
**Success Criteria** (what must be TRUE):

  1. `substrate-host.service` serves `POST /tasks` on loopback port 7411 with the rivet engine on loopback, and the engine container already bound to port 6420 keeps running untouched.
  2. Tasks for two Graph IDs run in two separate rivet-agentos VMs, each with a Docker sandbox for native tools.
  3. With less than 10 GiB free, any image build or pull is refused in code before it starts.

**Proof**: Read-only host checks first (done in 31-RESEARCH.md: /dev/kvm absent, no vmx/svm, 6420 held by gcs-rivet engine, 7411 free, 120 GiB free, sandbox image absent); installing the host and pulling or building the sandbox image on this host needs the owner's approval and an operator-approved window.
**Plans**: 3/3 plans complete
- [x] 31-01-PLAN.md — Gated no-KVM/engine-share spike runner plus read-only asserts plus 31-SPIKE.md verdict tables (LANEA-01 spike half; G1 npm ci, G2 engine session, G3 VM boot gated)
- [x] 31-02-PLAN.md — Host package port (14 modules + tests), substrate.ts bearer/lease rewrite, package.json + lock with declared claude-code dep, sandbox Dockerfile (LANEA-01 packaging half; install-free)
- [x] 31-03-PLAN.md — main.ts checkout fix, 10 GiB in-code disk gate, staged unit file, two-VM fake rehearsal proof, runbook + gated G1-G4 live map (LANEA-01, LANEA-05)

### Phase 32: Lane A host core

**Goal**: A host task works its node under the `claude-code` lease from start to finish, survives a host restart, and keeps every credential on the host.
**Depends on**: Phase 31, Phase 23 (Linear and Notion clients)
**Repos**: agent-substrate (`packages/host`)
**Requirements**: [LANEA-02, LANEA-03, LANEA-07]
**Success Criteria** (what must be TRUE):

  1. `openTask(graphId)` reads the node, claims it as `claude-code` with that surface's token, keeps the `lease_id` and heartbeats while turns run, seeds the brief, skills and MCP config with a sha256 read-back, opens the session with permission policy "ask", and releases the claim on any failure.
  2. After the host restarts mid-session, a continuation prompt keyed `<graph_id>:<node_id>:resume:<n>` resumes the same work.
  3. The VM holds no tokens; host functions commit and push (never force, never `.substrate-*` files), open the PR and sync PR fields through the substrate's Linear and Notion clients.

**Proof**: Against the Phase 16 harness on an isolated graph with a throwaway repository; the VM session spends Claude Code model quota and Docker capacity on this host, so it runs in an operator-approved window.
**Plans**: TBD
- [x] 32-01-PLAN.md
- [x] 32-02-PLAN.md
- [x] 32-03-PLAN.md

### Phase 33: Lane A dispatch route and approvals

**Goal**: A `dispatch:claude-code` label takes a Linear issue all the way to a gated Done through a Lane A VM, with a human approving each permission request.
**Depends on**: Phase 32, Phase 24
**Repos**: agent-substrate (`packages/dispatcher`, `packages/host`)
**Requirements**: [LANEA-04, LANEA-06, LANEA-08]
**Success Criteria** (what must be TRUE):

  1. The dispatcher routes `dispatch:claude-code` to `POST /tasks`, and a refusal becomes a once-only Linear comment.
  2. Permission requests reach a human through single-use Approve/Deny buttons on the existing Telegram stop-notify path, and an unanswered request times out.
  3. `dispatch:claude-code` on a fresh issue opens a VM that claims and heartbeats; restarting `substrate-host` mid-session resumes the same session; a real push and PR land, the PR fields sync, and the issue reaches a gated Done.

**Proof** (LANEA-08): Live, operator-approved: Linear, Notion, GitHub, the model route, the approvals channel and ≥ 10 GiB free disk.
**Plans**: 3/3 plans complete
- [x] 33-01-PLAN.md — claude-code route rehearsal: fake-host tick to landed claim plus refusal and give-up paths (LANEA-04)
- [x] 33-02-PLAN.md — Approval timeout plus single-use button rehearsal with fake transport (LANEA-06)
- [x] 33-03-PLAN.md — Fake label-to-Done chain plus docs plus G1-G5 gated tail (LANEA-08)

### Phase 34: Invalid-write round trip

**Goal**: Every client-input write surface refuses an invalid payload, and nothing is persisted when it does.
**Depends on**: none (uplift-7 gap, base `main` at `05d8f45`)
**Repos**: agent-substrate (`packages/mcp-server`)
**Requirements**: uplift-7 audit row "Invalid writes are rejected, with nothing partially persisted"
**Success Criteria** (what must be TRUE):

  1. Memory, skill, and docs writes refuse an invalid payload with the surface's documented error status.
  2. Before-and-after checks of stored content (memory records, docs state, uploaded documents) prove nothing was persisted or mutated on a refusal (row count alone is insufficient because `decideSkill` can mutate without changing count, and docs perform uploads + disk writes). Row counts kept as an extra check. Proven in an isolated namespace per surface.

**Plans**: 1/1 plans complete; verified 2026-10-21, all criteria PASS, see 34-VERIFICATION.md

### Phase 35: expected_version for skills and docs

**Goal**: Skill and docs writes enforce the same optimistic-concurrency contract memory decisions already use.
**Depends on**: none (uplift-7 gap, base `main` at `05d8f45`)
**Repos**: agent-substrate (`packages/mcp-server`)
**Requirements**: uplift-7 audit row "A stale concurrent update is rejected or resolved under the documented policy"
**Success Criteria** (what must be TRUE):

  1. A skill or docs write with a stale `expected_version` is rejected with the memory path's error, and the stored row is unchanged.
  2. A matching `expected_version` is accepted and the version increments.
  3. A write without the field behaves exactly as it does today.

**Plans**: 1/1 plans complete

### Phase 36: Degraded-mode exactly-once replay

**Goal**: With the substrate unavailable, a dependent client finishes degraded, and queued writes apply exactly once when it recovers.
**Depends on**: none (uplift-7 gap, base `main` at `05d8f45`)
**Repos**: agent-substrate (`packages/mcp-server`, and the dependent client if identified)
**Requirements**: uplift-7 audit row "With the substrate unavailable, a dependent client finishes degraded; queued writes apply exactly once"
**Success Criteria** (what must be TRUE):

  1. A memory write carrying an idempotency key applies once across replays and returns the original result. A skill approve replay answers `exists` with the existing record and writes no second row or event. A skill propose replay answers `existing` with no second push or PR. Amended 2026-10-21 by the project owner's decision: skills have no idempotency key. A propose replay still emits one `skill.propose` audit event per call (service.ts:2772-2788).
  2. A write without a key behaves exactly as it does today.
  3. The 503 path is covered by a test.
  4. The dependent client's local queue is built for the identified client, or recorded as a decision request with a default.

**Plans**: 1/1 plans complete; verified 2026-10-21, see 36-VERIFICATION.md

### Phase 37: LANEB

**Goal**: Lane B events for a worktree reach that graph's brief and evidence without agents passing ids.

**Depends on**: C-T3

**Repos**: agent-substrate

**Requirements**: [A-D1]

**Success Criteria** (what must be TRUE):

  1. Lane B events reach the graph's brief and evidence without agents passing ids.

**Plans**: 1/1 plans complete (PLAN.md); verified in phases/37-laneb-graph-attribution/VERIFICATION.md, merged in PR #89 (a1b7152)

### Phase 38: MIRROR

**Goal**: Graph edges mirror into Linear relations, and mirror outcomes land in each node's evidence.

**Depends on**: M6

**Repos**: agent-substrate

**Requirements**: [B-D1, B-D3]

**Success Criteria** (what must be TRUE):

  1. Graph edges (`requires` / `blocks` / `gated_by`) mirror into Linear relations, closing `coordination.md:321` "Not done".
  2. One artifact per node shows claim → Linear → Notion → DoD.

**Plans**: 1 plan (PLAN.md); verified in phases/38-mirror/VERIFICATION.md; merged in PR #90 (1d4e4aa)

### Phase 39: DISPATCH

**Goal**: Dispatch is a signed handoff packet, and the worktree is drift-scanned before any session launches.

**Depends on**: M2

**Repos**: agent-substrate

**Requirements**: [C-D2, C-D4]

**Success Criteria** (what must be TRUE):

  1. Dispatch is a signed handoff packet (goal from the issue, DoD lines, files), and the dispatched context can be replayed from the ledger.
  2. `coord_drift_scan` runs on the worktree before launch, giving a stale-brief warning before acting (v0.3 §2).

**Plans**: 1 plan (PLAN.md, verification and records); verified in phases/39-dispatch/VERIFICATION.md; PR #91 merged (acb6767). The C-D2 goal is the issue identifier (DISP-07, decided 2026-10-21)

### Phase 40: DOCS-MEMORY

**Goal**: The memory planes consolidate into one: cross-surface recall, retirement of the duplicate memory MCPs once the `sub-*` banks answer, and a weekly refresh of the config-named mental models.

**Decision (2026-10-21)**: DOCS-04 is amended to allow recall inside the brief, as D-D1 describes (a bounded, cached fan-out over the `sub-*` banks). The original DOCS-04 wording stays in milestones/v1.3-REQUIREMENTS.md:85. Open for the phase 40 discuss step: whether the 1.5 s brief budget named in that wording still applies.

**Depends on**: P10

**Repos**: agent-substrate

**Requirements**: [D-D1, D-D3, D-D4]

**Success Criteria** (what must be TRUE):

  1. D-D1 (decided 2026-10-21): cross-surface recall in the brief is a bounded, cached fan-out over the `sub-*` banks (`data-planes.md:34`).
  2. Claude Code's global `hindsight` stdio MCP and Hermes supermemory are retired once the `sub-*` banks answer, with restore routes recorded first.
  3. A weekly refresh of the config-named mental models through the refresh endpoint, without `reflect`: mental models replace stale detail (`data-planes.md:27,39`). The owner accepted this narrower scope on 2026-10-22 (see phases/40-docs-memory/VERIFICATION.md frontmatter), which supersedes the original weekly `reflect` wording.

**Plans**: 1/1 plans complete; see phases/40-docs-memory/VERIFICATION.md (human_needed; restore drill operator-gated)

### Phase 41: ANCHOR

**Goal**: Hourly anchors appear in the evidence bundle, and teachable moments are anchored.

**Depends on**: M6; F-D2 and E-T4

**Repos**: agent-substrate

**Requirements**: [E-D1, E-D2]

**Success Criteria** (what must be TRUE):

  1. Anchors appear in the evidence bundle: a tx signature and an explorer link per hour, so PR and incident evidence can be checked outside the system (v0.3 6.x).
  2. Teachable moments are anchored with graph id plus an observation digest, a user addition carried in the brief's area E.

**Plans**: 1/1 plans complete; see phases/41-anchor/VERIFICATION.md (human_needed; devnet proof operator-gated)

### Phase 42: SKILL-CARD

**Goal**: Skills gain a list tool with an approve/decline audit trail, and the `agent-skills` dataset re-ingests after each fast-forward.

**Depends on**: D-T3

**Repos**: agent-substrate

**Requirements**: [F-D3, F-D4]

**Success Criteria** (what must be TRUE):

  1. `skills_list` and an approve/decline audit trail (§5.1; v0.3 "4.x Skill approve audit").
  2. Skills become searchable through `docs_search` after each `agent-skills` fast-forward re-ingest.

**Plans**: 1/1 plans complete; see phases/42-skill-card/VERIFICATION.md (human_needed; live fast-forward operator-gated)

### Phase 43: LANE-A

**Goal**: The Lane A sandbox runs under an enforced egress allowlist, and running tasks are re-adopted after a dispatcher restart.

**Depends on**: none stated

**Repos**: agent-substrate

**Requirements**: [H-D1, H-D3]

**Success Criteria** (what must be TRUE):

  1. An enforced egress allowlist for the sandbox container (September N3 found it could reach example.com).
  2. Running tasks are re-adopted after a dispatcher restart, so no orphaned VMs remain (N4).

**Plans**: 1/1 plans complete; see phases/43-lane-a/VERIFICATION.md (human_needed; live egress and restart operator-gated)

### Phase 44: UAT

**Goal**: The Phase 0 UAT runs as a repeatable script against any `SUBSTRATE_URL`.

**Depends on**: none stated

**Repos**: agent-substrate

**Requirements**: [I-D1]

**Success Criteria** (what must be TRUE):

  1. The UAT runs as a repeatable script against any `SUBSTRATE_URL`, a regression check for every later phase (I-D1).

**Plans**: 1/1 plans complete; see phases/44-uat/VERIFICATION.md (passed)

### Phase 45: Railway Resource Orchestrator

**Goal**: Railway services are managed through MCP tools (list, scale, monitor, deploy) using the forwarders, with a basic scale suggestion and a cost report.

**Status**: unparked 2026-10-21. Budget ceiling $50 per month at test scale, confirmed by the project owner (uplift-7/BLOCKING-UNKNOWNS.md item 8 default).

**Depends on**: none (7-SOTA plan, recovered at `.planning/uplift-7/7-SOTA-ENHANCEMENTS.md` from branch feature/7-sota-enhancements)

**Repos**: agent-substrate (target files: packages/mcp-server/src (new railway.ts), docs/data-planes.md, config-reference.md)

**Requirements**: [SOTA-01]

**Success Criteria** (what must be TRUE):

  1. MCP tool lists Railway resources.
  2. Basic scale suggestion.
  3. Cost report in /slo.

**Plans**: 1/1 plans complete; verified 2026-10-21 in phases/45-railway/VERIFICATION.md; live Railway proof operator-gated

### Phase 46: LightRAG hybrid RAG with Hindsight context and the RAG-backend migration

**Goal**: Docs answers come from LightRAG with hybrid search and Hindsight context. The RAG-backend to LightRAG migration runs inside this phase: archive, LightRAG deploy, migration job, parity gate, cutover, then RAG-backend removal after the RAG-dependent phases pass. Each live step needs the operator's approval for that run.

**Depends on**: none (7-SOTA plan, recovered at `.planning/uplift-7/7-SOTA-ENHANCEMENTS.md` from branch feature/7-sota-enhancements)

**Repos**: agent-substrate (target files: packages/mcp-server/src/planes/lightrag.ts, planes/RAG-backend.ts (removed in the migration), planes/hindsight.ts, docs/docs-plane.md)

**Requirements**: [SOTA-02]

**Success Criteria** (what must be TRUE):

  1. docs_search answers from LightRAG with hybrid search and Hindsight context, with tests.
  2. The RAG-backend dataset is archived, with a verified checksum, before any deletion.
  3. LightRAG is deployed to Agent Substrate production and passes a timed health probe.
  4. The migration job and parity comparator pass PARITY_GATE before any ingestion. PARITY_GATE checks, in order: every migrated record keeps its dataset, source URL and version (zero mismatches allowed); a fixed sample of queries, listed in the phase 46 PLAN, returns citations from the same source documents at the match rate the PLAN sets before the run.
  5. Cutover is a logged, reversible switch with a delta pass. RAG-backend code and service are removed only after cutover, after criteria 1 to 4 pass, and after every other RAG-dependent phase passes. The RAG-dependent phases are 25 and 42, plus any other phase whose VERIFICATION names a live RAG-backend call (the phase 46 PLAN confirms that list before cutover). Storage deletion needs its own approval.
  6. Every live step (deploy, ingestion, cutover, storage deletion) runs only after the operator approves it for that run.

**Plans**: 1 plan (PLAN.md, created 2026-10-24 in phases/46-lightrag-hybrid/). Status partial (VERIFICATION.md, 2026-10-28, `human_needed`): criterion 1 met in the repository; criterion 3 performed live in naive mode in Run 11 (2026-10-28); criterion 4 NOT met (no parity comparator exists); criterion 5 partial (cutover done, RAG-backend removal operator-gated); criteria 2 and 6 need per-run operator approval; not accepted as debt (operator decision 2026-10-23). Update 2026-12-24: criterion 2 closed by owner attestation (`46-lightrag-hybrid/SOURCE-EMPTY-ATTESTATION.md`, sha256 `f2950d3a95c6dd7be66fbfc4637e49394a51b8118dd4101ba1fde7ef059e3688`); the comparator exists; the 2026-10-28 debt acceptance supersedes the 2026-10-23 statement above.

**Operator re-scope, 2026-10-25 (reconciliation note, no criterion text changed):** RAG-backend was checked by the operator and is empty: no datasets, and an empty knowledgebase folder. The operator authorized removing RAG-backend and its associated resources. The `RAG-backend` Railway service was deleted on 2026-10-25; its volumes were not attached and none were detached. LightRAG is the only docs plane. It indexes three sources, and each is re-indexed when it changes: .planning markdown, repository docs, and complete scraped documentation sites. Storage deletion (the `elasticsearch`, `mysql`, `storage` and `redis` services, which may be shared) still needs its own approval, as criterion 5 requires. The live-step approvals in criteria 2 to 6 are unchanged.

### Phase 47: GreptimeDB + Dragonfly Predictive Analytics & Cache

**Goal**: Time-series forecasting predicts SLO burn, and the Dragonfly cache pre-warms from observed patterns.

**Depends on**: none (7-SOTA plan, recovered at `.planning/uplift-7/7-SOTA-ENHANCEMENTS.md` from branch feature/7-sota-enhancements)

**Repos**: agent-substrate (target files: packages/mcp-server/src/cache.ts, greptime code, observability, data-planes.md)

**Requirements**: [SOTA-03]

**Success Criteria** (what must be TRUE):

  1. /slo has predictive rows.
  2. Cache preloads based on patterns.

**Plans**: 1/1 plans complete; verified 2026-10-21 in phases/47-forecast-preload/VERIFICATION.md; live proof operator-gated

### Phase 48: TailscaleDB Secure Unified Proxy Layer

**Goal**: Greptime, Dragonfly and Timescale are reached through one secure Tailscale proxy layer with RBAC, audit and pooling.

**Depends on**: none (7-SOTA plan, recovered at `.planning/uplift-7/7-SOTA-ENHANCEMENTS.md` from branch feature/7-sota-enhancements)

**Repos**: agent-substrate (target files: docs/railway-tailscale.md, data-planes.md, config for DBs)

**Requirements**: [SOTA-04]

**Success Criteria** (what must be TRUE):

  1. All DBs accessed via secure proxy.
  2. Audit events for access.

**Plans**: 1/1 plans complete; verified 2026-10-21 in phases/48-tailscale-proxy/VERIFICATION.md; merged in PR #102; live cutover operator-gated

### Phase 49: Hindsight Graph Memory with Greptime Events

**Goal**: Hindsight memory is graph-structured and built from Greptime events, with causal recall.

**Depends on**: none (7-SOTA plan, recovered at `.planning/uplift-7/7-SOTA-ENHANCEMENTS.md` from branch feature/7-sota-enhancements)

**Repos**: agent-substrate (target files: packages/mcp-server/src/planes/hindsight.ts, memory code, greptime)

**Requirements**: [SOTA-05]

**Success Criteria** (what must be TRUE):

  1. memory_search returns graph-linked results.
  2. Recall uses causal.

**Plans**: 1/1 plans complete; verified 2026-10-21 in phases/49-graph-memory/VERIFICATION.md; live proof operator-gated

### Phase 50: Dragonfly Pub/Sub for Real-time Events

**Goal**: Dragonfly pub/sub propagates Greptime events to the planes in real time, with event-driven cache invalidation (event-driven cache invalidation narrowed out of scope by the owner on 2026-10-22, D50-e).

**Depends on**: none (7-SOTA plan, recovered at `.planning/uplift-7/7-SOTA-ENHANCEMENTS.md` from branch feature/7-sota-enhancements)

**Repos**: agent-substrate (target files: packages/mcp-server/src/cache.ts, event emit code)

**Requirements**: [SOTA-06]

**Success Criteria** (what must be TRUE):

  1. Real-time notifications for events via Dragonfly.
  2. Tests.

**Plans**: 1/1 plans complete; verified 2026-10-21 in phases/50-dragonfly-pubsub/VERIFICATION.md; live subscription operator-gated

### Phase 51: Enterprise Unified Resource Fabric

**Goal**: One MCP interface and set of dashboards covers all six resources on Railway and Tailscale, with cross-resource optimization and compliance reporting.

**Depends on**: Phases 45 and 48 (inferred from the Railway and Tailscale scope of the 7-SOTA plan, item 7; the plan states no dependency)

**Repos**: agent-substrate (target files: packages/mcp-server/src (new fabric/), observability, docs, config-reference)

**Requirements**: [SOTA-07]

**Success Criteria** (what must be TRUE):

  1. New MCP tools for fabric status and optimization suggestions.
  2. Compliance report.

**Plans**: 1/1 plans complete; verified 2026-10-22 in phases/51-enterprise-fabric/VERIFICATION.md; merged in PR #108

### Phase 52: GSD-Core planning index and cross-session awareness core

**Goal**: Agents see other sessions' `.planning` state through the substrate, read-only and file-first: no session writes into another session's `.planning`, and every backing service is optional with a file-only fallback.

**Status**: Complete. Merged to main as PR #104 (core, 2026-10-27; a merge commit, 1dd01347, with two parents) and PR #134 (wiring, 2026-10-28). Draft PR #109 was closed and replaced.

**Depends on**: Phase 50 (existing event bus and pub/sub hints), Phase 17 (frozen event vocabulary; no new event kinds)

**Repos**: agent-substrate (target files: packages/mcp-server/src (new planning/ modules), packages/audit/src/policy.ts, docs, config-reference)

**Requirements**: [SOTA-08]

**Success Criteria** (what must be TRUE):

  1. A deterministic index of `.planning` artifacts keyed by content hash, where a full rebuild equals the incremental result.
  2. Session presence uses a server-time TTL; a stale session is derived at read time and never deleted.
  3. Planning-change diffs publish on the existing event bus carrying paths and hashes, never bodies.
  4. Read-only MCP tools `planning_status` and `planning_sessions` exist, each with an entry in `packages/audit/src/policy.ts`.
  5. File-only mode works with every backing service disabled.
  6. All configuration is environment-only, with documented defaults and no hardcoded hosts, ports or paths.

**Plans**: PLAN.md and SUMMARY.md exist in the phase directory; the phase was built outside gsd-plan-phase (PLAN frontmatter statuses predate the merges)

### Phase 53: Steering, conflict control and checkpoint/resume

**Goal**: Human-authorized steering directives are queued, acknowledged and audited in TimescaleDB before any file change; conflicts between sessions on the same parsed phase or plan id emit events and never auto-resolve; checkpoints at plan-step boundaries resume without duplicate completion.

**Status**: Complete. Merged to main as PR #136 (2026-10-28), which replaced draft PR #110 (closed). Migration 33 is NOT applied. Live delivery into sessions is NOT built by this phase.

**Depends on**: Phase 52 (session index and presence), Phase 20 (per-client identity for attributing directives)

**Repos**: agent-substrate (target files: packages/mcp-server/src (planning steering and checkpoint modules), TimescaleDB index schema, config-reference)

**Requirements**: [SOTA-09]

**Success Criteria** (what must be TRUE):

  1. A directive is queued, then acknowledged, then audited; when the audit write cannot be made, the directive is held and no file changes.
  2. Two sessions touching the same parsed phase or plan id emit a conflict event, and neither side resolves it automatically.
  3. A watcher gap marks the session view unknown until a full rescan.
  4. Kill-and-restart at a plan-step boundary yields exactly one completion record, keyed by phase id, plan step and file hash.

**Plans**: PLAN.md and SUMMARY.md exist in the phase directory; the phase was built outside gsd-plan-phase (PLAN frontmatter statuses predate the merges)

### Phase 54: Planning observability and migration inventory

**Goal**: Every phase transition is observable, and host-bound dependencies are inventoried for a future Railway move, with no cutover, DNS change or production deploy in scope.

**Status**: Complete. Merged to main as PR #135 (2026-10-28), which replaced draft PR #111 (closed). The Greptime rehearsal of `planning.transition` has NOT run.

**Depends on**: Phase 52 (transition source), Phase 53 (steering and checkpoint states)

**Repos**: agent-substrate (target files: packages/observability, docs, config-reference)

**Requirements**: [SOTA-10]

**Success Criteria** (what must be TRUE):

  1. Each phase transition emits a GreptimeDB metric, with a stdout fallback when GreptimeDB is disabled or unreachable.
  2. The session view reports exactly one of the STATES: LOADING, EMPTY, STALE, DEGRADED, ERROR, SUCCESS.
  3. A documented inventory separates disk state from Railway-hosted state and lists host-bound paths and units.

**Plans**: PLAN.md and SUMMARY.md exist in the phase directory; the phase was built outside gsd-plan-phase (PLAN frontmatter statuses predate the merges)

### Phase 55: Migration safety, session event vocabulary and the v1.6 baseline

**Goal**: The substrate evolves its TimescaleDB index and its ledger vocabulary only through contract-tested, documented steps, and the milestone's verified facts, corrected assumptions and quality findings are on record.

**Status**: Complete. Implemented 2026-10-26 on `gsd/v16-int` (tests e8dbe52); merged to main as PR #127 (2026-10-28). Criteria 1 to 5 met in the repository, none needs a live system; the production migration rehearsal in `docs/runbooks/index-migration-rehearsal.md` is operator-run. Discovery recorded in `phases/55-migration-safety/CONTEXT.md`; outcome in `SUMMARY.md` and `VERIFICATION.md` of the same directory.

**Depends on**: Phase 17 (frozen event vocabulary), Phase 26 (index store)

**Repos**: agent-substrate (target files: packages/mcp-server/src/index-store.ts and its tests, event-sources.ts, session-events.ts, rollback-compat.test.ts, docs/event-vocabulary.md, docs/runbooks)

**Requirements**: [SOTA-11]

**Success Criteria** (what must be TRUE):

  1. An offline contract test fails any migration step that is not idempotent, that drops, renames or retypes an object, or whose text changed after it was applied (frozen digests for the applied steps).
  2. A fake-connection harness proves the advisory lock is taken before any DDL, one transaction per step, rollback with no ledger row, zero DDL on a re-run, and resume from a partial ledger.
  3. A rollback-compat test fails when a step added after the reference release is not additive or is not listed in the rollback-compat runbook.
  4. `session.checkpoint`, `session.rollback` and `session.rollback.refused` exist as `note` and `warning` events with validated payload builders, and `bun run check:phase-close` passes with EVENT_KINDS at 12 and SURFACES at 42.
  5. An operator rehearsal runbook for index migrations exists, and every production step in it is marked operator-run.

**Plans**: none written (no gsd-plan-phase run; built in one orchestrated wave of edit-only units, recorded in SUMMARY.md)

### Phase 56: LightRAG client contract alignment and storage topology

**Goal**: The substrate talks to LightRAG v1.5.x correctly and safely before any deploy: the client matches the upstream API, can never emit a clear-all, is contract-tested against a route table, and the hosting topology is decided and written down. Deploy, ingest and cutover stay in Phase 46 (T5-T8).

**Status**: Complete. Implemented 2026-10-26 on `gsd/v16-int` (a573641); merged to main as PR #127 (2026-10-28). Criteria 1 to 7 met against the upstream v1.5.7 source (no LightRAG server existed to test against at that time); the live `/openapi.json` diff, deploy, ingest and cutover are operator-gated (phase 46 T5-T8). The RAG-backend service was deleted on 2026-10-25.

**Depends on**: Phase 46 (client and docs plane; criterion 1 in repo)

**Repos**: agent-substrate (target files: packages/mcp-server/src/planes/lightrag.ts and tests, mcp.ts, server.ts, service.ts, docs/runbooks, docs/data-planes.md, docs/docs-plane.md)

**Requirements**: [SOTA-12]

**Success Criteria** (what must be TRUE):

  1. The client never sends `DELETE /documents` (clear-all upstream). Documents are removed only through `DELETE /documents/delete_document` with real document ids, and a denylist test proves the clear-all route is unreachable.
  2. Pipeline completion is read from the upstream `busy` flag; a fenced workspace (`recovery_required`) and an unknown shape each give an explicit reason, never a silent timeout.
  3. The API key is sent as `X-API-Key` only and never appears in a reason or a log.
  4. An upload's `track_id` resolves to document ids through `track_status`; an HTTP 409 same-name conflict is a typed outcome.
  5. One LightRAG `/query` client remains, behind the breaker and the gated fetch, and a health probe fills `planes.lightrag.ok`.
  6. A route fixture derived from upstream v1.5.7 source, with its provenance stated, and a contract test fail when the client's routes or required request fields drift; the operator step that diffs the fixture against the live `/openapi.json` is documented.
  7. The storage topology decision (a dedicated Postgres with pgvector, `PGTableGraphStorage`, workspace isolation, a pinned image, Dragonfly kept cache-only) and the upgrade and re-index design are written down; no live action is taken.

**Plans**: none written (no gsd-plan-phase run; built in one orchestrated wave of edit-only units, recorded in SUMMARY.md)

### Phase 57: Tandem memory, LightRAG with Hindsight, with provenance and forget

**Goal**: Hindsight and LightRAG answer together with shared provenance and join keys, memory written after a point in a session can be superseded or forgotten without hard-deleting the ledger, and the consistency of the stores can be verified.

**Status**: Complete. Implemented 2026-10-26 on `gsd/v16-int` (77d18bc retain join keys, 084eb69 library layer, a26841d wiring, 2aaa19a verifier, 824ceda and 979b5e2 corrections and CLI); merged to main as PRs #128 and #129 (2026-10-28). Criteria 1 to 5 met in the repository with fakes; every new flag defaults off. Two items are unverified against a live system: the Hindsight document-list route the verifier reads, and what the tandem leg returns from a live LightRAG.

**Depends on**: Phase 56, Phase 49 (graph memory), Phase 26 (Hindsight recall)

**Repos**: agent-substrate (target files: packages/mcp-server/src/memory-retain.ts, memory-recall.ts, a new memory-forget.ts and tandem-recall.ts, docs-search.ts, service.ts, a consistency verifier)

**Requirements**: [SOTA-13]

**Success Criteria** (what must be TRUE):

  1. Retain metadata carries `graph_id`, `session_id` and `node_id` when known; recall hits expose them; document ids are unchanged.
  2. A docs answer with LightRAG up carries LightRAG chunks and Hindsight citations, deduplicated and with provenance; with LightRAG down the existing degraded fallback is unchanged.
  3. A forget primitive removes plane documents for entries superseded by rollback or expiry, by entry id, emits one ledger note per call, and a replayed parked retain for it answers gone; the index keeps the superseded row.
  4. A consistency verifier compares the TimescaleDB memory index, the Hindsight documents and the ledger events, reports drift as JSON with a non-zero exit code, and repairs nothing without an explicit flag.
  5. The brief's recall injection can be scoped to the claimed node's graph, off by default, within its own budget.

**Plans**: none written (no gsd-plan-phase run; built in one orchestrated wave of edit-only units, recorded in SUMMARY.md)

### Phase 58: Live session steering for multi-day GSD-Core sessions

**Goal**: Steering directives are durable, are delivered to the target session and are tied to GSD-Core's position, and sessions that run for days stay alive: liveness is decoupled from planning changes and state survives restarts.

**Status**: Complete. Implemented 2026-10-26 on `gsd/v16-58-live-steering` (7edfd79) and merged to main as PR #137 (2026-10-28), which replaced draft PR #131 (closed); its phase 52-54 dependencies are now on main. PR #147 (23ced3cb, 2026-10-28) merged the one state model for `docs_steering_session` and the steering inbox, which closed criterion 2. `.planning/phases/58-live-steering/VERIFICATION.md` (2026-10-28, main 31a9bb36) is `passed`: 5 of 5 criteria met in the repository. Live steps stay operator-gated: production opt-in of the audit table, enabling steering in production, and any multi-day live proof.

**Depends on**: Phase 52, Phase 53, Phase 54 (merged), Phase 57

**Repos**: agent-substrate (target files: packages/mcp-server/src/planning/*, mcp.ts, event.ts, the TimescaleDB index schema (new opt-in step), config-reference)

**Requirements**: [SOTA-14]

**Success Criteria** (what must be TRUE):

  1. Queued and acknowledged directives survive a restart through a durable store (an opt-in TimescaleDB step), and an unacknowledged directive expires to a `declined:timeout` audit row.
  2. A queued directive reaches the target session within one scan interval through the existing hint channel and the next `docs_search` or brief; the two steering mechanisms (`docs_steering_session` and the inbox) share one state model.
  3. A session quiet for more than 25 hours stays `active` while it heartbeats, and a restart publishes the changes made while the observer was down.
  4. `.planning/STATE.md` and `ROADMAP.md` are parsed into a position (milestone, phase, plan, step) exposed through `planning_status`.
  5. DragonflyDB carries only wake-up hints and ephemeral presence; the durable authority is TimescaleDB and the ledger.

**Plans**: none written (no gsd-plan-phase run; built in one orchestrated wave of edit-only units, recorded in SUMMARY.md)

### Phase 59: Eternal logging, verifiable checkpoint and rollback events on Solana devnet

**Goal**: Every checkpoint and rollback is a ledger event that is provably inside an hourly root anchored on Solana devnet, verifiable without trusting the substrate; devnet resets and signer changes are detected and recoverable. Roots only, devnet only.

**Status**: Complete in the repository; VERIFICATION human_needed (2026-10-28), 6 of 6 criteria met. Implemented 2026-10-26 on `gsd/v16-int` (7b37ea6 proofs and URL guard, 084eb69 verification library, a26841d tools, 2aaa19a re-anchor planner and runbooks, 824ceda signer-set env); merged to main as PRs #128 and #129 (2026-10-28). Criterion 5, partial after those PRs (classification and a read-only re-anchor dry-run existed, the re-anchor send did not), was closed by PR #150 (squash b19ff515): the guarded, operator-run re-anchor executor and the verifier pointer; the send itself is operator-run only and nothing was sent to any cluster. No live devnet proof was run; funding the anchor key, the anchor timer and any devnet send stay operator-gated (phase 41). The devnet genesis hash constant, wrong since phase 28, was corrected in ccbfff2.

**Depends on**: Phase 55 (vocabulary), Phase 41 (anchor job)

**Repos**: agent-substrate (target files: packages/ledger/src, packages/mcp-server/src/anchor.ts, service.ts (verify), config.ts, packages/evidence, docs/runbooks)

**Requirements**: [SOTA-15]

**Success Criteria** (what must be TRUE):

  1. A Merkle inclusion proof for one event hash verifies against the hourly root for every tree size and index, and any tampering fails.
  2. A checkpoint verification command resolves a checkpoint event to its hour root, its proof, its `anchors` row and its devnet transaction, and reports exactly one of anchored, pending, unanchored, unverified or mismatch.
  3. A devnet RPC URL that names mainnet or testnet is refused at configuration load and at RPC construction, in addition to the genesis-hash gate.
  4. A signer set with validity windows lets the verifier accept anchors signed by a rotated key and reject any other, and a rotation is itself a ledger event.
  5. A devnet reset (a changed genesis hash or missing finalized signatures) is classified apart from tampering, a re-anchor procedure with a dry-run exists, and the chain is documented as evidence and not as storage.
  6. No transaction is sent by this phase's code outside operator-run steps; the runbook for those steps exists.

**Plans**: none written (no gsd-plan-phase run; built in one orchestrated wave of edit-only units, recorded in SUMMARY.md)

### Phase 60: Eternal Memory Knowledge Nexus

**Goal**: Memory records are durable, versioned, carry provenance and are verifiable against the anchored ledger; deterministic capsules can be exported and content-addressed, informed by the concepts of Anda and KIP without adopting their chain or code.

**Status**: Complete. Implemented 2026-10-26 on `gsd/v16-int` (084eb69 modules, a26841d `memory_verify`, 979b5e2 `substrate capsule`); merged to main as PRs #128 and #129 (2026-10-28). Criteria 1 to 4 met in the repository with fakes; live use of the `ledger-archive` bucket is operator-gated. ADRs 0002 and 0003.

**Depends on**: Phase 57, Phase 59

**Repos**: agent-substrate (target files: packages/mcp-server/src (memory verification and capsule modules), a blob store interface, docs/adr)

**Requirements**: [SOTA-16]

**Success Criteria** (what must be TRUE):

  1. Each governed memory record exposes a stable id, a version, its supersession chain, its provenance and a content hash; a verify call recomputes the hash and proves the write event is inside an anchored root.
  2. A deterministic capsule export (records plus a manifest and a root digest) round-trips, and its digest is recorded as a ledger event; the blob store interface has a local content-addressed store and an S3-compatible adapter tested against a fake (live use of the `ledger-archive` bucket is operator-gated).
  3. Redaction removes a capsule's content and keeps its hash and a tombstone; the limits that on-chain immutability imposes are documented.
  4. A decision record maps each Anda and KIP concept to adopt, adapt or reject and notes the upstream licenses; no code is copied.

**Plans**: none written (no gsd-plan-phase run; built in one orchestrated wave of edit-only units, recorded in SUMMARY.md)

### Phase 61: Session rollback to an exact chat moment with file revert

**Goal**: A session can be rolled back to a checkpoint: files are restored exactly, the chat position is recorded, memory written after the checkpoint stops influencing recall, and the rollback is an append-only event. The revert runs as a CLI under the session's own authority; the substrate server stays read-only on worktrees.

**Status**: Merged; criterion 3 still partial. Implemented 2026-10-26 on `gsd/v16-int` (ff51cc7 snapshot library, a26841d server tools, 99ec7e3 and 979b5e2 CLI, 824ceda corrections); merged to main as PRs #128 and #129 (2026-10-28). PR #146 (checkpoint sequence lock, 71d308f5) and PR #148 (hook entry point `substrate session hook`, trigger policy, printed host configuration, write-ahead pending journal) are merged. `.planning/phases/61-session-rollback/VERIFICATION.md` (2026-10-28) keeps criterion 3 PARTIAL: no host installs or fires the hook until an operator installs the printed configuration (ADR 0007, decision D55-4); criteria 1, 2, 4, 5 and 6 are met in the repository. No rollback was rehearsed against the live server or ledger. The phase did not need the draft PRs' code; it stacks on nothing.

**Depends on**: Phase 55, Phase 57, Phase 58, Phase 59, the worktree snapshot library

**Repos**: agent-substrate (target files: packages/worktree-snapshot, packages/cli, packages/collectors (transcript references), packages/mcp-server/src (checkpoint and rollback planning), docs/runbooks). The TimescaleDB opt-in schema step this line once listed was NOT built: checkpoints are ledger notes plus local pinned git refs (`refs/substrate/checkpoints/*`, ADR 0005), and no index migration step, table or column was added by phase 61.

**Requirements**: [SOTA-17]

**Success Criteria** (what must be TRUE):

  1. Snapshot, mutate and restore yields tree-hash equality including added, deleted, renamed, mode-changed, symlinked and untracked files; a restore that fails or is interrupted ends at the pre-rollback state or the target state after recovery, never partial, and a retry succeeds.
  2. A dry-run lists the exact changes; drift made outside the session is detected and refused without an explicit force; a safety snapshot is always taken first.
  3. Checkpoints are created at defined boundaries (turn, plan step, steering event, manual) and carry an opaque transcript reference, the git tree, the manifest digest and the ledger chain head.
  4. A rollback appends `session.rollback`; entries and Hindsight documents written after the checkpoint are superseded or forgotten, recall after the rollback excludes them, and the rolled-back history stays retrievable for audit.
  5. Transcripts are handled per surface: omp moves its session leaf; other surfaces get a marker event; no transcript is rewritten.
  6. With the chain unreachable, a rollback still works from local checkpoints and reports them as unanchored.

**Plans**: none written (no gsd-plan-phase run; built in one orchestrated wave of edit-only units, recorded in SUMMARY.md)

### Phase 62: Soak, runbooks and v1.6 close

**Goal**: The milestone is proven for sessions that run for days and is documented for operation.

**Status**: Complete. Written 2026-10-26: the multi-day soak tests, the runbooks, ADRs 0004-0007 and `v1.6-MILESTONE-AUDIT.md`. The soak tests (8752578), the ADRs 0004-0007 and `docs/ussr-integration.md` (a8346f7) and the planning records (a37a805) were committed on `gsd/v16-int` and merged to main as PR #130 (2026-10-28). The owner decided on 2026-10-28 to close v1.6 as an override closeout with the open items recorded as accepted debt; the milestone was archived in Run 12 (`milestones/v1.6-ROADMAP.md`, `milestones/v1.6-MILESTONE-AUDIT.md`, `milestones/v1.6-phases/`).

**Depends on**: Phases 55-61

**Repos**: agent-substrate (target files: soak tests, docs/runbooks, docs/adr, .planning)

**Requirements**: [SOTA-18]

**Success Criteria** (what must be TRUE):

  1. A simulated multi-day run with injected clocks shows bounded memory and handle counts and a clean resume after a restart and after a store failover.
  2. Runbooks exist for migration rehearsal, LightRAG hosting, a chain outage and a devnet reset, rollback, and signer key rotation, and decision records exist for store roles, rollback semantics and memo-only anchoring.
  3. STATE.md and ROADMAP.md reflect every phase, and the milestone audit is written.

**Plans**: none written (no gsd-plan-phase run; built in one orchestrated wave of edit-only units, recorded in SUMMARY.md)

### Phase 63: Corpus Atlas

**Goal**: The documentation of every repository the owner keeps (the clones on the VPS, the GitHub organisations, the Greptile knowledge bases) is discovered, classified, de-duplicated and recorded in one manifest, and a bulk path puts new and changed documents into the docs plane with provenance and removes the ones that disappeared.

**Status**: Shipped in PR #177 (2026-10-29). gaps_found: no live ingest; criteria 1, 3 and 4 partial. Record: [63-VERIFICATION.md](milestones/v1.8-phases/63-corpus-atlas/63-VERIFICATION.md).

**Depends on**: none (v1.6 docs plane on main). Phases 64-66, 69 and 70 build on its manifest.

**Repos**: agent-substrate (new package `packages/corpus`; `packages/cli/src/corpus`; `packages/mcp-server/src` corpus module, routes, tools, a migration step; `docs/corpus.md`, `docs/runbooks/corpus-ingest.md`)

**Requirements**: [ATLAS-01, ATLAS-02, ATLAS-03, ATLAS-04, ATLAS-05, ATLAS-06]

**Success Criteria** (what must be TRUE):

  1. `@substrate/corpus` scans roots and returns sorted, deterministic entries `{repo, path, kind, tier, sha256, bytes, source, commit}`; clones and linked worktrees of one origin collapse to one canonical checkout, byte-identical copies collapse to one entry and the scan report lists the collapsed copies (bounded), so a copy is never mistaken for a deleted file and, when the canonical copy disappears, the next copy becomes canonical and the plan reports a rename; exclusions and size caps hold (fixture trees cover each rule).
  2. `substrate corpus scan`, `plan`, `ingest` and `status` work against a server: `plan` sends entries without bodies and prints add, change, rename and tombstone counts; `ingest` is a dry run until `--execute`.
  3. A migration step creates `corpus_documents` (additive, reversible, digest fixture and rollback-compat doc updated); `POST /corpus/plan`, `POST /corpus/ingest` and `GET /corpus/status` plus the MCP tools `corpus_status` (read, fail-open) and `corpus_ingest` (write, fail-closed, operator surfaces) are audited and admitted like the docs tools; the new table is covered by the index archive and restore spec and its restore is tested.
  4. The LightRAG bulk path sends batches through `POST /documents/texts` (LightRAG v1.5.7 `InsertTextsRequest`; the route fixture records it) with bounded concurrency and one pipeline poll per batch, redacts and refuses secrets as `docs_ingest` does, and carries repo, path, kind, tier and commit into the document source.
  5. A removed or renamed document is tombstoned: its docs-plane document is deleted through `delete_document` (only when no other active row shares that plane document), its row says `tombstoned`, and a rename (same sha, new path) is reported as a rename. A tombstone is only ever created for a repository the scan covered completely, at the tiers and from the sources it declares in the plan's scope: a narrower scan (`--tier`, `--max-repos`, `--source`, one `--root`), a repository that failed to read, or a truncated tree leaves the earlier documents untouched, and tests show it.
  6. A second identical run reports `unchanged` for every document and sends nothing; a run killed half way resumes without re-sending the documents already recorded.
  7. Source adapters for a Greptile export directory and for GitHub repositories through `gh` produce the same entries; both are bounded by `--max-repos` and `--tier`.

**Contracts** (fixed so the units agree): the manifest key is `(repo, path)`; the plan's scope is `{repos, maxTier, sources}` and the server tombstones a row only when its repo, tier and source fall inside it and the scan reported that repo complete; migration step numbers are assigned in merge order, not by phase (the migrate-contract test requires every version from 1 to N, so a unit takes the next free number when it rebases onto main and the table names stay fixed); `repo` is `owner/name` from the origin remote, else `local/<directory>`; the docs dataset is `corpus` (added to `DATASET_TRIGGERS` and `DEFAULT_SEARCH_DATASET_NAMES`); the document source URL is `https://github.com/<owner>/<repo>/blob/<commit>/<path>` for a GitHub origin and `corpus://<repo>/<path>` otherwise; kinds and tiers are the closed lists in `packages/corpus/src/protocol.ts`; flags are `SUBSTRATE_CORPUS_ROOTS`, `SUBSTRATE_CORPUS_CONCURRENCY` (4), `SUBSTRATE_CORPUS_BATCH_DOCS` (20) and `SUBSTRATE_CORPUS_BATCH_BYTES` (1000000).

**Plans**: none written (no gsd-plan-phase run; built in one orchestrated wave of edit-only units, recorded in SUMMARY.md)

### Phase 64: Embedding fabric

**Goal**: Substrate itself can embed text with the owner's TEI service, cheaply and safely, and uses it to find near-duplicate documents.

**Status**: Shipped in PRs #179 (2026-10-29) and #183 (2026-10-29). gaps_found: TEI never contacted live; criterion 3 partial. Record: [64-VERIFICATION.md](milestones/v1.8-phases/64-embedding-fabric/64-VERIFICATION.md).

**Depends on**: none for the client; Phase 63 for the planner hook.

**Repos**: agent-substrate (`packages/mcp-server/src/planes/tei.ts`, `packages/mcp-server/src/cache.ts` class `emb`, `packages/mcp-server/src/fabric`, `packages/corpus/src/similarity.ts`, docs)

**Requirements**: [EMB-01, EMB-02, EMB-03, EMB-04]

**Success Criteria** (what must be TRUE):

  1. The TEI client (`/embed`, `/info`, `/health`) batches to the server's limit, times out, retries with backoff and opens a breaker; a model or dimension other than `SUBSTRATE_TEI_MODEL` and `SUBSTRATE_TEI_DIM` is refused with a closed reason. A fake TEI server in the tests covers each path.
  2. `SUBSTRATE_EMBED_CACHE=on` caches vectors in Dragonfly under the `emb` class keyed by model and sha256, every key has a TTL, and the cache-conformance test still passes.
  3. `fabric_status` has a `tei` resource (health, model, dimension, breaker) and the compliance check fails a TEI URL that is neither loopback nor an allowed proxy; fabric fixtures and order tests are updated.
  4. `nearDuplicates` in `@substrate/corpus` takes vectors and returns pairs above a threshold with their similarity; `POST /corpus/neardup` embeds document excerpts through the TEI client and returns the pairs, `substrate corpus plan --neardup` prints them, and no document is dropped on that signal alone.

**Plans**: none written (no gsd-plan-phase run; built in one orchestrated wave of edit-only units, recorded in SUMMARY.md)

### Phase 65: Doc Watch

**Goal**: When documentation changes in a registered repository, the docs plane follows without anyone running a command, and a restart never re-ingests what has not changed.

**Status**: Shipped in PR #186 (2026-10-30). gaps_found: criteria 2 and 3 PARTIAL; no reconcile timer exists. Operator-gated: installing the git hooks, the watch service and the sweep timer. Record: [65-VERIFICATION.md](milestones/v1.8-phases/65-doc-watch/65-VERIFICATION.md).

**Depends on**: Phase 63 (manifest, plan and ingest).

**Repos**: agent-substrate (`packages/corpus/src/watch.ts`, `packages/cli/src/corpus`, `packages/collectors/src/install-git-hook.ts` and the git hooks, `packages/mcp-server/src/service.ts` planning refresh, `infra/vps`, docs)

**Requirements**: [WATCH-01, WATCH-02, WATCH-03, WATCH-04, WATCH-05]

**Success Criteria** (what must be TRUE):

  1. `substrate corpus sync --repo R` plans and ingests only that repository's changes; `substrate corpus watch` watches registered roots with a debounce and coalesces a burst into one sync per repository (injected clock and fake watcher in the tests).
  2. The default triggers write nothing into any repository (the watcher and the reconcile are read-only). Git hooks are an opt-in: an installer the operator runs for chosen repositories adds post-merge, post-checkout and post-rewrite hints beside the existing post-commit collector; a hook sends a bounded `docs.changed` hint, always exits 0 and never overwrites a foreign hook.
  3. The server's planning refresh reads its state from the manifest instead of an in-memory map, so a restart re-ingests nothing unchanged (test with two server instances over one store).
  4. `infra/vps/substrate-corpus-watch.service`, `substrate-corpus-sync.service` and `substrate-corpus-sync.timer` are staged like the existing units, with `Nice`, an idle I/O class, `CPUQuota` and `MemoryMax` set so the shared host is never starved, and the watcher drops to sweep-only when the inotify watch limit is reached; `substrate corpus reconcile` compares the active manifest rows with the docs plane and reports a row whose plane document is gone (re-ingesting it only with `--execute`); the reconcile run fetches into a Substrate-managed blobless mirror (never into the user's repository) and reads the mirror's default-branch tree directly (`git ls-tree` and `git cat-file`, not the working tree), so a push made elsewhere is found although the local checkout did not move; one view applies per repository per sync, the mirror's tree overlaid path by path with the checkout's own documentation changes, and tests cover a remote-only push, a local edit together with an unrelated remote change (both visible) an alternation of local edits and remote-only pushes without pulling that never flip-flops or re-ingests an unchanged file, and a failed fetch followed by recovery that changes no row (the stale mirror keeps being read).
  5. Each sync emits a `docs.sync` note (event-sources row, vocabulary lock unchanged) and a lag metric; a breach raises the existing `docs.freshness` warning.

**Plans**: none written (no gsd-plan-phase run; built in one orchestrated wave of edit-only units, recorded in SUMMARY.md)

### Phase 66: Docs Reflect

**Goal**: The docs RAG improves with use, the way Hindsight does: it remembers what was retrieved, learns what helped, prefers the current document to the one it replaced, writes digests of what it knows and reports what it could not answer.

**Status**: Shipped in PR #184 (2026-10-30). PARTIAL; see the milestone audit.

**Depends on**: Phase 63 (manifest); Phase 64 (optional semantic signals).

**Repos**: agent-substrate (`packages/corpus/src/authority.ts`, `packages/corpus/src/reflect.ts`, `packages/mcp-server/src` retrieval telemetry, `docs_feedback`, re-rank, a migration step, docs)

**Requirements**: [REFLECT-01, REFLECT-02, REFLECT-03, REFLECT-04, REFLECT-05]

**Success Criteria** (what must be TRUE):

  1. With `SUBSTRATE_DOCS_TELEMETRY=on` every `docs_search` appends a bounded, redacted row (query hash and a capped redacted text, returned document keys, backend, scores) to `corpus_retrievals` (its own migration step), with retention.
  2. `docs_feedback` (MCP tool and REST route) records helpful, unhelpful, stale, wrong or duplicate against a document key, is audited, admission-limited and idempotent per session and document.
  3. `scoreDocument` is a pure, tested function of tier, kind, recency, supersession and feedback; `SUBSTRATE_DOCS_RERANK=shadow` records what the re-rank would have changed, `on` applies it, `off` is the default.
  4. Supersession is detected for a newer version of the same path, a live document and its milestone archive, and an explicit `superseded-by` marker; citations carry `stale` and `superseded_by`.
  5. `substrate corpus reflect` writes one digest document per repository (current milestone and phase, last decisions, open items, extracted deterministically from STATE and ROADMAP) into the docs plane and retains it in Hindsight with `document_id` replace; `corpus status --gaps` lists the queries that returned nothing useful.

**Plans**: none written (no gsd-plan-phase run; built in one orchestrated wave of edit-only units, recorded in SUMMARY.md)

### Phase 67: Live Steering GA

**Goal**: Live Steering is something an operator can see and use, and a session can learn what the other sessions of its repository are doing.

**Status**: Shipped in PRs #180 (2026-10-29) and #192 (2026-10-30). PARTIAL in delivery: the steering and context hooks are not installed; delivery to a real session has not been shown. Record: [67-VERIFICATION.md](milestones/v1.8-phases/67-live-steering-ga/67-VERIFICATION.md).

**Depends on**: none (v1.6 steering and planning planes on main).

**Repos**: agent-substrate (`packages/mcp-server/src` steering routes, `session_context`, brief sections, durable session registry, a migration step; `packages/cli/src` `steer` and the session hook; docs)

**Requirements**: [STEER-01, STEER-02, STEER-03, STEER-04, STEER-05, STEER-06]

**Success Criteria** (what must be TRUE):

  1. `substrate steer sessions|status|queue|ack|list|listen` work over REST routes that carry the same audit, admission and operator guard as the MCP tools; agents still cannot author directives.
  2. `session_context` (MCP tool and `GET /session/context`) returns a bounded, redacted digest of the other live sessions of the caller's repository: presence, worktree and branch, claims, recent events, handoffs and planning changes, each with its source and age.
  3. `memory_brief` gains `sessions`, `steering` and `handoffs` sections behind `SUBSTRATE_BRIEF_SESSIONS`, within the existing size bound.
  4. Session state lives in `live_session_bindings` (migration 42), survives a restart, and expiry is enforced in SQL (`expires_at`). The historical `steering_sessions` table (migration 37) has no runtime role (owner decision, 2026-11-19).
  5. `substrate session hook` reads `checkpoint_hint` from an acknowledged directive and writes the named checkpoint; a `context` trigger prints the digest; `hook-config` prints all five triggers.
  6. `GET /steering/wait` long-polls for a directive for one session with a bounded timeout; `steer listen` uses it.

**Plans**: none written (no gsd-plan-phase run; built in one orchestrated wave of edit-only units, recorded in SUMMARY.md)

### Phase 68: Worktree Fleet

**Goal**: Many sessions can work in git worktrees of the same repository without filling the disk, losing track of which worktree is whose, or finding out about conflicts at merge time.

**Status**: Shipped in PRs #178 (2026-10-29), #185, #188, #189, #190 and #193 (2026-10-30). Repository gaps closed by 45550f94 (dispatcher roots, report entry point `scripts/worktree-report.ts`, disk floor, no-origin trust); `prune` and `guard` call the workspace guard; the owner accepted the 300-pair conflict bound (2026-12-24). PARTIAL: merge-back can still race check-then-note across worktrees or hosts, and no timer unit runs the fleet report. Record: [68-VERIFICATION.md](milestones/v1.8-phases/68-worktree-fleet/68-VERIFICATION.md).

**Depends on**: Phase 67 for the brief integration (criterion 6) only.

**Repos**: agent-substrate (new package `packages/fleet`; `packages/cli/src/worktree`; `packages/collectors/src/worktree-graph.ts`; `packages/mcp-server/src` registry routes and a migration step; `packages/dispatcher` disk floor; docs)

**Requirements**: [FLEET-01, FLEET-02, FLEET-03, FLEET-04, FLEET-05, FLEET-06]

**Success Criteria** (what must be TRUE):

  1. `SUBSTRATE_WORKTREE_ROOTS` replaces the hard-coded root in `worktree-graph.ts`, and `@substrate/fleet` finds worktrees with `git worktree list --porcelain` from every repository under the configured roots, including linked worktrees outside them.
  2. `POST /worktrees/report` stores the inventory in `worktrees` (its own migration step): path, repo, branch, head, base, dirty, ahead, behind, last commit time, size, session and graph attribution, PR state when known.
  3. `substrate worktree prune` is a dry run until `--execute`, removes only worktrees that are clean (ignored files that hold work, such as an ignored `.planning/` or local notes, count against it because `git worktree remove` deletes them silently; only regenerable directories like `node_modules` are exempt), pushed and idle past a threshold and whose current `HEAD` is an ancestor of the default branch or equals the head commit of a merged PR (a branch that gained commits after its PR merged is never `safe`), never the primary checkout or the current directory, and writes one ledger note per removal; tests include a branch that advanced after its merge.
  4. `substrate worktree conflicts` lists, for one repository, the changed files per worktree against the merge base, the overlapping pairs, a `git merge-tree` prediction of a textual conflict for each pair and a suggested merge order.
  5. `SUBSTRATE_WORKTREE_MIN_FREE_GB` is enforced by `substrate worktree provision` and the dispatcher's `ensure_worktree`, and the doctor reports worktree disk use against it.
  6. With the registry on, `memory_brief` names other sessions' worktrees that touch files the caller's worktree touches.

**Plans**: none written (no gsd-plan-phase run; built in one orchestrated wave of edit-only units, recorded in SUMMARY.md)

### Phase 69: Doc Proofs

**Goal**: Which documents the corpus held, and when, can be proved from the Solana devnet anchor the ledger already writes every hour.

**Status**: Shipped in PR #181 (2026-10-29). gaps_found: no anchored hour yet; the anchor job, its key and its timer are operator-gated. Record: [69-VERIFICATION.md](milestones/v1.8-phases/69-doc-proofs/69-VERIFICATION.md).

**Depends on**: Phase 63 (manifest). The anchor job, its funded key and its timer stay operator-gated.

**Repos**: agent-substrate (`packages/corpus/src/merkle.ts`, `packages/cli/src/corpus`, `packages/mcp-server/src` proof route and event, docs)

**Requirements**: [PROOF-01, PROOF-02, PROOF-03, PROOF-04]

**Success Criteria** (what must be TRUE):

  1. `corpusRoot` is the RFC 6962 Merkle root over sorted `(repo, path, sha256)` leaves built with `@substrate/ledger`'s functions, and is identical for equal manifests and different for any change.
  2. Each sync emits one `docs.corpus.root` note carrying the root, the count and the manifest version (event-sources row; no new event kind, no new memo format).
  3. `substrate corpus prove --repo R --path P` returns an inclusion proof; `substrate corpus verify` accepts a valid proof offline, rejects a tampered leaf, path or sibling, and reports the anchored hour and transaction when chain evidence exists and `unanchored` when it does not.
  4. `docs_search` replies carry `corpus_root` (short form) so a session's ledger trail says which corpus it read.

**Plans**: none written (no gsd-plan-phase run; built in one orchestrated wave of edit-only units, recorded in SUMMARY.md)

### Phase 70: Docs SLO and eval

**Goal**: The docs plane's quality is measured, guarded in CI and operable by someone who did not build it.

**Status**: Shipped in PR #182 (2026-10-30) and PR #176. gaps_found: criteria 3 and 5 PARTIAL; the baseline reads 1.0 on every metric. Record: [70-VERIFICATION.md](milestones/v1.8-phases/70-docs-slo-and-eval/70-VERIFICATION.md). Operator runbook: `docs/runbooks/docs-rag-operations.md`.

**Depends on**: Phase 63; Phases 65 and 66 for the metrics they emit.

**Repos**: agent-substrate (`packages/corpus/src/eval.ts`, `scripts/docs-eval.ts`, `scripts/docs-lint.test.ts`, observability series, `docs/runbooks/docs-rag-operations.md`, `infra/vps` canary)

**Requirements**: [EVAL-01, EVAL-02, EVAL-03, EVAL-04, EVAL-05]

**Success Criteria** (what must be TRUE):

  1. `generateGolden` derives queries from document titles and headings with the expected document key; `scoreRun` computes recall at k, MRR and latency percentiles; `scripts/docs-eval.ts` runs them against a live server with `--execute` and against a fake retriever otherwise.
  2. A deterministic offline harness (a lexical retriever over a fixture corpus) runs in `bun test` and fails when ranking, de-duplication or the re-rank regress.
  3. Ingest throughput, sync lag and retrieval quality are metric series with SLO thresholds in flags; `fabric_status` and the docs canary report a breach; the staged canary timer runs `docs-eval`.
  4. A test fails on a broken relative link anywhere in `docs/` and `.planning/` (archives included; the 42 broken links of the three legacy roadmaps and the 8 in the v1.3 pattern records are fixed), and on a missing level-1 title in `docs/` and the live `.planning/` files (archived plans are exempt from the title rule).
  5. `docs/runbooks/docs-rag-operations.md` covers deploy, first ingest, timers, rollback and the command that proves each step, and the documents this milestone writes are themselves in the corpus: the golden set has a case for each new runbook and the eval finds it.

**Plans**: none written (no gsd-plan-phase run; built in one orchestrated wave of edit-only units, recorded in SUMMARY.md)

### Phase 71: Multi-Session boundary

**Goal**: Enforce authenticated bindings on live session-scoped reads and writes. Foreign and unknown targets return indistinguishable not-found responses. Live session identifiers are unguessable and never reused. Preserve operator-only steering writes and the redacted repository-wide `session_context` digest.

**Status**: Passed, 5/5 (71-VERIFICATION.md, update 2026-12-24). The PostgreSQL restart and authority suites ran in CI with no skips; the owner accepted the replaced suites as a contract change and kept the operator private-read override; Greptile was waived 2026-11-19. Evidence: [71-VERIFICATION.md](milestones/v1.8-phases/71-multi-session-boundary/71-VERIFICATION.md).

**Depends on**: none

**Requirements**: [HARD-S1]

**Repos**: agent-substrate (`packages/mcp-server/src/server.ts`, `packages/mcp-server/src/planning/steering.ts`, `packages/mcp-server/src/mcp.ts`, `packages/cli/src/steer/`)

**Success Criteria** (what must be TRUE):

  1. Foreign and unknown live session IDs produce the same 404 status, body, and headers on every private session read or write, including directive lists, wait/listen, MCP steering tools, docs-session registration/transitions, and session-scoped steering augmentation. No directive, acknowledgement, or session state changes on refusal.
  2. Operator authority remains explicit; permitted cross-session operations remain available. Refusal audits hash requested identifiers and record no private session body. Principal-keyed limiting runs before binding lookup.
  3. Server-issued session identities have at least 128 bits of cryptographic randomness; durable ownership and closed-session tombstones prevent reissue or cross-surface takeover, including after restart. An unavailable authority fails closed rather than accepting a volatile substitute.
  4. The existing operator-only queue/ack contract and legacy unkeyed command shape remain unchanged. All affected callers migrate to the explicit session identity lifecycle; no alias silently bypasses binding checks.
  5. The redacted repo-wide `session_context` digest remains available as designed in Phase 67. Re-run the recorded steering regression file set and the new isolation/revocation/restart failure-injection cases; record pass/skip counts and any deliberate contract changes.

**Plans**: [71-01](milestones/v1.8-phases/71-multi-session-boundary/71-01-PLAN.md) (SQL authority), [71-02](milestones/v1.8-phases/71-multi-session-boundary/71-02-PLAN.md) (CLI/private records), [71-03](milestones/v1.8-phases/71-multi-session-boundary/71-03-PLAN.md) (service and transports), [71-04](milestones/v1.8-phases/71-multi-session-boundary/71-04-PLAN.md) (consumer verification and docs), [71-05](milestones/v1.8-phases/71-multi-session-boundary/71-05-SUMMARY.md) (Greptile remediation, summary only). All four plans locally verified; 71-05 gates re-run; external sign-off pending.

### Phase 72: Repo allowlist and scoped credentials

**Goal**: A session can address only the repositories on its allowlist, and each repository's credential is scoped to that repository.

**Status**: Passed 7/7 (72-VERIFICATION.md, re-verified 2026-11-19). Allowlist refused at API/CLI before git; credential scoped to repo; grant model preserves HARD-S2 owner grant.

**Depends on**: Phase 71

**Success Criteria** (what must be TRUE):

  1. A repository outside the session's allowlist is refused at the API and the CLI before any git call runs.
  2. A credential scoped to one repository cannot read another repository's worktrees or corpus.

**Plans**: none written

### Phase 73: Ledger tamper evidence

**Goal**: A rewrite, reorder, deletion or tail truncation of the event ledger is detected by recomputing the chain from the stored rows, and the verified head is anchored.

**Status**: Implemented locally; gates green (2026-11-01): typecheck, Biome lint, full repository suite (11,380 pass, 2 skip, 0 fail), Python suites (330 pass), phase-close locks and audit gate. Greptile findings on PR 201 are addressed: a mismatched anchored hour still runs the head comparison, deleted trailing hours are found through their `graph_chain_leaves` rows, a failed head reaches evidence as `head_failed`, leaves commit to event ids, malformed leaf ids are untrusted rather than thrown, recovery adopts only a memo whose heads root matches the saved one (7441a02a), the landed memo is read back and must equal the stored memo byte for byte (caabf61b), and an unreadable leaves lookup is an untrusted verdict rather than a 500, with an expired read reported as budget exhausted (8d98932d, caabf61b). Known gap: if this graph's leaves for an hour are also deleted, that hour is not enumerated for this graph and this graph's verify does not report it; the hour's anchor stays on chain. Criterion 1 is covered by tests against fake stores and the fake Solana runner. Criterion 2 is met per (graph, session) chain, because chains are per session (`verifyGraph` groups by session before ordering). Live devnet sends and production DDL were not run and remain operator-gated. Draft PR; not merge-ready. Discovery: `verifyChain` (`packages/mcp-server/src/event.ts`) and `Substrate.verifyGraph` (`packages/mcp-server/src/service.ts`).

**Depends on**: none

**Success Criteria** (what must be TRUE):

  1. Tests save the graph's head before the change, then edit a stored payload, delete a middle event, truncate the last events, and rewrite the whole chain with recalculated `hash` and `prev`. Each is compared with that saved head: the edits and the rewrite report the first differing event id, and truncation reports the first missing event id.
  2. The chain head for each graph is recorded in the hourly anchor. That recorded head is the trusted earlier proof criterion 1 compares against; a head recomputed from the stored rows is never used as the proof.

**Plans**: [73-CONTEXT](milestones/v1.8-phases/73-ledger-tamper-evidence/73-CONTEXT.md) (decisions D73-01 to D73-07); [73-01](milestones/v1.8-phases/73-ledger-tamper-evidence/73-01-PLAN.md) (serial units U1 to U4); [73-01-SUMMARY](milestones/v1.8-phases/73-ledger-tamper-evidence/73-01-SUMMARY.md).

### Phase 74: Cross-repo compensating actions

**Goal**: A real operation spanning at least two registered repositories records durable per-repository step state. Partial failure leaves compensated state or explicit needs-attention, never silent partial success; each retry is idempotent.

**Status**: Engine plus route landed; 3/3 criteria verified (74-VERIFICATION.md, re-verified 2026-11-19). Route: cross_repo_fanout/status/compensate MCP tools (mcp.ts:1681) and POST/GET /cross-repo/* (server.ts:1843); admission/route-policy/observe wired. Human_needed only for migration step 43 rehearsal on restored dump (operator-gated).

**Depends on**: Phase 72 (registered repositories, containment and credential-scoped execution)

**Requirements**: [HARD-R1]

**Success Criteria** (what must be TRUE):

  1. Execute an actual operation across at least two registered repositories and persist operation/step state before effects, using stable dedupe keys and idempotent per-step retry.
  2. A forced failure at step N yields compensated pre-operation state or a durable needs-attention result naming unfinished/failed compensation steps; never report success for a partial operation.
  3. Exercise failure and compensation failure against temporary real repositories. Recovery/status exposes the parked result and cannot overwrite an outside ref change or silently repeat a completed effect.

**Plans**: none written

### Phase 75: DragonflyDB degradation

**Goal**: When the cache plane is open or unreachable, reads fall back to the authoritative store without losing state, and admission behaves as declared.

**Status**: Implemented locally; gates green (2026-11-01): typecheck, Biome lint, full repository suite (11,316 pass, 2 skip, 0 fail), Python suites (330 pass), phase-close locks and audit gate. Criterion 1 is covered by tests: with the cache breaker open, brief and recall answer authoritatively. Criterion 2 is covered by the per-class `SUBSTRATE_BUDGET_<CLASS>_BREAKER` flags, which default to fail-open, refuse boot on an invalid value, and record a fail-closed refusal as `refused` in enforce and `bypass` in shadow. Residual R1, a refused generation bump remembered in-process only and bounded by the 5-minute brief TTL, is recorded in the phase context. Draft PR #200; not merge-ready. Discovery: the cache plane already runs through `callPlane` and `CircuitBreaker` (`packages/observability/src/breaker.ts:99`), and no authoritative state lives only in the cache.

**Depends on**: none

**Success Criteria** (what must be TRUE):

  1. With the cache breaker open, brief and recall return authoritative results. A test proves it.
  2. Admission under an open breaker follows a declared policy per class (fail open or closed), set in flags.

**Plans**: none written

### Phase 76: Telemetry buffer and dead-letter

**Goal**: An event that fails to write to GreptimeDB is buffered, retried and dead-lettered with a record. No event is dropped silently.

**Status**: Implemented (EventBuffer + backoff + dead-letter with hash; /healthz depth; flag-bounded). Verified 2/2 in repo (76-VERIFICATION.md, re-verified 2026-11-19); human_needed for systemd buffer/dead-letter paths, claim-withdrawal policy, D76-01 scope decision.

**Depends on**: Phase 73 (shared ledger write path)

**Success Criteria** (what must be TRUE):

  1. A failed event write enters a bounded buffer, is retried with backoff, and after the retry budget is written to a dead-letter store with its hash.
  2. Buffer and dead-letter depth are reported in `/healthz` and bounded by a flag.

**Plans**: none written

### Phase 77: Steering idempotency and ordering

**Goal**: A steering command carrying an idempotency key applies once across retries and carries a sequence number, so the reader sees delivery order.

**Status**: Implemented (idempotency keys with sequences; unkeyed unchanged). Verified 5/6 in process (77-VERIFICATION.md, re-verified 2026-11-19); restart durability + migration 44/45 rehearsal remain operator-gated.

**Depends on**: Phase 71

**Success Criteria** (what must be TRUE):

  1. A replayed keyed command returns the original result and writes nothing.
  2. Unkeyed commands keep working unchanged (owner decision, 2026-10-30).
  3. A keyed reply exposes its sequence number, a replay returns the same sequence, and two distinct commands are delivered in sequence order. `restDirective` omits the sequence today, though `SteeringInbox` tracks one internally.

**Plans**: none written

### Phase 78: Cross-layer reconciliation

**Goal**: The ledger, the index and the cache agree, and any drift is reported with evidence. No drift is repaired destructively without a confirmed plan.

**Status**: Implemented (forget pair + graph pairs in cross-layer-reconcile-pairs.ts; scheduled read-only run with confirmed-plan repair). Verified 2/4 (78-VERIFICATION.md, re-verified 2026-11-19); unit install + SUBSTRATE_RECONCILE_GRAPHS scheduling scope + live-mismatch approval remain operator decisions.

**Depends on**: Phases 73, 75, 76

**Success Criteria** (what must be TRUE):

  1. A scheduled reconcile reports per-layer counts and the first mismatching key, and writes nothing on a clean run.
  2. Repair is a separate confirmed step with a plan record, following the corpus delete rules.

**Plans**: none written

### Phase 80: DG-1a DragonflyDB Gate probe and readiness check

**Goal**: A deterministic DragonflyDB readiness probe (PING liveness, memory headroom <0.80, eviction growth, write round-trip, optional visibility) whose verdict is the fabric dragonfly row truth and a healthz body field.

**Status**: Shipped in PR #229. Verified passed 9/10 (80-VERIFICATION.md, canonical digest at merge; criterion 9 live healthz/fabric capture human_needed, INFO excerpt captured).

**Depends on**: Phase 78

**Success Criteria**:

  1. Verdict ok only on real PONG with passing headroom, no eviction growth, passing write round-trip.
  2. Fabric row and healthz body carry the verdict; status codes untouched; no second RedisClient.

**Plans**: 1/1 complete (80-PLAN.md)

### Phase 81: DG-1b DragonflyDB Gate implement-or-document decision

**Goal**: Decide implement vs document-only for the gate; implement enforcement if the probe is healthy.

**Status**: Shipped in PR #229. DECISION: implement. Verified passed 6/6 (81-VERIFICATION.md).

**Depends on**: Phase 80

**Success Criteria**:

  1. Gate flag registered, default off, junk refused; enforce blocks serving on unavailable/unconfigured, degraded still serves.
  2. No second RedisClient; fail-open preserved.

**Plans**: 1/1 complete (81-PLAN.md)

### Phase 82: E2 Dragonfly shared-context cache

**Goal**: Namespaced session/worktree context + output + hot-retrieval cache with per-kind TTL, Lua atomic claim-once, tested durable fallback.

**Status**: Shipped in PR #229. Verified passed 6/6 (82-VERIFICATION.md).

**Depends on**: Phase 81

**Success Criteria**:

  1. Shared keys namespaced with per-kind TTL on every put/claim; claim-once atomic via eval.
  2. Fallback to durable read on gate block/expiry, never stale, bypass counted; single gate owner.

**Plans**: 1/1 complete (82-PLAN.md)

### Phase 83: E1 Live Steering multi-worktree sessions

**Goal**: SessionRegistry view over leases + live-session bindings, single operator per session via CLI, deterministic conflict detection.

**Status**: Shipped in PR #229. Verified passed 6/6 (83-VERIFICATION.md).

**Depends on**: Phase 82

**Success Criteria**:

  1. Registry joins binding + held lease + fresh worktree, excludes expired/lapsed/stale, sorted; no migration.
  2. Single operator enforced (stranger denied, no-lease-id refused pre-call, no lease leak); conflicts deterministic.

**Plans**: 1/1 complete (83-PLAN.md)

### Phase 84: E3 unified memory fabric + E6 episodic memory

**Goal**: remember/recall/forget routed to Hindsight-owned banks with provenance-only LightRAG join; episodic outcomes with visible supersession.

**Status**: Shipped in PR #229. Verified passed 6/6 (84-VERIFICATION.md).

**Depends on**: Phase 83

**Success Criteria**:

  1. Hindsight-only writes; provenance metadata-only; LightRAG writes structurally rejected.
  2. Episodic record + supersession chain both ways + retrieval; loop green.

**Plans**: 1/1 complete (84-PLAN.md)

### Phase 85: E4 orchestration + E7 Leader fencing

**Goal**: Delegation handoffs with namespace + permission model and per-agent audit; epoch-fenced single-writer with TTL queue and dead-letter surfacing.

**Status**: Shipped in PR #229. Verified passed 5/5 (85-VERIFICATION.md).

**Depends on**: Phase 84

**Success Criteria**:

  1. agent:<surface> namespace, allowlist fail-closed, one audit note per delegation.
  2. Stale-epoch/stranger writes rejected without running; TTL expiry surfaces to DLQ, never dropped.

**Plans**: 1/1 complete (85-PLAN.md)

### Phase 86: E5 observability + E8 replay/audit

**Goal**: Correlation threading, burn alerts, read-only replay to checkpoint, mirrored summaries.

**Status**: Shipped in PR #229. Verified passed 5/5 (86-VERIFICATION.md). Milestone-closing phase.

**Depends on**: Phase 85

**Success Criteria**:

  1. Correlation traced to all plane paths; healthz echo validated-only per-request.
  2. Burn detector fires/degrades correctly; replay read-only with chain-first verify; mirrors never throw.

**Plans**: 1/1 complete (86-PLAN.md)

### Phase 100: F1 live STATE reflection

**Goal**: STATE.md and phase transitions are ingested to LightRAG on write, so FSM states-as-docs stay current in realtime.

**Status**: Shipped in PR #232. Verified passed 7/7 (100-VERIFICATION.md, canonical digest at merge).

**Depends on**: Phase 86

**Success Criteria**:

  1. Post-write hook ingests STATE.md + phase SUMMARY transitions to LightRAG with run lineage.
  2. Freshness SLI reports ingest lag; stale states are detectable, never silently served.

**Plans**: TBD (run /gsd-plan-phase 100 to break down)

### Phase 101: F2 Hindsight relationship learning

**Goal**: Cross-file and cross-markdown relationships are learned into Hindsight banks and enrich recall.

**Status**: Shipped in PR #232. Verified passed 6/6 (101-VERIFICATION.md, canonical digest at merge).

**Depends on**: Phase 86

**Success Criteria**:

  1. Relation extractor records file/markdown relations (imports, refs, phase deps) with provenance.
  2. Recall returns relationship context; self-improvement loop updates relations on new evidence.

**Plans**: TBD (run /gsd-plan-phase 101 to break down)

### Phase 102: F3 Greptime event-driven doc refresh

**Goal**: Agent/file-change events in Greptime trigger debounced LightRAG re-ingest of affected docs.

**Status**: Shipped in PR #232. Verified passed 6/6 (102-VERIFICATION.md, canonical digest at merge).

**Depends on**: Phase 100

**Success Criteria**:

  1. Event subscription maps file/change events to doc re-ingest with debounce + coalescing.
  2. Failed refreshes surface to dead-letter; no event loss on restarts.

**Plans**: TBD (run /gsd-plan-phase 102 to break down)

### Phase 103: F4 multi-worktree/project state sharing

**Goal**: Other agents/sessions read live state snapshots across worktrees and projects in realtime.

**Status**: Shipped in PR #232. Verified passed 7/7 (103-VERIFICATION.md, canonical digest at merge).

**Depends on**: Phase 100

**Success Criteria**:

  1. SessionRegistry exposes snapshot read API keyed by session/graph/worktree with freshness metadata.
  2. Cross-project reads work without leaking credentials; degraded reads are labeled.

**Plans**: TBD (run /gsd-plan-phase 103 to break down)

### Phase 104: F5 Live Session Steering injection v2

**Goal**: Event-driven TODO injection into live sessions with filters, idempotency and ordering.

**Status**: Shipped in PR #232. Verified passed 7/7 (104-VERIFICATION.md, canonical digest at merge).

**Depends on**: Phases 102, 103

**Success Criteria**:

  1. Subscription filters select steering-worthy events; injections are idempotent and ordered per session.
  2. Injection failures are visible with retry; never duplicates a TODO.

**Plans**: TBD (run /gsd-plan-phase 104 to break down)

### Phase 105: F6 in-session recall

**Goal**: Agents recall memory/provenance mid-session within a latency budget.

**Status**: Shipped in PR #232. Verified passed 7/7 (105-VERIFICATION.md, canonical digest at merge).

**Depends on**: Phase 101

**Success Criteria**:

  1. On-demand recall path serves brief + ad-hoc queries with provenance in budget.
  2. Misses degrade gracefully with explicit provenance gaps (never fabricated).

**Plans**: TBD (run /gsd-plan-phase 105 to break down)

### Phase 106: F7 15-repo ingest verification + steering test

**Goal**: Ingest all 15 repos to live LightRAG and prove realtime markdown→state→session steering.

**Status**: Shipped in PR #232. Verified passed via gap closure (106-VERIFICATION.md, canonical digest at merge). Milestone-closing phase.

**Depends on**: Phases 102, 104, 105

**Success Criteria**:

  1. All 15 repos ingested to live LightRAG with per-repo evidence (operator live window).
  2. End-to-end test: doc edit → event → refresh → state update → steering injection observed.

**Plans**: TBD (run /gsd-plan-phase 106 to break down)

## v1.23 Continuum data plane v2 (Phases 156–166)

Requirement ids `CDP-<phase>-NN`. The 2026-12-28 run piloted 156, 157, 158, 160, the hypertable part of 161 and the Swarm
and Ultrathink charts of 162, and built the 400-feature catalogue (165, 166); gap closure on 2026-12-29 built the rest.
Every phase reads `human_needed`: what is open is owner steps, and the phases' own features are not verified live.
Merged: substrate#652, #658, #660, #662, #663, realm#497, substrate#661 (153bc0b4, deployed), ultrathink #705 (57622155)
and gsd-pstack #281 (f6323a40); #662 and #663 are deployed. Other gap-closure and adapter pull requests: substrate #665
(merged a3ca0bec and deployed 2026-12-29), agent-realm #498 (merged 59b9bd6d), swarm#276 (open, stacked on swarm#275, which another session is still
landing). substrate#661 (ADR 0034) replaced the EXPchain leg of phase 159 with SP1 proofs of hourly roots on Solana
devnet. The data plane is on for all surfaces in production since 2026-12-29.

- [ ] Phase 156: [Data contracts and capture spine](phases/156-data-contracts-capture-spine/CONTEXT.md) ([human_needed](phases/156-data-contracts-capture-spine/156-VERIFICATION.md), 5/5)
- [ ] Phase 157: [Hindsight three-level memory banks](phases/157-hindsight-three-level-memory-banks/CONTEXT.md) ([human_needed](phases/157-hindsight-three-level-memory-banks/157-VERIFICATION.md), 6/6; lane lessons stay agent-private by decision)
- [ ] Phase 158: [Harness and member tool-call capture](phases/158-harness-member-tool-call-capture/CONTEXT.md) ([human_needed](phases/158-harness-member-tool-call-capture/158-VERIFICATION.md), 6/6; sibling adapters in flight)
- [ ] Phase 159: [Dual-chain anchoring and proofs](phases/159-dual-chain-anchoring-proofs/CONTEXT.md) ([human_needed](phases/159-dual-chain-anchoring-proofs/159-VERIFICATION.md), 5/5; ZK spike measured offline; EXPchain leg replaced by ADR 0034)
- [ ] Phase 160: [Agent context windows](phases/160-agent-context-windows/CONTEXT.md) ([human_needed](phases/160-agent-context-windows/160-VERIFICATION.md), 5/5)
- [ ] Phase 161: [Hypertables, JetStream and telemetry](phases/161-hypertables-jetstream-telemetry/CONTEXT.md) ([human_needed](phases/161-hypertables-jetstream-telemetry/161-VERIFICATION.md), 6/6)
- [ ] Phase 162: [Statecharts and actors](phases/162-statecharts-actors/CONTEXT.md) ([human_needed](phases/162-statecharts-actors/162-VERIFICATION.md), 5/5; shadow code in sibling pull requests)
- [ ] Phase 163: [SpacetimeDB live state](phases/163-spacetimedb-live-state/CONTEXT.md) ([human_needed](phases/163-spacetimedb-live-state/163-VERIFICATION.md), 4/4; module publishes open)
- [ ] Phase 164: [Lakehouse, analytics and tracing](phases/164-lakehouse-analytics-tracing/CONTEXT.md) ([human_needed](phases/164-lakehouse-analytics-tracing/164-VERIFICATION.md), 4/4)
- [ ] Phase 165: [Catalogue delivery waves](phases/165-catalogue-delivery-waves/CONTEXT.md) ([human_needed](phases/165-catalogue-delivery-waves/165-VERIFICATION.md), 4/4; [165-01-SUMMARY](phases/165-catalogue-delivery-waves/165-01-SUMMARY.md))
- [ ] Phase 166: [Substrate subsystem enhancements](phases/166-substrate-subsystem-enhancements/CONTEXT.md) ([human_needed](phases/166-substrate-subsystem-enhancements/166-VERIFICATION.md), 4/4; [166-01-SUMMARY](phases/166-substrate-subsystem-enhancements/166-01-SUMMARY.md))

## v1.24 Consolidated data mesh (Phases 167–171)

Requirement ids `DM-167-NN`, `AW-168-NN`, `NG-169-NN`, `MS-170-NN`, `BD-171-NN`. Built and verified 2026-12-29 (substrate#680)
and applied live the same day; completed 2026-12-30. Phases 170 and 171 passed live; 167–169 passed on the owner's
reported owner checks of 2026-12-30 (records and gaps in the phase VERIFICATION files). Audit: [v1.24-MILESTONE-AUDIT.md](milestones/v1.24-MILESTONE-AUDIT.md).

- [x] Phase 167: [Optimise ClickHouse and Redpanda; memory-fabric dashboard](milestones/v1.24-phases/167-optimise-telemetry-stores/CONTEXT.md) ([passed](milestones/v1.24-phases/167-optimise-telemetry-stores/167-VERIFICATION.md), 5/5; [167-01-SUMMARY](milestones/v1.24-phases/167-optimise-telemetry-stores/167-01-SUMMARY.md))
- [x] Phase 168: [Agent awareness](milestones/v1.24-phases/168-agent-awareness/CONTEXT.md) ([passed](milestones/v1.24-phases/168-agent-awareness/168-VERIFICATION.md), 4/4; [168-01-SUMMARY](milestones/v1.24-phases/168-agent-awareness/168-01-SUMMARY.md))
- [x] Phase 169: [Tool nudges into sessions](milestones/v1.24-phases/169-tool-nudges/CONTEXT.md) ([passed](milestones/v1.24-phases/169-tool-nudges/169-VERIFICATION.md), 4/4; [169-01-SUMMARY](milestones/v1.24-phases/169-tool-nudges/169-01-SUMMARY.md))
- [x] Phase 170: [Data mesh registry and Continuum rules](milestones/v1.24-phases/170-data-mesh-registry/CONTEXT.md) ([passed](milestones/v1.24-phases/170-data-mesh-registry/170-VERIFICATION.md), 2/2; [170-01-SUMMARY](milestones/v1.24-phases/170-data-mesh-registry/170-01-SUMMARY.md))
- [x] Phase 171: [Backlog debt from v1.23](milestones/v1.24-phases/171-v123-backlog-debt/CONTEXT.md) ([passed](milestones/v1.24-phases/171-v123-backlog-debt/171-VERIFICATION.md), 3/3; [171-01-SUMMARY](milestones/v1.24-phases/171-v123-backlog-debt/171-01-SUMMARY.md))

## Progress

| Phase | Milestone | Plans Complete | Status | Completed |
|-------|-----------|----------------|--------|-----------|
| 16. Production parity and rehearsal harness | v1.3 | 5/5 | Complete    | 2026-10-08 |
| 17. Event vocabulary and audit policy | v1.3 | 3/3 | Complete    | 2026-10-09 |
| 18. Guard rails and shared redactor | v1.3 | 4/4 | Complete    | 2026-10-09 |
| 19. Lane B collectors | v1.3 | 5/5 | Complete    | 2026-10-10 |
| 20. Production identity and Phase 0 UAT | v1.3 | 6/6 | Complete    | 2026-10-11 |
| 21. skills_propose | v1.3 | 6/6 | Complete    | 2026-10-11 |
| 22. Skills sync, bridge and miners | v1.3 | 4/4 | Complete    | 2026-10-11 |
| 23. Claim mirror and DoD gate | v1.3 | 6/6 | Complete    | 2026-10-11 |
| 24. substrate-dispatcher | v1.3 | 4/4 | Complete    | 2026-10-11 |
| 25. Docs search and ingest (RAG-backend) | v1.3 | 3/3 | Complete    | 2026-10-11 |
| 26. Hindsight recall and Dragonfly cache | v1.3 | 3/3 | Complete    | 2026-10-11 |
| 27. Ledger primitives and ingest order | v1.3 | 4/4 | Complete    | 2026-10-10 |
| 28. Hourly anchor job and verify | v1.3 | 4/4 | Complete    | 2026-10-10 |
| 29. Agent Cards and teachable moments | v1.3 | 3/3 | Complete    | 2026-10-11 |
| 30. desktop_run | v1.3 | 7/7 | Complete    | 2026-10-10 |
| 31. Lane A runtime: spike, packaging and VM host | v1.3 | 3/3 | Complete    | 2026-10-11 |
| 32. Lane A host core | v1.3 | 3/3 | Complete    | 2026-10-11 |
| 33. Lane A dispatch route and approvals | v1.3 | 3/3 | Complete    | 2026-10-11 |
| 34. Invalid-write round trip | v1.4 | 1/1 | Complete | 2026-10-21 |
| 35. expected_version for skills and docs | v1.4 | 1/1 | Complete | 2026-10-21 |
| 36. Degraded-mode exactly-once replay | v1.4 | 1/1 | Complete | 2026-10-21 |
| 37. LANEB | v1.3.x | 1/1 | Complete (accepted debt 2026-10-25); live criteria open | 2026-10-25 |
| 38. MIRROR | v1.3.x | 1/1 | Complete (accepted debt 2026-10-25); live criteria open | 2026-10-25 |
| 39. DISPATCH | v1.3.x | 1/1 | Complete (accepted debt 2026-10-25); live criteria open; PR #91 | 2026-10-25 |
| 40. DOCS-MEMORY | v1.3.x | 1/1 | Complete (accepted debt 2026-10-23); live restore drill open | 2026-10-23 |
| 41. ANCHOR | v1.3.x | 1/1 | Complete (accepted debt 2026-10-23); live devnet proof open | 2026-10-23 |
| 42. SKILL-CARD | v1.3.x | 1/1 | Complete (accepted debt 2026-10-23); live host proof open | 2026-10-23 |
| 43. LANE-A | v1.3.x | 1/1 | Complete (PR #97); live egress and restart proof open (accepted debt 2026-10-23) | 2026-10-21 |
| 44. UAT | v1.3.x | 1/1 | Complete (PR #95) | 2026-10-21 |
| 45. Railway Resource Orchestrator | v1.5 | 1/1 | Complete (accepted debt 2026-10-23); live Railway proof open | 2026-10-23 |
| 46. LightRAG hybrid RAG and the RAG-backend migration | v1.5 | 0/1 | Partial: 1 met; 2 attested (empty source, 2026-12-24); 3 live in naive mode (Run 11); 4 comparator built, no source to gate; 5 partial (shared storage operator-gated); 6 needs operator approval | - |
| 47. GreptimeDB + Dragonfly Predictive Analytics & Cache | v1.5 | 1/1 | Complete (accepted debt 2026-10-23); live warm-up proof open | 2026-10-23 |
| 48. TailscaleDB Secure Unified Proxy Layer | v1.5 | 1/1 | Complete (accepted debt 2026-10-23); live forwarders and cutover open | 2026-10-23 |
| 49. Hindsight Graph Memory with Greptime Events | v1.5 | 1/1 | Complete (accepted debt 2026-10-23); live ledger proof open | 2026-10-23 |
| 50. Dragonfly Pub/Sub for Real-time Events | v1.5 | 1/1 | Complete (accepted debt 2026-10-23); live subscription proof open | 2026-10-23 |
| 51. Enterprise Unified Resource Fabric | v1.5 | 1/1 | Complete (PR #108) | 2026-10-22 |
| 52. GSD-Core planning index and cross-session awareness core | v1.5 | 1/1 | Complete (PR #104 merged 2026-10-27, PR #134 merged 2026-10-28) | 2026-10-28 |
| 53. Steering, conflict control and checkpoint/resume | v1.5 | 1/1 | Complete (PR #136, replaced draft #110) | 2026-10-28 |
| 54. Planning observability and migration inventory | v1.5 | 1/1 | Complete (PR #135, replaced draft #111) | 2026-10-28 |
| 55. Migration safety, session event vocabulary and the v1.6 baseline | v1.6 | 0/0 | Complete (PR #127); criteria 1-5 met in repo | 2026-10-28 |
| 56. LightRAG client contract alignment and storage topology | v1.6 | 0/0 | Complete (PR #127); criteria 1-7 met in repo; deploy operator-gated | 2026-10-28 |
| 57. Tandem memory, LightRAG with Hindsight, with provenance and forget | v1.6 | 0/0 | Complete (PRs #128, #129); criteria 1-5 met with fakes; flags default off | 2026-10-28 |
| 58. Live session steering for multi-day GSD-Core sessions | v1.6 | 0/0 | Complete (PRs #137, #147); 5 of 5 criteria met in repo (VERIFICATION passed 2026-10-28); live steps operator-gated | 2026-10-28 |
| 59. Eternal logging, verifiable checkpoint and rollback events on Solana devnet | v1.6 | 0/0 | Complete in the repository (PRs #128, #129, #150): criteria 1-6 met, VERIFICATION human_needed (live anchoring, funding, timer and send operator-gated) | 2026-10-28 |
| 60. Eternal Memory Knowledge Nexus | v1.6 | 0/0 | Complete (PRs #128, #129); criteria 1-4 met in repo; bucket use operator-gated | 2026-10-28 |
| 61. Session rollback to an exact chat moment with file revert | v1.6 | 0/0 | Merged (PRs #128, #129, #146, #148); criterion 3 partial: no host installs or fires the hook until an operator installs the printed configuration (ADR 0007, D55-4); criteria 1, 2, 4, 5, 6 met; no live rehearsal | - |
| 62. Soak, runbooks and v1.6 close | v1.6 | 0/0 | Complete (PR #130); milestone completion is an operator decision | 2026-10-28 |
| 63. Corpus Atlas | v1.7 | 0/0 | Shipped (PR #177); gaps_found: no live ingest | 2026-10-29 |
| 64. Embedding fabric | v1.7 | 0/0 | Shipped (PRs #179, #183); gaps_found: TEI never contacted live | 2026-10-29 |
| 65. Doc Watch | v1.7 | 0/0 | Shipped (PR #186); gaps_found: no reconcile timer; operator installs the triggers | 2026-10-30 |
| 66. Docs Reflect | v1.7 | 0/0 | Shipped (PR #184); PARTIAL | 2026-10-30 |
| 67. Live Steering GA | v1.7 | 0/0 | Shipped (PRs #180, #192); PARTIAL in delivery: hooks not installed | 2026-10-30 |
| 68. Worktree Fleet | v1.7 | 0/0 | Shipped (PRs #178, #185, #188, #189, #190, #193); PARTIAL: merge-back race across worktrees; no report timer | 2026-10-30 |
| 69. Doc Proofs | v1.7 | 0/0 | Shipped (PR #181); gaps_found: no anchored hour | 2026-10-29 |
| 70. Docs SLO and eval | v1.7 | 0/0 | Shipped (PR #182); gaps_found: baseline self-supervised, reads 1.0 | 2026-10-30 |
| 71. Multi-Session boundary | v1.8 | 4/4 local | Passed 5/5 (2026-12-24; CI PG suites and owner decisions) | - |
| 72. Repo allowlist and scoped credentials | v1.8 | 0/0 | Ported from gsd/v18-p72-rebased (082e653a); human_needed per its own verification | - |
| 73. Ledger tamper evidence | v1.8 | 0/0 | Merged to main as PR #201 | - |
| 74. Cross-repo compensating actions | v1.8 | 0/1 | Partial: engine landed (96d451a4); route and MCP tools landed; step 43 rehearsal operator-gated | - |
| 75. DragonflyDB degradation | v1.8 | 0/0 | Merged to main as PR #200 | - |
| 76. Telemetry buffer and dead-letter | v1.8 | 1/1 | Complete (f3e6798b); buffer paths and claim-withdrawal policy operator-gated | 2026-11-11 |
| 77. Steering idempotency and ordering | v1.8 | 1/1 | Complete (c26b1ef3, b9ecd215); migrations 44-45 rehearsal operator-gated | 2026-11-11 |
| 78. Cross-layer reconciliation | v1.8 | 0/1 | Partial: memory.forget pair only (46956358); scheduler unwired | - |
| 80. DG-1a DragonflyDB Gate probe | v1.9 | 1/1 | Complete — merged as PR #229 | 2026-11-28 |
| 81. DG-1b Gate implement-or-document | v1.9 | 1/1 | Complete — merged as PR #229 | 2026-11-28 |
| 82. E2 shared-context cache | v1.9 | 1/1 | Complete — merged as PR #229 | 2026-11-28 |
| 83. E1 Live Steering multi-worktree | v1.9 | 1/1 | Complete — merged as PR #229 | 2026-11-28 |
| 84. E3+E6 memory fabric + episodic | v1.9 | 1/1 | Complete — merged as PR #229 | 2026-11-28 |
| 85. E4+E7 orchestration + fencing | v1.9 | 1/1 | Complete — merged as PR #229 | 2026-11-28 |
| 86. E5+E8 observability + replay/audit | v1.9 | 1/1 | Complete — merged as PR #229 | 2026-11-28 |
| 92. Projection contract, consumer side | v1.11 | 1/1 | Complete — merged as PR #236 | 2026-12-01 |
| 93. Freshness: ingest lag and brief staleness | v1.11 | 1/1 | Complete — merged as PR #236 | 2026-12-01 |
| 94. Storage consolidation, decided by eval | v1.11 | 1/1 | Partial (H1 holds numerically w/ fixture-ceiling caveat; H2 holds decisively; Stage 1 demote executed, Stage 2 pending) — merged as PR #236 | 2026-12-01 |
| 95. Ephemeral test stack and resource limits | v1.11 | 1/1 | Complete — merged as PR #236 | 2026-12-01 |
| 96. Backup and a tested restore | v1.11 | 1/1 | Complete — merged as PR #236 (nightly job staged disabled, owner enable pending) | 2026-12-01 |
| 97. Session retention and memory governance | v1.11 | 1/1 | Complete — merged as PR #236 | 2026-12-01 |
| 98. Trace ids and drift in every brief | v1.11 | 1/1 | Complete — merged as PR #236 | 2026-12-01 |
| 99. Coverage baseline for the fabric | v1.11 | 1/1 | Complete — merged as PR #236 | 2026-12-01 |
| 100. F1 live STATE reflection | v1.11 | 1/1 | Complete    | 2026-11-28 |
| 101. F2 Hindsight relationships | v1.11 | 1/1 | Complete    | 2026-11-28 |
| 102. F3 event-driven doc refresh | v1.11 | 1/1 | Complete    | 2026-11-28 |
| 103. F4 multi-worktree sharing | v1.11 | 1/1 | Complete    | 2026-11-28 |
| 104. F5 steering injection v2 | v1.11 | 1/1 | Complete    | 2026-11-28 |
| 105. F6 in-session recall | v1.11 | 1/1 | Complete    | 2026-11-28 |
| 106. F7 ingest + steering test | v1.11 | 1/1 | Complete    | 2026-11-28 |
| 107. Databend warehouse | v1.12 | 1/1 | Merged (PR #333), live-proven per SUMMARY; merged without a review score | 2026-12-11 |
| 108. Databend and Anda enhancements | v1.13 | 1/1 | Merged (PR #334); deployed per STATE.md v1.13 record | 2026-12-11 |
| 109. Databend and Anda features | v1.14 | 1/1 | Merged (PR #339); deployed per STATE.md v1.14 record | 2026-12-13 |
| 110. Databend and Anda specializations | v1.15 | 1/1 | Shipped per SUMMARY (PR #345, deployed) | 2026-12-13 |
| 111. Databend and Anda cohesion | v1.16 | 1/1 | Shipped per SUMMARY (PR #347, deployed); some live overlap values pending | 2026-12-14 |
| 112. Dataplane foundations | v1.17 | 0/1 | Merged (PR #350); no SUMMARY; live NATS test not run at audit | - |
| 113. Recall intelligence | v1.17 | 0/1 | Merged (PRs #353, #370, #372); no SUMMARY; live paths unverified | - |
| 114. Cognition wiring | v1.17 | 0/1 | Partial: merged (PRs #352, #373), MF14 closed; MF16 open (owner-held) | - |
| 115. Verifiable ledger | v1.17 | 0/1 | Merged (PRs #351, #357); no SUMMARY; live paths unverified | - |
| 116. Learning loops and cache | v1.17 | 0/1 | Merged (PR #354); no SUMMARY; live paths unverified | - |
| 117. Observability and self-learning | v1.17 | 0/1 | Merged (PRs #355, #367); no SUMMARY; debt per v1.17 and v1.18 audits | - |
| 118. Quality baseline | v1.17 | 0/1 | Merged (PRs #356, #358); REVIEW.md lists open Medium and Low debt | - |
| 119. Derived planes (Qdrant, Redpanda, ClickHouse) | v1.18 | 0/1 | Merged (PR #361); audit: live paths unverified | - |
| 120. Recall intelligence on the vector plane | v1.18 | 0/0 | Merged (PR #362) | - |
| 121. Cognition and self-learning | v1.18 | 0/0 | Partial: merged (PRs #363, #368); NF21 producer only | - |
| 122. Stream and OLAP analytics | v1.18 | 0/0 | Merged (PR #364) | - |
| 123. Trust, operations and wiring | v1.18 | 0/0 | Merged (PR #365); summary covers 119-123 | - |
| 124. Live Session Steering P1+P2 | Substrate programme | 0/0 | Done in production per LSS-P1P2-RECORD (7-day observation opened then) | 2026-12-18 |
| 125. Live Session Steering P3+P4 | Substrate programme | 0/0 | Done per LSS-P3P4-RECORD (PR #375); one leg deferred (SPE-51380) | 2026-12-18 |
| 126. Interop foundations | Substrate 40 | 0/0 | Merged (PRs #378-#380) per PHASE2-RECORD; no 5/5 on #379, #380 | 2026-12-19 |
| 127. Presence and comms | Substrate 40 | 0/0 | Merged (PRs #383-#388); review-gate debt discharged as recorded basis 2026-12-31 (RESUMPTION-2026-12-31) | 2026-12-19 |
| 128. Loop fabric | Substrate 40 | 0/0 | Merged per PHASE456, G-WAVE and J-WAVE records; review-gate debt discharged as recorded basis 2026-12-31 (RESUMPTION-2026-12-31) | 2026-12-21 |
| 129. XFD event backbone | v1.19 | 0/0 | Merged (PRs #453, #494, #496); human_needed 10/10; partly deployed | - |
| 130. Iceberg lakehouse | v1.19 | 0/0 | Merged (PR #469); human_needed 9/10; not deployed | - |
| 131. Cloud placement | v1.19 | 0/0 | Merged (PRs #461, #478); human_needed 9/10; not deployed | - |
| 132. Consistency | v1.19 | 0/0 | Merged (PR #462); gaps_found 5/10; not deployed | - |
| 133. Observability | v1.19 | 0/0 | Merged (PR #468); human_needed 8/10; not deployed | - |
| 134. State machines | v1.19 | 0/0 | Merged (PR #456); human_needed 3/10, 7 parked; deployed | - |
| 135. Derived planes | v1.19 | 0/0 | Merged (PR #467); gaps_found 8/10; not deployed | - |
| 136. Memory fabric recall | v1.19 | 0/0 | Merged (PRs #457, #492, #493); gaps_found 7/10; partly deployed | - |
| 137. Security, governance, cost | v1.19 | 0/0 | Merged (PRs #458, #491); gaps_found 1/10; not deployed | - |
| 138. Quality gates | v1.19 | 0/0 | Merged (PRs #459, #491); human_needed 8/10; deployed | - |
| 156. Data contracts and capture spine | v1.23 | 0/0 | Built (#652, #665); human_needed 5/5 | - |
| 157. Hindsight three-level memory banks | v1.23 | 0/0 | Built (#652); human_needed 6/6 (lane lessons private by decision) | - |
| 158. Harness and member tool-call capture | v1.23 | 0/0 | Built (#652, #665, swarm#276, #705, #498, #281); human_needed 6/6 | - |
| 159. Dual-chain anchoring and proofs | v1.23 | 0/0 | Built (#652, #658, #665); EXPchain leg replaced (#661, ADR 0034); human_needed 5/5 | - |
| 160. Agent context windows | v1.23 | 0/0 | Built (#652, #665); human_needed 5/5 | - |
| 161. Hypertables, JetStream and telemetry | v1.23 | 0/0 | Built (#652, #665); human_needed 6/6 | - |
| 162. Statecharts and actors | v1.23 | 0/0 | Built (swarm#268, ultrathink#696, swarm#276, #705); human_needed 5/5 | - |
| 163. SpacetimeDB live state | v1.23 | 0/0 | Built (#658, #665); human_needed 4/4 | - |
| 164. Lakehouse, analytics and tracing | v1.23 | 0/0 | Built (#658, #665); human_needed 4/4 | - |
| 165. Catalogue delivery waves | v1.23 | 1/1 | Built (#658, #663, #665); human_needed 4/4 | - |
| 166. Substrate subsystem enhancements | v1.23 | 1/1 | Built (#660, #662); human_needed 4/4 | - |
| 167. Optimise ClickHouse and Redpanda; memory-fabric dashboard | v1.24 | 1/1 | Built (#680); passed 5/5 (owner check reported 2026-12-30) | 2026-12-30 |
| 168. Agent awareness | v1.24 | 1/1 | Built (#680); passed 4/4 (owner checks reported 2026-12-30) | 2026-12-30 |
| 169. Tool nudges into sessions | v1.24 | 1/1 | Built (#680); passed 4/4 (owner check reported 2026-12-30) | 2026-12-30 |
| 170. Data mesh registry and Continuum rules | v1.24 | 1/1 | Built (#680); passed 2/2, live | 2026-12-29 |
| 171. Backlog debt from v1.23 | v1.24 | 1/1 | Built (#680); passed 3/3, live | 2026-12-30 |
