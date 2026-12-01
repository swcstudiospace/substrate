# Phase 94 PLAN — WITH PRE-REGISTRATION (no measurement before owner sign-off)

**OWNER SIGN-OFF 2026-11-29: pre-registration approved as written (H1 5%, H2 p95 ≤ 2000ms, DEMOTE-only-on-both + proven restart, KEEP otherwise, INCONCLUSIVE never rounded up). Measurements authorized.**

Context: `94-CONTEXT.md`. Worktree `/root/src/worktrees/as-v111-p94`. Edit only where specified; skip ALL gates/formatters/tests for final verdict (orchestrator verifies). Do not commit. No merges.

## PRE-REGISTRATION (binding — written before any number is taken)

**H1:** Hindsight-only graph recall is within 5% of dual LightRAG+Hindsight on recall@5, with no MRR regression beyond the harness's own 0.03 sensitivity floor.

**H2:** Timescale-only event/ledger reads serve the ledger query patterns (event append/read, reconcile window reads, verify-chain reads) with p95 ≤ 2000 ms on the identical workload where the dual path also runs (absolute cap borrowed from the docs.search SLO scale; relative check guards host variance).

**Metrics (all recorded per configuration on the same host state):** recall@5 (primary), precision on the judged set, p95 query latency, resident RAM peak per container (`docker stats`), disk per store (`du`). Run identifier, corpus commit, seed, host load note attached to every numbers table.

**Corpus:** `docs/corpus-eval.md` harness golden set, seeded/deterministic (`--seed` recorded), judged sets FROZEN for the duration (no mid-run edits; extension only by addition between full reruns).

**Blinding:** automated metrics are primary (no judge to blind); any human quality spot-check uses anonymized result sets (A/B labels hidden) with the key recorded separately.

**Decision rule (owner-blessed default, final):**
- `DEMOTE` iff H1 holds AND H2 holds AND the standby restart proof passes (stopped store restarts and serves within its documented bound, demonstrated not asserted).
- `KEEP` otherwise (quality drop, or threshold miss on either hypothesis) — dual setup justified by evidence, footprint accepted and budgeted into Phase 4 limits.
- `INCONCLUSIVE` on: non-reproducible verdicts (same corpus+seed diverge beyond tolerance), harness gaps, failed standby proof, or any failed run the unit cannot attribute. INCONCLUSIVE triggers a bounded rerun with more data — never rounded to a decision.

**Out-of-scope stays out:** no MCP loopback change, no credential moves, no reconciler, no dashboard stack. No stopping/removing/retiring ANY store during measurement; demote (stop-only, data retained) happens only after the ADR is merged AND explicitly confirmed in the closeout step.

## Wave 1 (parallel after sign-off; file-disjoint)

- **U-H1 (recall):** drive Hindsight-only vs dual recall on the frozen corpus; collect recall@k/precision/p95/RAM/disk per config. Read-only except its own evidence files under `/tmp` (never the corpus fixtures). No new harness — extend the existing `substrate corpus eval` invocation surface only if flags are missing, else orchestrate via CLI.
- **U-H2 (ledger):** drive Timescale-only vs dual ledger reads on identical query sets; collect p95/latency + correctness (identical result sets); footprint per config. Same read-only constraint.
- Each unit reports a numbers table + the raw evidence locations. Neither unit stops, restarts, reconfigures, or writes to any production store.

## Wave 2 (after Wave 1, gated on rule)

- Apply the decision rule verbatim → ADR with the full numbers table → `docs/ussr-integration.md` + architecture docs sync → (demote path only) stop-but-retain + proven restart → Phase 93-style verification (re-run the suite that matters, full gate).

## Shared non-goals

No new eval harness (extend the existing one only if a flag is genuinely missing, with justification). No live token handling beyond existing fixtures. No commits. No lint/format runs.
