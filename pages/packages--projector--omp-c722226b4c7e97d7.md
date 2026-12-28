<!-- openwiki:v1 {"module":"packages/projector/omp","sourcesHash":"74f47d6278c13e1ca603497377e962099f98f25071d0957085bd7b280eaa7042","sourceSha":"5260f11751b6eb2dab481250f922d9b8a822b261","sources":["packages/projector/omp/mcp-entry.ts","packages/projector/omp/substrate-skills.ts","packages/projector/omp/substrate-status.ts"]} -->
# packages/projector/omp

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides Omp-facing substrate integration: MCP configuration generation, skill-proposal interception, and substrate status polling and display.

## Interface

- `packages/projector/omp/mcp-entry.ts` exports `OMP_MCP_SERVER_NAME`, `DEFAULT_OMP_MCP_URL`, `OMP_MCP_TOKEN_ENV`, `OMP_MCP_AUTHORIZATION`, the types `OmpMcpServerEntry`, `OmpMcpConfig`, and `GenerateOmpMcpEntryOptions`, and the functions `generateOmpMcpEntry(opts?)` and `renderOmpMcpEntry(config)`. No caller is shown in the provided source.
- `packages/projector/omp/substrate-skills.ts` exports structural types `ToolCallEvent`, `ToolCallResult`, `OmpContext`, `OmpPi`, `OmpSkill`, `ProposeBody`, `FetchLike`, and `HandlerOptions`, plus `skillFromToolCall(event)`, `renderSkillMd(skill)`, `resolveBearer(env?, tokensDir?, read?)`, and `createHandler(opts)`. Its default export takes an `OmpPi` and registers the created handler for `tool_call` events.
- `packages/projector/omp/substrate-status.ts` exports types including `ParsedMetrics`, `ParsedHealth`, `Snapshot`, `State`, `ProbeResult`, `Coverage`, `ClientRow`, and `SubstrateBusStatus`; constants including `SUBSTRATE_STATUS_CHANNEL`, `SUBSTRATE_STATUS_REQUEST`, `PROBE_TIMEOUT_MS`, `SUBSTRATE_WAIT_MS`, `AUTH_REQUIRED`, and `AUTH_FAILED`; and functions including `createState`, `parseMetrics`, `surfaceTotals`, `diffTotals`, `parseHealthz`, `shouldPoll`, `resolveToken`, `probe`, `applySnapshot`, `refresh`, `safeText`, `knownClients`, `readTokenNames`, `coverageRows`, `formatSummary`, and `busStatus`. Its default export registers `session_start`, `agent_end`, and `session_shutdown` handlers, a `substrate` command, and event-bus handlers for status publication and status requests.

## Contracts

- `packages/projector/omp/mcp-entry.ts` builds a fresh config in fixed key order: `mcpServers[OMP_MCP_SERVER_NAME]` with `type: "http"`, the supplied URL or `DEFAULT_OMP_MCP_URL`, and `headers.Authorization` set from `OMP_MCP_AUTHORIZATION`. `renderOmpMcpEntry` returns `JSON.stringify(config, null, 2)` plus a trailing newline.
- `packages/projector/omp/substrate-skills.ts` treats only `manage_skill` calls with action `create` or `update`, and `learn` calls with a non-array object `skill`, as skill writes; other calls return `undefined` from the handler. Names must match `/^[a-z0-9][a-z0-9-]{0,63}$/` or the handler returns `{block: true, reason}`. `learn` proposals return the input with `skill` omitted and the outcome in `additionalContext`; other skill writes return `{block: true, reason}`. The returned handler catches exceptions and returns a blocking failure result. Proposals return final text for HTTP 200, 400, and 413; queue the exact propose body for missing bearer, transport failure, timeout, HTTP 401, and HTTP 5xx; and return final text for other statuses. Queued files are written under the configured pending directory with mode `0o600` after creating that directory with mode `0o700`. `renderSkillMd` synthesizes frontmatter with YAML-quoted scalars when needed and strips trailing newlines from the body before appending one.
- `packages/projector/omp/substrate-status.ts` makes `probe` return `{ok: false, reason}` rather than throwing for HTTP, parse, timeout, and unreachable outcomes; 401 and 403 map to `AUTH_REQUIRED` when no token was sent and `AUTH_FAILED` when one was. `refresh` reuses an in-flight poll and keeps the last good snapshot after failures. `applySnapshot` marks surfaces active only when counters rise within the same `startedAt` run; `diffTotals` clamps negative deltas to zero. `parseMetrics` skips the listed monitoring routes. `busStatus` always emits the `v: 1` frame shape, with auth failures carrying no counts.

## Connections

- `packages/projector/omp/mcp-entry.ts` has no imports shown.
- `packages/projector/omp/substrate-skills.ts` imports only Node built-ins `node:fs` and `node:path`; it calls `POST {url}/skills/propose`, resolves bearers from `SUBSTRATE_TOKEN`, `SUBSTRATE_TOKEN_FILE`, or the tokens-directory file for surface `omp`, and its default export reads `SUBSTRATE_URL` and `SUBSTRATE_OMP_PENDING_DIR`.
- `packages/projector/omp/substrate-status.ts` imports `node:fs`, `node:path`, and `node:timers`; it polls `GET /metrics` and `GET /healthz`, reads token files from `SUBSTRATE_TOKENS_DIR` or the default tokens directory, and uses `SUBSTRATE_URL` when set.

## Review notes

- Check that `packages/projector/omp/mcp-entry.ts` output remains byte-stable and that no token value replaces the authorization template.
- Check that `packages/projector/omp/substrate-skills.ts` keeps the local skill-name regex, queue-versus-final status split, pending-file permissions, per-call bearer resolution, and session-id omission behaviour aligned with the propose request body.
- Check that `packages/projector/omp/substrate-status.ts` preserves monitoring-route exclusion, restart baseline handling, coverage handling when the known-client list is `null`, `safeText` filtering of server-supplied names, and the `SubstrateBusStatus` key and type contract.

<!-- openwiki:generated -->

## Files

- `packages/projector/omp/mcp-entry.ts`
- `packages/projector/omp/substrate-skills.ts`
- `packages/projector/omp/substrate-status.ts`
