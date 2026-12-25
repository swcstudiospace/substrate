<!-- openwiki:v1 {"module":"packages/cli/src/session (2/2)","sourcesHash":"f403e7a01bd56597864833ebb85ee8884a3b3d94af89b7e4f652e16fb00dccc6","sourceSha":"cc0434d147a8ff7badc3478a45aa8331e0d129ca","sources":["packages/cli/src/session/omp-fork.ts","packages/cli/src/session/pending.ts","packages/cli/src/session/registry-client.ts","packages/cli/src/session/retention-status.ts","packages/cli/src/session/rollback.ts","packages/cli/src/session/steering-consumed.ts","packages/cli/src/session/suspend.ts","packages/cli/src/session/testkit.ts","packages/cli/src/session/transcript-port.ts","packages/cli/src/session/trigger-policy.ts"]} -->
# packages/cli/src/session (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/cli/src/session` implements omp transcript forking, worktree rollback, durable queuing of undelivered ledger calls, session registry queries, retention and suspend views, and automatic-checkpoint policy.

## Interface

- `packages/cli/src/session/omp-fork.ts`: exports `OMP_SESSION_VERSION`, `OMP_TITLE_SLOT_BYTES`, `OMP_SESSION_MAX_BYTES`, `OMP_FORK_ERROR_CODES`, `OmpForkError`, `parseOmpSession`, `ompTranscriptRef`, `forkOmpSession`, `ompSessionFileName`, plus session, entry, input, result, and lineage types. `ompTranscriptRef` returns a `TranscriptRef`; `forkOmpSession` returns a discriminated result with `ok:true` text, entry count, file name, and lineage, or `ok:false` with code, detail, and optional line.
- `packages/cli/src/session/pending.ts`: exports `PENDING_DIR_NAME`, `MAX_PENDING_ITEMS`, `MAX_PENDING_BYTES`, `MAX_PLANE_RETRIES`, `PendingJournalError`, `resolvePendingDir`, `parsePendingItem`, `writePending`, `removePending`, `settleInterruptedRestores`, `listPending`, and `replayPending`, with checkpoint, rollback, listing, and replay outcome types.
- `packages/cli/src/session/rollback.ts`: exports `RECOVER_COMMAND`, `RollbackInputError`, `unsupportedTranscriptPort`, result and parameter types, the `TranscriptPort` interface, and `rollback(params)`.
- `packages/cli/src/session/transcript-port.ts`: exports `MAX_LISTED_FILES`, `FORK_FILE_MODE`, `ompResumeCommand`, `matchOmpSessionFiles`, `ompBucketName`, `resolveOmpSessionsDir`, and `createTranscriptPort`, which returns a `TranscriptPort` for `rollback`.
- `packages/cli/src/session/registry-client.ts`: exports `RegistryMcpError`, registry and operator outcome types, `SessionRegistryClient`, `RegistryConnection`, and `createSessionRegistryClient` with `take`, `release`, and `snapshot`.
- `packages/cli/src/session/retention-status.ts`: exports `NEAR_FULL_FRACTION`, `NEAR_FULL_AT`, status types, `parseRetentionArgs`, `readFlushOutcome`, `readRetentionStatus`, `retentionStatusView`, `formatAge`, `formatRetentionStatus`, and `defaultReceiptPath`.
- `packages/cli/src/session/suspend.ts`: exports `SUSPEND_FLUSH_BUDGET_MS`, `WAKE_TRIGGERS`, `TransientStore`, suspend types, `suspendSession`, `isWakeTrigger`, and `wakeDecision`.
- `packages/cli/src/session/steering-consumed.ts`: exports `CONSUMED_HARD_MAX`, `CONSUMED_STATE_MAX_BYTES`, `consumedPath`, `readConsumed`, `retainListed`, and `writeConsumed`.
- `packages/cli/src/session/trigger-policy.ts`: exports interval constants, hook-trigger lists, policy types, `directiveKey`, and `shouldCheckpoint`.
- `packages/cli/src/session/testkit.ts`: exports `seededRandomBytes`, `failure`, `FakeServer`, `FakeTranscript`, `FetchLog`, and `fetchFor` for tests.

