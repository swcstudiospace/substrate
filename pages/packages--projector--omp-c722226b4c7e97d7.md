<!-- openwiki:v1 {"module":"packages/projector/omp","sourcesHash":"b7129e0bacd1ebc5287023d760b200787e5a74a981d225272b3091dc18d79fc5","sourceSha":"6b96feacb20ffadc8ae5af5745dd79ae32d13246","sources":["packages/projector/omp/mcp-entry.ts","packages/projector/omp/substrate-skills.ts","packages/projector/omp/substrate-status.ts"]} -->
# packages/projector/omp

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module generates Omp's substrate MCP configuration and provides two Omp extensions, one diverting skill writes to the substrate and one reporting substrate status.

## Interface

- `packages/projector/omp/mcp-entry.ts` exports `OMP_MCP_SERVER_NAME`, `DEFAULT_OMP_MCP_URL`, `OMP_MCP_TOKEN_ENV`, `OMP_MCP_AUTHORIZATION`, the types `OmpMcpServerEntry`, `OmpMcpConfig`, and `GenerateOmpMcpEntryOptions`, plus `generateOmpMcpEntry(opts?)` and `renderOmpMcpEntry(config)`. No caller is shown in the provided source.
- `packages/projector/omp/substrate-skills.ts` exports the structural types `ToolCallEvent`, `ToolCallResult`, `OmpContext`, `OmpPi`, `OmpSkill`, `ProposeBody`, `FetchLike`, and `HandlerOptions`, the constant `MAX_PENDING_PROPOSALS`, and the functions `skillFromToolCall`, `renderSkillMd`, `resolveBearer`, and `createHandler`. Its default export takes an `OmpPi` and registers the created handler via `pi.on("tool_call", handler)`.
- `packages/projector/omp/substrate-status.ts` exports state, metric, and health types including `State`, `ParsedMetrics`, `ParsedHealth`, `Snapshot`, `ProbeResult`, `Coverage`, `ClientRow`, and `SubstrateBusStatus`; the constants `SUBSTRATE_STATUS_CHANNEL`, `SUBSTRATE_STATUS_REQUEST`, `PROBE_TIMEOUT_MS`, `SUBSTRATE_WAIT_MS`, `AUTH_REQUIRED`, and `AUTH_FAILED`; and the functions `createState`, `parseMetrics`, `surfaceTotals`, `diffTotals`, `parseHealthz`, `shouldPoll`, `resolveToken`, `probe`, `applySnapshot`, `refresh`, `safeText`, `knownClients`, `readTokenNames`, `coverageRows`, `formatSummary`, and `busStatus`. Its default export takes an `OmpPi` and calls `pi.on` for `session_start`, `agent_end`, and `session_shutdown`, `pi.registerCommand("substrate", ...)`, and, when present, `pi.events.on`/`emit`.

## Contracts

