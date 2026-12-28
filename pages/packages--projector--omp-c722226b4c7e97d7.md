<!-- openwiki:v1 {"module":"packages/projector/omp","sourcesHash":"ebabf2beeecaee64187efa8c3f115967c3981330f6bd5d75e09f58b1d030f1ed","sourceSha":"2da6cab815ca282320e8af776c07edb141fb92de","sources":["packages/projector/omp/mcp-entry.ts","packages/projector/omp/substrate-skills.ts","packages/projector/omp/substrate-status.ts"]} -->
# packages/projector/omp

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides the Omp projector surface: MCP configuration generation and two Omp extensions for proposing skills to, and reporting status from, the substrate service.

## Interface

In `packages/projector/omp/mcp-entry.ts`, `generateOmpMcpEntry(opts?)` returns an `OmpMcpConfig` with one `mcpServers` entry, and `renderOmpMcpEntry(config)` returns its JSON text. Exported constants are `OMP_MCP_SERVER_NAME`, `DEFAULT_OMP_MCP_URL`, `OMP_MCP_TOKEN_ENV`, and `OMP_MCP_AUTHORIZATION`; exported types are `OmpMcpServerEntry`, `OmpMcpConfig`, and `GenerateOmpMcpEntryOptions`.

In `packages/projector/omp/substrate-skills.ts`, the default export takes an `OmpPi` and registers a `tool_call` handler. Exported helpers are `skillFromToolCall(event)`, `renderSkillMd(skill)`, `resolveBearer(env?, tokensDir?, read?)`, and `createHandler(opts)`, which returns the handler used by the default export. Types include `ToolCallEvent`, `ToolCallResult`, `OmpContext`, `OmpPi`, `OmpSkill`, `ProposeBody`, `FetchLike`, and `HandlerOptions`.

In `packages/projector/omp/substrate-status.ts`, the default export takes an `OmpPi`, registers `session_start`, `agent_end`, and `session_shutdown` handlers, and registers the `substrate` command. Exported functions include `createState`, `parseMetrics`, `surfaceTotals`, `diffTotals`, `parseHealthz`, `shouldPoll`, `resolveToken`, `probe`, `applySnapshot`, `refresh`, `safeText`, `knownClients`, `readTokenNames`, `coverageRows`, `formatSummary`, and `busStatus`. Channels `SUBSTRATE_STATUS_CHANNEL` and `SUBSTRATE_STATUS_REQUEST`, timeout constants `PROBE_TIMEOUT_MS` and `SUBSTRATE_WAIT_MS`, and the `SubstrateBusStatus` payload type are also exported.

## Contracts

`generateOmpMcpEntry` defaults `url` to `DEFAULT_OMP_MCP_URL`, builds the entry as `{type: "http", url, headers: {Authorization: [redacted], and constructs keys in a fixed order. `renderOmpMcpEntry` uses `JSON.stringify(config, null, 2)` plus a trailing newline.

In `packages/projector/omp/substrate-skills.ts`, `skillFromToolCall` returns a skill only for `manage_skill` with action `create` or `update`, or for `learn` with a non-array object `skill`; otherwise it returns `null`. Names must match `/^[a-z0-9][a-z0-9-]{0,63}$/`, otherwise the handler returns `{block: true, reason}`. `renderSkillMd` emits frontmatter from name and description, quoting scalars that do not match its plain-scalar pattern or that match its YAML-reserved pattern. `createHandler` posts a `ProposeBody` to `${url}/skills/propose`; a missing bearer, fetch rejection, `401`, or status `>=500` queues the body, `400` and `413` return a final block, `200` returns text derived from the reply status, and other statuses return a final block. For `learn`, the handler returns the input without `skill` plus `additionalContext`; for `manage_skill`, it returns `{block: true, reason}`. The outer handler catches exceptions and returns a block result.

In `packages/projector/omp/substrate-status.ts`, `parseMetrics` returns `null` unless `startedAt` is a string and `metrics` is an array, sums recognized metric names per surface, and skips points whose `route` is in its monitoring-routes map. `parseHealthz` returns `null` unless the input is a record with a record `planes`. `diffTotals` clamps each delta at zero. `probe` fetches `/metrics` and `/healthz` in parallel with a per-request timeout and returns `{ok: false, reason}` rather than throwing for HTTP, parse, timeout, or unreachable failures. `refresh` returns the existing `inFlight` promise if one is set. `applySnapshot` only records activity when the previous and current `startedAt` values match.

## Connections

`packages/projector/omp/mcp-entry.ts` has no imports shown. `packages/projector/omp/substrate-skills.ts` imports `node:fs` and `node:path`, calls the injected or global `fetch` against `/skills/propose`, reads bearer values from environment variables and token files, and writes queued proposals under `opts.pendingDir`. `packages/projector/omp/substrate-status.ts` imports `node:fs`, `node:path`, and `node:timers`, polls `/metrics` and `/healthz`, reads token files and token-directory names, publishes on `pi.events` when present, and notifies through `ctx.ui.notify` from the `substrate` command.

## Review notes

Check that all three files remain free of imports from the Omp package or repo module graph, since each defines local structural types and local constants. When changing token lookup, compare `resolveBearer` in `packages/projector/omp/substrate-skills.ts` with `resolveToken` in `packages/projector/omp/substrate-status.ts`: their branch order and home-directory fallback conditions differ in the code shown. Check the duplicated local `SKILL_NAME_RE`, surface name, tokens-dir default, and token-file size limit values. For `packages/projector/omp/mcp-entry.ts`, check key order and the two-space-plus-newline rendering if byte stability matters to callers. For `packages/projector/omp/substrate-status.ts`, check any change to monitoring-route exclusions, the five-minute window, `startedAt` restart handling, and the `SubstrateBusStatus` `v: 1` fields against consumers of `substrate:status`.

<!-- openwiki:generated -->

## Files

- `packages/projector/omp/mcp-entry.ts`
- `packages/projector/omp/substrate-skills.ts`
- `packages/projector/omp/substrate-status.ts`
