---
phase: 35-expected-version-for-skills-and-docs
verified: 2026-11-28T23:57:46Z
status: passed
score: 3/3 must-haves verified
covered_files: ["packages/mcp-server/src/docs-ingest.ts", "packages/mcp-server/src/docs-ingest.test.ts", "packages/mcp-server/src/memory-write.ts", "packages/mcp-server/src/mcp.ts", "packages/mcp-server/src/server.ts", "packages/mcp-server/src/service.ts", "packages/mcp-server/src/skills/request.ts", "packages/mcp-server/src/skills-approve.test.ts", "packages/mcp-server/src/skills/request.test.ts"]
covered_digest: "refresh-only: no product-code change; evidence re-derived at HEAD cafc58e6"
behavior_unverified: 0
overrides_applied: 0
gaps: []
behavior_unverified_items: []
human_verification: []
---

# Phase 35: expected_version for skills and docs - Verification Report

**Phase Goal:** Skill and docs writes enforce the same optimistic-concurrency contract memory decisions already use.
**Verified:** 2026-11-28T23:57:46Z
**Status:** passed
**Re-verification:** Yes - refresh of the stale 2026-11-18 record at HEAD `cafc58e6` (`cafc58e63e035b50793b3e4fc40bdfd885c311f1`); no behavior changes.

Scope: `packages/mcp-server` only (read-only at execute time). The phase's v1.4 design record is at `.planning/milestones/v1.4-phases/35-expected-version-skills-docs/` (PLAN/SUMMARY/CONTEXT). Line numbers below are re-derived at HEAD; do not trust the 2026-11-18 numbers.

## Goal Achievement

### Observable Truths (ROADMAP success criteria)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | A skill or docs write with a stale `expected_version` is rejected with the memory path's error, and the stored row is unchanged. | VERIFIED | Docs: `docs-ingest.ts:803-842` `staleVersion` (absent `expected` -> null at `:808`; whole-call pre-check `firstVersionConflict` at `:940-956`, enforced before the first write at `:1257-1258` with `refused(..., "version.stale", ...)`). Mirrors memory's `versionMismatch` (`memory-write.ts:1250-1280`, `reason: "version.stale"`). Tests `docs-ingest.test.ts:642` (stale refused, byte-identical `seen` record, zero uploads, logged warning) and `:667` (outcome conflict, uploads nothing) pass. Skills: `service.ts:1140-1159` `skillVersionStale` throws `SkillProposalStale` (`:1124-1134`) in `beforeWork` (`:5042-5060`, `expected === undefined` early-null at `:5043`) before any git work; `skills/request.ts:177-192` `proposalFailure` maps it to 409 with `reason: "version.stale"`, `remedy`, `current_version`, `verified_persisted: false`. Test `skills-approve.test.ts:739` ("a stale expected_version is refused before git") passes: 1 pass / 6 expect() calls. |
| 2 | A matching `expected_version` is accepted and the version increments. | VERIFIED | Docs: `docs-ingest.test.ts:680` ("a matching expected_version is accepted and the record version increments") passes; batch/chained-version cases nearby pass (`-t "version"`: 9 pass / 34 expect() calls). Skills: `skills-approve.test.ts:772` ("a matching expected_version is accepted, and the new proposal takes the next version") passes: 1 pass / 4 expect() calls. |
| 3 | A write without the field behaves exactly as it does today. | VERIFIED | Docs: `staleVersion` returns null when `expected === undefined` (`docs-ingest.ts:808`); test `docs-ingest.test.ts:698` ("an absent expected_version keeps today's behaviour") passes (`-t "absent expected_version"`: 1 pass / 5 expect() calls). Skills: `beforeWork` returns null when `expected === undefined` (`service.ts:5043`); test `skills-approve.test.ts:789` ("an absent expected_version keeps today's behaviour: no version is read, and a retry changes no row") passes with `registry.calls == ["upsert"]`: 1 pass / 5 expect() calls. |

**Score:** 3/3 truths verified (0 present-but-behavior-unverified)

### Behavioral test evidence

Run at HEAD `cafc58e6` in this repo (no tracked files changed by the test runs):

