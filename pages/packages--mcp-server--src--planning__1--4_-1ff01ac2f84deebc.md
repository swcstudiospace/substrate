<!-- openwiki:v1 {"module":"packages/mcp-server/src/planning (1/4)","sourcesHash":"297db1e7d070bcc68531171f0cd351dab49ea1b9390a7722a3ec0a623584a98b","sourceSha":"4ff4faecd308796fc8db05dcd9b6992a0aee28cc","sources":["packages/mcp-server/src/planning/backend.fixtures.ts","packages/mcp-server/src/planning/baseline-store.ts","packages/mcp-server/src/planning/checkout.ts","packages/mcp-server/src/planning/checkpoint-store.ts","packages/mcp-server/src/planning/checkpoint.ts","packages/mcp-server/src/planning/config.ts","packages/mcp-server/src/planning/conflicts.ts","packages/mcp-server/src/planning/diff.ts","packages/mcp-server/src/planning/events.ts","packages/mcp-server/src/planning/fs.ts","packages/mcp-server/src/planning/index.ts","packages/mcp-server/src/planning/live-session.test-support.ts"]} -->
# packages/mcp-server/src/planning (1/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module indexes `.planning/` documents by content hash, derives position and change events from those indexes, and provides presence, conflict, checkpoint, and durable baseline handling for planning checkouts.

## Interface

- `packages/mcp-server/src/planning/index.ts` exports `buildPlanningIndex`, `updatePlanningIndex`, `indexRecords`, `snapshotOf`, `positionOf`, `readFrontmatter`, `errnoCode`, `mapBounded`, `PROBE_CONCURRENCY`, `PLANNING_DIR`, and the `PlanningFs`, `PlanningIndex`, `PlanningRecord`, and related types. `snapshotOf` feeds `PlanningSnapshot` to the diff layer; `positionOf` consumes `positionParts` held on the index.
- `packages/mcp-server/src/planning/fs.ts` exports `nodePlanningFs`, the production `PlanningFs`. `packages/mcp-server/src/planning/config.ts` exports `loadPlanningSettings`, `planningPassSetting`, `planningConfigWarnings`, `loadCheckpointDirectory`, limit defaults and bounds, and env-name constants.
- `packages/mcp-server/src/planning/checkout.ts` exports `planningSessionId`, `gitLayout`, `branchOf`, `repoOf`, `repoFromGitConfig`, `originUrlRunner`, `spawnGit`, and `gitOriginUrl`. `repoOf` calls the injected `OriginUrlRunner`, defaulting to `gitOriginUrl`.
- `packages/mcp-server/src/planning/diff.ts` exports `diffPlanningIndex`. `packages/mcp-server/src/planning/events.ts` exports `planningChangeEvent`, `busPublisher`, `emitPlanningChange`, and `observePlanningChange`; the latter calls the former two in sequence and `busPublisher` wraps an `EventBus.publish` with a hint only.
- `packages/mcp-server/src/planning/checkpoint.ts` exports `completionKey`, `recordCompletion`, `planResume`, `InMemoryCompletionStore`, and the completion schemas. `packages/mcp-server/src/planning/checkpoint-store.ts` exports `DurableCompletionStore`, `completionStoreView`, `CheckpointStoreError`, and `COMPLETIONS_FILE`.
- `packages/mcp-server/src/planning/baseline-store.ts` exports `loadBaselineDirectory`, `FileBaselineStore`, `BaselineStoreError`, `WORKTREE_KEY_RE`, and size/record limits. `packages/mcp-server/src/planning/conflicts.ts` exports `sessionViewOf`, `detectConflicts`, `gateConflictSensitiveWrite`, `conflictSignature`, `conflictIdempotencyKey`, `conflictOriginMs`, `conflictEvent`, and `repoKey`.
- `packages/mcp-server/src/planning/backend.fixtures.ts` exports `RecordingPresenceBackend`; `packages/mcp-server/src/planning/live-session.test-support.ts` exports `TestLiveSessionAuthority`, `createTestLiveSessionAuthority`, and `issueLiveSession` for tests.

