# Phase 95 PLAN — Ephemeral test stack and resource limits

Context: `95-CONTEXT.md`. Worktree `/root/src/worktrees/as-v111-p95` stacked on 94. Edit only; skip ALL gates/formatters/tests for final verdict (orchestrator verifies). Do not commit. No merges.

## Wave 1 (parallel, file-disjoint)

### U1 — test-stack lifecycle
- Discover how prod/test containers were launched (`docker inspect` both test-pg containers + one prod container); match the mechanism: new compose file OR up/down scripts. The mechanism is owned by test entrypoints (bun test setup, not CI config).
- Tear down includes volumes; a test depending on persistent test data is a bug to fix, not a reason to keep state.
- Acceptance: from a cold host with the stack down, the entrypoint starts it, waits for health, runs, tears down (verified by orchestrator, not the unit).

### U2 — limits + sizing
- Measure per-container RSS now (`docker stats`, plus any existing metrics found read-only); document the method honestly. If no 7-day history exists, say so and size from measured + generous headroom, flagged for the followup ask.
- U2 delivers measured numbers + a ready-to-apply patch (file, anchor, exact content); the orchestrator applies it in Wave 2. U2 never edits U1's mechanism files — this keeps the wave file-disjoint.
- Acceptance: limits present in source with per-container numbers + stated headroom basis.

### U3 — duplicate-PG verdict (read-only)
- Inspect both test-pg containers (config, volumes, creation, mounts, references in test configs/scripts). Verdict: keep both with reason, or remove the leftover with its history. No changes — report only.

## Wave 2 (orchestrator integration)
- Cold-run proof x2, prod restart under limits + health, idle `docker ps` shows prod only, numbers in SUMMARY.
