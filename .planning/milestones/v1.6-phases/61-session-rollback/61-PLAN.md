# Phase 61: Session rollback to an exact chat moment with file revert - Plan

**Goal:** Confirm criteria 1/2/4/5/6 still hold at HEAD and route the two criterion-3 operator gates (host hook activation, steering/baseline wiring) to an owner decision with no repo code change.

**Mode:** owner-validation

**Scope:** Only `.planning/milestones/v1.6-phases/61-session-rollback/VERIFICATION.md` plus stale path/wording fixes in that dir; NO product code, no docs, no hooks installed by this repo.

**Steps:**

1. Drift refresh since baseline `658c3463` (no writes): run `git log --oneline 658c3463..HEAD -- packages/worktree-snapshot/src packages/cli/src/session packages/mcp-server/src/session-rollback.ts packages/mcp-server/src/session-events.ts docs/runbooks/session-rollback.md docs/adr/0005-rollback-semantics.md docs/adr/0007-checkpoint-triggers-and-sibling-hooks.md` and confirm none of the criterion 1/2/4/5/6 evidence files were removed.
2. Checkable refresh of green suites (no writes): run `bun test packages/worktree-snapshot/src/crash.test.ts` (expect 7 pass) then `bun test packages/cli/src/session/rollback.test.ts` (expect 37 pass).
3. Owner gate 1 — turn/plan-step auto-checkpoint (host only, no repo writes): install `substrate session hook-config claude-code` output (turn) and `substrate session hook-config git-post-commit` output (plan-step) on one host, run one turn or one commit, then run `substrate session checkpoints` and `git for-each-ref refs/substrate/checkpoints/`; pass = new `turn`/`plan-step` checkpoint listed with its pinned ref present.
4. Owner gate 2 — steering/baseline wiring decision (host only, no repo writes): operator runs `substrate session hook-config steering` and `substrate session hook-config baseline`, chooses a host event or explicitly defers to manual checkpoints, wires it if chosen and triggers it; pass = `steering`/`baseline` checkpoint appears without a manual call, or a recorded deferral decision.
5. Record outcome (file: `.planning/milestones/v1.6-phases/61-session-rollback/VERIFICATION.md` only): update `status`/`score`/criterion-3 evidence; keep `status: human_needed` with both human_verification items carried over unless both owner gates passed live.

**Acceptance:** `crash.test.ts` 7/7 pass + `rollback.test.ts` 37/37 pass with zero drift in cited evidence; `VERIFICATION.md status` honest (`verified` only with both live owner-gate observations at HEAD, else `human_needed` carry-over).

**AI-SPEC verdict:** N/A — no AI integration; deterministic snapshot/restore plus operator host-hook activation.

**Research note:** Re-verification must confirm snapshot/restore, CLI rollback, server forget, transcript-fork, and offline paths unchanged since `658c3463`, and that criterion-3 code (triggers, `checkpoint.ts` lock, `hook-install`) is still present while activation remains a host operator step per ADR 0007.

**Patterns note:** No new code — server stays read-only on worktrees, local git refs are the facts, transcripts never rewritten (omp fork / marker event).
