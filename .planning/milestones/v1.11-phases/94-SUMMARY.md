# Phase 94 SUMMARY — Storage eval, decided by evidence (PARTIAL: decided, demote pending)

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

- Demote execution (docker stop per staged plan) + one-milestone observation — separate step with monitoring.
- My v1.10-wave lock-doc precedent applied here too: the new-harness exemption follows the greptime-smoke pattern.
- Dogfood recall still degraded (SPE-41320 open); 93-SUMMARY noted it as the gate item.
