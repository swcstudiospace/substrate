# 168-01 summary: agent awareness

Commits: `950e3d9d` (phases 168-169), `77a0ebf4` (work drift made event-driven).

## Landed

Paths are under `packages/`.

- `mcp-server/src/context-window/peek.ts`, MCP tool `context_peek` (read-only, admission `read`, route policy GATED).
- `mcp-server/src/presence.ts`, `dataplane/features/sessions/presence.ts`: work items, derived state, work TTL; `presence_publish` takes `items` and `steering_session_id`; `presence_who` returns `items` and `state`.
- Route `POST /presence/publish` (`mcp-server/src/server.ts`).
- `mcp-server/src/work-drift.ts`, `continuum-kernel/src/work-item.machine.ts`, drift pass in `service.ts` (principal `substrate`).
- `projector/omp/substrate-mesh.ts`; Claude Code hooks `PostToolUse(TodoWrite|TaskCreate|TaskUpdate)` and `SessionEnd` running `substrate session hook todo`.

## Flags

`SUBSTRATE_PRESENCE` (off), `SUBSTRATE_PRESENCE_WORK_TTL_S` (14400), `SUBSTRATE_WORK_STALL_MINUTES` (45), `SUBSTRATE_CONTEXT_WINDOW` (off), `SUBSTRATE_SESSION_SHADOW` (off).

## Gap closure (uncommitted on `77a0ebf4`)

- `session hook todo` publishes the list `TaskCreate`/`TaskUpdate` calls build; `hook-install` widens an earlier `TodoWrite` matcher.
- The `todo` and `nudges` hooks fall back to `STEERING_SESSION_ID`.
- `docs/presence.md` describes work items, the work flags, drift and `POST /presence/publish`.

No code gap is open; see `168-VERIFICATION.md` for warnings.

## Owner steps

- Deploy; turn on the flags above; for drift also turn on planning steering and add `substrate` to `SUBSTRATE_PLANNING_STEERING_AGENT_PRINCIPALS`.
- Link `substrate-mesh.ts` into `~/.omp/agent/extensions/` (not present on this workstation at verification time).
- Run `substrate session hook-install claude-code --settings ~/.claude/settings.json --write` (the `todo` hook is not in that file at verification time).
- In a real Claude Code session, confirm that `TaskCreate`/`TaskUpdate` calls show on `presence_who`.
