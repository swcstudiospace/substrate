# Phase 109 SUMMARY — Databend + Anda features (v1.14, 18 features)

**Status:** implemented + live-proven pre-PR; CI/review at write time pending (recorded on PR).
**Linear:** parent SPE-47878; W1 SPE-47879, W2 SPE-47880, W3 SPE-47881, W4 SPE-47882, W5 SPE-47883.
**Notion:** https://app.notion.com/p/435bc1a0c7ae815a9bd4f71c69df6337

## HITL / ambiguity resolutions

- Scope: expand to 18 features total (F1–F18). Review: Code Actions attempted; quota-window manual merge on green CI if legs infra-fail (pre-authorized).
- F2/F3: flags default OFF (shadow/enforce opt-in; default brief/memory bytes unchanged). F12 backup timer: installed live post-merge (orchestrator step after merge).
- Truth source: Linear authoritative for status; `.planning/` canonical phase state; Notion verified references. Ultrathink: mode-only (no standalone code touchpoint in this repo). Rubric: uplift five-dimension, scored below.

## Features delivered (18)

- **Tools/Core (W1):** F1 CLI `substrate warehouse status|search|coverage|sync` · F2 brief warehouse section behind `SUBSTRATE_WAREHOUSE_BRIEF` (off|shadow|enforce, injected reader, brief never imports plane) · F3 memory_search warehouse merge behind `SUBSTRATE_WAREHOUSE_MEMORY_MERGE` (dedupe, provenance, fail-open) · F14 search `kind` filter · F18 coverage `docsStale`.
- **Anda/Data (W2):** F4 FSM operation counters in Anda snapshot + fabric detail · F5 settlements direct source → `wh_anda_settlements` (payload-shape filter; strict-action fallback documented) · F6 `wh_hindsight_bank_stats` direct source (fail-soft; live rows 0 — listBanks unreachable from sync context, recorded) · F16 `wh_v_anda_recall_trend` + fabric `warehouse-recall-drop` rule (service passes `andaRecallWorst`).
- **Views/Reconcile/Parity (W3):** F7 `wh_v_anchor_coverage` · F8 `wh_v_resource_usage` (kind-prefix fallback — no stable resource id in mirrored summaries, documented) · F13 `wh_v_graph_blocked` · F15 `wh_v_error_burn` (date_trunc, live-fixed from time_slice) · F9 `scripts/warehouse-parity-eval.ts` · F10 reconcile pair `databend-index` report-only.
- **Ops (W4):** F11 retention prune `--prune-older-than-days` (dry-run default; `--apply` required; live-proven applied=true counts=0 at 3650d) · F12 `substrate-databend-backup` service/timer staged (measured exposure 4.4 ≤ ceiling 4.7; tar confirmed in pinned image; installed live post-merge) · F17 MCP tools catalog → `wh_resources kind=tool` (95 rows live).

## Live evidence (observed)

- Sync all: seen=2053 written=104 failed=0; prune counts correct. Rows: hindsight_bank_stats=0 (fail-soft, see above), anda_settlements=0 (no settlement notes in window), anchor_coverage=83, error_burn=14, resource_usage=4, graph_blocked=490, recall_trend=1 day, tools=95.
- CLI: `warehouse status` ok (15ms); `warehouse search substrate` hits memory-first with provenance.
- Parity eval: 41/41 surfaces probed, 0 skipped, databendUnreachable=false.
- Prune `--apply` at 3650d executed live (applied=true, 0 deleted, failed=0) — DELETE syntax proven on this Databend build.

## Verification (orchestrator-run, pre-PR head)

- tsc clean · biome 0 errors (1 pre-existing info) · phase-close PASS 240/240 · targeted bun test 1042/1042 (35 files incl. locks/ratchet/registry).
- Local sandbox-dropins exposure tests fail on this host only: installed drop-ins leak into `systemd-analyze --offline` assembly for same-named units (with==without locally); clean CI runners are the authority (passed on #333/#334).

## Confidence (five-dimension rubric)

1. Correctness/tests: PASS (above + live sync/CLI/parity/prune).
2. Exact-head CI: PENDING at write time → recorded on PR after green run (score capped 4/5 until then).
3. Traceability: PASS (SPE-47878/W1–W5, Notion v1.14 page, phase 109 artifacts).
4. Failure/recovery: PASS (fail-open everywhere; shadow defaults off; prune dry-run default; backup rollback = disable timer).
5. Artifact accuracy: PASS (CONTEXT/PLAN/SUMMARY, ADR 0018, runbook §12, data-planes, STATE/ROADMAP).

## Honest remainders

- F6 live rows 0: Hindsight listBanks unreachable from sync CLI context (same env substrate-mcp uses); source fail-soft verified (`seen=0 failed=0`). Reachability diagnosis is a follow-up, not hidden.
- F5 settlements live rows 0: no anda.settlement notes in synced window.
- F2/F3 not live until next substrate-mcp deploy (flags default off regardless).
- Outstanding GSD 46/61/66/67/68/71/74/78 live proofs unchanged.
