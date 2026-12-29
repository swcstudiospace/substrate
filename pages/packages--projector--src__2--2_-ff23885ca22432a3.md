<!-- openwiki:v1 {"module":"packages/projector/src (2/2)","sourcesHash":"cf7e7edb7b5ed0228c0aede129ed55b078874b885e6f4ffb1d6ea86eab3f8145","sourceSha":"5cc60aa12e9404d78ebb4df63415d4b206d71eb7","sources":["packages/projector/src/swarm-workspace.ts","packages/projector/src/tool-capture-hook.ts","packages/projector/src/tool-capture.ts","packages/projector/src/zcode.ts"]} -->
# packages/projector/src (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module projects `substrate` MCP entries into runtime configuration files and reports finished tool calls as receipt events.

## Interface (exported names and what calls them)

`packages/projector/src/swarm-workspace.ts` exports `SERVER`, `URL_TEMPLATE`, `AUTHORIZATION_TEMPLATE`, `RUNTIME_FILES`, `RUNTIMES`, `jsonEntry`, `tomlEntry`, `tomlBlock`, `spec`, `ProjectionRefused`, `plan`, `apply`, and `describe`. Its CLI entry point handles `--spec`, or `--workspace` with exactly one of `--plan`, `--check`, or `--apply`, and optional `--runtimes`. `plan` is called by `main`; `apply` and `describe` are called by `main` on the result of `plan`.

`packages/projector/src/zcode.ts` exports `zcodeHome`, `defaultConfigPath`, `SERVER_KEY`, `MCP_URL`, `substrateEntry`, `isWorkspaceConfigPath`, `ProjectionRefused`, and `planZcode`. Its CLI handles `--token`, `--check`, `--remove`, `--path`, and `--print-desired`; `main` calls `planZcode` and then writes the planned body unless the status is `current` or `--check` is set.

`packages/projector/src/tool-capture.ts` exports `FinishedToolCall`, `captureEnabled`, `reportToolCall`, `repoSlug`, and `repoOf`. `packages/projector/src/tool-capture-hook.ts` exports `runHook`, which its CLI entry point calls with stdin contents and a `--surface` value; `runHook` calls `reportToolCall`.

No other callers are shown in the given source.

## Contracts (invariants and failure behaviour the code enforces)

In `packages/projector/src/swarm-workspace.ts`, `plan` throws `ProjectionRefused` if the workspace is not an existing directory, a runtime is not in `RUNTIME_FILES`, any path component from the workspace to the target file is a symlink, the target is not a regular file, JSON or TOML does not parse, `mcpServers` or `mcp_servers` is present but not an object, or an existing `substrate` entry differs from `jsonEntry()` or `tomlEntry()` under key-order-insensitive comparison. An identical existing entry yields status `current` with the original bytes. For TOML append, the appended text is re-parsed and refused if the new entry is not present as expected or if removing it does not restore the parsed original. `apply` filters out `current` changes, stages all pending writes before publishing any, re-checks snapshots before publication, publishes new files with `linkSync` and existing files with `renameSync`, and on error attempts rollback only for writes whose current snapshot still matches the published snapshot in identity, mode, and bytes; rollback and cleanup failures are collected and reported in a thrown `ProjectionRefused`.

In `packages/projector/src/zcode.ts`, `planZcode` throws `ProjectionRefused` for a workspace-shaped path (basename `config.json` under a `.zcode` directory), a missing or empty token when not removing, invalid JSON, a non-object document, or a non-object `mcp` or `mcp.servers`. An existing entry identical under canonical comparison yields `current`; a differing entry is refused. `remove` deletes only the `SERVER_KEY` entry and yields `current` if it is absent. File reading refuses symlinks and non-regular files; writing goes through a `${path}.tmp-${process.pid}` file created with mode `0o600`, renamed into place, and an existing file is first copied to `${file}.substrate-backup` with mode `0o600`.

In `packages/projector/src/tool-capture-hook.ts`, `runHook` returns `false` when `captureEnabled` is false, the input is not a JSON object, or `session_id` or `tool_name` is missing or empty, and catches all exceptions returning `false`. `outcomeOf` maps `PostToolUseFailure` and `tool_response` flags `interrupted`, `is_error`, and `isError` to `cancelled` or `error`, defaulting to `ok`. In `packages/projector/src/tool-capture.ts`, `reportToolCall` catches all exceptions and returns `false`; the event payload built by `receiptEvent` includes digest and top-level key names of arguments rather than the arguments themselves, and the raw `result` is passed only to `afterReceipt` after a successful `postEvent`. `repoOf` resolves `undefined` on git error or timeout rather than rejecting.

Exit codes in the shown CLIs: `swarm-workspace.ts` returns 0, 1 for `--check` with pending changes, and 2 for refusal or bad usage; `zcode.ts` returns 0, 1 for `--check` with a pending change, and 2 via `fail`; `tool-capture-hook.ts` calls `process.exit(0)` after its main block.

## Connections (what it depends on)

`packages/projector/src/swarm-workspace.ts` uses `node:fs`, `node:crypto`, and `node:path`, plus `Bun.TOML.parse`. `packages/projector/src/zcode.ts` uses `node:fs`, `node:os`, and `node:path`. `packages/projector/src/tool-capture-hook.ts` imports from `../../mcp-server/src/dataplane/contracts.ts`, `./dataplane/client.ts`, `./dataplane/session.ts`, and `./tool-capture.ts`, and reads `Bun.stdin`. `packages/projector/src/tool-capture.ts` imports from `../../mcp-server/src/dataplane/contracts.ts`, `../../mcp-server/src/env-flag.ts`, `../../mcp-server/src/redact.ts`, `./dataplane/client.ts`, and `./dataplane/session.ts`, and runs `git` via `node:child_process`.

## Review notes (what to check when it changes)

Check any change to `SERVER`, `URL_TEMPLATE`, `AUTHORIZATION_TEMPLATE`, `RUNTIME_FILES`, `jsonEntry`, `tomlEntry`, or `tomlBlock` against `spec()` output and the equality checks in `planJson` and `planToml`, since a changed projection makes previously written entries count as differing and therefore refused. Check changes to `canonical` and `same` in both projector files, as they define when an existing entry is `current`. In `apply`, verify staging, snapshot comparison, publication, rollback ownership checks, and cleanup identity checks change together. In `packages/projector/src/zcode.ts`, check `substrateEntry`, `MCP_URL`, and token handling in `main` together. In the capture files, check `receiptEvent` field selection, truncation, and redaction before any change to what `reportToolCall` sends, and confirm `runHook` still catches all paths to `false`.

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
- `scripts/skills-sync-smoke.ts`

## Files

- `packages/projector/src/swarm-workspace.ts`
- `packages/projector/src/tool-capture-hook.ts`
- `packages/projector/src/tool-capture.ts`
- `packages/projector/src/zcode.ts`
