---
phase: 138-quality-gates
verified: 2026-12-24T00:00:00Z
status: human_needed
score: 8/10 must-haves verified (XFD-93 closed 2026-12-24)
behavior_unverified: 0
overrides_applied: 0
gaps:
  - truth: "XFD-93: a plane file outside planes/ makes architecture fitness fail"
    status: resolved
    reason: "R5 flags a DataPlane implementation outside planes/ only when its stem carries a plane/planes/dataplane token or equals an existing planes/ stem. A new packages/mcp-server/src/milvus.ts that implements DataPlane or extends PlaneCore passes."
    artifacts:
      - path: "scripts/architecture-fitness.test.ts"
        issue: "isPlaneImplementationOutsidePlanes (lines 968-976) returns false for a new-named implementation; planted cases (1046-1053) cover only token and existing-stem names"
    missing:
      - "Flag any non-allowlisted file under mcp-server/src, outside planes/, that carries a PLANE_IMPL_MARKERS match; add a planted case with a new name (exclude test files that only type a fake as DataPlane if the scan covers them)"
human_verification:
  - test: "XFD-96 and XFD-97: inspect the merged phase PRs"
    expected: "Each is one phase, lists verify commands and results, merged at Muse Review 5/5 with every required check green; CI run links recorded"
    why_human: "GitHub state is not visible from the code"
  - test: "XFD-98 (parked): Linear and Notion sync with read-back, when the owner reopens it"
    expected: "Row query reads back every id; unmatched ids fail the audit"
    why_human: "Outside this run's user scope"
  - test: "XFD-100 (parked): owner closes or waives MF16 and NF21"
    expected: "Archives run, or an override record carries them with reasons"
    why_human: "Owner-held decision"
---

## Update 2026-12-24: XFD-93 closed

- `e4e96940` (#491): R5 now flags any `DataPlane` implementation outside `planes/`, whatever its file name (`scripts/architecture-fitness.test.ts`).
- The gap-closure PRs #491 to #494 and #496 were merged by owner override below Muse 5/5 with green CI; XFD-96 and XFD-97 should count them as such.

# Phase 138: Quality gates and delivery — Verification Report

**Phase goal:** XFD-91..100. **Status:** gaps_found at initial verification; human_needed after the 2026-12-24 update above.

Method: static goal-backward reading of the code in `.wt/continue`. No tests or gates were run here; the orchestrator runs them centrally. gsd-tools was not used (refused on this host), so no `covered_digest` is recorded.

## Features

| Feature | Verdict | Implementation and wiring | Asserting test |
| --- | --- | --- | --- |
| XFD-91 skips reported, never a false pass | satisfied | `scripts/verify.ts:170-196` (gate list, `skipNote`), printed at `:276`; live suites use `describe.skip` | `scripts/verify.test.ts:77-106`, `:272-281` |
| XFD-92 ratchets, no new suppressions | satisfied | `scripts/code-ratchet.ts:316-330` (compare), Biome step `.github/workflows/ci.yml:77` | `scripts/code-ratchet.test.ts:532-533` (real tree against baseline), `scripts/biome-config.test.ts:40-54` |
| XFD-93 fitness rules | satisfied (2026-12-24) | scripts/architecture-fitness.test.ts R5 | R2, R4 |
| XFD-94 flag-registry completeness | satisfied | `packages/mcp-server/src/flag-registry.ts`, `flag-registry-scan.ts` | `flag-registry.test.ts:42-100`, `scripts/config-reference.test.ts:49-100` |
| XFD-95 docs revision | satisfied (warning below) | `docs/data-planes.md:11-28` (reconciliation table, env names only), `:368-381` (hosted read copies) | `scripts/docs-lint.test.ts:189-190` (links and titles on the real tree). No test asserts row coverage; checked by reading |
| XFD-96 one phase, one PR, proof commands | satisfied (process) | `.github/pull_request_template.md:9-17`, `:27-29`; `AGENTS.md:11` | Template is the stated proof; no test. PR history is a human item |
| XFD-97 CI pins | satisfied | `.github/workflows/ci.yml:60` (Bun 1.4.0), `:71`, `:74`, `:80`, `:82-89` | `scripts/verify.test.ts:298-301` (CI commands equal gate commands). The Bun version itself is not asserted |
| XFD-98 identity sync | parked | Listed in the milestone audit; user scope is local `.planning` only, still true | none |
| XFD-99 generated milestone audit | satisfied | `scripts/xfd-milestone-audit.ts:133-260` | `scripts/xfd-milestone-audit.test.ts:14-27` (byte-for-byte) |
| XFD-100 archive closeout | parked | MF16 and NF21 carried explicitly: `.planning/STATE.md:32`, `.planning/ROADMAP.md:25-26`, audit draft; still owner-held | `scripts/xfd-milestone-audit.test.ts:25-26` (draft never claims COMPLETE) |

## Warnings (not gaps)

- `docs/data-planes.md:341-342` says `SUBSTRATE_ICEBERG` accepts only `off` and the writer is still to come. It accepts `off | shadow | enforce` (`flag-registry.ts:516`) and lines 357-367 describe the shipped writer. Stale text in the phase 135 section.
- `docs/data-planes.md:11` and the phase SUMMARY speak of unmerged v1.19 phases whose rows are pending.
- XFD-91: `packages/mcp-server/src/planes/anda-live.test.ts:48` skips on a missing binary, not an env var, so the note does not name it; the skip total still shows.

## Score

7 satisfied, 1 gap (XFD-93), 2 parked (XFD-98, XFD-100).