## Contracts

- `parseOmpSession` in `packages/cli/src/session/omp-fork.ts` rejects non-string input, non-positive or unsafe `maxBytes`, text over the byte cap, empty text, a title slot not exactly 256 bytes including newline, a missing or non-`session` header, any version other than `3`, malformed JSON objects, reserved entry types, missing ids, invalid `parentId`, and duplicate ids. `pathTo` requires parents to exist and precede children. `prefixDigest` hashes canonical JSON of path entries only. `resolveLeafEntryId` uses the last entry, follows a string or null `activeLeafId` on a `model_usage` entry, and falls back to the newest self-selecting entry. `forkOmpSession` validates ids, locator, digest format, and clock, rejects reuse of the original session id and a `model_usage` marker target, returns `prefix-mismatch` when `expectedPrefixSha256` differs, copies path entries from their stored `raw` lines, and always writes a rebuilt 256-byte title slot.
- `parsePendingItem` in `packages/cli/src/session/pending.ts` requires version `1`, exact known keys, bounded strings and counts, ISO times, checkpoint or rollback id patterns, and matching `record.ckpt_id`; rollback items reject `restoring` combined with `plane_retries`. `writePending` re-parses its input, enforces `MAX_PENDING_BYTES`, refuses a new item at `MAX_PENDING_ITEMS`, and writes through a temporary file with `fsync` and rename. `listPending` skips non-matching, oversized, non-regular, invalid, or name-mismatched files as `corrupt` without deleting them, reads at most `MAX_PENDING_ITEMS`, and sorts checkpoints before rollbacks. `replayPending` does not deliver `restoring` rollbacks, removes an item only after acknowledgement except for bounded `plane_pending` retention, re-plans a null digest, retries `stale-plan` once, records attempts after failures, and stops after the first unreachable failure.
- `rollback` in `packages/cli/src/session/rollback.ts` validates the session id, resolves targets only from local checkpoints, rejects another session's checkpoint, compares server plan session, target, tree, and manifest against local data, blocks on anchor mismatch or drift unless `force`, returns `dry-run` before writes, creates a pre-restore checkpoint before restoring, journals the rollback as `restoring` before calling `restore`, drops that journal entry when a restore did not take effect but keeps it when modified and not rolled back, converts transcript exceptions or unknown outcomes to `unsupported`, retries `stale-plan` once, and queues undelivered commits as `commit-pending`.
- `createTranscriptPort` in `packages/cli/src/session/transcript-port.ts` returns `unsupported` for surface mismatch, missing reference, non-omp reference, missing entry id or digest, unknown bucket, ambiguous or missing file match, and directories over `MAX_LISTED_FILES`; it returns `stale` for `prefix-mismatch`, `entry-not-found`, and `chain-broken`, writes forks with flag `wx` and mode `0o600`, and returns `marker-only` for non-omp surfaces with a reference.
- `createSessionRegistryClient` in `packages/cli/src/session/registry-client.ts` maps fetch failures to `unreachable`, non-JSON-RPC envelopes and `isError` results to `refused`, and non-JSON payloads to `invalid`; snapshot parsing coerces missing fields to empty strings, nulls, empty arrays, or `false`.
- `readRetentionStatus` in `packages/cli/src/session/retention-status.ts` counts non-`.tmp` directory entries as depth, treats a missing directory as empty, derives near-full and full from `NEAR_FULL_AT` and `MAX_PENDING_ITEMS`, and `readFlushOutcome` returns `unknown` for missing, unreadable, malformed, wrong-version, or unknown-outcome receipts.
- `suspendSession` in `packages/cli/src/session/suspend.ts` journals items in order, collects per-item failures, and clears the `TransientStore` only when `failures` is empty. `wakeDecision` wakes only for the exact string `attn`.
- `readConsumed` in `packages/cli/src/session/steering-consumed.ts` returns an empty list for unreadable, oversized, malformed, or wrongly shaped state and keeps at most the newest `CONSUMED_HARD_MAX` ids; `writeConsumed` writes the same bound through a per-writer temporary file.
- `shouldCheckpoint` in `packages/cli/src/session/trigger-policy.ts` always takes `manual` and `pre-restore`, takes `baseline` only with no prior checkpoint, rate-limits `turn` and `plan-step`, suppresses unchanged trees, and suppresses a steering trigger already present in `seenDirectiveKeys`.

