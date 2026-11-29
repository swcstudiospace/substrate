---
phase: 72-repo-allowlist-and-scoped-credentials
verified: 2026-11-29T00:01:23Z
status: passed
score: 7/7 must-haves verified
covered_files: [".env.example", ".planning/milestones/v1.8-REQUIREMENTS.md", ".planning/milestones/v1.8-phases/72-repo-allowlist-and-scoped-credentials/72-01-PLAN.md", ".planning/milestones/v1.8-phases/72-repo-allowlist-and-scoped-credentials/72-01-SUMMARY.md", "docs/corpus-proofs.md", "docs/worktree-fleet-api.md", "packages/cli/src/worktree/command.ts", "packages/cli/src/worktree/scope.test.ts", "packages/cli/src/worktree/scope.ts", "packages/mcp-server/src/config.ts", "packages/mcp-server/src/corpus/proofs.routes.test.ts", "packages/mcp-server/src/corpus/proofs.test.ts", "packages/mcp-server/src/corpus/root.ts", "packages/mcp-server/src/corpus/service.ts", "packages/mcp-server/src/flag-registry.ts", "packages/mcp-server/src/live-session-issue-gate.test.ts", "packages/mcp-server/src/mcp.drift-scope.test.ts", "packages/mcp-server/src/mcp.ts", "packages/mcp-server/src/memory-policy.ts", "packages/mcp-server/src/memory-recall.ts", "packages/mcp-server/src/planning/steering-tools.ts", "packages/mcp-server/src/repo-executor.test.ts", "packages/mcp-server/src/repo-executor.ts", "packages/mcp-server/src/repo-scope.boundary.test.ts", "packages/mcp-server/src/repo-scope.pg.test.ts", "packages/mcp-server/src/repo-scope.reads-writes.test.ts", "packages/mcp-server/src/repo-scope.routes.test.ts", "packages/mcp-server/src/repo-scope.test.ts", "packages/mcp-server/src/repo-scope.ts", "packages/mcp-server/src/route-policy.ts", "packages/mcp-server/src/server.ts", "packages/mcp-server/src/service.ts", "packages/mcp-server/src/worktree-registry-fake.ts", "packages/mcp-server/src/worktree-registry.testkit.ts", "packages/mcp-server/src/worktree-registry.ts"]
covered_digest: "sha256:1c9e33b5ff3f6df13c2de7d6a14f9f499c72515af27c760e5d36c7c0f85b7804"
behavior_unverified: 0
overrides_applied: 0
decision_coverage:
  honored: ["Surface-scoped grants satisfy the roadmap session-allowlist wording (owner 2026-11-16, locked)", "GET /corpus/root stays grant-scoped (owner 2026-11-16, closure ec2ced00, locked)"]
  total: 2
  not_honored: []
  note: "72-CONTEXT.md present in this dir; both 2026-11-16 owner decisions honored as locked, not re-opened."
owner_decisions_2026_11_16:
  - decision: "Roadmap session allowlist wording"
    owner_answer: "Surface-scoped grants satisfy the roadmap wording. A session-scoped allowlist is not required."
    evidence: "Owner decision for the 2026-11-16 re-verification. Not re-opened as a gap."
  - decision: "GET /corpus/root disclosure"
    owner_answer: "GET /corpus/root must be grant-scoped."
    evidence: "ec2ced00. Orchestrator ran proofs.test.ts, proofs.routes.test.ts, and repo-scope.routes.test.ts after that commit: 93 pass, 0 fail, together with live-session-issue-gate.test.ts."
re_verification:
  previous_status: passed
  previous_score: 7/7
  gaps_closed: []
  gaps_remaining: []
  regressions: []
  note: "2026-11-29 refresh at HEAD cafc58e6 (mode: refresh, no product change). All seven truths re-checked against fresh code reads with refreshed line numbers; scope-unit and corpus/routes suites re-executed green at execute time. Stale covered_files paths (.planning/phases/72-..., .planning/REQUIREMENTS.md) corrected to this dir and .planning/milestones/v1.8-REQUIREMENTS.md; covered_digest recomputed."
behavior_unverified_items: []
observed_2026_11_16:
  - test: "bun test packages/mcp-server/src/repo-scope.pg.test.ts"
    result: "11 pass, 0 fail, against the disposable PostgreSQL named by SUBSTRATE_TEST_PG_URL. Run by the orchestrator after the 2026-11-16 report was written."
