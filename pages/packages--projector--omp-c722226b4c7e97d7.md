<!-- openwiki:v1 {"module":"packages/projector/omp","sourcesHash":"45e93bb801888502599e97316a3fda92b2d1edec6fadf1063a2722c23f3983ca","sourceSha":"b8ec845e012b572cb67725b5b4a9e2e95450cca9","sources":["packages/projector/omp/mcp-entry.ts","packages/projector/omp/substrate-capture.ts","packages/projector/omp/substrate-context.ts","packages/projector/omp/substrate-skills.ts","packages/projector/omp/substrate-status.ts"]} -->
# packages/projector/omp

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides Omp adapters that report tool and context activity to Agent Substrate, propose skills through it, surface its status, and generate its MCP configuration.

## Interface

- In `packages/projector/omp/mcp-entry.ts`: `OMP_MCP_SERVER_NAME`, `DEFAULT_OMP_MCP_URL`, `OMP_MCP_TOKEN_ENV`, `OMP_MCP_AUTHORIZATION`, `OmpMcpServerEntry`, `OmpMcpConfig`, `GenerateOmpMcpEntryOptions`, `generateOmpMcpEntry`, and `renderOmpMcpEntry`. No caller is shown in the provided source.
- In `packages/projector/omp/substrate-capture.ts`: `OmpPi`, `register`, and a default export that calls `register(pi)`. `register` subscribes to `session_shutdown`, `tool_execution_start`, `tool_result`, and, for the data-plane path, `tool_call`, `session_start`, `session_switch`, and `session_branch`.
- In `packages/projector/omp/substrate-context.ts`: `MAX_IN_FLIGHT`, `RESTORE_BUDGET_TOKENS`, `MAX_SEND_CHARS`, `MessageEndEvent`, `RestoredMessage`, `OmpPi`, `HandlerOptions`, `assistantText`, `createContextHandler`, `captureWindow`, `restoreWindow`, `registerRehydration`, and a default export registering `message_end` and rehydration handlers.
- In `packages/projector/omp/substrate-skills.ts`: `ToolCallEvent`, `ToolCallResult`, `OmpContext`, `OmpPi`, `OmpSkill`, `ProposeBody`, `FetchLike`, `HandlerOptions`, `MAX_PENDING_PROPOSALS`, `skillFromToolCall`, `renderSkillMd`, `resolveBearer`, `createHandler`, and a default export registering its `tool_call` handler.
- In `packages/projector/omp/substrate-status.ts`: metric, health, state, probe, coverage, and bus-status types; `SUBSTRATE_STATUS_CHANNEL`, `SUBSTRATE_STATUS_REQUEST`, `PROBE_TIMEOUT_MS`, `SUBSTRATE_WAIT_MS`, `AUTH_REQUIRED`, `AUTH_FAILED`; functions including `createState`, `parseMetrics`, `surfaceTotals`, `diffTotals`, `parseHealthz`, `shouldPoll`, `resolveToken`, `probe`, `applySnapshot`, `refresh`, `safeText`, `knownClients`, `readTokenNames`, `coverageRows`, `formatSummary`, and `busStatus`. Its default export registers lifecycle handlers and the `substrate` command.

## Contracts

- `generateOmpMcpEntry` uses `opts.url` or `DEFAULT_OMP_MCP_URL`, returns a fresh `mcpServers` object keyed by `OMP_MCP_SERVER_NAME`, and sets `type: "http"` plus the constant authorization value. `renderOmpMcpEntry` uses two-space JSON indentation and appends `\n`.
- `substrate-capture.ts` returns without registering when both imported enablement checks are false. It caps concurrent reports at 32, counts and drops excess reports, caps pending starts at 512 by deleting the oldest entry, and contains exceptions in `tool_result` handling. On shutdown it awaits `Promise.allSettled(inFlight)` and optionally closes the current data-plane session.
- `substrate-context.ts` ignores non-assistant and empty text, truncates sent text to `MAX_SEND_CHARS`, drops sends when four are in flight, rejects session IDs failing its regular expression, and contains handler exceptions. Its default export returns unless `SUBSTRATE_OMP_CONTEXT_WINDOW` matches `1`, `true`, `yes`, or `on`, case-insensitively.
- `substrate-skills.ts` only intercepts `manage_skill` create/update calls and `learn` calls containing an object `skill`. Invalid skill names block without proposing. Successful handler outcomes either block `manage_skill` or, for `learn`, return input without `skill` plus `additionalContext`. HTTP 400 and 413 produce final blocking text; missing bearer, transport failure, 401, and 5xx use the pending-file queue, subject to `MAX_PENDING_PROPOSALS`.
- `substrate-status.ts` parsers return `null` for structurally invalid metrics or health payloads. `diffTotals` clamps decreases to zero. `refresh` reuses an in-flight promise, and `probe` returns failure objects rather than throwing for transport, timeout, HTTP, or parse failures.

## Connections

- `packages/projector/omp/mcp-entry.ts` has no imports shown.
- `packages/projector/omp/substrate-capture.ts` imports from `packages/mcp-server/src/dataplane/contracts.ts`, `packages/projector/src/dataplane/client.ts`, `packages/projector/src/dataplane/pretool.ts`, `packages/projector/src/dataplane/session.ts`, and `packages/projector/src/tool-capture.ts`.
- `packages/projector/omp/substrate-context.ts` imports `node:crypto`, `packages/projector/src/dataplane/client.ts`, and `resolveBearer`, `FetchLike`, and `OmpContext` from `packages/projector/omp/substrate-skills.ts`.
- `packages/projector/omp/substrate-skills.ts` imports only `node:crypto`, `node:fs`, and `node:path` in the provided source.
- `packages/projector/omp/substrate-status.ts` imports only `node:fs`, `node:path`, and `node:timers` in the provided source.

## Review notes

- Check changes to MCP key order, wrapper shape, URL default, and trailing newline together, because `renderOmpMcpEntry` exposes serialized output directly.
- Check every new capture or context event path against in-flight limits, dropped-work accounting, session-ID validation, exception containment, and shutdown draining.
- Check skill interception for the name pattern, `learn` input rewriting, status-code branching, pending-queue limit, file permissions, and whether bearer values remain outside queued bodies and result text.
- Check status parsing against missing fields, server restarts through `startedAt`, counter decreases, monitoring-route exclusion, unknown counted surfaces, and failed polls retaining the last snapshot and coverage.

<!-- openwiki:generated -->

## Files

- `packages/projector/omp/mcp-entry.ts`
- `packages/projector/omp/substrate-capture.ts`
- `packages/projector/omp/substrate-context.ts`
- `packages/projector/omp/substrate-skills.ts`
- `packages/projector/omp/substrate-status.ts`
