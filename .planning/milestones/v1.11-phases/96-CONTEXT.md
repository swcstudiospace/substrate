# Phase 96 CONTEXT — Backup and a tested restore

Worktree `/root/src/worktrees/as-v111-p96`, branch `gsd/v1-11-96-backup`, stacked on 95 (deps installed).

## Owner answers (kickoff, binding)

- Destination: owner SSH host. **Hostname not yet named — Wave 2 gated on it.**
- Key custody: owner-held. No repo-held credentials, ever.
- Retention: 7 daily + 4 weekly. Delete older first.
- Existing backup: the stale ad-hoc local `pg_dump` — documented read-only, replaced not extended.

## Inherits (verified, not assumed)

- `substrate index archive|verify-archive|restore` (CLI `packages/cli/src/index-archive.ts` + runner in mcp-server; grammar tests in both). Restore refuses prod URLs; `--scratch` only.
- `substrate ledger ... archive` (ledger-archive runner + tests).
- `docs/runbooks/index-archive.md` — restore-to-scratch proof already documented.
- v1.3.x D-D3 precedent: the restore DRILL was never delivered, only its runbook. This phase must not repeat that: the drill RUNS here, supervised.
- Phase 94: `substrate-prod-lightrag` stopped (standby). Phase 95: ephemeral test-stack mechanism (scratch PG adopt-if-serving).

## Wave structure

- Wave 1 (parallel, no hostname needed): U1 per-store inventory (restorable state per store, existing paths, gaps, size/timing baseline) + U2 local drill mechanics (existing archive→sabotage→restore→smoke on scratch only, fixture key ONLY, timings recorded for skeleton slots).
- HITL: exact SSH hostname (+user/path/port if non-default).
- Wave 2 (post-hostname): SSH wiring + nightly schedule + encrypted e2e backup + supervised real drill incl. sabotage test + delete-older-first retention proof.
- Non-goals: key MANAGEMENT (owner's), choosing destination (owner's), LightRAG backup beyond standby state, prod restores (scratch only, always).
