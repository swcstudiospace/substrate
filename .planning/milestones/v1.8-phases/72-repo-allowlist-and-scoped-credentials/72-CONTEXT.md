# Phase 72: Repo allowlist and scoped credentials - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning

<domain>
## Phase Boundary

Verification-refresh only: re-run the 7/7 truth table from `72-VERIFICATION.md` (2026-11-20, status passed) against HEAD and repair path-stale references. No product change — SC1 (allowlist refused at API/CLI before git) and SC2 (credential cannot read another repo's worktrees/corpus) were verified in code with orchestrator-run tests (93 pass corpus/routes, 11 pass Postgres filter).
**Depends on:** Phase 71 (closed refusal union — live-session ungranted repo returns `not-found` by design).
**Out of scope:** Any gate redesign; session-scoped `SUBSTRATE_REPO_ALLOWLIST` (phase 74's surface); per-repository secrets (owner decided: surface bearer + grant is the credential); graph-keyed reads and other PLAN-§8 leftovers (not phase-72 gaps).
</domain>

<decisions>
## Implementation Decisions

- **Re-verify, don't rebuild:** all seven truths are code-verified; the only known rot is path-stale `covered_files` (points at empty `.planning/phases/72-...`, real plans live in this dir) — refresh references and line numbers.
- **Honor the two 2026-11-16 owner decisions as locked:** surface-scoped grants satisfy the roadmap wording; `GET /corpus/root` stays grant-scoped (closure `ec2ced00`).
- **Keep the `scopedGit`-has-no-caller note deferred to phase 74** (already closed via `cross-repo-ops.ts:213` per the addendum).

### Claude's Discretion
- Whether to re-execute the cited test files or re-check by code read, per the verifier's assignment.
- Exact refreshed line numbers for `authorizeRepo`/`scopeRefusal`/`grantRootOf` call sites.
</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `packages/mcp-server/src/{repo-scope.ts, repo-executor.ts (scopedGit:140), service.ts (scopedDriftScan:7853, admitLiveRepo:6738), corpus/{service.ts:285, root.ts:118}, worktree-registry.ts:390-397, route-policy.ts}` — the gates.
- `packages/cli/src/worktree/{scope.ts:95, command.ts:607}` — CLI refusal before dispatch.
- Tests: `repo-scope*.test.ts`, `repo-executor.test.ts`, `scope.test.ts`, `proofs*.test.ts`, `repo-scope.routes.test.ts`, `live-session-issue-gate.test.ts`, `repo-scope.pg.test.ts` (needs disposable Postgres).
- Docs: `docs/worktree-fleet-api.md` (phase-72 section), `docs/corpus-proofs.md`, `.env.example` + `flag-registry.ts:327-331`.

### Patterns / Integration Points
- Gate-before-git (zero runner calls on refusal); in-SQL grant predicate; GATED route-policy doors; digest-only audit payloads; degraded-brief early return when scoping is off (`5cd3adaf`).
</code_context>

<specifics>
- Success = 7/7 truths hold at HEAD; stale `covered_files` paths corrected; digest refreshed. No behavior change.
</specifics>

<deferred>
- Live Postgres re-run of the worktree grant filter — only if the verifier's assignment allows execution; prior 11-pass evidence stands.
- Phase 74's session-allowlist surface and any route outside the seven truths — not this refresh.
</deferred>
