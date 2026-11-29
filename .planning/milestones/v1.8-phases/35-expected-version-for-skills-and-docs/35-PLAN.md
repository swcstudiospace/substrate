# Phase 35: expected_version for skills and docs - Plan

Goal: Re-derive the 3/3 Phase 35 verification at HEAD `cafc58e6` and refresh the stale `35-VERIFICATION.md` with no behavior changes.

Mode: refresh

Scope: Only `.planning/milestones/v1.8-phases/35-expected-version-for-skills-and-docs/35-VERIFICATION.md` plus stale path/wording fixes in `.planning/milestones/v1.8-phases/35-expected-version-for-skills-and-docs/`; NO product code (`packages/mcp-server` read-only at execute time).

Steps:
1. Confirm reusable symbols still present at HEAD (read-only): `rg -n "skillVersionStale|SkillProposalStale|staleVersion|proposalFailure|firstVersionConflict" packages/mcp-server/src/memory-write.ts packages/mcp-server/src/service.ts packages/mcp-server/src/skills/request.ts packages/mcp-server/src/docs-ingest.ts`
2. Re-derive Truth 1 (stale rejected, row unchanged): read `docs-ingest.ts` `firstVersionConflict`/`staleVersion` vs `memory-write.ts:versionMismatch` (`version.stale`, `remedy`, `current_version`, `verified_persisted: false`, 409) and `service.ts` `skillVersionStale`/`beforeWork` + `skills/request.ts:proposalFailure` 409 mapping; then run `cd packages/mcp-server && bun test src/docs-ingest.test.ts -t "stale"` and the `skills-approve.test.ts:739` stale case
3. Re-derive Truth 2 (matching version accepted, increments): read the version-increment paths and run `cd packages/mcp-server && bun test src/docs-ingest.test.ts -t "version"` plus `skills-approve.test.ts:772` (new proposal takes version 2)
4. Re-derive Truth 3 (absent field keeps today's behaviour): read the `expected === undefined` early-null guards in `docs-ingest.ts` and `service.ts:beforeWork`, and run `cd packages/mcp-server && bun test src/docs-ingest.test.ts -t "absent expected_version"` plus `skills-approve.test.ts:789` (`registry.calls == ["upsert"]`)
5. Spot-check the two inspection-only notes (no new tests): `rg -n "version.stale|proposalFailure" packages/mcp-server/src/server.ts packages/mcp-server/src/mcp.ts` to confirm HTTP 409 mapping, and `rg -n "concurrent|parallel|race" packages/mcp-server/src/docs-ingest.test.ts packages/mcp-server/src/skills-approve.test.ts` to confirm no concurrent-writer test exists (not a criterion)
6. Rewrite `35-VERIFICATION.md` in place with fresh line numbers, full test output (`cd packages/mcp-server && bun test src/docs-ingest.test.ts src/skills-approve.test.ts src/skills/request.test.ts`), updated `verified:` timestamp, `covered_digest`, and honest `status`; fix any stale paths/wording in the phase dir only

Acceptance: `bun test src/docs-ingest.test.ts src/skills-approve.test.ts src/skills/request.test.ts` passes (164 pass / 0 fail baseline, incl. named cases `docs-ingest.test.ts:575, 613` and `skills-approve.test.ts:739, 772`); `tsc` clean for `packages/mcp-server` if run; `verification.status=passed` with 3/3 truths verified and `human_needed` carried over as none (no operator gate).

AI-SPEC verdict: N/A — refresh-only re-verification of an existing optimistic-concurrency contract; no new AI integration.

Research note: Re-verification must confirm at HEAD `cafc58e6` (not the stale 2026-11-18 record written against a non-ancestor commit): the three ROADMAP criteria (stale rejected/row unchanged, matching accepted/version increments, absent field unchanged) plus the two inspection-only spots (HTTP 409 mapping via code inspection, no concurrent-writer test) using current line numbers and a fresh test run; do not trust line numbers from either VERIFICATION.md.

Patterns note: No new code; closest analog is the v1.4 PLAN/SUMMARY design record plus the `memory-write.ts:versionMismatch` reference contract that skills (`service.ts:beforeWork` → `skills/request.ts:proposalFailure`) and docs (`docs-ingest.ts:firstVersionConflict`/`staleVersion`) both mirror.