```
cd packages/mcp-server && bun test src/docs-ingest.test.ts src/skills-approve.test.ts src/skills/request.test.ts
182 pass, 1 skip, 0 fail, 634 expect() calls, 3 files
```

(Baseline in the 2026-11-18 record was 164 pass / 0 fail; the suite has grown since. Named cases executed individually and green: `docs-ingest.test.ts -t "stale"` 4 pass, `-t "version"` 9 pass, `-t "absent expected_version"` 1 pass; `skills-approve.test.ts` stale/matching/absent cases 1 pass each.)

The behavior-dependent truths (1 and 2, state transitions on stored rows and versions) are covered by named tests that were executed and passed (`docs-ingest.test.ts:642, 680`; `skills-approve.test.ts:739, 772`).

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `packages/mcp-server/src/docs-ingest.ts` | Docs `expected_version` check before any upload | VERIFIED | `firstVersionConflict` (`:940`) planned over every page, enforced at `:1257-1258` before the first write; `staleVersion` (`:803`) with absent-`expected` guard (`:808`). |
| `packages/mcp-server/src/service.ts` | Skill staleness check before git | VERIFIED | `skillVersionStale` (`:1140`), `SkillProposalStale` (`:1124`), `beforeWork` hook (`:5042-5060`, absent-`expected` early-null at `:5043`). |
| `packages/mcp-server/src/skills/request.ts` | 409 mapping and body-shape validation | VERIFIED | `proposalFailure` (`:177-192`) returns 409 with memory's fields (`reason: "version.stale"`, `remedy`, `current_version`, `verified_persisted: false`, `conflict_with` when present). |
| `packages/mcp-server/src/server.ts` | HTTP routes surface 409 | VERIFIED | Docs ingest route maps `version.stale` to 409 (`:1862`); skills propose route uses `proposalFailure` (`:2374-2376`). |
| `packages/mcp-server/src/mcp.ts` | MCP skills tool surfaces the same failure body | VERIFIED | `proposalFailure` used at `:2254`; `version.stale` documented on the docs/skills tool schemas (`:403`, `:1745`, `:2238`). |
| Tests: `docs-ingest.test.ts`, `skills-approve.test.ts`, `skills/request.test.ts` | Cover the three criteria | VERIFIED | See truth table; full 3-file run green at HEAD. |

### Key Link Verification

| From | To | Via | Status | Details |
|------|----|-----|--------|---------|
| docs ingest (`ingestDocsLightrag`) | `firstVersionConflict` / `staleVersion` | planned before first write | WIRED | `docs-ingest.ts:1257-1258` |
| `skills_propose` (`substrate.proposeSkill`) | `skillVersionStale` via `beforeWork` | `service.ts:5042-5060` | WIRED | Runs before any git work (absent `expected` never reaches the check). |
| `SkillProposalStale` | HTTP 409 / MCP error body | `proposalFailure` in `skills/request.ts` | WIRED | Used by `server.ts:2374` and `mcp.ts:2254`; docs side by `server.ts:1862`. |

### Anti-Patterns Found

None blocking. Refresh-only: no product code touched, no TODO/FIXME introduced.

### Requirements Coverage

The uplift-7 audit row "A stale concurrent update is rejected or resolved under the documented policy" (previously FAIL for skills and docs) remains covered for the stale-write rejection path by criteria 1 to 3 above.

## Not Proven

- No concurrent-writer test exists for the stale path under true parallelism. `docs-ingest.test.ts:358, 372` cover concurrent retries sharing one upload (dedup, not version conflicts). This is not a ROADMAP criterion, so it does not change the status.
- The HTTP status 409 for the stale refusal is established by code inspection (`server.ts:1862`, `skills/request.ts:179-192`, `server.ts:2374-2376`), not asserted by the unit tests in this run.

## Human Verification Required

None. No criterion needs a live operator action.

## Gaps Summary

No gaps. All three ROADMAP success criteria hold at HEAD `cafc58e6` and are exercised by passing tests.

---

_Verified: 2026-11-28T23:57:46Z_
_Verifier: Claude (gsd execute-18, refresh-only re-verification)_
