# Phase 94 SUMMARY — Storage eval, decided by evidence (STAGE 1 EXECUTED, observing; Stage 2 pending)

Branch `gsd/v1-11-94-storage-eval` (from main; waved on stacked worktree). Pre-registered rule applied verbatim under owner sign-off.

## Numbers (Wave 1, frozen corpus, seeded, deterministic)

- **H1**: lightrag/hindsight/dual all recall@5 = 1.000, MRR = 1.0 on 93 golden questions (×2 identical). Delta 0.000 → HOLDS numerically. Caveat recorded: fixture corpus sits at ceiling; embedding-level differences are out of this instrument's resolving power (harness is lexical by design).
- **H2**: 14/14 query sets identical rows; Timescale p95 faster on every set (pooled 196ms vs 282ms; cap 2000ms). HOLDS decisively on real stores (test Greptime + Timescale, 2101 seeded events).
- **Standby proofs**: both passed — LightRAG stop 12s (recall fails open, restart serves ~30s); Greptime stop 11s (breaker opens correctly, writes gated, Timescale reads healthy). No data/config/tokens touched.

## Decision per rule: DEMOTE direction, staged

ADR 0012 (`docs/adr/0012-demote-greptime-and-lightrag-to-standby.md`): demote BOTH, executed STAGED — Stage 1 Light now (simpler, fail-open); Stage 2 Greptime gated on the historical-rows data story (migrate vs dual-read vs leave-in-place) + full consumer enumeration. One-millisecond observation with rollback criteria.

## Verification

- `tsc --noEmit`: clean. Union 874/874 across 18 files. `check:phase-close` green. Rollback-compat 22/22.
- Phase 92 SEQ-quirk: new-harness lock entry follows the established single-file precedent (same rationale as greptime-smoke), no directory-wide exemption.

## Not done (explicit)

- Demote execution: STAGE 1 DONE (see below); STAGE 2 (Greptime) pending its data story + one-milestone observation of Stage 1.
- **STAGE 1 EXECUTED 2026-11-29 ~19:23 UTC**: `docker stop substrate-prod-lightrag` (exit 0, ~12s). Post-stop: tei/dragonfly/greptime/pg unaffected; /healthz greptime/index/cache/hindsight true, lightrag false (breaker open, honest); eventsWritable true; MCP logs zero errors; host session (this one) fully working = live fail-open proof. TEI/bridge/Greptime untouched. Rollback: `docker start substrate-prod-lightrag` (~30s to serve per proof). Observation window: one milestone; re-promote criteria: any recall/brief degradation attributable to the missing plane, or owner call.
- My v1.10-wave lock-doc precedent applied here too: the new-harness exemption follows the greptime-smoke pattern.
- Dogfood recall still degraded (SPE-41320 open); 93-SUMMARY noted it as the gate item.
