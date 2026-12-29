<!-- openwiki:v1 {"module":"packages/cli/src/session (3/3)","sourcesHash":"022dadbc12dbeb38a780411c6ef9e3407dbdf2b6d24d4e76410e51a05861b81e","sourceSha":"971a65ee15b8fdfa765dd0306f0c222e444e309a","sources":["packages/cli/src/session/suspend.ts","packages/cli/src/session/testkit.ts","packages/cli/src/session/transcript-port.ts","packages/cli/src/session/trigger-policy.ts"]} -->
# packages/cli/src/session (3/3)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides suspend/wake handling, automatic-checkpoint policy, transcript rewinding, and test doubles for CLI sessions.

## Interface

- In `packages/cli/src/session/suspend.ts`: `SUSPEND_FLUSH_BUDGET_MS` (`1_000`), `WAKE_TRIGGERS` (`["attn"]`), `WakeTrigger`, `TransientStore` (`set`/`get`/`has`/`size`/`keys`/`clear`), `SuspendEvent`, `SuspendFailure`, `SuspendResult`, `SuspendInput`, `suspendSession`, `WakeDecision`, `isWakeTrigger`, and `wakeDecision`. Within the shown source, `suspendSession` calls `writePending` and `eventFor`; `wakeDecision` calls `isWakeTrigger`.
- In `packages/cli/src/session/trigger-policy.ts`: `TURN_MIN_INTERVAL_MS` (`60_000`), `PLAN_STEP_MIN_INTERVAL_MS` (`10_000`), `CHECKPOINT_HOOK_TRIGGERS`, `CheckpointHookTrigger`, `HOOK_TRIGGERS`, `HookTrigger`, `PolicyCheckpoint`, `PolicyInput`, `PolicyDecision`, `directiveKey`, and `shouldCheckpoint`. No caller is shown in the given source.
- In `packages/cli/src/session/transcript-port.ts`: `MAX_LISTED_FILES` (`20_000`), `TranscriptPortFs`, `TranscriptPortOptions`, `FORK_FILE_MODE` (`0o600`), `ompResumeCommand`, `matchOmpSessionFiles`, `ompBucketName`, `OmpBucketLookup`, `resolveOmpSessionsDir`, and `createTranscriptPort`. `createTranscriptPort` returns a `TranscriptPort` whose `rewind` calls `rewindOmp` for the `omp` surface.
- In `packages/cli/src/session/testkit.ts`: `seededRandomBytes`, `failure`, `FakeServer` implementing `RollbackServerClient`, `FakeTranscript` implementing `TranscriptPort`, `FetchLog`, and `fetchFor`, which dispatches to `FakeServer` methods.

## Contracts

- `suspendSession` in `packages/cli/src/session/suspend.ts` tries `writePending` for each item in order; on error it records `SuspendFailure` (`PendingJournalError.code`, otherwise `"io"`) and continues. `journaled` and `events` include only successes, in iteration order. `ok` is `failures.length === 0`; `transient.clear()` runs only when `ok`, otherwise `purgedTransientEntries` is `0`.
- `isWakeTrigger` is an exact, case-sensitive membership test against `WAKE_TRIGGERS`. `wakeDecision` returns `{wake: true}` only for `attn`; empty and other triggers return `wake: false` with different reason strings.
- `shouldCheckpoint` in `packages/cli/src/session/trigger-policy.ts` always takes `manual` and `pre-restore`; takes `baseline` only when `last` is absent; skips `steering` when `directiveKey` is already in `seenDirectiveKeys`; applies intervals only to `turn` and `plan-step`, using `lastOfTrigger` or a same/unknown-trigger `last`, ignoring non-finite or negative overrides, and not suppressing when elapsed time is negative; skips when `currentTreeId` equals `last.treeId`; otherwise takes. `directiveKey` returns a short key directly and a `sha256`-based truncated form when over 64 characters.
- `createTranscriptPort` in `packages/cli/src/session/transcript-port.ts` returns `unsupported` on surface mismatch or missing `transcriptRef`, `marker-only` for non-`omp` surfaces, and delegates `omp` to `rewindOmp`. That path returns `unsupported` for missing ref fields, missing sessions directory, list/read/write failures, zero or multiple matches, and buckets over `MAX_LISTED_FILES`; returns `stale` for `prefix-mismatch`, `entry-not-found`, and `chain-broken` fork results; otherwise writes with `{flag: "wx", mode: FORK_FILE_MODE}` and returns `moved-leaf`. Details are capped at 600 characters.
- `FakeServer` in `packages/cli/src/session/testkit.ts` returns `network` failures when `down` (or `downForCommits` for commits), `unauthorized` when flagged, deduplicates held checkpoints/commits without incrementing `deliveries`, decrements `staleCommits` while incrementing `salt`, and rejects digest mismatches as `stale-plan`. `fetchFor` throws `TypeError` for `network`, returns HTTP 401 for `unauthorized`, and throws on unexpected tool names. `FakeTranscript.rewind` logs the request, throws when `throws` is set, otherwise returns its fixed `outcome`.

## Connections

- `packages/cli/src/session/suspend.ts` imports `PendingJournalError`, `CheckpointRecord`, `PendingCommit`, `PendingItem`, `PendingKind`, and `writePending` from `packages/cli/src/session/pending.ts` (shown by relative import `./pending.ts`).
- `packages/cli/src/session/transcript-port.ts` imports `join` from `node:path`, `TranscriptPort` types from `./rollback.ts`, and `forkOmpSession`/`OMP_SESSION_MAX_BYTES` from `./omp-fork.ts`.
- `packages/cli/src/session/trigger-policy.ts` imports `createHash` from `node:crypto` and `CheckpointTrigger` from `packages/mcp-server/src/session-events.ts`.
- `packages/cli/src/session/testkit.ts` imports `createHash` from `node:crypto`, types from `packages/mcp-server/src/session-events.ts`, `seeded` from `packages/worktree-snapshot/src/testkit.ts`, `isRecord` from `packages/cli/src/guards.ts`, and types from `./client.ts` and `./rollback.ts`.

## Review notes

- Check that `suspendSession` still purges the transient store only on complete journal success and that failures remain per-item and visible.
- Check wake changes against exact `attn` matching, including case sensitivity and the empty-trigger branch.
- Check `shouldCheckpoint` changes for the `lastOfTrigger` fallback, negative-elapsed handling, override validation, and the unchanged-tree skip applying after rate limiting.
- Check `rewindOmp` ordering: match-count and listing-cap checks before reading, fork-result mapping to `stale` versus `unsupported`, and exclusive `wx` writes.
- Check `FakeServer` digest inputs (later checkpoints excluding `pre-restore`), `salt`/`staleCommits` interaction, and `fetchFor` request-shape guards, since tests rely on them as the server contract.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/index.ts`

## Files

- `packages/cli/src/session/suspend.ts`
- `packages/cli/src/session/testkit.ts`
- `packages/cli/src/session/transcript-port.ts`
- `packages/cli/src/session/trigger-policy.ts`
