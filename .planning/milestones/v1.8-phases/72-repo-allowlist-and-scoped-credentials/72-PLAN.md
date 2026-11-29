# Phase 72: Repo allowlist and scoped credentials - Plan

**Goal:** Re-verify the 7/7 allowlist truth table at HEAD and repair stale references with no product change.

**Mode:** refresh

**Scope:** Only `.planning/milestones/v1.8-phases/72-repo-allowlist-and-scoped-credentials/72-VERIFICATION.md` plus stale path/wording fixes in that dir; NO product code, NO gate redesign, NO phase-74 surface work.

## Steps

1. **Re-read API/CLI gates (no edits):** run `grep -n "authorizeRepo\|scopeRefusal\|scopedDriftScan" packages/mcp-server/src/service.ts packages/mcp-server/src/repo-scope.ts packages/cli/src/worktree/scope.ts packages/cli/src/worktree/command.ts` and confirm SC1 truths 1–2 (refusal before any git call, GATED `/drift` in `route-policy.ts:27`) with refreshed line numbers.
2. **Re-run scope unit gates:** run `bun test packages/mcp-server/src/repo-scope.test.ts packages/mcp-server/src/repo-executor.test.ts packages/cli/src/worktree/scope.test.ts` at execute time and confirm green with zero runner calls on refusal.
3. **Re-run corpus/routes/pg gates:** run `bun test packages/mcp-server/src/corpus/proofs.test.ts packages/mcp-server/src/corpus/proofs.routes.test.ts packages/mcp-server/src/repo-scope.routes.test.ts packages/mcp-server/src/live-session-issue-gate.test.ts` (prior 93 pass cited) and, only if `SUBSTRATE_TEST_PG_URL` names a disposable Postgres, `bun test packages/mcp-server/src/repo-scope.pg.test.ts` (prior 11 pass); confirm truths 3–5 and 7 hold, honoring locked owner decisions (surface-scoped grants; grant-scoped `GET /corpus/root` per `ec2ced00`).
4. **Refresh `72-VERIFICATION.md` only:** fix stale `covered_files` paths from empty `.planning/phases/72-...` to this dir, refresh `authorizeRepo`/`scopeRefusal`/`grantRootOf` line numbers and `covered_digest`, record as-run gate results; keep `scopedGit`-has-no-caller deferred to phase 74 (closed via `cross-repo-ops.ts:213`).

## Acceptance

Gates green: scope unit suites pass, corpus/routes set passes (93 pass reference), pg filter passes where runnable (11 pass reference) or prior evidence cited; `tsc` clean; `72-VERIFICATION.md` status honest (`passed` iff 7/7 hold at HEAD, else gap found), no human_needed carry-over (no operator gates in this phase).

## AI-SPEC verdict

N/A — this phase integrates no new AI; it re-verifies existing allowlist gates with no behavior change, so no AI-SPEC.md is created.

## Research note

Re-verification must confirm all seven truths still hold at HEAD (gate-before-git, CLI refusal before dispatch, in-SQL worktree filter, grant-scoped corpus root, transition refusal before binding read, surface-bearer-plus-grant model, keyed read/write refusal) and that the only rot is stale `covered_files` paths/line numbers.

## Patterns note

Closest analog: gate-before-git with GATED route-policy doors, in-SQL grant predicate, digest-only audit payloads, and degraded-brief early return (`5cd3adaf`); no new code.
