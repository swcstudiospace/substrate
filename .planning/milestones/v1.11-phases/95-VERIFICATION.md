# Phase 95 VERIFICATION — Ephemeral test stack + resource limits

Branch `gsd/v1-11-95-ephemeral` (stacked on 94). Commit e87f6f0 (+846/-2).

## What shipped

- `scripts/test-stack.ts` + `scripts/test-stack.test.ts` (new): up/down lifecycle owned by test entrypoints; exact-set guard rejects prod/look-alikes; fixture-data rule (persistent test data = bug, fixed not accommodated).
- `scripts/p95-container-limits-measure.sh` (new): reproducible measurement.
- Mechanism retargeted to the U3-correct set (test-pg removed); adopt-if-serving PG; docs updated; orphan volume removed.
- Prod limits applied LIVE via `docker update` (no restarts, verified healthy after; data paths untouched beyond limits).

## Verification

- `tsc --noEmit`: clean, including new files.
- `scripts/test-stack.test.ts`: 21/21 (17 U1 + 4 retarget).
- `scripts/docs-lint.test.ts`: 23/23 (covers docs/ci.md, docs/rehearsal.md changes).
- `bun run check:phase-close`: pass.
- Cold cycles ×2 through the mechanism (4s/3s): up → hello green → teardown confirmed gone; only the adopted scratch PG remains.
- Duplicate verdict executed: `substrate-test-pg` + volume removed per exact U3 command (zero connections, scratch-only volume).
- Full-repo sweep: only pre-existing load-flaky timeouts (verified identical at baseline).

## Integrity notes

- Duplicate dispatch mid-phase (my error): two units stood down clean, zero edits, no clobbering.
- Mangled dispatch (my error): one unit received a malformed brief; stood down via explicit message, verified zero edits; work re-dispatched cleanly and verified line-by-line.
- No live tokens touched; no prod restarts; no data loss (test data only, fixture-seeded).
