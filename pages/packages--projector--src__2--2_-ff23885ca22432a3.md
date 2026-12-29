<!-- openwiki:v1 {"module":"packages/projector/src (2/2)","sourcesHash":"119d0bd048a34a1caa6791319fb07e573f3b2f7740510d59a802127de8d1e408","sourceSha":"d8fb36e46a6dd14ab516d355bad51b6ebfc2364a","sources":["packages/projector/src/swarm-workspace.ts","packages/projector/src/tool-capture-hook.ts","packages/projector/src/tool-capture.ts","packages/projector/src/tool-spool.ts","packages/projector/src/zcode.ts"]} -->
# packages/projector/src (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/projector/src` writes MCP server configuration into workspaces and harness configs, and reports finished tool calls from harness hooks to the substrate server.

## Interface

- `packages/projector/src/swarm-workspace.ts` exports `SERVER`, `URL_TEMPLATE`, `AUTHORIZATION_TEMPLATE`, `RUNTIME_FILES`, `RUNTIMES`, `jsonEntry()`, `tomlEntry()`, `tomlBlock()`, `spec()`, `plan()`, `apply()`, `describe()`, `Change`, `Spec`, `Format`, and `ProjectionRefused`; its CLI `main()` calls `plan()`, `apply()`, `describe()`, or prints `spec()` for `--spec`.
- `packages/projector/src/tool-capture-hook.ts` exports `runHook()`, `readStdin()`, `installText()`, and `HookDeps`; its entrypoint calls `runHook()` when capture is enabled, or `installText()` for `--print-config`.
- `packages/projector/src/tool-capture.ts` exports `FinishedToolCall`, `captureEnabled()`, `reportToolCall()`, `repoSlug()`, and `repoOf()`; `runHook()` calls `reportToolCall()` and `repoOf()`.
- `packages/projector/src/tool-spool.ts` exports `recordDrop()`, `droppedBySurface()`, `pendingBySurface()`, `retryable()`, `parkReceipt()`, `drainReceipts()`, and `DropCause`; `reportToolCall()` calls `parkReceipt()`, `recordDrop()`, and `drainReceipts()`, and `runHook()` calls `drainReceipts()` for closing events.
- `packages/projector/src/zcode.ts` exports `zcodeHome()`, `defaultConfigPath()`, `SERVER_KEY`, `MCP_URL`, `substrateEntry()`, `isWorkspaceConfigPath()`, `planZcode()`, `Plan`, and its own `ProjectionRefused`; its CLI calls `planZcode()`.

## Contracts

- `plan()` in `packages/projector/src/swarm-workspace.ts` throws `ProjectionRefused` for a missing or non-directory workspace, an unknown runtime, any symlink component between workspace and target, a non-regular target file, invalid JSON or TOML, a non-object `mcpServers` or `mcp_servers`, or an existing `substrate` entry not equal under its sorted-key canonical comparison. An identical entry yields status `current` and unchanged text.
- `planJson()` appends `substrate` last, preserving the order and values of other keys; `planToml()` appends `tomlBlock()` as text, re-parses the result, and refuses unless it contains exactly `tomlEntry()` for `substrate` and every other key is unchanged.
- `apply()` in `packages/projector/src/swarm-workspace.ts` stages all non-`current` changes before publishing, re-checks snapshots before each publication, publishes by `renameSync` or `linkSync`, and on error restores or unlinks only writes whose current identity and bytes still match `ownsPublished()`; cleanup deletes only staged files and created directories whose identity still matches. CLI exit codes are `0` for done or current, `1` when `--check` finds pending changes, and `2` for refusal or bad usage.
- `runHook()` in `packages/projector/src/tool-capture-hook.ts` returns `false` when capture is disabled, the stdin text is not a JSON object, or (outside closing events) there is no non-empty `tool_name` or no usable session id; it catches all exceptions and returns `false`. The entrypoint always exits `0`.
- `reportToolCall()` in `packages/projector/src/tool-capture.ts` builds the event from the normalised tool name, redacted summary and argument key names, `argsDigest()`, and limits from `CAPTURE_LIMITS`; the event payload omits the call result. It catches all exceptions, parks the event when `retryable()` accepts the status, records a `refused` drop otherwise, drains the spool after a successful post, and returns whether the post succeeded.
- `retryable()` in `packages/projector/src/tool-spool.ts` is true for no status, status `429`, or status `>= 500`. `drainReceipts()` returns immediately when the spool file is absent, drains with a 1000 ms budget, and swallows errors; `recordDrop()` rotates the drops file at 64 KiB to a single `.1` file and swallows errors.
- `planZcode()` in `packages/projector/src/zcode.ts` throws `ProjectionRefused` for a workspace-shaped path, a missing or empty token when not removing, invalid JSON, a non-object document, non-object `mcp` or `mcp.servers`, or a differing existing entry; `readFile()` also refuses symlinks and non-regular files. `--remove` deletes only the owned key; an absent key or absent file is `current`. Writes go through a pid-suffixed temp file renamed into place with mode `0600`, after writing any prior body to `<​file>.substrate-backup` with mode `0600`.

