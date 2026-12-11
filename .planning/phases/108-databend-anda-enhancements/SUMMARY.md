# Phase 108 SUMMARY — Databend + Anda enhancements (v1.13, 13 enhancements)

**Status:** implemented + live-proven; PR/CI/review gate at write time recorded below after PR.
**Linear:** parent SPE-47816; W1 SPE-47817, W2 SPE-47818, W3 SPE-47819, W4 SPE-47820, W5 SPE-47821. Ultrathink graph ut-ff2280317c nodes SPE-47822..47828 (+steps).
**Notion:** v1.13 page https://app.notion.com/p/433bc1a0c7ae8147bf8fd6f1da398ecd; graph task https://app.notion.com/p/433bc1a0c7ae81ba8f01e1d08eb1d71c

## HITL / ambiguity resolutions recorded

- Scope: all 13 enhancements, total across Core/Realm/Ultrathink/Swarm (user HITL "all13" settles total-vs-per-system).
- Anda path: NEW direct read-only sync source (no new Anda writes). Truth source: Linear authoritative for status, `.planning/` canonical for phase state, Notion verified references (evidence/prior waves; uplift q1 resolved, not re-asked).
- Ultrathink: orchestration mode in this repo (no standalone codebase touchpoint) → mode-only N/A for code ownership; planning-loop enhancements (G1 phase_state, wh_v_loop_coverage) serve it. (uplift q2 resolved by evidence.)
- Review gate: Code Actions (GitHub Muse Review workflow) attempted; quota-window manual merge on green CI if legs infra-fail (user HITL, as PR #333). Confidence scored per uplift five-dimension rubric below (q4: rubric adopted for scoring; merge authority per HITL).

## Enhancements delivered (13)

Databend: D1 Anda views over direct tables · D2 warehouse-freshness fabric rule+compliance (flag SUBSTRATE_DATABEND_FRESHNESS_S wired end-to-end, default 86400) · D3 views wh_v_memory_recent/wh_v_graph_open_leases · D4 wh_graph_edges+wh_graph_steps history (real PG cols: edges have no edge_id — derived; steps no updated_at — epoch sentinel, never ingest time) · D5 search ranking kind-priority+recency.
Anda: A1 Nexus FSM lifecycle already in fabric detail (now test-pinned; operation-machine counters NOT tracked in client snapshot — recorded gap, not invented) · A2 wh_anda_recall_runs direct from ledger table anda_recall_runs · A3 reliability reconcile pair `warehouse-anda` report-only · A4 formation health VIEW-FALLBACK over wh_events (FormationOutbox is in-process only, no durable read path; wh_anda_formation table exists, stays empty, honestly reported).
Graph loop: G1 wh_phase_state from `.planning/phases/*` artifacts · G2 wh_v_loop_coverage · G3 wh_v_steering · G4 warehouse_search `surface` filter (client+MCP+service).
Anda decisions direct: wh_anda_decisions from anda_decision_links (space/subject unrecoverable from sha256 key — stored empty; state derived from tx_ref presence).

## Live evidence (observed, this VPS)

- Sync `--source=all --limit=300`: seen=1951 written=1217 skipped=734 failed=0. Re-run: written=5 skipped=1946 failed=0 (idempotent).
- Rows: wh_graph_edges=300, wh_graph_steps=300, wh_phase_state=9 (bounded walk), wh_anda_decisions=1, wh_anda_recall_runs=300, wh_anda_formation=0 (fallback by design). Views: wh_v_memory_recent=147, wh_v_loop_coverage=102 graphs, wh_v_graph_open_leases=0, wh_v_steering=0 (window-bounded).
- Client probe: coverage 13 tables + views fail-soft; search ranking memory-first; surface=omp filter returns hits.

## Verification (orchestrator-run after last edit, pre-PR)

- `bunx tsc --noEmit` clean · biome 0 errors (1 pre-existing info) · phase-close PASS 240/240 (store-lock/redact-lock/ratchet/env-registry all green in targeted run)
- Targeted bun test: 551 pass / 0 fail (databend, reliability, fabric, flag-registry, store-lock, redact-lock, sync, dashboards, ratchet). Known pre-existing local reds outside this set: fabric-mcp 5 (proven at Wave H HEAD, pass in CI).

## Confidence (uplift five-dimension rubric, orchestrator-scored)

1. Correctness/tests: PASS (above + live sync/client proof).
2. Exact-head CI: PENDING at write time (PR CI run recorded after PR opens; score capped at 4/5 until green on final head).
3. Traceability: PASS (SPE-47816/W1-W5, graph SPE-47822-47828, Notion pages, phase 108 artifacts, PR linkage at open).
4. Failure/recovery: PASS (fail-open plane; formation fallback honest; idempotent re-sync live; unconfigured fabric rows never ok).
5. Artifact accuracy: PASS (CONTEXT/PLAN this SUMMARY, ADR 0017, runbook, STATE/ROADMAP).

**Score: 4/5 pre-CI; 5/5 only after exact-head CI green recorded here/appended.** Merge authority: HITL quota-window policy if Code Actions review legs infra-fail again.

## Honest remainders

- A1 operation-machine counters: not tracked in Anda client snapshot (gap recorded; lifecycle pinned).
- A4 formation: no durable read path exists; events-view fallback only until formation persists state durably.
- Deploy of substrate-mcp release + staged unit installs (incl. sandbox drop-ins from v1.12) remain operator-gated; outstanding GSD 46/61/66/67/68/71/74/78 live proofs unchanged.
