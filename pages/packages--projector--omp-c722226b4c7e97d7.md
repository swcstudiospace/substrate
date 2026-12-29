<!-- openwiki:v1 {"module":"packages/projector/omp","sourcesHash":"922ba6babd27204aaf1cbcce43a05e8c8d2bd0bab060f0eb9b77125455de6b8b","sourceSha":"d8fb36e46a6dd14ab516d355bad51b6ebfc2364a","sources":["packages/projector/omp/mcp-entry.ts","packages/projector/omp/substrate-capture.ts","packages/projector/omp/substrate-context.ts","packages/projector/omp/substrate-skills.ts","packages/projector/omp/substrate-status.ts"]} -->
# packages/projector/omp

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides Omp-side extensions and configuration generation for reporting activity to, proposing skills to, restoring context from, and displaying the status of Agent Substrate.

## Interface

Each file is loaded by Omp as an extension or used as a standalone generator; all define structural `OmpPi` interfaces locally rather than importing Omp types, and default exports register their handlers on that object.

- `packages/projector/omp/mcp-entry.ts` exports constants `OMP_MCP_SERVER_NAME`, `DEFAULT_OMP_MCP_URL`, `OMP_MCP_TOKEN_ENV`, `OMP_MCP_AUTHORIZATION`, types `OmpMcpServerEntry`, `OmpMcpConfig`, `GenerateOmpMcpEntryOptions`, plus `generateOmpMcpEntry(opts?)` building the `mcpServers` config and `renderOmpMcpEntry(config)` serialising it.
- `packages/projector/omp/substrate-capture.ts` exports `OmpPi`, `register(pi, deps)`, and a default export calling `register(pi)`. It registers `tool_execution_start`, `tool_result`, and `session_shutdown` handlers, plus dataplane handlers `session_start`, `session_switch`, `session_branch`, and `tool_call` when enabled.
- `packages/projector/omp/substrate-context.ts` exports constants `MAX_IN_FLIGHT`, `RESTORE_BUDGET_TOKENS`, `MAX_SEND_CHARS`, types `MessageEndEvent`, `RestoredMessage`, `OmpPi`, `HandlerOptions`, and functions `assistantText`, `createContextHandler`, `captureWindow`, `restoreWindow`, `registerRehydration`, and a default registration.
- `packages/projector/omp/substrate-skills.ts` exports types `ToolCallEvent`, `ToolCallResult`, `OmpContext`, `OmpPi`, `OmpSkill`, `ProposeBody`, `FetchLike`, `HandlerOptions`, constant `MAX_PENDING_PROPOSALS`, and functions `skillFromToolCall`, `renderSkillMd`, `resolveBearer`, `createHandler`, and a default registration for `tool_call`.
- `packages/projector/omp/substrate-status.ts` exports numerous types (`ParsedMetrics`, `ParsedHealth`, `Snapshot`, `State`, `SubstrateBusStatus`, etc.), channel constants `SUBSTRATE_STATUS_CHANNEL` and `SUBSTRATE_STATUS_REQUEST`, and functions including `createState`, `parseMetrics`, `surfaceTotals`, `diffTotals`, `parseHealthz`, `shouldPoll`, `resolveToken`, `probe`, `applySnapshot`, `refresh`, `safeText`, `knownClients`, `readTokenNames`, `coverageRows`, `formatSummary`, `busStatus`, and a default registration that polls, publishes on the event bus, and registers the `substrate` command.

## Contracts

- `generateOmpMcpEntry` always returns `{mcpServers: {substrate: {type, url, headers}}}` in fixed key order, defaulting `url` to `DEFAULT_OMP_MCP_URL`; `renderOmpMcpEntry` emits two-space-indented JSON with a trailing newline.
- Capture: `register` in `packages/projector/omp/substrate-capture.ts` returns early unless capture or dataplane is enabled. Pending starts are capped at 512 with oldest-first eviction; at most 32 receipt reports run concurrently, excess reports increment a drop counter and call `recordDrop`. Repository slugs are cached per `cwd` only when defined. The `tool_result` handler swallows exceptions; shutdown awaits in-flight work, drains receipts, and closes the session.
- Context: `assistantText` returns trimmed text only for assistant messages with string content or `text` blocks. `createContextHandler` drops sends when 4 are in flight, text is empty, the session id is missing or fails its regex, or no bearer resolves; it truncates text to `MAX_SEND_CHARS`. The default export registers nothing unless `SUBSTRATE_OMP_CONTEXT_WINDOW` matches `1|true|yes|on`.
- Skills: `skillFromToolCall` intercepts only `manage_skill` create/update and `learn` carrying an object `skill`. Names failing `SKILL_NAME_RE` are blocked. Responses map by status: 200 is final, 400/413 are final without queueing, 401, 5xx, transport errors, timeouts, and missing bearer are queued unless the pending directory already holds 100 `.json` files. Queued files are written exclusively with mode `0600`. `learn` calls are rewritten without the `skill` key and given `additionalContext`; other intercepted calls are blocked. The handler converts exceptions into a blocking result.
- Status: `parseMetrics` skips monitoring routes and returns `null` for non-metrics payloads; `parseHealthz` returns `null` without a `planes` record. `diffTotals` clamps deltas at zero, and a changed `startedAt` in `applySnapshot` resets the baseline. `probe` never throws, maps 401/403 to auth reasons, and `refresh` deduplicates concurrent polls and retains the last good snapshot on failure. `safeText` strips control and bidi-override characters from server-supplied names.

## Connections

- `packages/projector/omp/mcp-entry.ts`, `packages/projector/omp/substrate-skills.ts`, and `packages/projector/omp/substrate-status.ts` import no repo modules; skills uses only `node:crypto`, `node:fs`, `node:path`, and status uses `node:fs`, `node:path`, `node:timers`.
- `packages/projector/omp/substrate-capture.ts` imports `normalizeToolName` from `packages/mcp-server/src/dataplane/contracts.ts` and dataplane client, pretool, session, tool-capture, and tool-spool modules under `packages/projector/src/`.
- `packages/projector/omp/substrate-context.ts` imports `node:crypto`, `callTool`, `dataplaneEnabled`, `recordOf` from `packages/projector/src/dataplane/client.ts`, and `resolveBearer` from `packages/projector/omp/substrate-skills.ts`.
- Extensions communicate with the substrate over HTTP endpoints including `/mcp`, `/context/append`, `/skills/propose`, `/metrics`, and `/healthz`, and skills queues files on disk when the server is unreachable.

## Review notes

- Check handler registration, gating environment variables, and concurrency caps when changing hooks, since dropped reports and appends are silent by design.
- Verify token resolution order and that bearer values reach only the `Authorization` header when touching `resolveBearer` or `resolveToken`.
- Preserve the queue, blocking, and status-code mapping in `packages/projector/omp/substrate-skills.ts` and the deterministic key order and serialisation in `packages/projector/omp/mcp-entry.ts`.
- Test parsers and state folding in `packages/projector/omp/substrate-status.ts` against malformed payloads, server restarts, missing client lists, and auth failures, because these paths reuse stale snapshots and derived plane rows.

<!-- openwiki:generated -->

## Files

- `packages/projector/omp/mcp-entry.ts`
- `packages/projector/omp/substrate-capture.ts`
- `packages/projector/omp/substrate-context.ts`
- `packages/projector/omp/substrate-skills.ts`
- `packages/projector/omp/substrate-status.ts`
