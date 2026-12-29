<!-- openwiki:v1 {"module":"packages/cli/src/session (1/2)","sourcesHash":"82fa468a098d328ca3106233c3009a3550134859540323b364ed6425f4a209b7","sourceSha":"b8ec845e012b572cb67725b5b4a9e2e95450cca9","sources":["packages/cli/src/session/checkpoint-worker.ts","packages/cli/src/session/checkpoint.ts","packages/cli/src/session/client.ts","packages/cli/src/session/command.ts","packages/cli/src/session/hook-config.ts","packages/cli/src/session/hook-install.ts","packages/cli/src/session/hook.ts"]} -->
# packages/cli/src/session (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements CLI-side session checkpoints, their server recording, the `substrate session` command surface, and host-hook integration for automatic checkpointing and context delivery.

## Interface

- `packages/cli/src/session/checkpoint-worker.ts` exports nothing; as a script it reads `<​worktree> <​count>` from `process.argv`, repeatedly calls `createCheckpoint` for session `race` with `offlineClient()`, and writes one JSON line per checkpoint with `seq`, `ckpt_id`, and `ref`.
- `packages/cli/src/session/checkpoint.ts` exports `createCheckpoint`, `listLocalCheckpoints`, `checkpointsOfSession`, `CheckpointError`, and types including `LocalCheckpoint`, `InvalidCheckpoint`, `LocalCheckpoints`, `CheckpointResult`, `CheckpointSkipped`, `CreateCheckpointParams`, and `PlanRef`; `createCheckpoint` is overloaded so a supplied `admit` can return `CheckpointSkipped`. It is called by `packages/cli/src/session/command.ts` and `packages/cli/src/session/hook.ts`.
- `packages/cli/src/session/client.ts` exports `createRollbackServerClient`, `offlineClient`, `offlineFailure`, `isUnreachable`, `parsePlan`, `CKPT_ID_PATTERN`, `ROLLBACK_ID_PATTERN`, `ANCHOR_STATUSES`, and the `RollbackServerClient` interface with `recordCheckpoint`, `planRollback`, and `commitRollback`. It is used by `packages/cli/src/session/checkpoint.ts`, `packages/cli/src/session/command.ts`, and `packages/cli/src/session/hook.ts`.
- `packages/cli/src/session/command.ts` exports `runSession`, `parseSessionArgs`, `SESSION_USAGE`, `SessionDeps`, exit constants `EXIT_DONE` through `EXIT_LEDGER_PENDING`, `ROLLBACK_MIN_TIMEOUT_MS`, and `MAX_SERVER_STATUS_QUERIES`; `runSession` dispatches to internal handlers for `checkpoint`, `checkpoints`, `rollback`, `recover`, `sync`, `prune`, `hook`, `hook-config`, `hook-install`, `operator`, and `conflicts`.
- `packages/cli/src/session/hook-config.ts` exports `renderHookConfig`, `HOOK_CONFIG_TARGETS`, hook command constants, and `CLAUDE_CODE_TIMEOUT_SECONDS`; `packages/cli/src/session/command.ts` calls it for `hook-config` and `hook-install`.
- `packages/cli/src/session/hook-install.ts` exports `installClaudeCodeHook`, `mergeStopHook`, `readSettingsFile`, `claudeCodeStopGroup`, `HookInstallError`, `HOOK_INSTALL_MAX_BYTES`, and `HOOK_INSTALL_BACKUP_SUFFIX`; `packages/cli/src/session/command.ts` calls `installClaudeCodeHook`.
- `packages/cli/src/session/hook.ts` exports `runHook`, `describeOutcome`, `parseEnvelope`, `readProcessStdin`, `unconsumedHints`, `roomInstruction`, `HOOK_TIMEOUT_MS`, `MAX_ENVELOPE_BYTES`, and hook types; `packages/cli/src/session/command.ts` calls `runHook` and `describeOutcome`.

## Contracts

