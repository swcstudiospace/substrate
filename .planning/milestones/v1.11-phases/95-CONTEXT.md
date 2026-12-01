# Phase 95 CONTEXT — Ephemeral test stack and resource limits

Date: 2026-11-29. Milestone v1.11. Worktree `/root≻src/worktrees/as-v111-p95`, branch `gsd/v1-11-95-ephemeral` stacked on the 94 branch. Depends on: nothing executing (Phase 94 closed).

## Key recon facts (verified, not assumed)

- No compose files exist in the repo: the resident test stack (test-pg, test-pg-5432, test-greptime, test-dragonfly) is host-manual with no in-repo definition.
- Tests are env-driven: suites skip without `SUBSTRATE_TEST_PG_URL`; CI uses host-binary scratch postgres (no containers).
- No test, script, or doc references the resident test container names — they are host artifacts, not repo contracts.

## Goal (ROADMAP.md Phase 95)

Test stack runs only when tests need it; every Substrate container carries measured, headroom-justified limits; reclaimed RAM/disk and the new cold-start cost reported in numbers; duplicate test-PG question answered with evidence.

## Units (file-disjoint)

- **U1 test-stack lifecycle**: the new up/down mechanism (compose file OR scripts — discover how prod/test containers were launched via `docker inspect`, then match the mechanism to the finding) owned by test entrypoints.
- **U2 limits + sizing**: measure per-container RSS (docker stats now + any existing metrics; document the method honestly — no 7-day history daemon exists unless discovered); propose limits with headroom in the followup ask.
- **U3 duplicate-PG verdict**: read-only — inspect both test-pg containers (config, volumes, history), grep test configs for references; verdict: keep both with reason, or remove the leftover with its history.