## Contracts

- In `packages/mcp-server/src/planning/index.ts`, a non-directory or missing root returns `root-unavailable`; a dangling, missing, non-directory, or outside-root `.planning` returns the corresponding `PlanningIndexFailure`. Documents whose real path is outside the real root, oversized documents, unreadable documents, and malformed frontmatter become per-path error records rather than aborting the scan. Collection stops at `maxFiles + 1` candidates; `truncated` is set when more exist, and unlistable directories are recorded in `unlisted`.
- `updatePlanningIndex` reuses prior content only when the descriptor signature matches, the prior content is within current `maxBytes`, and, for `STATE.md`/`ROADMAP.md`, the held position part has the same sha256.
- In `packages/mcp-server/src/planning/diff.ts`, `complete` is false when either side is truncated or has any `unlisted` entry; `removed` is `null` when either side is truncated, and additions are withheld when the previous side is truncated. In `packages/mcp-server/src/planning/events.ts`, `planningChangeEvent` throws `TypeError` for a malformed repo, session id, or incomplete diff, returns `null` for an empty complete diff, caps each list at `MAX_EVENT_PATHS` and at `MAX_PAYLOAD_BYTES` after redaction, and `observePlanningChange` retains the previous baseline only on `not-published`.
- In `packages/mcp-server/src/planning/config.ts`, unset numeric settings use defaults; set values must match `/^[0-9]+$/` and fall within `PLANNING_BOUNDS` or an error is collected. All bad keys are reported together. Roots are split on commas, trimmed, and refused for NUL, non-absolute, or resolved-path duplicate entries; an empty list yields `enabled: false`.
- In `packages/mcp-server/src/planning/baseline-store.ts`, `load` returns `none` only for `ENOENT`, `unusable` with a reason code for other read failures, non-files, oversized files, non-UTF8, non-JSON, schema mismatch, key mismatch, or duplicate paths, and throws `BaselineStoreError` only for an invalid worktree key. `save` throws `too-large` before writing when record/unlisted counts or serialized bytes exceed limits, writes via an exclusive temp file with `sync()` then rename, and removes the temp file on failure.
- In `packages/mcp-server/src/planning/checkpoint.ts`, `completionKey` is sha256 over newline-joined phase, step, and fileHash; `planResume` returns a typed error for a duplicate step or a checkpoint key that does not recompute. In `packages/mcp-server/src/planning/checkpoint-store.ts`, opening or reloading parses every line and throws `CheckpointStoreError` with a 1-based line for unparseable, key-mismatched, or duplicate-key records; `putIfAbsent` returns `exists` without writing when the key is present and serializes writes per resolved directory through a shared queue.
- In `packages/mcp-server/src/planning/conflicts.ts`, only `active` sessions are viewed; a missing, stale (age `> ttlMs`), or `unknown` report yields an `unknown` view, and `gateConflictSensitiveWrite` refuses unknown or absent sessions. Conflicts require at least two known sessions naming the same lowercased repo key; phase conflicts require a shared phase, plan conflicts require a shared plan across at least two phases.
- In `packages/mcp-server/src/planning/checkout.ts`, `gitLayout` returns typed reasons for missing or malformed `.git` entries and throws on other I/O failures; `branchOf` throws when `HEAD` is absent and returns `detached` for a non-branch ref. `originUrlRunner` maps non-zero/non-one exits, signals, and timeouts to `failed`, and confirms exit 1 or empty output with `rev-parse --git-dir` before returning `none`.

## Connections

