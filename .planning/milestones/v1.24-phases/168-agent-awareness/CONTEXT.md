# Phase 168: Agent awareness

Agents see what others are doing and read their recent output, without having to remember to call anything.

## Requirements

- **AW-168-01** `context_peek(target_session_id, kinds?, budget_tokens?)` returns another live session's recent `output` window items (`recall` items only to the same surface: they were filtered for their owner's memory scopes). Authorization is exactly the session-shadow gate (`followAccess`: flag, live target, repo grant, allowlist or approved grant); the target gets the `session.shadow-observed` note; every refusal answers the same not-found; items are redacted again and marked untrusted. Requires `SUBSTRATE_CONTEXT_WINDOW` and `SUBSTRATE_SESSION_SHADOW`.
- **AW-168-02** A presence entry carries work items (≤30; `id` ≤64, `text` ≤300, status `pending|in_progress|completed|blocked`); entries with items live `SUBSTRATE_PRESENCE_WORK_TTL_S` (default 4 h); `presence_who` returns items and a derived state.
- **AW-168-03** A work item left `in_progress` unchanged for `SUBSTRATE_WORK_STALL_MINUTES` (default 45) becomes `drifting`; one steering annotate directive per item per 2 h asks the session to update it (state `steered`). Evaluation is event-driven (ADR 0037, no new timers): on the surface's tool calls and nudge requests. Item lifecycle is a statechart in `packages/continuum-kernel`.
- **AW-168-04** omp (`todo` tool) and Claude Code (`TodoWrite` hook) publish the todo list automatically.

## HTTP contract for hooks (bearer auth like `/context/append`, fail-open for clients)

```text
POST /presence/publish {session_id, repo, intent, items?: [{id, text, status}], files?: string[]} -> {ok, ...}
```

## Acceptance

```bash
bun test packages/mcp-server/src/context-window packages/mcp-server/src/presence packages/continuum-kernel
```
