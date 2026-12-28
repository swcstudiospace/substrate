<!-- openwiki:v1 {"module":"packages/projector/omp","sourcesHash":"4742c9419b2113f1f5ee1a3a4c7017797c9de9468bfcaf75bd643e1d932f5dee","sourceSha":"84bbdea8ee991650bc1e376679bd39b18d9a6321","sources":["packages/projector/omp/mcp-entry.ts","packages/projector/omp/substrate-capture.ts","packages/projector/omp/substrate-context.ts","packages/projector/omp/substrate-skills.ts","packages/projector/omp/substrate-status.ts"]} -->
# packages/projector/omp

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module contains the Omp projector extensions and config generator that connect an Omp session to Agent Substrate over HTTP.

## Interface

`packages/projector/omp/mcp-entry.ts` exports `OMP_MCP_SERVER_NAME`, `DEFAULT_OMP_MCP_URL`, `OMP_MCP_TOKEN_ENV`, `OMP_MCP_AUTHORIZATION`, the types `OmpMcpServerEntry`, `OmpMcpConfig`, `GenerateOmpMcpEntryOptions`, `generateOmpMcpEntry(opts?)`, and `renderOmpMcpEntry(config)`. No caller is shown in the provided sources.

`packages/projector/omp/substrate-capture.ts` exports `OmpPi`, `register(pi, deps)`, and a default export that calls `register(pi)`. It registers `tool_execution_start`, `tool_result`, and `session_shutdown` handlers.

`packages/projector/omp/substrate-context.ts` exports `MAX_IN_FLIGHT`, `MAX_SEND_CHARS`, `MessageEndEvent`, `OmpPi`, `HandlerOptions`, `assistantText(message)`, `createContextHandler(opts)`, and a default export registering a `message_end` handler.

`packages/projector/omp/substrate-skills.ts` exports `ToolCallEvent`, `ToolCallResult`, `OmpContext`, `OmpPi`, `OmpSkill`, `ProposeBody`, `FetchLike`, `HandlerOptions`, `MAX_PENDING_PROPOSALS`, `skillFromToolCall(event)`, `renderSkillMd(skill)`, `resolveBearer(...)`, `createHandler(opts)`, and a default export registering a `tool_call` handler.

`packages/projector/omp/substrate-status.ts` exports metric, health, state, probe, coverage, formatting, and bus-status types and functions including `parseMetrics`, `parseHealthz`, `probe`, `refresh`, `applySnapshot`, `coverageRows`, `formatSummary`, `busStatus`, `resolveToken`, `knownClients`, `readTokenNames`, `createState`, plus constants `SUBSTRATE_STATUS_CHANNEL`, `SUBSTRATE_STATUS_REQUEST`, `PROBE_TIMEOUT_MS`, `SUBSTRATE_WAIT_MS`, `AUTH_REQUIRED`, and `AUTH_FAILED`. Its default export registers lifecycle handlers and the `substrate` command.

## Contracts

`generateOmpMcpEntry` builds a fresh object in fixed key order, defaults `url` to `DEFAULT_OMP_MCP_URL`, and uses the authorization template constant for the header value. `renderOmpMcpEntry` returns `JSON.stringify(config, null, 2)` plus a trailing newline.

In `packages/projector/omp/substrate-capture.ts`, `register` returns without registering handlers when `captureEnabled(env)` is false. Pending starts are capped at 512 with the oldest entry deleted on overflow. Tool results without a non-empty string session id return without reporting. At 32 in-flight reports, further reports increment `dropped`, warn on the first and every 100th drop, and return. The handler body is wrapped in `try/catch` that discards errors. Repository lookups are cached by `cwd`; a lookup resolving to `undefined` deletes its cache entry. `session_shutdown` awaits `Promise.allSettled(inFlight)`.

