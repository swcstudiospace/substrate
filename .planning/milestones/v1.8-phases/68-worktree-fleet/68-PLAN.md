# Phase 68: Worktree Fleet - Plan

**Goal:** Close the human_needed tail by executing the three named test batteries and recording owner decisions on the 300-pair bound, last-activity, and low-disk reuse.

**Mode:** refresh

**Scope:**
- May touch: `.planning/milestones/v1.8-phases/68-worktree-fleet/68-VERIFICATION.md` (status/score/evidence refresh only) plus stale path/wording fixes within `.planning/milestones/v1.8-phases/68-worktree-fleet/`.
- May read (no edits): `packages/fleet/src/{inventory,classify,conflicts,disk,report,config,workspace-guard}.ts`, `packages/cli/src/worktree/command.test.ts`, `packages/fleet/src/classify.test.ts`, `packages/mcp-server/src/worktree-registry.ts`, `packages/dispatcher/src/substrate_dispatcher/worktree.py`.
- NO product code unless Mode changes to gap-closure; races W2/W4 stay documented warnings, no external lock in this phase.

**Steps:**
1. Execute live-Postgres sweep proof (H1) at execute time: `SUBSTRATE_PG_URL=<live-url> bun test packages/mcp-server/src/worktree-registry.pg.test.ts`; confirm reporting host's expired rows are swept in the same transaction while other hosts' rows are untouched; record pass/fail counts in VERIFICATION.md only.
2. Execute prune ordering battery (H2) at execute time: `bun test packages/cli/src/worktree/command.test.ts -t "removes only the safe worktrees"` (line 185), `bun test packages/cli/src/worktree/command.test.ts -t "guard refuses"` (line 1069), `bun test packages/cli/src/worktree/command.test.ts -t "current directory is never removed"`, `bun test packages/fleet/src/classify.test.ts` (covers lines 82 and 138 advanced-branch-is-review cases); confirm removal argv exactly `['worktree','remove',<path>]` with no `--force` and one ledger note per removal.
3. Execute floor-refusal battery (H3) at execute time: `bun test packages/cli/src/worktree/command.test.ts -t "refuses below the free-disk floor"` and `python -m pytest packages/dispatcher/tests/test_worktree.py -k low_disk`; confirm TypeScript exits 1 and Python raises `WorktreeRefused(low-disk)` with no `git worktree add` and no directory creation.
4. Record owner decisions and refresh verdicts in `68-VERIFICATION.md` only: D1 accept-or-lift the 300-pair bound (SC4 stays UNCERTAIN until decided), D2 accept `last_commit_at` as last-activity or require file-activity time, W6 confirm low-disk reuse refusal is intended; keep W1/W2/W4 as documented warnings and W8 narrowed to unset-fallback only.

**Acceptance:** Named batteries H1 (`worktree-registry.pg.test.ts` live), H2 (`command.test.ts:185,1069,cwd` + `classify.test.ts:82,138`), H3 (provision floor refusal + `test_worktree.py` low-disk) all pass; `tsc --noEmit` (or repo typecheck gate) clean; `68-VERIFICATION.md` `status: human_needed` carried over while any of SC4-uncertain/D1/D2/W6 or unexecuted H1–H3 remains, else `passed` only with executed evidence recorded.

**AI-SPEC verdict:** N/A — no new AI integration; worktree fleet re-verification and owner decisions only.

**Research note:** Re-verification must confirm SC1/SC6 still verified at current HEAD, SC2/SC3/SC5 ordering invariants execute green via H1–H3, and SC4 bound wording is owner-settled before leaving UNCERTAIN.

**Patterns note:** No new code; closest analog is the fleet prune guard-then-remove pattern (`commandPrune` reload → re-inspect → live-claim recheck → guard → `git worktree remove` without `--force` + one ledger note).