- `packages/mcp-server/src/planning/index.ts` depends on `../skills/frontmatter.ts` for `parseFrontmatter` and on `./position.ts` for `parseStatePart`, `parseRoadmapPart`, and `composePosition`; it depends on `./diff.ts` only for the `PlanningSnapshot` type.
- `packages/mcp-server/src/planning/fs.ts` implements `PlanningFs` from `node:fs`, `node:fs/promises`, and `node:crypto`, using `/proc/self/fd` readlinks in `openVerified`.
- `packages/mcp-server/src/planning/checkout.ts` and `packages/mcp-server/src/planning/config.ts` both use `PlanningFs` from `./index.ts` for hashing; `config.ts` calls `planningSessionId` from `./checkout.ts` and constructs a local hasher rather than importing `fs.ts`.
- `packages/mcp-server/src/planning/events.ts` depends on `../event-bus.ts`, `../event.ts` (`MAX_PAYLOAD_BYTES`), `../redact.ts`, `../types.ts`, `./diff.ts`, and `./presence.ts` (`SESSION_ID_RE`). `packages/mcp-server/src/planning/conflicts.ts` depends on `../redact.ts`, `../types.ts`, and `./presence.ts`.
- `packages/mcp-server/src/planning/baseline-store.ts` depends on `node:fs/promises`, `node:path`, `node:crypto`, `zod`, `./config.ts` types, `./diff.ts` types, and `errnoCode` from `./index.ts`. `packages/mcp-server/src/planning/checkpoint-store.ts` depends on `./checkpoint.ts` and `./config.ts` types. `packages/mcp-server/src/planning/backend.fixtures.ts` depends only on the `PresenceBackend` type from `./presence-dragonfly.ts`.

## Review notes

- Check ordering guarantees in `collectPhases`, `collectDocuments`, and `sortedRecord` in `packages/mcp-server/src/planning/index.ts`: output is path-ordered and timing-independent, and truncation keeps the first `maxFiles` by path.
- Check that any change to signature reuse in `packages/mcp-server/src/planning/index.ts` still requires a matching position part for `STATE.md` and `ROADMAP.md`, and that `positionOf` superseded-directory handling still requires at least two directories sharing a phase number before ignoring one.
- Check payload budgeting in `packages/mcp-server/src/planning/events.ts` against changes to redaction or `MAX_PAYLOAD_BYTES`, and that `truncated` counts and summary counts still use full diff lengths.
- Check TTL boundary behaviour (`> ttlMs`, not `>=`) in `packages/mcp-server/src/planning/conflicts.ts` and the repo-grouping spelling rule in `repoKey`/`detectConflicts`.
- Check that new error paths in `packages/mcp-server/src/planning/baseline-store.ts` and `packages/mcp-server/src/planning/checkpoint-store.ts` still surface only codes and line numbers, never paths or file content, and that temp-file cleanup still runs on rename failure.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/docs/ingest-all.ts`
- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/dataplane/catalogue/steering.ts`
- `packages/mcp-server/src/dataplane/features/core/planning.ts`
- `packages/mcp-server/src/dataplane/features/core/repo.ts`
- `packages/mcp-server/src/dataplane/features/core/test-support.ts`
- `packages/mcp-server/src/dataplane/features/planning/checkpoints.ts`
- `packages/mcp-server/src/dataplane/features/planning/holds.ts`
- `packages/mcp-server/src/dataplane/features/planning/position.ts`
- `packages/mcp-server/src/dataplane/features/planning/remote.ts`
- `packages/mcp-server/src/dataplane/features/steering/boundary.ts`
- `packages/mcp-server/src/dataplane/features/steering/contention.ts`
- `packages/mcp-server/src/dataplane/features/steering/context.ts`
- `packages/mcp-server/src/dataplane/features/steering/delivery.ts`
- `packages/mcp-server/src/dataplane/features/steering/directive.ts`
- `packages/mcp-server/src/dataplane/features/steering/fanout.ts`
- `packages/mcp-server/src/dataplane/features/steering/lib.ts`
- `packages/mcp-server/src/dataplane/features/steering/liveness.ts`
- `packages/mcp-server/src/dataplane/features/steering/supersede.ts`
- `packages/mcp-server/src/dataplane/features/steering/testkit.ts`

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
