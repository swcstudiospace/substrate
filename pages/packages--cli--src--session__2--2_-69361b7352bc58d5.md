<!-- openwiki:v1 {"module":"packages/cli/src/session (2/2)","sourcesHash":"6699289622a0d3f651c0074dddaea5bd16544808f108fcbf17356b5e0618e03a","sourceSha":"b8ec845e012b572cb67725b5b4a9e2e95450cca9","sources":["packages/cli/src/session/omp-fork.ts","packages/cli/src/session/pending.ts","packages/cli/src/session/planning-report.ts","packages/cli/src/session/prune.ts","packages/cli/src/session/registry-client.ts","packages/cli/src/session/retention-status.ts","packages/cli/src/session/rollback.ts","packages/cli/src/session/steering-consumed.ts","packages/cli/src/session/suspend.ts","packages/cli/src/session/testkit.ts","packages/cli/src/session/transcript-port.ts","packages/cli/src/session/trigger-policy.ts"]} -->
# packages/cli/src/session (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part implements CLI-side session rollback, transcript forking, durable offline journaling, and the reporting and policy helpers around them.

## Interface

- `packages/cli/src/session/omp-fork.ts` exports `OMP_SESSION_VERSION`, `OMP_TITLE_SLOT_BYTES`, `OMP_SESSION_MAX_BYTES`, `OMP_FORK_ERROR_CODES`, `OmpForkError`, `parseOmpSession`, `ompTranscriptRef`, `forkOmpSession`, and `ompSessionFileName`; `packages/cli/src/session/transcript-port.ts` calls `forkOmpSession` through `createTranscriptPort`.
- `packages/cli/src/session/pending.ts` exports `PendingJournalError`, `resolvePendingDir`, `parsePendingItem`, `writePending`, `removePending`, `settleInterruptedRestores`, `listPending`, and `replayPending`, with limits `MAX_PENDING_ITEMS`, `MAX_PENDING_BYTES`, and `MAX_PLANE_RETRIES`; it is called by `packages/cli/src/session/rollback.ts`, `packages/cli/src/session/suspend.ts`, and `packages/cli/src/session/retention-status.ts`.
- `packages/cli/src/session/rollback.ts` exports `RECOVER_COMMAND`, `RollbackInputError`, `unsupportedTranscriptPort`, `TranscriptPort`, and `rollback`; `packages/cli/src/session/transcript-port.ts` exports `MAX_LISTED_FILES`, `FORK_FILE_MODE`, `ompResumeCommand`, `matchOmpSessionFiles`, `ompBucketName`, `resolveOmpSessionsDir`, and `createTranscriptPort`, which implements that `TranscriptPort`.
- `packages/cli/src/session/planning-report.ts` exports `scanPlanning`, `sendPlanningReport`, `reportWorktreePlanning`, and `PlanningCall`; `packages/cli/src/session/prune.ts` exports `PlaneCall`, `PruneResult`, and `pruneCheckpoints`; `packages/cli/src/session/registry-client.ts` exports `RegistryMcpError`, `RegistryEntry`, `RegistryConflict`, `RegistrySnapshot`, `OperatorOutcome`, `SessionRegistryClient`, `RegistryConnection`, and `createSessionRegistryClient`.
- `packages/cli/src/session/retention-status.ts` exports `NEAR_FULL_FRACTION`, `NEAR_FULL_AT`, `parseRetentionArgs`, `readFlushOutcome`, `readRetentionStatus`, `retentionStatusView`, `formatAge`, `formatRetentionStatus`, and `defaultReceiptPath`.
- `packages/cli/src/session/steering-consumed.ts` exports `CONSUMED_HARD_MAX`, `CONSUMED_STATE_MAX_BYTES`, `consumedPath`, `readConsumed`, `retainListed`, and `writeConsumed`; `packages/cli/src/session/suspend.ts` exports `SUSPEND_FLUSH_BUDGET_MS`, `WAKE_TRIGGERS`, `TransientStore`, `suspendSession`, `isWakeTrigger`, and `wakeDecision`; `packages/cli/src/session/trigger-policy.ts` exports `TURN_MIN_INTERVAL_MS`, `PLAN_STEP_MIN_INTERVAL_MS`, `CHECKPOINT_HOOK_TRIGGERS`, `HOOK_TRIGGERS`, `directiveKey`, and `shouldCheckpoint`.
- `packages/cli/src/session/testkit.ts` exports `seededRandomBytes`, `failure`, `FakeServer`, `FakeTranscript`, `FetchLog`, and `fetchFor` for tests.

## Contracts

