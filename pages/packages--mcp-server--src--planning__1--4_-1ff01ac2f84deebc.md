<!-- openwiki:v1 {"module":"packages/mcp-server/src/planning (1/4)","sourcesHash":"7d7d175c4efc96ced5fb780486d46c359070c4d1f680e94ec15bbbac86852ba8","sourceSha":"974b60ddfae85b5e65b36df515cd24bfec36c633","sources":["packages/mcp-server/src/planning/backend.fixtures.ts","packages/mcp-server/src/planning/baseline-store.ts","packages/mcp-server/src/planning/checkout.ts","packages/mcp-server/src/planning/checkpoint-store.ts","packages/mcp-server/src/planning/checkpoint.ts","packages/mcp-server/src/planning/config.ts","packages/mcp-server/src/planning/conflicts.ts","packages/mcp-server/src/planning/diff.ts","packages/mcp-server/src/planning/events.ts","packages/mcp-server/src/planning/fs.ts","packages/mcp-server/src/planning/index.ts","packages/mcp-server/src/planning/live-session.test-support.ts"]} -->
# packages/mcp-server/src/planning (1/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module indexes `.planning/` documents under configured checkouts, derives change, presence-conflict and checkpoint state from them, and persists observer baselines and completions durably.

## Interface

- `packages/mcp-server/src/planning/index.ts`: `buildPlanningIndex`, `updatePlanningIndex`, `indexRecords`, `snapshotOf`, `positionOf`, `readFrontmatter`, `errnoCode`, `mapBounded`, `PROBE_CONCURRENCY`, `PLANNING_DIR`, and the `PlanningFs`, `PlanningIndex`, `PlanningRecord` types. Within the given sources, `config.ts` calls its `PlanningFs.sha256` shape via a local hasher, and `baseline-store.ts` imports `errnoCode`.
- `packages/mcp-server/src/planning/fs.ts`: `nodePlanningFs()`, the production `PlanningFs`.
- `packages/mcp-server/src/planning/config.ts`: `loadPlanningSettings`, `planningPassSetting`, `planningConfigWarnings`, `loadCheckpointDirectory`, plus env-name and bound constants; `checkout.ts`'s `planningSessionId` keys each checkout.
- `packages/mcp-server/src/planning/checkout.ts`: `planningSessionId`, `gitLayout`, `branchOf`, `repoOf`, `repoFromGitConfig`, `spawnGit`, `originUrlRunner`, `gitOriginUrl`, and runner/result types.
- `packages/mcp-server/src/planning/diff.ts`: `diffPlanningIndex` over `PlanningSnapshot`/`IndexedDocument`.
- `packages/mcp-server/src/planning/events.ts`: `planningChangeEvent`, `busPublisher`, `emitPlanningChange`, `observePlanningChange`, `PlanningPublisher`.
- `packages/mcp-server/src/planning/conflicts.ts`: `sessionViewOf`, `detectConflicts`, `gateConflictSensitiveWrite`, `conflictSignature`, `conflictIdempotencyKey`, `conflictOriginMs`, `conflictEvent`, `repoKey`.
- `packages/mcp-server/src/planning/checkpoint.ts`: `completionKey`, `recordCompletion`, `planResume`, `InMemoryCompletionStore`, schemas; `checkpoint-store.ts`: `DurableCompletionStore.open`, `completionStoreView`, `COMPLETIONS_FILE`.
- `packages/mcp-server/src/planning/baseline-store.ts`: `loadBaselineDirectory`, `FileBaselineStore`, `BaselineStore`, `StoredBaseline`, size/record limits.
- `packages/mcp-server/src/planning/backend.fixtures.ts`: `RecordingPresenceBackend`; `live-session.test-support.ts`: `TestLiveSessionAuthority`, `createTestLiveSessionAuthority`, `issueLiveSession` for tests.

## Contracts

