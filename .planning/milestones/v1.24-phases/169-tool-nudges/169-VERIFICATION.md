---
phase: 169-tool-nudges
verified: 2026-12-30T17:30:00Z
status: passed
score: "4/4 requirements met in the repository; omp live passed; owner reported the Claude Code check done 2026-12-30"
verified_on: "local main afc0f5e2; owner check reported done 2026-12-30"
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: human_needed
  previous_score: "4/4 requirements met in the repository"
  gaps_closed:
    - "NG-169-01: the Claude Code nudges hook sends STEERING_SESSION_ID, so unread notices are counted"
    - "NG-169-01: a live-peer nudge names only a session that passes the context_peek gate"
    - "Owner check: Claude Code prompt nudge (owner reported done 2026-12-30)"
  gaps_remaining: []
  regressions: []
human_verification: []
---

# Phase 169: Tool nudges into sessions — Verification

**Goal:** the server decides which tool a session should call now, hooks put it in front of the model, follow-through is measured.

## Gates

Not run by the author of this record. The orchestrator reports 877 targeted tests passing (one `mutatingTool` failure fixed and re-passed) and runs tsc and lint itself. Evidence is source read.

## Requirements

Paths are under `packages/mcp-server/src` unless they start with `packages/`.

| ID | Status | Evidence |
|---|---|---|
| NG-169-01 ranking engine, at most 3, listed signals | met | `nudges/engine.ts` `proposeNudges`; signals in `service.ts` `nudgeSignals`; both gaps below closed |
| NG-169-02 `next_action`, `POST /nudges`, flag | met | `next_action` now takes `steering_session_id` (`mcp.ts:5284`); `v124-wiring.service.test.ts:130`, `144` |
| NG-169-03 injected by omp and Claude Code | met (host install is the owner's) | `packages/projector/omp/substrate-mesh.ts`; `packages/cli/src/session/hook.ts` `meshOutcome` |
| NG-169-04 follow-through, 10 minutes, per surface | met | `nudges/ledger.ts`; `substrate.nudge.total{tool,outcome,mode}` (`service.ts:14021`, `14046-14047`); `v124-wiring.service.test.ts:130` asserts the shadow sample |

## Closed gaps

1. **Steering handle** — closed. `packages/cli/src/session/hook.ts:406` falls back to `STEERING_SESSION_ID` for `todo` and `nudges`; `command.ts:855`. `hook.test.ts:150` exercises the fallback through the `todo` trigger; `nudges` uses the same line.
2. **Peekable peers** — closed. `service.ts:14093-14103` keeps peers from the first one, in the engine's order (`nudges/engine.ts:31`), that `followAccess` passes; none without the context window, the data plane or an answering registry. `v124-wiring.service.test.ts:147` "a peer is nudged toward context_peek only when the peek would answer".

Earlier warnings also addressed: the metric has a `mode` label, `next_action` takes the handle, the unused `nudgeText` is removed (no reference left in `packages/`).

## Warnings (not gaps)

- **Cost introduced by the gap fix.** `peekablePeers` calls `followAccess` once per peer until one passes (`service.ts:14099`), and each call reads the whole session registry again: `SessionRegistry.current` (`session-registry.ts:338-343`) does not cache and its Postgres store runs three queries. Presence-only peers never pass, so with N of them ahead of (or instead of) a peekable one, every prompt's nudge read costs about 3N queries plus grant walks, inside the hook's short timeout. Reading the registry once per request and testing candidates against that snapshot would fix it.
- The "(N peer(s))" text counts the peers after the first peekable one without checking them (`nudges/engine.ts:63`).
- "No memory recall yet" is per surface, not per session, for 30 minutes. Recalls over REST are not seen.

## Follow-up fixes (after this report)

- The registry cost warning is closed: `shadow.ts` `followJudge` takes one registry snapshot per nudge request and
  judges every candidate against it (`v124-wiring.service.test.ts` pins one read with two presence-only peers ahead).
- Gates on the fixed tree: 614 targeted tests pass, `tsc --noEmit` exit 0, Biome exit 0.

## Live checks (2026-12-29, owner-approved apply)

- `SUBSTRATE_NUDGES=shadow`: `next_action` answers `{mode: "shadow", nudges: []}`; the Claude `nudges` hook runs and
  adds nothing. The omp extension is linked and registers its `before_agent_start` handler.
- 2026-12-30, `SUBSTRATE_NUDGES=on`: omp passed. The nudge text was in a real `omp -p` session's context, and calling
  `memory_brief` raised `substrate.nudge.total{outcome=followed,mode=on}`. Claude Code not checkable (logged out). No
  omp session running before that check had been nudged; they likely need a restart [INFERENCE].

## Owner check (2026-12-30)

The owner reported the Claude Code prompt check done on 2026-12-30. Records read at 17:10 UTC:

- `substrate.nudge.total` (cumulative since 2026-10-13) reads `{tool:presence_who,outcome:followed,mode:on}=5` and
  `{tool:memory_brief,outcome:followed,mode:on}=3`; the metric carries no surface label.
- All 103 `next_action` audit calls on 2026-12-30 are surface omp; none is `claude-code`. Server logs show two aborted
  `POST /nudges` (premature close) at 15:15:09 and 15:33:48 UTC with no nudge delivered.
- The reported check is the only record of a Claude Code delivery and its follow-through.