- `parseOmpSession` in `packages/cli/src/session/omp-fork.ts` rejects non-string or oversized input, empty files, malformed JSON objects, reserved entry types, missing ids, duplicate ids, and headers whose `version` is not `3`; a present title slot must be exactly `OMP_TITLE_SLOT_BYTES` bytes including newline. `pathTo` rejects a missing parent and a parent that does not precede its child. `forkOmpSession` validates ids and locators, rejects reuse of the original session id and a target `model_usage` entry with `activeLeafId`, compares `expectedPrefixSha256` when given, and converts `OmpForkError` to `{ ok: false, code, detail, line? }`; `ompTranscriptRef` instead throws.
- `parsePendingItem` in `packages/cli/src/session/pending.ts` enforces exact key sets, `version: 1`, id patterns, bounded counts, and checkpoint/rollback field rules; `writePending` re-parses the item, enforces `MAX_PENDING_BYTES` and `MAX_PENDING_ITEMS` for new files, and writes by temp file, fsync, and rename. `listPending` reports non-matching, non-regular, oversized, or invalid files in `corrupt` and returns valid items checkpoints-first. `replayPending` removes an item only after a successful client result, stops attempting further items after an unreachable failure, never delivers a rollback with `restoring: true`, replans a `stale-plan` commit once, and bounds `plane_retries` by `MAX_PLANE_RETRIES`.
- `rollback` in `packages/cli/src/session/rollback.ts` throws `RollbackInputError` for an invalid session id or target form, resolves targets only from local checkpoints of the session, returns `refused` for anchor mismatch or drift unless `force` is set, returns `dry-run` before taking the pre-restore checkpoint, journals the rollback as `restoring` before calling `restore`, converts a transcript-port failure to outcome `unsupported`, replans a `stale-plan` commit once, and otherwise queues the commit and returns `commit-pending`.
- `scanPlanning` in `packages/cli/src/session/planning-report.ts` includes only `.md` files matching its path pattern with length at most 300, caps documents at 512 and touched pairs at 256, and sets `truncated` from the pre-cap path count; `reportWorktreePlanning` catches failures into `{ sent: false, error }`. `pruneCheckpoints` in `packages/cli/src/session/prune.ts` throws when a `dataplane_get` call returns null, keeps `held` records, and records a delete as failed when either git deletion or the follow-up report fails.
- `createSessionRegistryClient` in `packages/cli/src/session/registry-client.ts` throws `RegistryMcpError` with kind `unreachable`, `refused`, or `invalid` for fetch failure, error envelopes or `isError` results, and non-JSON content; response parsing defaults missing fields to empty strings, nulls, or empty arrays.
- `readConsumed` in `packages/cli/src/session/steering-consumed.ts` returns an empty list for unreadable, oversized, or malformed state and keeps at most the newest `CONSUMED_HARD_MAX` ids; `writeConsumed` writes a uniquely named temp file with `wx` and renames it. `suspendSession` in `packages/cli/src/session/suspend.ts` clears the `TransientStore` only when every `writePending` succeeds, and `wakeDecision` returns wake only for the exact string `attn`. `shouldCheckpoint` in `packages/cli/src/session/trigger-policy.ts` always takes `manual` and `pre-restore`, takes `baseline` only with no prior checkpoint, skips an already-seen steering directive, applies the turn and plan-step intervals, and skips when `currentTreeId` equals the last checkpoint tree.

## Connections

These files depend on `node:crypto`, `node:fs`, `node:path`, and `node:os`, on `parseTranscriptRef`, `SessionEventError`, checkpoint payload parsing, and rollback constants from `packages/mcp-server/src/session-events.ts`, on `redact` from `packages/mcp-server/src/redact.ts`, on `Runner`, `spawnRunner`, snapshot, restore, and recovery functions from `packages/worktree-snapshot/src/index.ts`, and on sibling modules `packages/cli/src/session/client.ts`, `packages/cli/src/session/checkpoint.ts`, and `packages/cli/src/steer/repo.ts`.

## Review notes

- Check that any new pending-journal field is added consistently to `parsePendingItem`, `parseCommit`, the exact key lists, and replay in `packages/cli/src/session/pending.ts`, and that corrupt files remain reported rather than deleted.
- Check that changes to `packages/cli/src/session/rollback.ts` preserve the ordering of recovery, target resolution, plan, dry-run exit, pre-restore checkpoint, journal-before-restore, restore, transcript, and commit, including the single replan on `stale-plan`.
- Check that `packages/cli/src/session/omp-fork.ts` still copies path entries from `raw`, excludes header and title slot from `prefixDigest`, and keeps error details free of parsed session content; the canonicalisation key expression is redacted in the given source, so its ordering cannot be assessed from what is shown.
- Check that external replies in `packages/cli/src/session/registry-client.ts`, `packages/cli/src/session/planning-report.ts`, and `packages/cli/src/session/prune.ts` are still validated or defaulted at the shown boundaries before use, and that `packages/cli/src/session/testkit.ts` fakes still match the `RollbackServerClient` shapes used by production callers.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/index.ts`

## Files

- `packages/cli/src/session/omp-fork.ts`
- `packages/cli/src/session/pending.ts`
- `packages/cli/src/session/planning-report.ts`
- `packages/cli/src/session/prune.ts`
- `packages/cli/src/session/registry-client.ts`
- `packages/cli/src/session/retention-status.ts`
- `packages/cli/src/session/rollback.ts`
- `packages/cli/src/session/steering-consumed.ts`
- `packages/cli/src/session/suspend.ts`
- `packages/cli/src/session/testkit.ts`
- `packages/cli/src/session/transcript-port.ts`
- `packages/cli/src/session/trigger-policy.ts`
