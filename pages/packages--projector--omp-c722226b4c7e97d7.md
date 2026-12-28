<!-- openwiki:v1 {"module":"packages/projector/omp","sourcesHash":"8fa2c65520469d0866ed8cdcbe9948df67eac9bbf533ae7aca3eb0cc6b3af896","sourceSha":"b128a95d61b4f4f78008cae3ef044cf2c984f6e9","sources":["packages/projector/omp/mcp-entry.ts","packages/projector/omp/substrate-skills.ts","packages/projector/omp/substrate-status.ts"]} -->
# packages/projector/omp

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides Omp-facing configuration and extensions for reaching the substrate, proposing skills to its shared library, and reporting substrate status inside Omp.

## Interface

`packages/projector/omp/mcp-entry.ts` exports `OMP_MCP_SERVER_NAME`, `DEFAULT_OMP_MCP_URL`, `OMP_MCP_TOKEN_ENV`, `OMP_MCP_AUTHORIZATION`, the types `OmpMcpServerEntry`, `OmpMcpConfig`, and `GenerateOmpMcpEntryOptions`, plus `generateOmpMcpEntry(opts?)` and `renderOmpMcpEntry(config)`. `generateOmpMcpEntry` returns an `mcpServers.substrate` entry of `type: "http"`; `renderOmpMcpEntry` serializes a config to JSON text.

`packages/projector/omp/substrate-skills.ts` exports the structural types `ToolCallEvent`, `ToolCallResult`, `OmpContext`, `OmpPi`, `OmpSkill`, `ProposeBody`, `FetchLike`, and `HandlerOptions`, the constant `MAX_PENDING_PROPOSALS`, and the functions `skillFromToolCall`, `renderSkillMd`, `resolveBearer`, and `createHandler`. Its default export takes an `OmpPi` and registers the handler returned by `createHandler` for `tool_call` events.

`packages/projector/omp/substrate-status.ts` exports types including `ParsedMetrics`, `ParsedHealth`, `Snapshot`, `State`, `ProbeResult`, `ProbeDeps`, `ClientRow`, and `SubstrateBusStatus`; constants `SUBSTRATE_STATUS_CHANNEL`, `SUBSTRATE_STATUS_REQUEST`, `PROBE_TIMEOUT_MS`, `SUBSTRATE_WAIT_MS`, `AUTH_REQUIRED`, and `AUTH_FAILED`; and functions `createState`, `parseMetrics`, `surfaceTotals`, `diffTotals`, `parseHealthz`, `shouldPoll`, `resolveToken`, `probe`, `applySnapshot`, `refresh`, `safeText`, `knownClients`, `readTokenNames`, `coverageRows`, `formatSummary`, and `busStatus`. Its default export registers `session_start`, `agent_end`, and `session_shutdown` handlers, a `substrate` command, and event-bus publication on `SUBSTRATE_STATUS_CHANNEL`.

## Contracts

In `packages/projector/omp/mcp-entry.ts`, `generateOmpMcpEntry` uses `opts.url` or falls back to `DEFAULT_OMP_MCP_URL`, builds the object in a fixed literal order, and sets `headers.Authorization` to the `OMP_MCP_AUTHORIZATION` constant. `renderOmpMcpEntry` is `JSON.stringify(config, null, 2)` plus a trailing newline.

