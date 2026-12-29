<!-- openwiki:v1 {"module":"packages/projector/omp","sourcesHash":"0eeb0c74fdf0f22542c5c8817faac64a93cbd9d7ab39dd7bf59b7eb1fc753fa4","sourceSha":"971a65ee15b8fdfa765dd0306f0c222e444e309a","sources":["packages/projector/omp/mcp-entry.ts","packages/projector/omp/substrate-capture.ts","packages/projector/omp/substrate-context.ts","packages/projector/omp/substrate-mesh.ts","packages/projector/omp/substrate-skills.ts","packages/projector/omp/substrate-status.ts"]} -->
# packages/projector/omp

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides Omp extensions and configuration generation that connect Omp sessions to Agent Substrate over HTTP.

## Interface

Each extension's default export is called by Omp with a structural `OmpPi` object and registers event handlers on it; `register` functions in `packages/projector/omp/substrate-capture.ts` and `packages/projector/omp/substrate-mesh.ts` additionally accept injected dependencies for testing.

`packages/projector/omp/mcp-entry.ts` exports `OMP_MCP_SERVER_NAME`, `DEFAULT_OMP_MCP_URL`, `OMP_MCP_TOKEN_ENV`, `OMP_MCP_AUTHORIZATION`, the types `OmpMcpServerEntry`, `OmpMcpConfig`, `GenerateOmpMcpEntryOptions`, `generateOmpMcpEntry(opts?)` returning an `mcpServers` config, and `renderOmpMcpEntry(config)` returning JSON text.

`packages/projector/omp/substrate-capture.ts` exports `OmpPi`, `CaptureDeps` is internal, and `register(pi, deps)` subscribes to `tool_execution_start`, `tool_result`, `session_shutdown`, plus dataplane-only `session_start`, `session_switch`, `session_branch`, and `tool_call`.

`packages/projector/omp/substrate-context.ts` exports `MAX_IN_FLIGHT`, `RESTORE_BUDGET_TOKENS`, `MAX_SEND_CHARS`, `assistantText(message)`, `createContextHandler(opts)`, `captureWindow(link, sessionId, trigger)`, `restoreWindow(link, sessionId, trigger)`, `registerRehydration(pi, link)`, and types `MessageEndEvent`, `RestoredMessage`, `OmpPi`, `HandlerOptions`.

`packages/projector/omp/substrate-mesh.ts` exports `MAX_WORK_ITEMS`, `MAX_ITEM_TEXT`, `MAX_INTENT`, `MAX_NUDGES`, `NUDGE_TIMEOUT_MS`, `NUDGE_HEADER`, `todoOf(entry)`, `workItems(todos)`, `clearWork`, `publishWork`, `fetchNudgeText`, `register(pi, deps)`, and related types.

`packages/projector/omp/substrate-skills.ts` exports `MAX_PENDING_PROPOSALS`, `skillFromToolCall(event)`, `renderSkillMd(skill)`, `resolveBearer(env, tokensDir, read)`, `createHandler(opts)`, and types `ToolCallEvent`, `ToolCallResult`, `OmpContext`, `OmpPi`, `OmpSkill`, `ProposeBody`, `FetchLike`, `HandlerOptions`.

`packages/projector/omp/substrate-status.ts` exports constants `SUBSTRATE_STATUS_CHANNEL`, `SUBSTRATE_STATUS_REQUEST`, `PROBE_TIMEOUT_MS`, `SUBSTRATE_WAIT_MS`, `AUTH_REQUIRED`, `AUTH_FAILED`, and functions `createState`, `parseMetrics`, `surfaceTotals`, `diffTotals`, `parseHealthz`, `shouldPoll`, `resolveToken`, `probe`, `applySnapshot`, `refresh`, `safeText`, `knownClients`, `readTokenNames`, `coverageRows`, `formatSummary`, `busStatus`, plus numerous state and payload types. Its default export also registers the `substrate` command.

## Contracts

`generateOmpMcpEntry` uses `opts?.url ?? DEFAULT_OMP_MCP_URL`, constructs the object in fixed literal order, and sets `Authorization` to the constant template rather than resolving a token. `renderOmpMcpEntry` uses `JSON.stringify(config, null, 2)` plus a trailing newline.

Capture and context sending are bounded and fail-swallowing: `packages/projector/omp/substrate-capture.ts` evicts the oldest pending start at `MAX_PENDING_STARTS` (512), drops and counts reports at `MAX_IN_FLIGHT` (32) with warnings on drop 1 and every 100, and wraps `tool_result` handling in a catch that discards errors. Its dataplane `tool_call` returns a block object only when `verdict.block` is defined, otherwise optional `additionalContext`, and returns `undefined` on error or missing session. `packages/projector/omp/substrate-context.ts` returns early above `MAX_IN_FLIGHT` (4), on empty assistant text, missing/invalid session id, or null bearer, truncates text to `MAX_SEND_CHARS`, and swallows send and handler errors. Session ids must match `/^[A-Za-z0-9][A-Za-z0-9._:@​-]{0,199}$/` there and in `packages/projector/omp/substrate-mesh.ts`.