observed_2026_11_29:
  - test: "bun test packages/mcp-server/src/repo-scope.test.ts packages/mcp-server/src/repo-executor.test.ts packages/cli/src/worktree/scope.test.ts"
    result: "53 pass, 0 fail at HEAD cafc58e6, including zero-runner-calls-on-refusal assertions."
  - test: "bun test packages/mcp-server/src/corpus/proofs.test.ts packages/mcp-server/src/corpus/proofs.routes.test.ts packages/mcp-server/src/repo-scope.routes.test.ts packages/mcp-server/src/live-session-issue-gate.test.ts"
    result: "94 pass, 0 fail at HEAD cafc58e6 (prior reference 93 pass; one test added since)."
  - test: "bun test packages/mcp-server/src/repo-scope.pg.test.ts"
    result: "blocked-carry-over: SUBSTRATE_TEST_PG_URL is unset in this environment, so the live-Postgres filter run was not re-executed. Prior 11-pass orchestrator evidence (2026-11-16) stands; the in-SQL grant predicate was re-verified by code read at worktree-registry.ts:390-397."
human_verification: []
advisory: []
---

# Phase 72: Repo allowlist and scoped credentials Verification Report

**Phase Goal:** A session can address only the repositories on its allowlist, and each repository's credential is scoped to that repository.
**Verified:** 2026-11-29T00:01:23Z at tip `cafc58e6`
**Status:** passed
**Re-verification:** Yes — refresh after pass (2026-11-20, 7/7); mode is refresh, no product change.

code review skipped (Greptile unavailable, owner override 2026-11-19 — CI gates apply)

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
| --- | --- | --- | --- |
| 1 | SC1 (API): a path in a repository outside the grant is refused before any git call (drift REST and MCP) | ✓ VERIFIED | `scopedDriftScan` at `packages/mcp-server/src/service.ts:8236` calls `authorizeRepo` at 8238 and `authorizeRepoPath` at 8241, returning `repoRefusal` before any `driftScan`/git. `/drift` remains GATED in `route-policy.ts:27`. |
| 2 | SC1 (CLI): `substrate worktree` refuses an ungranted repository or root before any git call | ✓ VERIFIED | `scopeRefusal` at `packages/cli/src/worktree/scope.ts:95` returns before dispatch; `command.ts:631` calls it before the dispatch switch. Owner decision 2026-11-16: surface-scoped grants satisfy the roadmap session-allowlist wording. |
| 3 | SC2 (worktrees): a credential for repo A cannot read repo B's worktrees, with the filter applied in SQL, not after the read | ✓ VERIFIED | `worktree-registry.ts:390-397` applies `lower(repo) in (select jsonb_array_elements_text(...))` inside the `worktrees.list` query, before rows leave the database. Live-Postgres re-run blocked this pass (no `SUBSTRATE_TEST_PG_URL`); prior orchestrator evidence 2026-11-16: 11 pass, 0 fail. `listWorktrees` at `service.ts:5536` gates named repo at 5540 and passes the `repos` grant set. |
| 4 | SC2 (corpus): a credential cannot read another repository's corpus, including the root | ✓ VERIFIED | `corpusRootReply` at `packages/mcp-server/src/corpus/service.ts:292` refuses a caller granted none (`all-repos-not-granted`) and otherwise returns `grantRootOf` over granted repos only (`service.ts:306`). `grantRootOf` at `root.ts:115` filters `tree.ordered` by the granted set. `/corpus/root` is GATED at `route-policy.ts:29`. Re-executed 2026-11-29: 94 pass, 0 fail across the corpus/routes/gate set. |
| 5 | A transition naming an ungranted repository is refused before the session binding is read | ✓ VERIFIED | `prepareReserved` at `steering-tools.ts:102` returns not-found when `admitRepo` is false, before any authority read; `admitLiveRepo` at `service.ts:7094` calls `authorizeRepo` at 7096. `live-session-issue-gate.test.ts` re-executed green in the 94-pass set. |
| 6 | HARD-S2 (grant model): a credential is scoped through the surface bearer plus its grant; repo A cannot authorize repo B | ✓ VERIFIED | HARD-S2 states the grant model in `.planning/milestones/v1.8-REQUIREMENTS.md:122` (owner decision 2026-11-12). `SUBSTRATE_REPO_SCOPES` and `SUBSTRATE_REPO_REGISTRY` registered at `flag-registry.ts:328,332`. `SUBSTRATE_REPO_ALLOWLIST` at `flag-registry.ts:329` is a separate per-session credential map consumed by phase 74's `repo-allowlist.ts`, not the surface grant. |
| 7 | Keyed reads and writes refuse ungranted repositories before the read or write | ✓ VERIFIED | `scopedRepoRefusal` remains the pre-touch gate in `service.ts:7106`; `/worktrees` and `/corpus/proof` remain GATED (`route-policy.ts:28,30`). `authorizeRepo` call sites at `service.ts:2175,4646,4700,5540,7096,7110,7134,7213,7230,7249,7977,8238,8241` gate drift, live-session, worktree-list, and graph/write paths. |