- `generateOmpMcpEntry` in `packages/projector/omp/mcp-entry.ts` builds a fresh object in fixed key order with `type: "http"`, `url` defaulting to `DEFAULT_OMP_MCP_URL` when `opts.url` is absent, and `headers.Authorization` set to the `OMP_MCP_AUTHORIZATION` constant. `renderOmpMcpEntry` returns `JSON.stringify(config, null, 2)` plus a trailing newline.
- `skillFromToolCall` in `packages/projector/omp/substrate-skills.ts` returns a skill only for `manage_skill` with `action` `create` or `update`, or for `learn` whose `input.skill` is a non-array object; other calls return `null`, and the handler then returns `undefined`. Non-string skill fields become `""` via the local `str` helper.
- The handler in `packages/projector/omp/substrate-skills.ts` blocks when `SKILL_NAME_RE` (`/^[a-z0-9][a-z0-9-]{0,63}$/`) rejects the skill name. `renderSkillMd` emits frontmatter from `yamlScalar(skill.name)` and `yamlScalar(skill.description)` followed by the body with trailing newlines stripped and one final newline; `yamlScalar` leaves a value unquoted only when `PLAIN_SCALAR_RE` matches, it does not end with a space, and `YAML_RESERVED_RE` does not match.
- `createHandler` POSTs the propose body to `${opts.url with trailing slashes removed}/skills/propose` with `AbortSignal.timeout(opts.timeoutMs)`. A `200` response produces a final text via `describe`; `400` and `413` produce final block texts and do not queue; `401`, any status `>= 500`, a missing bearer, or a fetch/JSON transport failure queues the body. The queue creates `opts.pendingDir` with mode `0o700`, refuses when the count of `.json` files reaches `MAX_PENDING_PROPOSALS` (100), and otherwise writes `${body.name}-${timestamp}-${random hex}.json` with flag `wx` and mode `0o600`, then `chmodSync(path, 0o600)`. For `learn`, the returned result drops the `skill` key from `input` and sets `additionalContext`; for `manage_skill` it returns `{ block: true, reason: text }`. The outer handler catches any error and returns a block result with the message truncated to 200 characters.
- `resolveBearer` in `packages/projector/omp/substrate-skills.ts` and `resolveToken` in `packages/projector/omp/substrate-status.ts` read, in order, `SUBSTRATE_TOKEN`, the first line of `SUBSTRATE_TOKEN_FILE`, the surface file in the configured tokens directory, and, only in the paths shown, a home-directory fallback, returning `null` when none yields a value. The bearer is placed only in the `authorization` header in the shown request construction.
- `parseMetrics` in `packages/projector/omp/substrate-status.ts` returns `null` unless the input is a record with a string `startedAt` and an array `metrics`; it sums `substrate.request.total`, `substrate.emit.total`, `substrate.tool.calls`, `substrate.request.duration`, and `substrate.brief.duration` per `attributes.surface` (default `unattributed`), skipping points whose `attributes.route` is in `MONITORING_ROUTES`. `diffTotals` clamps each delta at zero. `parseHealthz` returns `null` unless `planes` is a record, prefers a non-empty `planeRoster` over rows derived from the `planes` map and the `databend`/`anda` blocks, and extracts nullable cache, ledger, and anchor counts.
- `probe` fetches `/metrics` and `/healthz` in parallel, each aborted after `PROBE_TIMEOUT_MS` (3000), and maps `401`/`403` to `AUTH_REQUIRED` when no token was sent and `AUTH_FAILED` when one was. `applySnapshot` marks a surface active only when the server `startedAt` is unchanged and its counters rose. `refresh` returns the existing `state.inFlight` promise when one is set, and a failed probe updates only `lastProbe`, leaving `state.last` intact. `busStatus` returns `v: 1` with `state` one of `checking`, `ok`, `error`, or `access-denied`; an auth failure carries no counts.

## Connections

- `packages/projector/omp/mcp-entry.ts` imports nothing in the shown source; it only constructs and serializes a local object.
- `packages/projector/omp/substrate-skills.ts` imports `randomBytes` from `node:crypto`, filesystem functions from `node:fs`, and `join` from `node:path`. It depends on an injected `fetchImpl`, an injected pending directory, `process.env` bearer resolution, and a substrate HTTP endpoint. Its default export wires the global `fetch` and `process.env.SUBSTRATE_URL`.
- `packages/projector/omp/substrate-status.ts` imports filesystem functions from `node:fs`, `join` from `node:path`, and timer functions from `node:timers`. It depends on an injectable fetch, `process.env` (including `SUBSTRATE_URL` and `SUBSTRATE_TOKENS_DIR`), token files read from disk, the `/metrics` and `/healthz` endpoints, and Omp's `pi.events` bus when present.

## Review notes

- In `packages/projector/omp/mcp-entry.ts`, check that key insertion order in `generateOmpMcpEntry` and the two-space indent plus trailing newline in `renderOmpMcpEntry` stay unchanged, and that no token value replaces the `OMP_MCP_AUTHORIZATION` template constant.
- In `packages/projector/omp/substrate-skills.ts`, check every new response-status branch against the queue-versus-final split, the `MAX_PENDING_PROPOSALS` count before writing, the `wx` flag, and that `strip` still removes only the `skill` key for `learn`. Check `SKILL_NAME_RE` and the bearer-resolution order against their duplicated counterparts in `packages/projector/omp/substrate-status.ts` (`resolveToken`, `KNOWN_NAME`) before changing either copy.
- In `packages/projector/omp/substrate-status.ts`, check new metric names or routes against `MONITORING_ROUTES` and `parseMetrics`, plane-shape changes against both `rosterRows` and `derivedRows`/`storeRow`, and any change to `SubstrateBusStatus` keys against the `v: 1` frame built by `busFrame`. Check server-provided names pass through `safeText` where `formatSummary` displays them.

<!-- openwiki:generated -->

## Files

- `packages/projector/omp/mcp-entry.ts`
- `packages/projector/omp/substrate-skills.ts`
- `packages/projector/omp/substrate-status.ts`
