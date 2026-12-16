# Phase 118 PLAN — Whole-project quality baseline

## Steps

1. **QR1 review.** Five read-only reviewers in disjoint areas: planes and fabric; core `mcp-server` surface; data and cognition; CLI, host, collectors, worktree-snapshot, fleet; supporting packages and scripts. A grep review of the Python packages `dispatcher` and `miner` by the integrator. Each finding has a severity and an exact `path:line`. The integrator re-read every candidate High before deciding on it.
2. **QR2 remediation.** Fix each verified Critical and High with a regression test. Medium and Low go to REVIEW.md as open debt.
3. **QR3 fitness tests.** `scripts/architecture-fitness.test.ts` parses every non-test source file with the TypeScript AST. Rules R1, R2 and R3 compare violations against exact allowlists, so a new violation fails and a fixed one must leave the list.
4. **QR4 dead-code sweep.** Candidates: exports with no reference in the language service (101). A candidate is removed only when its identifier occurs nowhere else in the repo's code (the barrel case showed that the language service alone is not enough: a first pass removed exports consumed through `@substrate/corpus`, which produced 236 type errors and was rolled back). Entry-point scripts are excluded. Orphaned helpers left behind are removed in the same change, and `tsc` and Biome confirm the result.
5. **QR5 quality bar.** `docs/engineering-quality.md`, with each rule's enforcement named.

## Verification

- TEI probe: `packages/host/src/telemetry/tei-probe.test.ts` passes 8 of 8, including the hung-endpoint regression test (`probeTei` with a 20 ms budget settles as `unreachable`).
- Architecture test: `scripts/architecture-fitness.test.ts` passes 4 of 4. It sees more than 500 source files, so an empty result cannot pass vacuously.
- `bunx tsc --noEmit` clean and `bunx biome lint .` without errors, after the dead-export removal and the fabric cleanup.
- Full suite: run once on a fresh Postgres database at the end of this phase (result in the PR body).

## Rollback

Revert the phase commit. No migration and no flag.
