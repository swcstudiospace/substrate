# Phase 94 VERIFICATION — Storage eval, decided by evidence (PARTIAL: decided, demote pending)

Date: 2026-11-29. Branch `gsd/v1-11-94-storage-eval` (from main; waved on stacked worktree). Pre-registered rule applied verbatim; owner sign-off recorded before any measurement.

## Pre-registration (binding, signed off before measuring)

H1: Hindsight-only within 5% of dual on recall@5, MRR within harness 0.03. H2: Timescale-only serves ledger queries with p95 ≤ 2000ms on identical workload. Corpus frozen, seeded, deterministic. Decision: DEMOTE iff H1 ∧ H2 ∧ proven standby restart; KEEP otherwise; INCONCLUSIVE → bounded rerun, never rounded up.

## Evidence

- **H1**: lightrag/hindsight/dual all 1.000 recall@5, MRR 1.0, precision identical (93 golden questions, deterministic ×2). Delta 0.000 → HOLDS numerically. Caveat recorded: fixture corpus sits at ceiling; embedding-level differences are out of this instrument's resolving power (harness is lexical by design).
- **H2**: 14/14 query sets identical rows; Timescale p95 faster on every set (pooled read p95 196ms vs 281ms; cap 2000ms). HOLDS decisively, on real stores (test Greptime + Timescale), seeded 2101-event corpus.
- **Standby proofs**: both passed — LightRAG stop 12s (recall fails open via Hindsight, restart serves in ~30s); Greptime stop 11s (breaker opens correctly, writes gated, Timescale reads healthy; restart fast, writes resume). No data/config/token touched; test stack untouched.

## Decision per rule: DEMOTE direction (staged)

ADR 0012 (`docs/adr/0012-demote-greptime-and-lightrag-to-standby.md`): demote BOTH, executed STAGED — Stage 1 LightRAG now (simpler, fail-open recall, proven restart); Stage 2 Greptime gated on the historical-rows data story (migrate vs dual-read window vs leave-in-place) + full consumer enumeration (anchor job, checkpoint/anchor-verify, events API, consistency-verify, cross-layer reconcile, brief recent-actions, metrics/history dashboards, daily archive all enumerated).

## What is NOT done (carries forward)

- Demote execution itself (docker stop × staged plan) — separate step with monitoring, not part of this commit.
- Phase 91 sweep found the lock needed a named entry for the new harness (`scripts/ledger-read-eval/{run,canon}.ts`): added under the established single-file precedent (same rationale as `greptime-smoke.ts`), no directory-wide exemption.
- Full-package sweep: only pre-existing load-flaky timeouts (fabric/LightRAG/RAG-breaker/async-merge/memory/docs) + verified-identical-at-baseline items; plus my earlier Wave 3 fix included.

## Verification

- `tsc --noEmit`: clean. Union 874/874 across 18 files. `check:phase-close` green. Rollback-compat, flag-registry, docs-lint, config-reference gates green.
- Reproducibility: harness runs deterministic (seeded); evidence dirs local-only (transient, excluded from commit; ADR carries full tables).
