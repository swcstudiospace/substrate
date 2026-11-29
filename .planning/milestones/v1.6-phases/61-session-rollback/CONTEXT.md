# Phase 61: Session rollback to an exact chat moment with file revert - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning

<domain>

## Phase Boundary

A session rolls back to a checkpoint: files restored exactly, chat position recorded,
post-checkpoint memory excluded from recall, rollback as append-only event. CLI runs
under the session's own authority; server stays read-only on worktrees. Code complete
and merged (PRs #128, #129, #146, #148); re-verified 2026-11-23 at HEAD `658c3463`:
5/6 criteria MET in-repo. Criterion 3 (automatic checkpoints) is MET in code but its
activation is an operator step per ADR 0007 — no host hook is installed by this repo.

In scope: operator installs printed hook config on a host and observes one automatic
checkpoint; operator decides wiring for `steering`/`baseline` triggers.
Out of scope: any repo code change (snapshot/restore, CLI, server tools, omp fork all
verified, targeted suites green: crash 7/7, rollback 37/37).

</domain>

<decisions>

## Implementation Decisions

- **Auto-accept: install `substrate session hook-config claude-code` (turn) and
  `git-post-commit` (plan-step) output on one host, run one turn/commit, then
  `substrate session checkpoints` must list the checkpoint with its pinned ref under
  `refs/substrate/checkpoints/`. [OWNER-GATE: host hook install; repo installs nothing.]**
- **Auto-accept: operator chooses the host event for `steering` and `baseline` triggers
  (`hook-config steering`, `hook-config baseline`) and wires it, or explicitly defers
  them to manual checkpoints. [OWNER-GATE: ADR 0007 maps no host event; decision is the operator's.]**
- **Auto-accept: no code, test, or doc work in this phase.** Criterion-3 code (triggers,
  `checkpoint.ts` lock from PR #146, `hook-install` from Phase 67) is verified; the only
  open items are the two human_verification tests above.
- **Auto-accept: treat the 2026-11-23 re-verification as the planning baseline** (HEAD
  `658c3463`); re-check `git log` on the phase surface for drift before the live run.

### Claude's Discretion

- Which host receives the hook install, and whether the loopback/live rehearsal runs first.
- Whether `steering`/`baseline` get wired now or deferred (recommend: wire turn +
  plan-step now, defer the other two with a recorded decision).

</decisions>

<code_context>

## Existing Code Insights

### Reusable Assets

- `packages/worktree-snapshot/src/` (snapshot, journaled atomic restore, pins as
  parentless commits, lock, crash recovery) — criterion 1, suites green.
- `packages/cli/src/session/` (`rollback`, `checkpoint`, `hook`, `hook-config`,
  `pending`, `omp-fork`, `command` exit codes 0–4) — criteria 2, 3, 5, 6.
- `packages/mcp-server/src/session-rollback.ts`, `session-events.ts`
  (`CHECKPOINT_TRIGGERS`), `memory-forget*.ts` — criterion 4 (supersede/forget).
- Runbook `docs/runbooks/session-rollback.md`; ADRs 0005 (semantics), 0007 (triggers).

### Established Patterns

- Server never touches a worktree or reads a transcript; local git refs are the facts,
  so rollback works offline (reports `unanchored`, exit 4, `sync` delivers later).
- Transcripts never rewritten: omp gets a forked file, others a marker event.

### Integration Points

- Host hook install point only (`hook-config` printed text → host `.claude/` / git hooks).
  Phase 67 `hook-install` remains an operator-run command; repo never runs it.

</code_context>

<specifics>

## Specific Ideas

- Residual (not gaps): omp forked-file resume unverified for installed omp; never
  rehearsed against live server/ledger; `refs/substrate/*` must not be pushed.
- Rollback is crash-recoverable, not atomic across files (`substrate session recover`).

</specifics>

<deferred>

## Deferred Ideas

- TimescaleDB opt-in schema step (ROADMAP once listed; corrected, not built).
- Swarm tool-allowlist entry for the new tools; sibling-repo hook adoption.
- Live-server rehearsal (not a success criterion).

</deferred>
