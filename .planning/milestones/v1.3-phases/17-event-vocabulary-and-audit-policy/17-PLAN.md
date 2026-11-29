# Phase 17: Event vocabulary and audit policy - Plan

Goal: Re-verify the locked event vocabulary and audit policy at HEAD with zero code changes, carrying forward the two operator gates.

Mode: refresh

Scope: Only `.planning/milestones/v1.3-phases/17-event-vocabulary-and-audit-policy/17-VERIFICATION.md` plus stale path/wording fixes in that dir; NO product code unless Mode gap-closure names it (it does not).

Steps:
1. Re-run phase-close gate at execute time: `bun run check:phase-close` — expect exit 0, `EVENT_KINDS unchanged at 12 against ab62c91`, `SURFACES equals baseline plus substrate at 42`.
2. Re-run 8-file vocabulary battery at execute time: `bun test packages/mcp-server/src/vocabulary-lock.test.ts packages/mcp-server/src/event-sources.test.ts packages/mcp-server/src/authority.test.ts packages/audit/src/policy.test.ts packages/mcp-server/src/config.test.ts packages/mcp-server/src/store-lock.test.ts scripts/phase-close-check.test.ts scripts/vocabulary-smoke.test.ts` — expect 386 pass, 0 fail.
3. Re-check baseline drift statically at execute time: `git show ab62c91:packages/mcp-server/src/types.ts` vs `packages/mcp-server/src/types.ts:45-82` — confirm EVENT_KINDS 12 ordered identical, SURFACES ends `substrate`, count 42 via `REVIEWED_SURFACE_ADDITIONS` in `scripts/phase-close-check.ts`.
4. Re-check doc markers at execute time: `docs/event-vocabulary.md:96,189`, `docs/mcp-audit.md:296`, `docs/swarm-correlation.md:184` — confirm markers and audit links present.
5. Record operator gates as `human_needed` carry-over in verification status at execute time: live wire proof (`rehearsal up --name <name> --port 0`, `bun run smoke:vocabulary`, `rehearsal down` — expect every EVENT_SOURCES row 202, 0 refusals, full readback, clean teardown) and SURFACES baseline ruling (accept 42 vs enforce literal 27); do NOT run services during verification.

Acceptance: `bun run check:phase-close` exits 0, 8-file battery 386 pass 0 fail, `tsc` not required for this phase (no code touched), and `verification.status` stays honestly `human_needed` with both human items carried over where operator gates remain.

AI-SPEC verdict: N/A — none of these phases integrates a new AI; no AI-SPEC.md to create.

Research note: Re-verification must confirm truths 1-9 and 11 still hold at HEAD (kinds 12, surfaces 42 ending substrate, policy 8 tools decided, gate exit 0) and that truth 10 (live wire proof) remains the only unrun item with the 2026-10-09 transcript predating HEAD.

Patterns note: No new code — closest analog is the prior 17-03 pure-core thin-CLI scripts (`scripts/phase-close-check.ts`, `scripts/vocabulary-smoke.ts`) with exit codes 0/1/2 and consumer.env-only smoke targeting.
