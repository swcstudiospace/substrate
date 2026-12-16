# Phase 118 CONTEXT — v1.17 Whole-project quality baseline (QR1 to QR5)

- **Status:** Review, remediation of verified High, ratchets, dead-export sweep, and quality bar are in the phase branch. PR open, awaiting the Muse gate and green CI.
- **Milestone:** v1.17 — Memory fabric intelligence, quality baseline. Runs last, after phases 112 through 117.
- **Branch:** `gsd/v117-p118-quality-baseline`, from `origin/main` `e401f69c` (phases 112 through 117 merged, 117 library-only).
- **Worktree:** `/root/src/worktrees/as-v117-p118`
- **Source of truth:** `local://V117-CATALOG.md` §"Phase 118"
- **Review:** `.planning/phases/118-quality-baseline/REVIEW.md`

## Goal

Establish a whole-project quality baseline: a reviewed list of Critical, High, Medium and Low findings with `path:line` evidence, remediation of verified Critical and High findings, architecture fitness tests that hold the import and deadline rules, a dead-code sweep, and a written quality bar.

## Results

| Item | Result |
|---|---|
| QR1 review | Five read-only reviewers covered the packages in five areas, plus a grep review of the Python packages. Coverage is partial in the two largest areas (`mcp-server` core and planes). Findings and coverage gaps are in REVIEW.md. |
| QR2 remediation | One verified High fixed: host TEI probe had no deadline on its two network calls. Regression test added. One High not fixed, with the reason below. |
| QR3 fitness tests | `scripts/architecture-fitness.test.ts`: rule R1 (planes do not import cognition), rule R2 (CLI does not import mcp-server internals, ratchet), rule R3 (every `fetch` is bounded in its file, ratchet). |
| QR4 dead-code sweep | 101 exports had no reference in the TypeScript language service. 44 with no identifier occurrence anywhere in code were removed (plus the dead `EnterpriseUnifiedResourceFabric` class cascade in `fabric.ts`). 48 are kept because their identifier still appears elsewhere. 9 in `scripts/` are entry points, not removed. |
| QR5 quality bar | `docs/engineering-quality.md`: each rule with its enforcement (Biome, the architecture test, or review). |

## Open items (must be closed or accepted by the owner)

- **High, not fixed: migration step 48 can brick boot.** `packages/mcp-server/src/index-store.ts:2040-2041`. Step 48 creates an index concurrently under the migration statement timeout. If the timeout fires, an `INVALID` index remains, and step 48's guard raises on every later boot until an operator drops it by hand. The fix must not edit the applied step SQL, because the migration digest is locked. It needs either a pre-step recovery in `migrate()` or an owner decision. Not done in this phase.
- **Reviewer coverage is partial.** The `mcp-server` core (`service.ts` is 12k lines) and the planes were sampled, with grep-only coverage elsewhere. The REVIEW.md Coverage lines say which files were read.
- **Medium and Low findings are open debt**, listed in REVIEW.md with evidence. They are not silently dropped.
- **48 retained exports.** The language service sees no reference, but the identifier appears in other code or comments. A follow-up needs to check each by hand.
- **Ratchet debt.** The CLI's 34 mcp-server internal imports and 5 unbounded `fetch` sites are listed in the architecture test and may only shrink.

## Rollback

No migration, no flag, no behavior change except the TEI probe's new bound (5 s per call, overridable). Reverting the phase restores the previous code.
