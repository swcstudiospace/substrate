<!-- openwiki:v1 {"module":"packages/cli/src/session (1/3)","sourcesHash":"d86f70757365b62500e69985a0c2c5ca1bdf80dd709e6dfba4b77807b78e61dc","sourceSha":"971a65ee15b8fdfa765dd0306f0c222e444e309a","sources":["packages/cli/src/session/checkpoint-worker.ts","packages/cli/src/session/checkpoint.ts","packages/cli/src/session/client.ts","packages/cli/src/session/command.ts","packages/cli/src/session/hook-config.ts","packages/cli/src/session/hook-install.ts"]} -->
# packages/cli/src/session (1/3)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements local session checkpoints, their server recording, and the `substrate session` command surface around them.

## Interface

- `packages/cli/src/session/checkpoint.ts` exports `createCheckpoint`, `listLocalCheckpoints`, `checkpointsOfSession`, `CheckpointError`, and the `LocalCheckpoint`, `InvalidCheckpoint`, `LocalCheckpoints`, `CheckpointResult`, `CheckpointSkipped`, and `CreateCheckpointParams` types. `packages/cli/src/session/command.ts` calls the first three; `packages/cli/src/session/checkpoint-worker.ts` calls `createCheckpoint`.
- `packages/cli/src/session/client.ts` exports `createRollbackServerClient`, `offlineClient`, `offlineFailure`, `isUnreachable`, `parsePlan`, `CKPT_ID_PATTERN`, `ROLLBACK_ID_PATTERN`, and the `RollbackServerClient` interface with `recordCheckpoint`, `planRollback`, and `commitRollback`. `packages/cli/src/session/command.ts` constructs real clients, and both it and `checkpoint-worker.ts` use `offlineClient`.
- `packages/cli/src/session/command.ts` exports `runSession`, `parseSessionArgs`, `SESSION_USAGE`, `SessionDeps`, and the `EXIT_DONE`, `EXIT_FAILED`, `EXIT_USAGE`, `EXIT_REFUSED`, and `EXIT_LEDGER_PENDING` constants. Its subcommands are `checkpoint`, `checkpoints`, `rollback`, `recover`, `sync`, `prune`, `hook`, `hook-config`, `hook-install`, `operator`, and `conflicts`.
- `packages/cli/src/session/hook-config.ts` exports `renderHookConfig`, `claudeCodeHookGroups`, `HOOK_CONFIG_TARGETS`, and hook-command constants; `packages/cli/src/session/hook-install.ts` exports `mergeClaudeCodeHooks`, `readSettingsFile`, `installClaudeCodeHook`, `HookInstallError`, and byte/suffix constants. `command.ts` calls `renderHookConfig` and `installClaudeCodeHook`; `hook-install.ts` calls `claudeCodeHookGroups`.
- `packages/cli/src/session/checkpoint-worker.ts` exports nothing. Given `<​worktree> <​count>` it loops `createCheckpoint` for session `race` with an offline client and writes one JSON line per checkpoint to stdout.

## Contracts

- `createCheckpoint` rejects a session id outside 1–512 characters, an unknown trigger, or an unparsable `transcriptRef` with `CheckpointError` `invalid-input`. An explicitly requested seq that is not a positive safe integer is `invalid-input`; a seq at or below the highest existing seq with no matching checkpoint is `seq-conflict`; a matching seq returns the existing checkpoint with `created: false` and re-offers it to the server.
- The snapshot is taken before the checkpoint lock is acquired. Under the lock, `createCheckpoint` re-lists checkpoints, evaluates `admit` (a decline returns `{status: "skipped", reason}` and pins nothing), re-decides the seq, validates the record via `buildCheckpointEvent`, and pins. The lock is released in a `finally` block.
- `offerToServer` writes the pending record before calling `recordCheckpoint`, removes it when the server accepts, rewrites it with the error when the server refuses, and returns `recorded`, `pending`, or `unrecorded` status instead of propagating the server failure. A branch name longer than 200 characters is omitted from the record.
- `listLocalCheckpoints` validates pinned metadata (id pattern and match, positive integer seq, known trigger, session id length, optional transcript/prev/plan fields) and returns failures as `invalid` entries rather than checkpoints. Output is sorted by session, then seq.
- The client in `client.ts` maps fetch failures to `network`/`timeout`, 401/403 to `unauthorized`, 429 to `rate-limited`, 5xx to `server-error`, and malformed envelopes or results to `bad-response`, each as `{ok: false, error: {code, message, retryable}}`. Diagnostics pass through token, URL, and redactor scrubbing and are capped at 300 characters; the bearer is sent only in the `authorization` header.
- `parseSessionArgs` rejects unknown or repeated flags, value flags without a value, and wrong positional counts before any work. `runSession` maps usage failures to exit 2, refusals to 3, and rollback commit-pending to 4; a refused or failing `hook` invocation still returns exit 0. All command output passes through the `Output` scrubber, which replaces the worktree path and home directory and redacts registered tokens.
- `mergeClaudeCodeHooks` throws `HookInstallError` `malformed` for non-object settings or wrongly shaped `hooks`; `readSettingsFile` refuses non-regular files and files over `HOOK_INSTALL_MAX_BYTES`. `installClaudeCodeHook` writes only when asked, copies the previous file to the backup path first, refuses symbolic links, writes through a `wx` temporary file renamed into place, and preserves the existing file mode (or `0o600` for a new file).

## Connections

- `checkpoint.ts` depends on `session-events.ts` in `packages/mcp-server` for triggers, ids, and transcript parsing, and on `packages/worktree-snapshot` for `snapshot`, `pinSnapshot`, `listPinned`, `readPinnedSnapshot`, and `acquireWorktreeLockWithin`. It journals through `pending.ts` in the same directory.
- `client.ts` depends on `redact.ts` and `session-events.ts` from `packages/mcp-server`. `command.ts` additionally imports `rollback.ts`, `pending.ts`, `hook.ts`, `hook-config.ts`, `hook-install.ts`, `omp-fork.ts`, `prune.ts`, `planning-report.ts`, and `registry-client.ts` in this directory, plus the steer client, the projector dataplane client, and `SURFACES` from `packages/mcp-server`.
- `hook-config.ts` imports only `HOOK_TIMEOUT_MS` from `hook.ts`; `hook-install.ts` imports only `claudeCodeHookGroups` from `hook-config.ts`.

## Review notes

- Check that seq allocation, `admit`, and pinning stay inside the checkpoint lock, and that the early `decideSeq` fast path cannot pin or contact the server for a refused seq. Verify the lock is released exactly once on the path where a concurrent process creates the requested seq.
- Check that the pending journal write still precedes the server call, that a successful call removes the record, and that `pending` versus `unrecorded` status is reported accurately when the journal write itself fails.
- Check that any new flag is added to `ALLOWED`, `VALUE_FLAGS`, `SESSION_USAGE`, and the subcommand handler together, and that `parseSessionArgs` still rejects it in the wrong position.
- Check that new client response fields are validated in `parsePlan`, `parseRecordOk`, or `parseCommitOk` with bounds, and that new error paths pass through `scrub` without leaking the bearer.
- Check that `mergeClaudeCodeHooks` still preserves unrelated settings keys and only widens the `TodoWrite` matcher it previously wrote, and that the dry-run path of `installClaudeCodeHook` performs no writes.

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
