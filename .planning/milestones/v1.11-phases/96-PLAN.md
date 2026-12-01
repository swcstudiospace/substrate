# Phase 96 PLAN — Backup and a tested restore

Context: 96-CONTEXT.md. Worktree `/root/src/worktrees/as-v111-p96` (stacked on 95). Edit only; skip ALL gates/formatters/tests (orchestrator verifies). Do not commit. No merges.

## Wave 1 (parallel, no hostname needed)

### U1 — per-store inventory (read-only + timing baseline)

Target: repo root. Owns NOTHING writable except one new file `docs/backup-inventory.md` (new file justified: no existing inventory doc; single place) + co-located test if a helper is created.
- Enumerate every store holding restorable state: Timescale index PG (prod `substrate` DB), GreptimeDB ledger plane, collector state dirs (`SUBSTRATE_STATE_DIR` consumers: spools, offsets), session checkpoints, corpus/LightRAG state (note Phase 94 standby), any on-disk caches that must NOT be backed up (explicit exclusion list with reason each).
- For each: existing archive/restore path (index-archive runner, ledger-archive runner, session rollback tools) or GAP (no path — say so plainly).
- Baseline: approximate sizes + archive/restore durations measured locally (scratch ok) or stated method; no invented numbers.
- Acceptance: doc lists store → path-or-GAP → size → timing; zero edits to existing source; no live-token handling.

### U2 — local drill mechanics (scratch only, fixture key ONLY)

Target: repo root. Owns new helper(s) under `scripts/` + co-located `*.test.ts` ONLY (existing archive runners are read-only inputs, not to edit).
- Using the EXISTING `substrate index archive` path: archive → verify → sabotage a scratch copy (delete/truncate rows in scratch ONLY, never prod; guard refuses prod URLs — prove the refusal) → `index restore --scratch` → smoke test (row counts + one known query green).
- Encryption: fixture-only key material generated in-test, clearly marked TEST-ONLY, never touching owner key paths; document where the real owner-held key plugs in (Wave 2).
- Record measured timings into the slots U1's inventory defines (coordinate via file ownership: U2 writes its own `docs/backup-drill-timings.md`, orchestrator merges).
- Acceptance: full cycle green locally twice; prod-refusal proven; no real keys; no destination needed.

## HITL gate (orchestrator asks after Wave 1)

Exact SSH hostname (+user/path/port if non-default). Nothing in Wave 2 starts without it.

## Wave 2 (post-hostname; orchestrator integrates)

SSH transport wiring + nightly schedule (disabled until destination confirmed reachable) + encrypted e2e backup + supervised REAL drill incl. production-simulating sabotage on scratch-restored copy + delete-older-first retention proof + runbook skeleton (`docs/runbooks/backup-restore.md`) with filled timings. D-D3 lesson: the drill must RUN, not just be written.