## Connections

- `packages/projector/src/swarm-workspace.ts` depends on `node:fs`, `node:crypto`, `node:path`, and the runtime global `Bun.TOML.parse`.
- `packages/projector/src/tool-capture-hook.ts` depends on `normalizeToolName` from `../../mcp-server/src/dataplane/contracts.ts`, `dataplaneEnabled` from `packages/projector/src/dataplane/client.ts`, `issueCall` from `packages/projector/src/dataplane/session.ts`, and the capture and spool modules above.
- `packages/projector/src/tool-capture.ts` depends on `../../mcp-server/src/dataplane/contracts.ts`, `../../mcp-server/src/env-flag.ts`, `../../mcp-server/src/redact.ts`, `../../mcp-server/src/types.ts`, `packages/projector/src/dataplane/client.ts`, `packages/projector/src/dataplane/session.ts`, the spool module, and `git remote get-url origin` via `execFile`.
- `packages/projector/src/tool-spool.ts` depends on `EventSpool` and `spoolConfig` from `../../collectors/src/spool.ts`, `postEvent` from `packages/projector/src/dataplane/client.ts`, and journal and state-directory helpers from `packages/projector/src/dataplane/journal.ts`.
- `packages/projector/src/zcode.ts` depends only on `node:fs`, `node:os`, and `node:path`.

## Review notes

- Check any change to `jsonEntry()`, `tomlEntry()`, `tomlBlock()`, `RUNTIME_FILES`, or `substrateEntry()` against all output shapes at once, including `spec()`, `describe()`, and `installText()`, and against the canonical equality that decides `current` versus refuse.
- Check changes to `plan()`, `apply()`, and `snapshot()` for the symlink, identity, mode, and byte checks that gate reads, writes, rollback, and cleanup; a relaxed check widens what gets overwritten.
- Check `surfaceOf()`, `argsOf()`, and `outcomeOf()` in `packages/projector/src/tool-capture-hook.ts` when a harness changes its envelope, since session id, surface, duration, and outcome are derived there.
- Check `receiptEvent()` and `stamped()` together: `idempotency_key`, `ts`, trace fields, and `args_digest` must stay stable for a parked event to replay as the same event through `parkReceipt()` and `replay()`.
- Check mode and backup behaviour in `packages/projector/src/zcode.ts` on any write-path change, since it writes a caller-supplied token literal, unlike the placeholder templates written by `packages/projector/src/swarm-workspace.ts`.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/corpus/index.ts`
- `packages/cli/src/lessons.ts`
- `packages/cli/src/operations-host.ts`
- `packages/cli/src/session/command.ts`
- `packages/collectors/src/plane.ts`
- `packages/mcp-server/src/dataplane/features/collectors/testkit.ts`
- `packages/projector/omp/substrate-capture.ts`
- `packages/projector/omp/substrate-context.ts`
- `packages/projector/omp/substrate-mesh.ts`
- `scripts/skills-sync-smoke.ts`
- `scripts/tool-capture-report.ts`

## Files

- `packages/projector/src/swarm-workspace.ts`
- `packages/projector/src/tool-capture-hook.ts`
- `packages/projector/src/tool-capture.ts`
- `packages/projector/src/tool-spool.ts`
- `packages/projector/src/zcode.ts`