- `index.ts` returns `{ok:false, code}` for unavailable/dangling/outside-root planning dirs; per-path failures become error records. It collects at most `maxFiles+1` candidates, sets `truncated`, records unlisted directories, and requires real paths inside the checkout root in `probe`/`openRead` checks. `assertLimit` throws `RangeError` for non-positive-integer limits.
- `diff.ts`: `complete` requires both sides untruncated and fully listed; `removed` is `null` if either side is truncated, `added` is empty if `previous` is truncated, and removals under `next.unlisted` are withheld.
- `events.ts`: `planningChangeEvent` throws `TypeError` for malformed repo/session id or incomplete diff, returns `null` for an empty complete diff, caps each list at `MAX_EVENT_PATHS` and by `MAX_PAYLOAD_BYTES` after redaction. `emitPlanningChange` returns `incomplete` without publishing; `observePlanningChange` holds `previous` as baseline only on `not-published`.
- `baseline-store.ts`: `load` never rejects for missing/bad files, returning `none` or `unusable` with a reason; invalid worktree keys throw `BaselineStoreError("invalid-key")`. `save` throws `too-large` or `write-failed`, writes a `0600` temp file in the same directory, syncs, then renames. `loadBaselineDirectory` rejects NUL-containing or relative set values.
- `checkpoint-store.ts`: `parseRecords` throws `CheckpointStoreError("corrupt-record", line)` for unparsable, key-mismatched, duplicate, or non-newline-terminated content; `putIfAbsent` re-reads before writing and rejects key/record mismatch with `RangeError`.
- `checkpoint.ts`: schemas restrict ids and require 64-char lowercase hex hashes; `planResume` returns typed `duplicate-step`/`checkpoint-key-mismatch` errors instead of throwing for those cases.
- `conflicts.ts`: `detectConflicts` throws `RangeError` for non-finite `nowMs` or non-positive `ttlMs`; only `active`, known, repo-bearing sessions grouped by lowercased repo participate.
- `checkout.ts`: `repoOf` returns typed `unknown` results with `transient` flags; `branchOf` throws if `HEAD` is absent; `spawnGit` and the origin runner never throw.

## Connections

Depends on `node:crypto`, `node:fs`/`node:fs/promises`, `node:path`, `zod`, `../redact.ts`, `../types.ts`, `../event-bus.ts`, `../event.ts`, `../skills/frontmatter.ts`, and sibling planning modules `presence.ts`, `position.ts`, `report`-related types via `presence.ts`, and `steering-sessions-store.ts` in test support. `fs.ts` reads `/proc/self/fd/<​fd>` via `readlink` in `openVerified`.

## Review notes

- Check any change to walk ordering, `PROBE_CONCURRENCY` batching in `collectPhases`, or the `maxFiles+1` cap against path-sorted, deterministic output and `truncated`/`unlisted` semantics consumed by `diff.ts`.
- Check `openRead` accept/reuse ordering, signature reuse in `reusableContent`, and position-part reuse: a signature match must not return bytes from a different content entry.
- Check payload budgeting in `events.ts` measures the redacted payload, and that `conflicts.ts` list truncation keeps full counts alongside sliced lists.
- Check both durable stores for temp-file cleanup, rename-then-directory-sync ordering, and per-directory serialization in `DurableCompletionStore.serial`.
- Check env parsing in `config.ts` and directory loaders: set-but-blank, duplicate resolved roots, and out-of-range integers must remain errors, with values not echoed in errors or warnings.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/docs/ingest-all.ts`
- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/docs-allmarkdown.ts`
- `packages/mcp-server/src/docs-datasets.ts`
- `packages/mcp-server/src/docs-index/repo-datasets.ts`
- `packages/mcp-server/src/docs-migrate.ts`
- `packages/mcp-server/src/docs-search.ts`
- `packages/mcp-server/src/index-store.ts`
- `packages/mcp-server/src/index.ts`
- `packages/mcp-server/src/live-session-consumer.test-support.ts`
- `packages/mcp-server/src/loop-gsd-feed.ts`
- `packages/mcp-server/src/mcp.ts`
- `packages/mcp-server/src/memory-push.ts`
- `packages/mcp-server/src/metrics-history.ts`
- `packages/mcp-server/src/room-wake.ts`
- `packages/mcp-server/src/server.ts`
- `packages/mcp-server/src/session-context.ts`
- `packages/mcp-server/src/session-snapshot.ts`
- `packages/mcp-server/src/steering-messaging.ts`
- `packages/mcp-server/src/steering-phase.ts`

## Files

- `packages/mcp-server/src/planning/backend.fixtures.ts`
- `packages/mcp-server/src/planning/baseline-store.ts`
- `packages/mcp-server/src/planning/checkout.ts`
- `packages/mcp-server/src/planning/checkpoint-store.ts`
- `packages/mcp-server/src/planning/checkpoint.ts`
- `packages/mcp-server/src/planning/config.ts`
- `packages/mcp-server/src/planning/conflicts.ts`
- `packages/mcp-server/src/planning/diff.ts`
- `packages/mcp-server/src/planning/events.ts`
- `packages/mcp-server/src/planning/fs.ts`
- `packages/mcp-server/src/planning/index.ts`
- `packages/mcp-server/src/planning/live-session.test-support.ts`