**Score:** 7/7 truths verified (0 present-behavior-unverified)

### Required Artifacts

| Artifact | Expected | Status | Details |
| -------- | -------- | ------ | ------- |
| `packages/mcp-server/src/service.ts` | Repo gate before live-session binding read and before drift git | ✓ VERIFIED | `admitLiveRepo` at 7094; `scopedDriftScan` at 8236 |
| `packages/mcp-server/src/planning/steering-tools.ts` | `prepareReserved` consults `admitRepo` before authority | ✓ VERIFIED | Early not-found return at line 102 |
| `packages/mcp-server/src/corpus/service.ts` | Grant-scoped corpus root | ✓ VERIFIED | `corpusRootReply` at 292; refuses empty grant |
| `packages/mcp-server/src/corpus/root.ts` | Root over a repo set | ✓ VERIFIED | `grantRootOf` at 115 filters by granted set |
| `packages/mcp-server/src/route-policy.ts` | `/corpus/root` repo-gated | ✓ VERIFIED | GATED entries at lines 27–30 unchanged (`/drift`, `/worktrees`, `/corpus/root`, `/corpus/proof`) |
| `packages/mcp-server/src/worktree-registry.ts` | SQL grant predicate on list | ✓ VERIFIED | Predicate at lines 390-397, in-query |
| `packages/cli/src/worktree/scope.ts` | CLI refusal before git | ✓ VERIFIED | `scopeRefusal` at 95; called from `command.ts:631` |
| `packages/mcp-server/src/repo-executor.ts` | Scoped git executor | ✓ VERIFIED | `scopedGit` at line 140; zero-runner-calls-on-refusal covered by `repo-executor.test.ts` (53-pass set) |
| `packages/mcp-server/src/flag-registry.ts` | Scope env flags | ✓ VERIFIED | `SUBSTRATE_REPO_SCOPES` 328, `SUBSTRATE_REPO_ALLOWLIST` 329, `SUBSTRATE_REPO_REGISTRY` 332 |

### Key Link Verification

| From | To | Via | Status | Details |
| ---- | --- | --- | ------ | ------- |
| `service.ts` `admitLiveRepo` | `prepareReserved` | `admitRepo` | WIRED | Boundary calls the dependency before any authority read |
| `corpusRootReply` | `grantRootOf` | granted repo set | WIRED | Scoped reply body is the grant root |
| `route-policy.ts` `/corpus/root` | `corpusRoot` | GATED door | WIRED | Policy names the grant-filtered reply |
| `listWorktrees` | `worktrees.list` SQL | repos JSON predicate | WIRED | Filter is in the query |

### Data-Flow Trace (Level 4)

| Artifact | Data Variable | Source | Produces Real Data | Status |
| -------- | ------------- | ------ | ------------------ | ------ |
| `corpusRootReply` | root, count | `deps.roots.read()` then `grantRootOf` | Yes, restricted to granted repos | ✓ FLOWING |

### Behavioral Spot-Checks

Re-executed at execute time at tip `cafc58e6`:

| Behavior | Command | Result | Status |
| -------- | ------- | ------ | ------ |
| Scope unit gates (zero runner calls on refusal) | `bun test packages/mcp-server/src/repo-scope.test.ts packages/mcp-server/src/repo-executor.test.ts packages/cli/src/worktree/scope.test.ts` | 53 pass, 0 fail | ✓ PASS |
| Grant-scoped corpus root, routes, and issue gate | `bun test packages/mcp-server/src/corpus/proofs.test.ts packages/mcp-server/src/corpus/proofs.routes.test.ts packages/mcp-server/src/repo-scope.routes.test.ts packages/mcp-server/src/live-session-issue-gate.test.ts` | 94 pass, 0 fail (prior reference 93; one test added since) | ✓ PASS |
| Postgres worktree grant filter | `bun test packages/mcp-server/src/repo-scope.pg.test.ts` | blocked-carry-over: `SUBSTRATE_TEST_PG_URL` unset; prior 11 pass, 0 fail (2026-11-16) stands; SQL predicate re-verified by read | ○ CARRY-OVER (not a gap) |