- `packages/cli/src/session/checkpoint.ts` rejects a `sessionId` outside 1–512 characters, an unknown `trigger`, an unparsable `transcriptRef`, and a non-positive or unsafe `seq` with `CheckpointError` code `invalid-input`; a requested `seq` at or below the highest existing seq that does not itself exist raises code `seq-conflict`. An existing session/`seq` is returned with `created: false` and re-offered to the server. `readLocal` places refs with mismatched `ckpt_id`, invalid `seq`, unknown `trigger`, invalid `session_id`, or invalid optional fields into `invalid` rather than `checkpoints`, which are sorted by session then `seq`.
- In `createCheckpoint`, the snapshot is taken before acquiring the checkpoint lock from `acquireWorktreeLockWithin`; listing, `admit` evaluation, `seq` decision, `buildCheckpointEvent` validation, and `pinSnapshot` occur inside the lock, and the lock is released in `finally` (with an earlier release on the under-lock `found` path). A branch longer than 200 characters is omitted from the record. `offerToServer` writes the pending record before `client.recordCheckpoint`, removes it on success, updates it with attempts and a truncated error on failure, and returns `recorded`, `pending`, or `unrecorded` instead of throwing for server or journal failures.
- `packages/cli/src/session/client.ts` maps fetch exceptions to `timeout` or `network`, 401/403 to non-retryable `unauthorized`, 429 to `rate-limited`, 5xx to `server-error`, malformed envelopes or payloads to `bad-response`, and passes through validated server `{ok:false}` codes; diagnostics pass through URL stripping, `redactKnown` with token secrets, `redact`, and a 300-character cap. `parsePlan` and the other parsers reject wrong types, oversized arrays, and unknown anchor statuses via `ContractError`.
- `packages/cli/src/session/command.ts` rejects unknown subcommands, unknown or duplicate flags, missing flag values, and wrong positional counts in `parseSessionArgs`, and rejects surfaces outside `SURFACES`. Its `Output` replaces worktree and home paths and applies `redactKnown`/`redact` before writing. `refuse` returns exit 2 with usage except for `hook`, which returns 0.
- `packages/cli/src/session/hook.ts` caps stdin at `MAX_ENVELOPE_BYTES`, rejects non-object envelopes, `session_binding`/`sessionBinding` fields, mistyped fields, and non-positive `turn_no`; `runHook` races execution against `timeoutMs` and converts errors to a `failed` outcome. `packages/cli/src/session/hook-install.ts` rejects non-object settings, non-object `hooks`, non-array `hooks.Stop`, files over `HOOK_INSTALL_MAX_BYTES`, and non-regular files with typed `HookInstallError` codes, and refuses to write through a symbolic link.

## Connections

- `packages/cli/src/session/checkpoint.ts` depends on `session-events` and `worktree-snapshot` packages for triggers, ids, transcript refs, snapshot/pin/list, and locking, plus `packages/cli/src/session/pending.ts` for the journal and `packages/cli/src/session/client.ts` for patterns and the server client type.
- `packages/cli/src/session/client.ts` depends on `redact` and `session-events` from the MCP server package. `packages/cli/src/session/command.ts` additionally depends on `packages/cli/src/session/rollback.ts`, `packages/cli/src/session/pending.ts`, `packages/cli/src/session/omp-fork.ts`, `packages/cli/src/session/prune.ts`, `packages/cli/src/session/planning-report.ts`, `packages/cli/src/session/registry-client.ts`, steer modules, and the projector dataplane client.
- `packages/cli/src/session/hook.ts` depends on `packages/cli/src/session/trigger-policy.ts`, `packages/cli/src/session/steering-consumed.ts`, steer binding/render/repo modules, and the collectors transcript-ref module. `packages/cli/src/session/hook-install.ts` depends only on `packages/cli/src/session/hook-config.ts` constants and Node filesystem APIs.

## Review notes

- Check changes to lock scope in `packages/cli/src/session/checkpoint.ts`: snapshot timing, `admit` evaluation, `seq` allocation, and pinning relative to `acquireWorktreeLockWithin`/`release`, and that `offerExisting` reconstructs `taken_at_ms` only from a positive safe integer.
- Check pending-journal ordering: write-ahead, removal on success, and `unrecorded` reporting when both server and journal fail.
- Check every new output path in `packages/cli/src/session/command.ts` and `packages/cli/src/session/client.ts` passes through scrubbing, and that `hook` stdout remains limited to the `context` digest and `room` notice cases handled in `commandHook`.
- Check `packages/cli/src/session/hook.ts` private-hint paths still require the explicit live handle and binding record before listing directives, and that consumed-state writes, `retainListed` pruning on complete listings only, and the `Stop` room-notice memory guard are preserved.
- Check `packages/cli/src/session/hook-config.ts` rendered text stays deterministic and references only `substrate session hook <​trigger>` commands, and `packages/cli/src/session/hook-install.ts` still backs up, writes via a same-directory temporary file with `wx`, renames, and preserves existing file mode or uses `0o600` for new files.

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
