<!-- openwiki:v1 {"module":"packages/cli/src/session (1/2)","sourcesHash":"5c96d59b952958ed0723c32f15f3825d6fea716b67f8087061453fd77074ff53","sourceSha":"cc0434d147a8ff7badc3478a45aa8331e0d129ca","sources":["packages/cli/src/session/checkpoint-worker.ts","packages/cli/src/session/checkpoint.ts","packages/cli/src/session/client.ts","packages/cli/src/session/command.ts","packages/cli/src/session/hook-config.ts","packages/cli/src/session/hook-install.ts","packages/cli/src/session/hook.ts"]} -->
# packages/cli/src/session (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements local session checkpoints, rollback-related server calls, and the `substrate session` CLI, including its host-hook entry points.

## Interface

- `packages/cli/src/session/checkpoint.ts` exports `createCheckpoint`, `listLocalCheckpoints`, `checkpointsOfSession`, `CheckpointError`, and the `LocalCheckpoint`, `CheckpointResult`, `CheckpointServerStatus`, `CreateCheckpointParams`, and admission/skip types. `createCheckpoint` is called by `packages/cli/src/session/checkpoint-worker.ts`, `packages/cli/src/session/command.ts`, and `packages/cli/src/session/hook.ts`.
- `packages/cli/src/session/client.ts` exports `createRollbackServerClient`, `offlineClient`, `offlineFailure`, `isUnreachable`, `parsePlan`, the ID patterns, and `RollbackServerClient` plus request/response types. `packages/cli/src/session/command.ts` constructs clients through it; `packages/cli/src/session/checkpoint.ts` and `packages/cli/src/session/hook.ts` consume the `RollbackServerClient` interface.
- `packages/cli/src/session/command.ts` exports `runSession`, `parseSessionArgs`, `SESSION_USAGE`, exit-code constants, `ROLLBACK_MIN_TIMEOUT_MS`, `MAX_SERVER_STATUS_QUERIES`, and `SessionDeps`. No caller is shown in the given source.
- `packages/cli/src/session/hook.ts` exports `runHook`, `describeOutcome`, `parseEnvelope`, `readProcessStdin`, `unconsumedHints`, `roomInstruction`, `HOOK_TIMEOUT_MS`, `MAX_ENVELOPE_BYTES`, and hook types; `packages/cli/src/session/command.ts` calls `runHook` and `describeOutcome`.
- `packages/cli/src/session/hook-config.ts` exports `renderHookConfig`, target/command constants, and timeout constants, called by `packages/cli/src/session/command.ts` and `packages/cli/src/session/hook-install.ts`.
- `packages/cli/src/session/hook-install.ts` exports `installClaudeCodeHook`, `mergeStopHook`, `readSettingsFile`, `claudeCodeStopGroup`, `HookInstallError`, and size/backup constants; `packages/cli/src/session/command.ts` calls `installClaudeCodeHook`.
- `packages/cli/src/session/checkpoint-worker.ts` exports nothing; it reads `process.argv`, repeatedly calls `createCheckpoint`, and writes one JSON line per checkpoint to stdout.

## Contracts

- `createCheckpoint` rejects session IDs outside 1–512 characters, unknown triggers, and invalid transcript references with `CheckpointError` code `invalid-input`; requested sequences must be positive safe integers, and a requested sequence at or below the highest existing sequence without a matching checkpoint raises `seq-conflict`.
- Sequence decision and pinning occur while holding the checkpoint lock acquired through `acquireWorktreeLockWithin`; the snapshot is taken before that lock, and the optional `admit` callback is evaluated under it after listing existing checkpoints. An `admit` decline returns `{ status: "skipped", reason }` without pinning or contacting the server.
- If the requested sequence already exists, before or under the lock, `createCheckpoint` returns that checkpoint with `created: false` and re-offers it to the server. Branch names longer than 200 characters are omitted from the server record.
- The server offer writes a pending record before calling `recordCheckpoint`, removes it after success, rewrites it with attempt/error data after failure, and returns `recorded`, `pending`, or `unrecorded` status rather than throwing for server or journal failures shown in `offerToServer`.
- `listLocalCheckpoints` partitions pinned entries into valid checkpoints sorted by session then sequence, and `invalid` entries with reasons for metadata errors, ID mismatch, bad sequence/trigger/session, or invalid optional fields.
- `packages/cli/src/session/client.ts` maps fetch, HTTP, JSON-RPC, tool, and contract failures to `{ ok: false, error }` results in the cases handled by `call`; server `{ok:false}` codes pass through after code-shape validation, and unexpected non-contract parse exceptions are rethrown.
- `parseSessionArgs` rejects unknown/duplicate flags, missing flag values, and invalid positional arguments for each subcommand. `runSession` maps `CheckpointError`, `RollbackInputError`, `WorktreeSnapshotError`, and `PendingJournalError` to its failure output and exit codes; hook argument refusal returns exit 0.
- `runHook` races execution against `timeoutMs` and converts execution rejections into `{ status: "failed" }` outcomes. `commandHook` in `packages/cli/src/session/command.ts` always returns `EXIT_DONE`.
- `mergeStopHook` throws `HookInstallError` for non-object settings, invalid JSON, or wrongly shaped `hooks`/`hooks.Stop`; `installClaudeCodeHook` refuses symbolic-link targets when writing, copies a backup before replacement, and writes through a same-directory temporary file plus rename.

## Connections

- `packages/cli/src/session/checkpoint.ts` depends on session-event types/validators from `packages/mcp-server/src/session-events.ts`, snapshot/locking functions from `packages/worktree-snapshot/src/index.ts`, and pending-journal functions from `packages/cli/src/session/pending.ts`.
- `packages/cli/src/session/client.ts` depends on redaction helpers and session-event types from `packages/mcp-server/src/`.
- `packages/cli/src/session/command.ts` depends on the sibling checkpoint/client/hook/hook-config/hook-install modules, plus `pending.ts`, `rollback.ts`, `registry-client.ts`, steering modules, snapshot recovery, and server surface/redaction modules.
- `packages/cli/src/session/hook.ts` depends on checkpoint creation/listing, transcript-reference collection, steering client/render/repo/binding-record modules, and consumed-directive state in `packages/cli/src/session/steering-consumed.ts`.

## Review notes

- Check any change to sequence allocation against both the pre-snapshot lookup and the locked lookup, including the `admit` path and existing-sequence return.
- Check pending-journal ordering: write before server call, removal only after accepted recording, and preservation on failure.
- Check output paths in `packages/cli/src/session/command.ts` and diagnostics in `packages/cli/src/session/client.ts` for bearer, URL-credential, query, worktree, and home-directory scrubbing before output.
- Check hook changes for the exit-0 command path, timeout racing, envelope field limits, steering binding selection, consumed-state updates, and the bounded `context`/`room` stdout cases.
- Check settings installation for dry-run behaviour, malformed-file errors, size limit, symlink refusal, backup creation, file mode, and temporary-file cleanup.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/index.ts`

## Files

- `packages/cli/src/session/checkpoint-worker.ts`
- `packages/cli/src/session/checkpoint.ts`
- `packages/cli/src/session/client.ts`
- `packages/cli/src/session/command.ts`
- `packages/cli/src/session/hook-config.ts`
- `packages/cli/src/session/hook-install.ts`
- `packages/cli/src/session/hook.ts`