In `packages/projector/omp/substrate-context.ts`, the default export registers nothing unless `SUBSTRATE_OMP_CONTEXT_WINDOW` matches `/^(1|true|yes|on)$/i`. The handler returns when 4 sends are in flight, when assistant text is empty, when the session id is missing or fails `SESSION_ID`, or when `resolveBearer()` returns `null`. Text is sliced to 200,000 characters. The append id is either the message hash or a sliced timestamp prefix joined to the first 32 hex characters of the SHA-256 hash. Sends use `AbortSignal.timeout(opts.timeoutMs)`, cancel the response body, and swallow fetch errors.

In `packages/projector/omp/substrate-skills.ts`, `skillFromToolCall` returns a skill only for `manage_skill` `create`/`update` and for `learn` with a non-array object `skill`; other calls return `undefined` from the handler. Names failing `SKILL_NAME_RE` are blocked. `manage_skill` outcomes block with the outcome text. `learn` outcomes return the input without `skill` plus `additionalContext`. HTTP 200 is final; 400 and 413 are final and not queued; missing bearer, fetch failure, 401, and status `>=500` queue the propose body. Queueing creates the pending directory with mode `0o700`, refuses at 100 pending `.json` files, writes with mode `0o600` and flag `wx`, then calls `chmodSync(path, 0o600)`. Handler exceptions are converted to a blocked result. `resolveBearer` checks `SUBSTRATE_TOKEN`, then `SUBSTRATE_TOKEN_FILE`, then the tokens-directory file, then the fallback home token file, using the first non-empty value found.

In `packages/projector/omp/substrate-status.ts`, `probe` fetches `/metrics` and `/healthz` in parallel with a 3,000 ms abort timer per request through `getJson`. Non-OK responses, parse failures, and transport failures produce `{ ok: false, reason }`; 401/403 map to `AUTH_REQUIRED` when no token was sent and `AUTH_FAILED` when one was. `refresh` returns the existing in-flight promise instead of starting a second probe and keeps `state.last` on failure. `applySnapshot` treats a changed `startedAt` as a new baseline. `diffTotals` clamps each delta at zero. `parseMetrics` skips the listed monitoring routes. `coverageRows` emits known clients first, then emitting surfaces outside the known list as `UNREGISTERED_CLIENT`. `busStatus` returns `checking` before any probe, `access-denied` for auth failures, `error` with last-good counts after a failed probe with a snapshot, and `ok` after a successful probe.

## Connections

`packages/projector/omp/substrate-capture.ts` imports `captureEnabled`, `Env`, `FetchLike`, `repoOf`, and `reportToolCall` from `packages/projector/omp/../src/tool-capture.ts` as written, i.e. `../src/tool-capture.ts`. `packages/projector/omp/substrate-context.ts` imports `createHash` from `node:crypto` and `resolveBearer`, `FetchLike`, `OmpContext` from `packages/projector/omp/substrate-skills.ts`. `packages/projector/omp/substrate-skills.ts` imports from `node:crypto`, `node:fs`, and `node:path`. `packages/projector/omp/substrate-status.ts` imports from `node:fs`, `node:path`, and `node:timers`, and defines its own token-resolution and file-reading helpers. The code targets substrate endpoints `/mcp` in generated config, `/skills/propose`, `/context/append`, `/metrics`, and `/healthz`.

## Review notes

Check that key order and serialization in `packages/projector/omp/mcp-entry.ts` remain unchanged, since output byte stability depends on both. Check duplicated local constants across these files — skill-name validation, token lookup order, default substrate URL, and token-file size limits — for drift when any copy changes. Verify each host handler still converts internal failures into its specified result: silent return or drop in capture and context, blocked result in skills, and probe or bus state in status. Recheck cap behaviour at the exact boundaries: 32 and 512 in capture, 4 and 200,000 characters in context, and 100 pending proposals in skills. For status, review changes to metric names, monitoring-route exclusion, plane parsing fallbacks, known-client construction, and the `v: 1` bus payload shape together, because `formatSummary` and `busStatus` both derive from the same `State`.

<!-- openwiki:generated -->

## Files

- `packages/projector/omp/mcp-entry.ts`
- `packages/projector/omp/substrate-capture.ts`
- `packages/projector/omp/substrate-context.ts`
- `packages/projector/omp/substrate-skills.ts`
- `packages/projector/omp/substrate-status.ts`