In `packages/projector/omp/substrate-skills.ts`, `skillFromToolCall` returns a skill only for `manage_skill` with `action` `create` or `update`, or for `learn` whose `input.skill` is a non-array object; other calls return `null` and the handler returns `undefined`. A skill whose `name` fails `SKILL_NAME_RE` (`/^[a-z0-9][a-z0-9-]{0,63}$/`) is blocked without proposing. `renderSkillMd` strips trailing newlines from the body and emits `name`/`description` frontmatter through `yamlScalar`, which emits a plain scalar only when it matches `PLAIN_SCALAR_RE`, does not end with a space, and is not matched by `YAML_RESERVED_RE`, otherwise `JSON.stringify`. `createHandler` posts the propose body to `<​url with trailing slashes removed>/skills/propose` with `AbortSignal.timeout(opts.timeoutMs)`: status `200` yields a final text from `describe`; `400` and `413` yield a final blocking text with no queueing; `401`, status `>= 500`, a missing bearer, or a thrown fetch/parse path queues the body. Queueing creates `pendingDir` with mode `0o700`, counts existing `.json` files, refuses when the count reaches `MAX_PENDING_PROPOSALS` (`100`), and otherwise writes `<​name>-<​timestamp>-<​random hex>.json` with flag `wx` and mode `0o600`. For `learn`, the handler returns the input with `skill` removed plus `additionalContext`; for `manage_skill` it returns `{ block: true, reason }`. The outer handler catches any error and returns a blocking result instead of throwing. `session_id` is added only when `sessionIdOf` obtains a non-blank string from `ctx.sessionManager.getSessionId()`, trimmed and capped at 200 characters.

In `packages/projector/omp/substrate-status.ts`, `probe` fetches `/metrics` and `/healthz` in parallel, each aborted after `PROBE_TIMEOUT_MS` (`3000`), and maps `401`/`403` to `AUTH_REQUIRED` when no token was sent or `AUTH_FAILED` when one was. `parseMetrics` returns `null` unless the body has a string `startedAt` and an array `metrics`; it skips points whose `route` attribute is one of `/healthz`, `/metrics`, `/livez`, `/slo`, `/slo/history`, and sums only the five named `substrate.*` metrics per surface. `diffTotals` clamps each delta at zero. `applySnapshot` marks a surface active only when the previous and new snapshots share `startedAt` and a counter rose. `refresh` returns the existing `state.inFlight` promise when a poll is already running, and a failed probe updates `lastProbe` without replacing `state.last`. `knownClients` returns `null` when both the server client list and token names are absent, otherwise `omp` first followed by sorted, pattern-filtered other names. `busStatus` returns `checking` before any probe, `access-denied` with no counts on an auth failure, `error` carrying last-known counts after a failed probe with a snapshot, and `ok` with usage, coverage, and plane counts after a successful probe.

## Connections

`packages/projector/omp/mcp-entry.ts` imports nothing. `packages/projector/omp/substrate-skills.ts` imports only `node:crypto`, `node:fs`, and `node:path`; `packages/projector/omp/substrate-status.ts` imports only `node:fs`, `node:path`, and `node:timers`. Both extension files define their Omp-facing types locally rather than importing them. The skills extension calls `POST /skills/propose` on the configured substrate URL and reads bearer configuration from `SUBSTRATE_TOKEN`, `SUBSTRATE_TOKEN_FILE`, `SUBSTRATE_TOKENS_DIR`, and `HOME`; its default export also reads `SUBSTRATE_URL` and `SUBSTRATE_OMP_PENDING_DIR`. The status extension calls `GET /metrics` and `GET /healthz`, reads the same token env vars plus `SUBSTRATE_URL`, lists the tokens directory for client names, publishes on the Omp event bus when `pi.events` is present, and reports through `ctx.ui.notify` for the `substrate` command.

## Review notes

When `packages/projector/omp/mcp-entry.ts` changes, check the server name, the `type`/`url`/`headers` shape, and that no token value replaces the authorization template constant. When `packages/projector/omp/substrate-skills.ts` changes, check `SKILL_NAME_RE` against the propose route's rule, the status-code split between final and queued outcomes, the pending-queue limit and file modes, and that `learn` still returns the stripped input while `manage_skill` blocks. When `packages/projector/omp/substrate-status.ts` changes, check the metric names and monitoring-route exclusions in `parseMetrics`, the `planeRoster` versus derived-planes fallback in `parseHealthz`, the token resolution order shared with the skills file, and that `busStatus` still emits the `v: 1` field set the bar consumes.

<!-- openwiki:generated -->

## Files

- `packages/projector/omp/mcp-entry.ts`
- `packages/projector/omp/substrate-skills.ts`
- `packages/projector/omp/substrate-status.ts`