`packages/projector/omp/substrate-mesh.ts` drops non-`todo`, error, or list-less results, keeps at most `MAX_WORK_ITEMS` items preferring open work then newest completed, derives ids from a SHA-256 text hash with suffixes for duplicates, and treats non-200, transport error, or timeout identically as `null` via `post`. `fetchNudgeText` requires `mode === "on"`, validates tool names, truncates fields, and prefixes output with `NUDGE_HEADER`. Publishing is serialized through a single drain loop that only retains the newest queued list.

`packages/projector/omp/substrate-skills.ts` only intercepts `manage_skill` create/update and `learn` with an object skill payload; other calls return `undefined`. Invalid names matching-rejecting `/^[a-z0-9][a-z0-9-]{0,63}$/` block. A 200 response maps statuses in `describe`; 400 and 413 produce final blocking text without queueing; missing bearer, transport error, 401, and 5xx queue the body. Queueing creates the pending directory mode `0o700`, refuses at `MAX_PENDING_PROPOSALS` (100) files, writes with flag `wx` and mode `0o600`, then chmods `0o600`. `learn` is not blocked: it returns input without `skill` plus `additionalContext`. The outer handler catches and converts errors to a blocking result. `resolveBearer` and `resolveToken` in `packages/projector/omp/substrate-status.ts` follow the same precedence: direct env, env-named file, tokens-dir file, then default locations, with oversized or empty files rejected.

`packages/projector/omp/substrate-status.ts` requires metrics bodies with string `startedAt` and array `metrics`, excludes the five monitoring routes, sums known metric names per surface, and clamps diffs at zero in `diffTotals`. `applySnapshot` only marks activity when `startedAt` is unchanged. `refresh` deduplicates concurrent callers on `state.inFlight`. A failed `probe` preserves the last snapshot; `formatSummary` and `busStatus` therefore report last-known or auth-specific states rather than throwing.

## Connections

These files depend on Node `node:crypto`, `node:fs`, `node:path`, and `node:timers`, on `fetch`/`AbortSignal.timeout`, and on substrate HTTP endpoints `/mcp`, `/context/append`, `/presence/publish`, `/nudges`, `/skills/propose`, `/metrics`, and `/healthz`.

Within the repo, `packages/projector/omp/substrate-capture.ts` imports `../../mcp-server/src/dataplane/contracts.ts` and `../src/dataplane/client.ts`, `../src/dataplane/pretool.ts`, `../src/dataplane/session.ts`, `../src/tool-capture.ts`, `../src/tool-spool.ts`. `packages/projector/omp/substrate-context.ts` imports `../src/dataplane/client.ts` and reuses `resolveBearer` from `packages/projector/omp/substrate-skills.ts`. `packages/projector/omp/substrate-mesh.ts` imports `../../cli/src/steer/binding-record.ts`, `../src/tool-capture.ts`, and `packages/projector/omp/substrate-skills.ts`. By contrast `packages/projector/omp/mcp-entry.ts`, `packages/projector/omp/substrate-skills.ts`, and `packages/projector/omp/substrate-status.ts` import no repo modules. Environment inputs read across files include `SUBSTRATE_URL`, `SUBSTRATE_TOKEN`, `SUBSTRATE_TOKEN_FILE`, `SUBSTRATE_TOKENS_DIR`, `SUBSTRATE_OMP_CONTEXT_WINDOW`, `SUBSTRATE_OMP_PENDING_DIR`, `STEERING_SESSION_ID`, `TRACEPARENT`, plus the capture/dataplane gates consulted via imported helpers.

## Review notes

Check any event-name, payload-field, endpoint, or status-string change against all handlers simultaneously, especially `session_start`/`session_switch`/`session_branch`/`session_shutdown` semantics and the `v: 1` shape of `SubstrateBusStatus`. Check duplicated logic for drift: the session-id regex appears in both context and mesh files, bearer resolution appears in both skills and status files, and the skill-name regex in `packages/projector/omp/substrate-skills.ts` is intentionally local.

Check limit and timeout changes (`MAX_IN_FLIGHT`, `MAX_PENDING_STARTS`, `MAX_PENDING_PROPOSALS`, `MAX_SEND_CHARS`, `RESTORE_BUDGET_TOKENS`, `PROBE_TIMEOUT_MS`, `NUDGE_TIMEOUT_MS`, and the 25-second propose timeout) for dropped, blocked, or reordered work. For skills changes, verify each HTTP branch (200/400/401/413/5xx/other) both queues or does not queue as coded and that `learn` still forwards its stripped input. For capture changes, verify `issueCall` is still stamped before the queue-full drop and that shutdown still drains receipts before `closeSession`. Any new import in the standalone files breaks the stated loading model shown by their current import lists.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/session/hook.ts`

## Files

- `packages/projector/omp/mcp-entry.ts`
- `packages/projector/omp/substrate-capture.ts`
- `packages/projector/omp/substrate-context.ts`
- `packages/projector/omp/substrate-mesh.ts`
- `packages/projector/omp/substrate-skills.ts`
- `packages/projector/omp/substrate-status.ts`
