# Phase 94 CONTEXT — Storage consolidation, decided by eval

Date: 2026-11-29. Milestone v1.11. Worktree `/root/src/worktrees/as-v111-p94`, branch `gsd/v1-11-94-storage-eval` (stacked on 93). Depends on: nothing executable (planning-only predecessors n1–n7 done; N2/N3/N4/N5/N6/N7 docs in `.planning/milestones/v1.11-phases/`).

## Program constraint (binding)

Phase 3 runs the poteto EVAL playbook: blinded, measured, PRE-REGISTERED decision criteria. Both outcomes are success (demote-with-standby OR keep-with-evidence); inconclusive stays inconclusive. No store replacement without the verdict. No MCP loopback change, no credentials off VPS.

## Settled inputs (owner decisions — do not re-ask)

- q4: 5% recall standby OK — demote to stopped-but-retained standby iff within 5% recall and latency budget, keep otherwise.
- Dragonfly (coordination/cache) + Solana (provenance anchor) OUT of removal scope, with stated reasons.
- q3: 5m/15m label stale (irrelevant here except cooldown windows between runs).

## Measurement surfaces (verified present this session)

- Eval vehicle: `substrate corpus eval` (`docs/corpus-eval.md`, `scripts/docs-eval.ts` + `docs-eval.baseline.json` + doctest). Golden set is seeded/deterministic; `--json` carries scored/verdict; exit 0 iff recall@5 holds the SLO. Judged sets frozen during runs; corpus extended only by addition, never mid-run edits.
- Recall paths: brief-recall fanout over Hindsight recall vs LightRAG recall (dual today); single-source modes to be driven by harness flags/config switching, never by deleting the other path.
- Ledger reads: Greptime primary path (`greptime.ts` + reconcile reads) vs Timescale/index path (`index-store.ts` reads); same-workload comparison on identical query sets.
- Footprint: `docker stats` peak RSS per container + `du` for disk, recorded per configuration on the same host state.
- Existing SLO scale for calibration: brief.p95 ≤ 800ms, docs.search.p95 ≤ 2000ms, harness recall@5 sensitivity 0.02 / MRR 0.03.

## Out of scope for measurement

Live production stores are READ for metrics; nothing is stopped, removed, or reconfigured until the ADR decision AND (for demote) a proven standby restart. No token/credential handling beyond existing test fixtures.
