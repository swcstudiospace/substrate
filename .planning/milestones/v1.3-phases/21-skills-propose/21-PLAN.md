# Phase 21: skills_propose - Plan

**Goal:** Refresh the Phase 21 verification fingerprint at current HEAD with zero code delta.
**Mode:** refresh
**Scope:** Only `.planning/milestones/v1.3-phases/21-skills-propose/21-VERIFICATION.md`, plus stale path/wording fixes inside that dir. NO product code, NO tests, NO docs, NO phase-plan edits. Do NOT open a real PR, touch production tokens, or remove `/var/lib/substrate/skills/propose.key`.

## Steps

1. **Record base and cleanliness:** run `git rev-parse HEAD`, `git status --porcelain`, and `git log --oneline -5`. Confirm the HEAD SHA for the refreshed report; any dirty tree must be noted, not cleaned.
2. **Confirm no phase-owned delta:** run `git log --oneline <verify-base>..HEAD -- packages/mcp-server/src/skills/ packages/mcp-server/src/event-sources.ts rehearsal-skills* scripts/skills-propose-smoke.ts` and diff phase-21-owned sources (`skills/*`, `event-sources.ts`, `rehearsal-skills*`, `skills-propose-smoke*`) against the last verified base. Expect additive-only changes on shared files (`mcp.ts`, `observe.ts`, `server.ts`, `service.ts`); any owned-source delta escalates to gap-closure (out of this plan's scope).
3. **Re-run phase test files:** run `bun test` scoped to `propose`, `propose.git`, `config` (expect 126 pass / 0 fail baseline), then `service.test.ts`, then `server`/`mcp`/`observe`/`policy` test files, then `skills`/`event-sources`/`rehearsal-env`/`rehearsal-skills` files, plus `http` and `redact-lock.test.ts`. Record exact pass/fail counts.
4. **Re-run repo gates:** run `bunx tsc --noEmit` (expect exit 0), full `bun test` (expect only known F-01 `rehearsal.test.ts` cwd-sensitive failure), and `bun run check:phase-close` (expect pass). Record results verbatim.
5. **Re-run isolated smoke proof:** from a detached worktree at current HEAD (never the production checkout), run `rehearsal up --name p21 --skills-fixture --port <free-port>`, then `bun run smoke:skills-propose` (expect 47/47), then `rehearsal down` and remove the worktree. Record container/run-dir teardown.
6. **Rewrite the verification report:** update `21-VERIFICATION.md` frontmatter (`verified` date, `covered_files` rewritten from `.planning/phases/21-skills-propose/` to `.planning/milestones/v1.3-phases/21-skills-propose/`, refreshed `covered_digest`), append a dated re-verification section with the gate table from steps 3–5, keep `status: passed` with the live-PR proof deferred to Phase 22 and `human_needed` carry-over for the owner-gated live PR + T-21-SC accept. Fold or cite the WR-01 audit-fix addendum per existing narrative.

## Acceptance

- Named bun test files green (step 3 counts recorded, 0 fail outside known F-01); `bunx tsc --noEmit` exit 0; full `bun test` shows only known F-01; `check:phase-close` passes; isolated smoke 47/47 with teardown confirmed.
- `21-VERIFICATION.md` has canonical `covered_files` paths, refreshed digest, dated re-verification section, and `status: passed` with `verification.status` honest: live-PR proof still deferred to Phase 22 (`human_needed` carried over for owner merge + T-21-SC accept).

## AI-SPEC verdict

N/A — no new AI integration; this phase ships an MCP/REST/CLI propose path with deterministic validation, and the refresh adds no AI behavior. Do not create AI-SPEC.md.

## Research note

Re-verification must confirm: (a) phase-21-owned sources byte-identical to last verified base, (b) all 24 truths re-evidenced at current HEAD with exact gate counts, (c) stale `covered_files` paths corrected, (d) deferred live-PR truth still routes to Phase 22 and T-21-SC remains owner-accept INFO/non-blocking.

## Patterns note

No new code — closest analog is the 2026-10-11 close-out sweep section already in `21-VERIFICATION.md` (additive shared-file registrations, owned sources byte-identical, digest refresh, verdict unchanged).
