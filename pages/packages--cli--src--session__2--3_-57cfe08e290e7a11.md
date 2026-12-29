<!-- openwiki:v1 {"module":"packages/cli/src/session (2/3)","sourcesHash":"c13c06a017c42ee6b5ad2848f7a915b36936890207d287dfeb290e9c7dc5cf05","sourceSha":"971a65ee15b8fdfa765dd0306f0c222e444e309a","sources":["packages/cli/src/session/hook.ts","packages/cli/src/session/omp-fork.ts","packages/cli/src/session/pending.ts","packages/cli/src/session/planning-report.ts","packages/cli/src/session/prune.ts","packages/cli/src/session/registry-client.ts","packages/cli/src/session/retention-status.ts","packages/cli/src/session/rollback.ts","packages/cli/src/session/steering-consumed.ts"]} -->
# packages/cli/src/session (2/3)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the CLI-side session machinery for host hooks, checkpoint journaling and replay, omp transcript forking, planning and pruning reports, operator registry access, retention display, rollback, and steering-consumption state.

## Interface

- `packages/cli/src/session/hook.ts` exports `HOOK_TIMEOUT_MS`, `MAX_ENVELOPE_BYTES`, `HookOutcome`, `HookParams`, `readProcessStdin`, `parseEnvelope`, `unconsumedHints`, `roomInstruction`, `runHook`, and `describeOutcome`. `runHook` dispatches checkpoint triggers and the non-checkpoint `context`, `room`, `todo`, and `nudges` triggers.
- `packages/cli/src/session/omp-fork.ts` exports `OMP_SESSION_VERSION`, `OMP_TITLE_SLOT_BYTES`, `OMP_SESSION_MAX_BYTES`, `OMP_FORK_ERROR_CODES`, `OmpForkError`, `parseOmpSession`, `ompTranscriptRef`, `ompSessionFileName`, and `forkOmpSession`.
- `packages/cli/src/session/pending.ts` exports pending-item types, `PendingJournalError`, `resolvePendingDir`, `parsePendingItem`, `writePending`, `removePending`, `settleInterruptedRestores`, `listPending`, and `replayPending`.
- `packages/cli/src/session/planning-report.ts` exports `PlanningScanReport`, `PlanningCall`, `scanPlanning`, `sendPlanningReport`, and `reportWorktreePlanning`.
- `packages/cli/src/session/prune.ts` exports `PlaneCall`, `PruneResult`, and `pruneCheckpoints`.
- `packages/cli/src/session/registry-client.ts` exports `RegistryMcpError`, registry and operator types, and `createSessionRegistryClient`, returning `take`, `release`, and `snapshot`.
- `packages/cli/src/session/retention-status.ts` exports `NEAR_FULL_FRACTION`, `NEAR_FULL_AT`, `parseRetentionArgs`, `readFlushOutcome`, `readRetentionStatus`, `retentionStatusView`, `formatAge`, `formatRetentionStatus`, and `defaultReceiptPath`.
- `packages/cli/src/session/rollback.ts` exports `RECOVER_COMMAND`, transcript-port and result types, `RollbackInputError`, `unsupportedTranscriptPort`, and `rollback`.
- `packages/cli/src/session/steering-consumed.ts` exports `CONSUMED_HARD_MAX`, `CONSUMED_STATE_MAX_BYTES`, `consumedPath`, `readConsumed`, `retainListed`, and `writeConsumed`.

External command wiring that invokes these exports is not in the supplied source.

## Contracts

- `runHook` races execution against `timeoutMs` or `HOOK_TIMEOUT_MS` and converts execution rejection into a `failed` outcome. `parseEnvelope` rejects oversized, non-object, mistyped, or binding-proof-bearing envelopes; session resolution uses explicit session input, the envelope, or exactly one locally checkpointed session.
- Steering hints require a live-session identifier matching `LIVE_SESSION_ID_PATTERN` and a private binding obtained through `privateBinding`. At most five unconsumed hints are processed per run. Consumed state is pruned with `retainListed` only when the directive listing is complete.
- `parseOmpSession` accepts only version 3, enforces byte and title-slot limits, rejects malformed or duplicate entries, and requires parents to precede children. `forkOmpSession` copies only the root-to-target path, rejects prefix-digest mismatch, validates identifiers and timestamps, and returns typed failures as `OmpForkFailure`.
- `parsePendingItem` requires exact known fields and version 1. `writePending` revalidates items, enforces item count and byte bounds, and writes through a temporary file with fsync and rename. `listPending` reports malformed files as corrupt rather than deleting them. `replayPending` removes an item after server acknowledgement, stops after the first unreachable failure, and handles rollback plane-pending retries up to `MAX_PLANE_RETRIES`.
- `rollback` resolves targets only from local checkpoints, refuses another session's checkpoint, obtains or falls back from a server plan, checks plan identity and hashes, stops dry runs before writes, creates a pre-restore checkpoint, journals the rollback before restoring, and re-plans once after `stale-plan`.
- `scanPlanning` emits paths and SHA-256 hashes for matching Markdown files, capped by document and touched-pair limits. `pruneCheckpoints` queries each checkpoint separately, deletes its ref only for state `due`, and records deletion afterwards.
- `readRetentionStatus` derives depth, unsynced count, never-attempted count, corruption, overflow, oldest item, and flush outcome from `listPending` and the optional receipt. Malformed receipts produce state `unknown`.

## Connections

- `packages/cli/src/session/hook.ts` depends on `checkpoint.ts`, `trigger-policy.ts`, `steering-consumed.ts`, `pending.ts`, steering binding and rendering modules, transcript references, and mesh publishing functions.
- `packages/cli/src/session/pending.ts` and `packages/cli/src/session/rollback.ts` depend on session-event payload validation, checkpoint and client modules, and worktree-snapshot operations.
- `packages/cli/src/session/omp-fork.ts` depends on `parseTranscriptRef` and `SessionEventError` from the MCP server session-events module.
- `packages/cli/src/session/planning-report.ts` and `packages/cli/src/session/prune.ts` send caller-supplied data-plane calls; `packages/cli/src/session/registry-client.ts` posts JSON-RPC `tools/call` requests to `${url}/mcp`.

## Review notes

- Check hook changes for timeout behaviour, envelope bounds, binding-record selection, stdout-producing triggers, and preservation of hint notes after failed consumed-state writes.
- Check pending changes for exact-key parsing, filename/content agreement, idempotent replay inputs, acknowledgement-before-removal, and interrupted-restore settlement.
- Check rollback changes for ordering among recovery, target resolution, planning, pre-restore checkpointing, journaling, restore, transcript handling, and ledger commit.
- Check omp changes for byte-for-byte entry copying, title-slot width, canonical digest inputs, leaf resolution, and error details excluding session content.
- Check registry changes for token selection per operation, response parsing, error classification, and redaction of URLs and configured tokens in diagnostics.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/index.ts`

## Files

- `packages/cli/src/session/hook.ts`
- `packages/cli/src/session/omp-fork.ts`
- `packages/cli/src/session/pending.ts`
- `packages/cli/src/session/planning-report.ts`
- `packages/cli/src/session/prune.ts`
- `packages/cli/src/session/registry-client.ts`
- `packages/cli/src/session/retention-status.ts`
- `packages/cli/src/session/rollback.ts`
- `packages/cli/src/session/steering-consumed.ts`