### Probe Execution

No phase probe declared. Step 7c skipped.

### Requirements Coverage

| Requirement | Source Plan | Description | Status | Evidence |
| ----------- | ---------- | ----------- | ------ | -------- |
| HARD-S2 | 72-01 | Least privilege is the surface bearer plus its grant; repo A cannot authorize repo B | ✓ SATISFIED | Amended wording (owner decision 2026-11-12) intact in `.planning/milestones/v1.8-REQUIREMENTS.md:122`. Corpus root closure ec2ced00 still present in code. |

No orphaned phase-72 requirement IDs beyond HARD-S2.

### Anti-Patterns Found

None. No TODO/FIXME/XXX/placeholder markers introduced; this refresh touched only `72-VERIFICATION.md` in the phase dir and no product code.

### Human Verification Required

None. All seven truths are verified in code with suites re-executed green; the Postgres runtime re-run is a blocked-carry-over with prior 11-pass evidence and a re-verified in-SQL predicate, not an operator gate.

### Deferred Items

| # | Item | Addressed In | Evidence |
|---|------|-------------|----------|
| 1 | `scopedGit` has a production caller (PLAN D72-07) | Phase 74 | `scopedGit` is called from `cross-repo-ops.ts:236` under the caller's allowlist session. Not a phase-72 gap. |

### Gaps Summary

No gaps. This refresh at `cafc58e6` confirms all seven truths from the 2026-11-20 pass still hold against fresh code reads and re-executed suites: drift and worktree gates precede git, CLI scope refusal precedes dispatch, worktree and corpus filters are applied in-query, corpus root is grant-scoped, and the live-session admission runs before the binding read. The session-scoped `SUBSTRATE_REPO_ALLOWLIST` (phase 74 surface) does not contradict the surface-grant model recorded as an owner decision. `tsc`/lint/format are the union gate and run centrally.

---

_Verified: 2026-11-29T00:01:23Z_
_Head: `cafc58e6`_
_Verifier: execute-16 (GSD autonomous refresh)_

## Addendum — retained origin/main evidence (2026-11-19, HEAD `ee998735`)

Merge note: HEAD above (2026-11-20 re-verification, passed 7/7, `covered_digest` v4) is the primary verdict. The origin/main record (`human_needed`, 4/7, v3) is superseded by that re-verification and is retained below only for its additive evidence; its three human items are dispositioned against HEAD, not re-opened.

**Additional key links recorded only in origin/main** (line numbers as at `ee998735`; HEAD equivalents appear in the primary tables above): `server.ts` `POST /drift` → `service.scopedDriftScan` (`server.ts:1594`, gate before `readGitTip`); `mcp.ts` `coord_drift_scan` → `service.scopedDriftScan` (`mcp.ts:2070`); `server.ts`/`mcp.ts` worktree doors → `service.listWorktrees(query, surface)` (`server.ts:2468`); `cli/worktree/command.ts` → `scope.scopeRefusal` (`command.ts:581` before dispatch); `corpus/service.ts` doors → `repo-scope.authorizeRepo` via `repoRefusalOf`/`allReposRefusal`; `cross-repo-ops.ts` → `repo-executor.scopedGit` (`cross-repo-ops.ts:213`, closes the previous deferred `scopedGit` production-caller item); `service.ts` `updateLiveSession` → `repo-scope.authorizeRepo` (`service.ts:2089`).

**Prior run evidence cited only in origin/main:** 146 pass across the six scope test files at `357d6b15`; `command.test.ts` 101 pass alone; a load-sensitive `merge-back` flake in the combined run was not reproduced alone and was recorded as an owner rerun, not a gap.

**Disposition of origin/main's three human items (closed by HEAD):** (1) `/corpus/proof` disclosure policy — HEAD verifies the grant-scoped corpus root (`corpusRootReply`/`grantRootOf`, truth 4) and that `/corpus/proof` remains GATED (truth 7); (2) HARD-S2 text amendment — HEAD records the amended owner-decision wording intact in REQUIREMENTS.md (truth 6 / Requirements Coverage); (3) live execution of the MCP `drift_scan` refusal, live-session issue/transition gate, and Postgres worktree filter — HEAD cites the orchestrator's 2026-11-16 runs (93 pass, 0 fail including `live-session-issue-gate.test.ts`; Postgres filter 11 pass, 0 fail in `repo-scope.pg.test.ts`).
