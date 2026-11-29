# Phase 68: Worktree Fleet - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning

<domain>
## Phase Boundary
Close the `human_needed` tail only. Fleet code shipped (PRs #178–#193 plus
gap-close 45550f94); v1.8 verification (2026-11-28 regen) holds 2/6 verified,
3 present-but-unexecuted, 1 uncertain. No new features, no schema changes,
no scheduler installation in this phase — decisions and executed evidence only.
Out of scope: changing prune classes, the 300-pair bound value itself, production
registry enablement, running `prune --execute` on a real host.
</domain>

<decisions>
## Implementation Decisions (auto-accepted)
- **Run the live-Postgres sweep test** (`worktree-registry.pg.test.ts`, H1). Rationale: only execution proves the one-transaction upsert+sweep invariant.
- **Run the named prune batteries** (`command.test.ts:185,1069,cwd` + `classify.test.ts:82,138`, H2). Rationale: ordering across git/HTTP steps is test-only evidence.
- **Run the floor-refusal batteries** (provision + `test_worktree.py` low-disk, H3). Rationale: "creates nothing" is an ordering invariant.
- **Owner rules on the 300-pair bound** (D1): accept as the meaning of "each pair" or lift it. Rationale: SC4 stays UNCERTAIN until decided.
- **Owner rules on last-activity** (D2) and confirms low-disk reuse refusal is intended (W6). Rationale: wording vs. behavior mismatches only a person can settle.
- **Races W2/W4 stay documented warnings** unless the owner orders an external lock. Rationale: cannot be closed in-repo; never silently pass.

### Claude's Discretion
- Order of the three test batteries and where their output is recorded.
- Whether W1 (no scheduler) becomes a follow-up phase proposal or stays a warning.
</decisions>

<code_context>
## Existing Code Insights
### Reusable Assets
- `packages/fleet/src/{inventory,classify,conflicts,disk,report,config,workspace-guard}.ts` — discovery, prune classes, merge-tree forecast, floor, guard.
- `packages/cli/src/worktree/command.test.ts` — named prune/floor cases; `classify.test.ts:82,138` — advanced-branch case.
- `packages/mcp-server/src/worktree-registry.ts:351-392` — one-transaction report+sweep; `.pg.test.ts` — live proof.
### Patterns
- Floor check before creation; guard + live-claim recheck before `git worktree remove` (never `--force`); one ledger note per removal.
### Integration Points
- `POST /worktrees/report` → `PgWorktreeRegistry.report`; `GET /worktrees[/claims]`; brief `worktreesSection`; doctor worktree disk row; dispatcher `ensure_worktree`.
</code_context>

<specifics>
## Specific Ideas
- Exact removal argv `['worktree','remove',<path>]`; advanced-after-merge branch is `review`, never `safe`.
- `last_commit_at` vs file-activity time; `BRIEF_WORKTREE_WINDOW_MS` 24 h, max 5 worktrees × 5 files.
</specifics>

<deferred>
## Deferred Ideas
- Host timer running `scan --report`/`prune`; external lock closing the merge-back race.
- REST `worktrees_report` tool name (deviation; report stays REST-only by design).
</deferred>