## Connections

- `packages/cli/src/session/omp-fork.ts` depends on `node:crypto` and on `parseTranscriptRef`, `SessionEventError`, and `TranscriptRef` from `packages/mcp-server/src/session-events.ts`.
- `packages/cli/src/session/pending.ts` depends on `node:fs`, `node:path`, `redact` from `packages/mcp-server/src/redact.ts`, checkpoint and rollback constants and parsers from `packages/mcp-server/src/session-events.ts`, `Runner` and `spawnRunner` from `packages/worktree-snapshot/src/index.ts`, and client types and patterns from `packages/cli/src/session/client.ts`.
- `packages/cli/src/session/rollback.ts` depends on session-event types and id generation from `packages/mcp-server/src/session-events.ts`, snapshot, restore, recovery, and error types from `packages/worktree-snapshot/src/index.ts`, and local modules `packages/cli/src/session/client.ts`, `packages/cli/src/session/checkpoint.ts`, and `packages/cli/src/session/pending.ts`.
- `packages/cli/src/session/transcript-port.ts` depends on `node:path`, the `TranscriptPort` types in `packages/cli/src/session/rollback.ts`, and `forkOmpSession` and `OMP_SESSION_MAX_BYTES` in `packages/cli/src/session/omp-fork.ts`.
- `packages/cli/src/session/retention-status.ts` and `packages/cli/src/session/suspend.ts` depend on `packages/cli/src/session/pending.ts`; `packages/cli/src/session/steering-consumed.ts` uses `node:crypto`, `node:fs`, and `node:path`; `packages/cli/src/session/trigger-policy.ts` uses `node:crypto` and `CheckpointTrigger` from `packages/mcp-server/src/session-events.ts`.
- `packages/cli/src/session/testkit.ts` depends on `packages/worktree-snapshot/src/testkit.ts`, `packages/cli/src/guards.ts`, `packages/cli/src/session/client.ts`, and `packages/cli/src/session/rollback.ts`.

## Review notes

- Check byte-level omp changes against multibyte titles, 256-byte slot width including newline, entry `raw` preservation, canonical-JSON depth, digest exclusion of header and title slot, and `model_usage` leaf selection.
- Check pending changes for exact-key parsing, filename-to-content matching, ordering, `restoring` and `plane_retries` interaction, digest retention on plane retries, and removal only after server acknowledgement.
- Check rollback changes for target ownership, baseline selection with skipped paths, the single `untilMs` bound across plan, re-plan, commit, and journal replay, one `stale-plan` retry, and journal state before, during, and after restore failure.
- Check registry changes for bearer and URL redaction in every error path, SSE `data:` extraction, and snapshot field coercion.
- Check suspend, retention, steering, and trigger changes for purge-only-on-complete-success, depth counting that matches `writePending`, consumed-id retention only on complete listings, and rate-limit behavior with missing timestamps or backwards clocks.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/index.ts`

## Files

- `packages/cli/src/session/omp-fork.ts`
- `packages/cli/src/session/pending.ts`
- `packages/cli/src/session/registry-client.ts`
- `packages/cli/src/session/retention-status.ts`
- `packages/cli/src/session/rollback.ts`
- `packages/cli/src/session/steering-consumed.ts`
- `packages/cli/src/session/suspend.ts`
- `packages/cli/src/session/testkit.ts`
- `packages/cli/src/session/transcript-port.ts`
- `packages/cli/src/session/trigger-policy.ts`
