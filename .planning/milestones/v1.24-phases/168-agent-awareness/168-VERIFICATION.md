---
phase: 168-agent-awareness
verified: 2026-12-30T17:30:00Z
status: passed
score: "4/4 requirements met in the repository; owner reported the checks done 2026-12-30"
verified_on: "local main afc0f5e2; owner checks reported done 2026-12-30"
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: human_needed
  previous_score: "4/4 requirements met in the repository"
  gaps_closed:
    - "AW-168-04: Claude Code TaskCreate/TaskUpdate calls publish the session's work board"
    - "AW-168-03: the Claude Code todo and nudges hooks send STEERING_SESSION_ID as the live handle"
    - "docs/presence.md describes work items, both work flags, drift and POST /presence/publish"
    - "Owner checks: session_shadow_grant with context_peek and the Claude Code task board (owner reported done 2026-12-30)"
  gaps_remaining: []
  regressions: []
human_verification: []
---

# Phase 168: Agent awareness — Verification

**Goal:** agents see what others are doing and read their recent output without having to remember to call anything.

## Gates

Not run by the author of this record. The orchestrator reports 877 targeted tests passing (one `mutatingTool` failure fixed and re-passed) and runs tsc and lint itself. Evidence is file paths and test titles read in the source.

## Requirements

Paths are under `packages/mcp-server/src` unless they start with `packages/` or `docs/`.

| ID | Status | Evidence |
|---|---|---|
| AW-168-01 `context_peek` | met (unchanged) | `context-window/peek.ts` behind `followAccess` (`dataplane/features/sessions/shadow.ts:150-161`); flags default off. `context-window/peek.test.ts` |
| AW-168-02 work items | met (unchanged) | Bounds and work TTL `presence.ts:30-59`; `presence_publish`/`presence_who`, `POST /presence/publish`. `presence.test.ts` |
| AW-168-03 drift | met | Server side unchanged (`work-drift.ts`, `service.ts` `queueWorkDrift`); Claude Code now sends the handle (gap 2) |
| AW-168-04 automatic publishing | met | omp: `packages/projector/omp/substrate-mesh.ts`. Claude Code: `TodoWrite`, `TaskCreate`, `TaskUpdate` (gap 1) |

## Closed gaps

1. **Claude Code Task tools** — closed. Matcher `TodoWrite|TaskCreate|TaskUpdate` (`packages/cli/src/session/hook-config.ts:77`); an earlier install's `TodoWrite` matcher is widened, an owner-chosen one kept (`hook-install.ts:92`); changes are parsed at `hook.ts:168`, kept one file per task and published whole (`hook.ts:210`, `408`); `SessionEnd` removes the files. The publish is cut to the server's 30 items by `workItems` (`substrate-mesh.ts`). `hook.test.ts:129` "TaskCreate and TaskUpdate publish the session's whole list; a failed update changes nothing and deleted removes"; `hook-install.test.ts:99-100`; `hook-config.test.ts:32`.
2. **Steering handle** — closed. `flag ?? envelope ?? STEERING_SESSION_ID` (`hook.ts:406`), environment passed at `command.ts:855`; only a handle of the live grammar is sent. `hook.test.ts:150` "STEERING_SESSION_ID names the live session when neither the flag nor the envelope does".
3. **Docs** — closed. `docs/presence.md:9-10` (flags), `17-28` (work items, route), `30-41` (drift and its prerequisites). Docs only; no test.

## Warnings (not gaps)

- Task hooks running in parallel each publish the list they read; an older list can land last and stay until the next task change (`hook.ts:210-225`, `408-409`). One file per task keeps the stored list itself complete across different tasks.
- `SessionEnd` deletes the task files (`hook.ts:403`). [INFERENCE] a resumed session that keeps its Claude Code tasks then publishes only tasks touched again, an untitled one as `Task #N`.
- Task files of a session that never ends stay in the git directory.
- A list whose items are all completed lives the ordinary 900 s, not the work TTL.
- Drift memory is in process, as the board is; a restart clears both.

## Follow-up fixes (after this report)

- `SessionEnd` retracts the board but keeps the session's task files, so a resumed session publishes its earlier tasks
  with their titles; other sessions' task directories unchanged for 7 days are removed (`hook.ts`, `hook.test.ts`).
- Gates on the fixed tree: 614 targeted tests pass, `tsc --noEmit` exit 0, Biome exit 0.

## Live checks (2026-12-29, owner-approved apply)

- Presence, context window and session shadow flags on; `presence_publish` with items, `presence_who` (items and state),
  `context_append` and `context_window` answer on the live server; `context_peek` answers not-found with no grant.
- Claude Code path, driven with `TaskCreate`/`TaskUpdate`/`SessionEnd` envelopes through the installed `substrate`
  CLI: the board appeared under `claude-code` and was retracted. The envelope shapes match `sdk-tools.d.ts` of Claude
  Code 2.1.355 (`TaskCreateOutput.task.id`, `TaskUpdateOutput.success`). A real session could not run: this host's
  Claude OAuth session has expired.
- 2026-12-30: drift passed. An `in_progress` item left unchanged in a live omp steering session got exactly one
  `annotate` (`bf9c19e4-1c78-43de-8e8e-478c02d3f292`) 45 min 3 s after publish, and no second one by 52 min. The
  two-hour limit was not exercised.

## Owner checks (2026-12-30)

The owner reported the session-shadow and Claude Code task-board checks done on 2026-12-30. Records read at 17:12 UTC:

- `SUBSTRATE_SESSION_SHADOW=on` and `SUBSTRATE_CONTEXT_WINDOW=on` are set. No `session_shadow_grant` call is recorded in
  any `/var/lib/substrate/mcp-audit.jsonl*` file, and Postgres `dataplane_records` has no `CF-SESSIONS-01` grant rows.
  The only `context_peek` call on record is 2026-12-29T22:37:29Z from omp, which errored in 16 ms; Greptime has no
  `session.shadow-observed` event.
- No `claude-code` `presence_publish` is recorded on 2026-12-30, and `.git/substrate-tasks` is empty (mtime 2026-12-29
  22:37 UTC). The presence board lives in process and the server restarted at 16:19 UTC; a live `presence_who` at
  17:09 UTC returned one omp holder and `degraded: true`. The day's `claude-code` audit rows (memory_write, brief,
  presence_who, session_registry) carry the operator token, which is byte-identical to the Claude Code token, so they
  do not show a Claude Code session.
- Both items therefore rest on the owner's report; a re-check would not confirm them from these records.
