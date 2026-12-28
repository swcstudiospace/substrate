<!-- openwiki:v1 {"module":"packages/mcp-server/src/planning (1/4)","sourcesHash":"48791e098f3e0f16da246a64f40e3e4e0279dd67b67727c7bfec2ef9fdc98423","sourceSha":"5260f11751b6eb2dab481250f922d9b8a822b261","sources":["packages/mcp-server/src/planning/backend.fixtures.ts","packages/mcp-server/src/planning/baseline-store.ts","packages/mcp-server/src/planning/checkout.ts","packages/mcp-server/src/planning/checkpoint-store.ts","packages/mcp-server/src/planning/checkpoint.ts","packages/mcp-server/src/planning/config.ts","packages/mcp-server/src/planning/conflicts.ts","packages/mcp-server/src/planning/diff.ts","packages/mcp-server/src/planning/events.ts","packages/mcp-server/src/planning/fs.ts","packages/mcp-server/src/planning/index.ts","packages/mcp-server/src/planning/live-session.test-support.ts"]} -->
# packages/mcp-server/src/planning (1/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module indexes checkout `.planning/` documents by content hash, derives diffs, position, conflict and resume state from those indexes, and persists baselines and completion checkpoints.

## Interface

`packages/mcp-server/src/planning/index.ts` exports `buildPlanningIndex`, `updatePlanningIndex`, `indexRecords`, `snapshotOf`, `positionOf`, `readFrontmatter`, `errnoCode`, `mapBounded`, and the `PlanningFs`, `PlanningIndex`, `PlanningRecord` types; `packages/mcp-server/src/planning/fs.ts` exports `nodePlanningFs`, the Node-backed `PlanningFs`. `packages/mcp-server/src/planning/checkout.ts` exports `planningSessionId`, `gitLayout`, `branchOf`, `repoOf`, `repoFromGitConfig`, `spawnGit`, `originUrlRunner`, and `gitOriginUrl`. `packages/mcp-server/src/planning/config.ts` exports `loadPlanningSettings`, `planningPassSetting`, `planningConfigWarnings`, and `loadCheckpointDirectory`; `packages/mcp-server/src/planning/baseline-store.ts` exports `loadBaselineDirectory`, `FileBaselineStore`, `BaselineStoreError`, and baseline limits. `packages/mcp-server/src/planning/diff.ts` exports `diffPlanningIndex`; `packages/mcp-server/src/planning/events.ts` exports `planningChangeEvent`, `busPublisher`, `emitPlanningChange`, and `observePlanningChange`, which internally calls `diffPlanningIndex` and `emitPlanningChange`. `packages/mcp-server/src/planning/checkpoint.ts` exports `completionKey`, `recordCompletion`, `planResume`, and `InMemoryCompletionStore`; `packages/mcp-server/src/planning/checkpoint-store.ts` exports `DurableCompletionStore` and `completionStoreView`. `packages/mcp-server/src/planning/conflicts.ts` exports `sessionViewOf`, `detectConflicts`, `gateConflictSensitiveWrite`, `conflictSignature`, `conflictIdempotencyKey`, `conflictOriginMs`, `conflictEvent`, and `repoKey`. `packages/mcp-server/src/planning/backend.fixtures.ts` exports `RecordingPresenceBackend`, and `packages/mcp-server/src/planning/live-session.test-support.ts` exports `TestLiveSessionAuthority`, `createTestLiveSessionAuthority`, and `issueLiveSession` for tests.

## Contracts

`packages/mcp-server/src/planning/config.ts` rejects non-integer or out-of-range numeric settings, non-absolute or duplicate roots, and unrecognised pass values, accumulating `PlanningConfigError` entries containing key, reason, and bounds only; empty roots produce `enabled: false`. `packages/mcp-server/src/planning/index.ts` returns typed failures for unavailable, dangling, or outside-root planning directories, turns individual bad documents into error records, caps described documents at `maxFiles` with `truncated`, records unlisted directories, and refuses descriptors whose real path is outside the real root; reuse in `updatePlanningIndex` requires matching `signature`, content within `maxBytes`, and, for `STATE.md`/`ROADMAP.md`, a matching stored position part. `packages/mcp-server/src/planning/diff.ts` sets `complete` only when neither side is truncated and neither has unlisted directories; `removed` is `null` if either side is truncated, and `added` is empty if the previous side is truncated. `packages/mcp-server/src/planning/events.ts` throws `TypeError` for malformed repo or session id and for incomplete diffs, returns `null` for empty diffs, and caps each list at `MAX_EVENT_PATHS` and by `MAX_PAYLOAD_BYTES` measured after `redactValue`. `packages/mcp-server/src/planning/baseline-store.ts` `load` returns `none`, `loaded`, or `unusable` with a reason code for missing, valid, and invalid files, and throws `BaselineStoreError` only for an invalid worktree key; `save` and `packages/mcp-server/src/planning/checkpoint-store.ts` writes use an exclusive temporary file, `sync`, `rename`, and directory sync. `packages/mcp-server/src/planning/checkpoint.ts` keys completions by sha256 over newline-joined phase, step, and file hash; `planResume` returns typed errors for duplicate steps and checkpoint key mismatches. `packages/mcp-server/src/planning/conflicts.ts` throws `RangeError` for non-finite `nowMs` or non-positive `ttlMs`, considers only active sessions, and groups known views by lowercased repo key.

## Connections

Code in this part imports Node `node:crypto`, `node:fs`, `node:fs/promises`, and `node:path`, plus `zod`. Internal imports shown include `./presence.ts`, `./position.ts`, `./diff.ts`, `./config.ts`, `./checkpoint.ts`, `./index.ts`, `../redact.ts`, `../types.ts`, `../event.ts`, `../event-bus.ts`, and `../skills/frontmatter.ts`. `packages/mcp-server/src/planning/checkout.ts` runs git via `Bun.spawn` with fixed argv, `GIT_TERMINAL_PROMPT: "0"`, an allowlisted environment, and `ORIGIN_URL_TIMEOUT_MS`.

## Review notes

Check that any change preserves the `truncated`/`unlisted` gating in `packages/mcp-server/src/planning/diff.ts` and the refusal to publish incomplete diffs in `packages/mcp-server/src/planning/events.ts`; the per-path error-record and outside-root checks in `packages/mcp-server/src/planning/index.ts` and the `/proc/self/fd` real-path check in `packages/mcp-server/src/planning/fs.ts`; the strict schemas, duplicate detection, and size limits in `packages/mcp-server/src/planning/baseline-store.ts` and `packages/mcp-server/src/planning/checkpoint-store.ts`; the shared per-directory queue and reload-before-write in `packages/mcp-server/src/planning/checkpoint-store.ts`; redaction of summaries and payloads in `packages/mcp-server/src/planning/events.ts` and `packages/mcp-server/src/planning/conflicts.ts`; and that error values returned to callers carry codes and reasons rather than paths or file contents.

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
