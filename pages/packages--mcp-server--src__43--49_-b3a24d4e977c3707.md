<!-- openwiki:v1 {"module":"packages/mcp-server/src (43/49)","sourcesHash":"aa6f9128c68c8ab5d8940e1a989e1a0f6055ff4680449beeb206a8123eca22fb","sourceSha":"b128a95d61b4f4f78008cae3ef044cf2c984f6e9","sources":["packages/mcp-server/src/repo-scope.ts","packages/mcp-server/src/reserved-actions.ts","packages/mcp-server/src/retain-outbox.ts","packages/mcp-server/src/retention-plan.ts","packages/mcp-server/src/room-record.ts","packages/mcp-server/src/room-wake.ts","packages/mcp-server/src/room-watch.ts","packages/mcp-server/src/route-policy.ts"]} -->
# packages/mcp-server/src (43/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

These files implement repository scoping, reserved-action gating, retry and retention planning, and room delivery and wake-up records for `packages/mcp-server/src`.

## Interface

- `packages/mcp-server/src/repo-scope.ts` exports `parseRepoRegistry`, `parseRepoScopes`, `repoScopeFromEnv`, `resolveContained`, `realDirectoryOrNull`, `locateRepoPath`, `isGranted`, `isGrantedAllRepos`, `grantedRepos`, `authorizeRepo`, `authorizeRepoPath`, `refusalDigest`, `repoRefusalPayload`, `rowsInGrant`, `isSurfaceName`, `describeRepoScope`, `REPO_SCOPE_OFF`, the refusal types and `RepoGate`, and re-exports `scopeRepoId`.
- `packages/mcp-server/src/reserved-actions.ts` exports `RESERVED_NOTE_ACTIONS`, `reservedActionOf`, and `reservedEmitRefusal`.
- `packages/mcp-server/src/retain-outbox.ts` exports `RetainOutbox`, `retainBackoffMs`, `isTransientRetainReason`, `TRANSIENT_RETAIN_REASONS`, the entry, candidate, outcome, options and stats types, and the default bound, attempt and drain constants.
- `packages/mcp-server/src/retention-plan.ts` exports `retentionFromEnv`, `planRetention`, `windowDaysFor`, `RETENTION_PLAN_NOTE`, and the policy, census and plan types.
- `packages/mcp-server/src/room-record.ts` exports `RoomRecorder`, `roomDelivery`, `roomRecordSession`, `RoomLedger`, `RoomDelivery`, and the `room.*` action and limit constants.
- `packages/mcp-server/src/room-wake.ts` exports `roomNotice`, `huddleNotice`, `huddleClosedNotice`, `roomWakeTargets`, `roomWakeFresh`, `unwoken`, and the wake receipt and reason types.
- `packages/mcp-server/src/room-watch.ts` exports `RoomWatcher`, `RoomWatchPorts`, `WatchSink`, `WatchedThread`, `WatchedMessage`, and the thread and backoff limits.
- `packages/mcp-server/src/route-policy.ts` exports `REST_ROUTE_POLICY`, `MCP_TOOL_POLICY`, `restDeclaration`, `toolDeclaration`, and `Declaration`. No external callers are shown in the given sources.

## Contracts

- In `packages/mcp-server/src/repo-scope.ts`, registry keys must already be canonical lowercase `owner/name`; directories must be absolute, NUL-free and deduplicated after `resolve`; directories of different repositories must not be equal or nested under the canonicalised comparison. Scope keys must be members of `SURFACES` and scope values canonical repository names. Invalid input returns `{ok:false, problem}`, not a partial result.
- When `SUBSTRATE_REPO_SCOPES` is absent, `repoScopeFromEnv` returns `enforced:false`; when present, an absent surface or `null` surface has no grants. `locateRepoPath` returns the deepest containing registered root. `repoRefusalPayload` returns only `action`, `route`, `reason` and a 16-hex-character keyed HMAC digest.
- In `packages/mcp-server/src/reserved-actions.ts`, a non-object payload names no reserved action. Reconcile actions are always refused through this function; the docs-canary action requires the matching host-job caller and surface, or a tokenless operator; other reserved actions require an operator, and a tokened operator must use its own surface.
- In `packages/mcp-server/src/retain-outbox.ts`, entries are keyed by bank and document; re-enqueue replaces the entry. Overflow drops oldest entries and exhaustion drops entries via `onDrop`. A drain is single-flight, respects `allow`, deletes on `delivered`, `gone` or `permanent`, and otherwise increments attempts and reschedules with capped exponential backoff plus jitter from `outboxBackoffMs`.
- In `packages/mcp-server/src/retention-plan.ts`, malformed environment values are collected in `problems` and ignored; day values are floored and clamped to 1–3650. `planRetention` omits zero-total kinds, sorts by `beyond_window` descending then kind, and always returns `destructive:false`.
- In `packages/mcp-server/src/room-record.ts`, records for one thread are serialised through a per-thread promise lane. If `recorded` returns `null`, nothing is appended; failed appends are not added to the noted set.
- In `packages/mcp-server/src/room-watch.ts`, at most 32 threads are held, with the least recently held aborted. A first baseline marks messages without noticing them; later batches send at most one notice per sender before marking each message.

## Connections

- `packages/mcp-server/src/repo-scope.ts` depends on Node `crypto`, `fs` and `path`, `scopeRepoId` from `packages/mcp-server/src/event.ts`, and `SURFACES` and `Surface` from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/reserved-actions.ts` aggregates action constants from `@​substrate/ledger` and many sibling modules in `packages/mcp-server/src`.
- `packages/mcp-server/src/retain-outbox.ts` delegates file storage and backoff to `OutboxFile` and `outboxBackoffMs` in `packages/mcp-server/src/outbox-file.ts`.
- `packages/mcp-server/src/retention-plan.ts` depends on `envFlag` and `EVENT_KINDS`; `packages/mcp-server/src/room-record.ts` depends on `RoomMessage`; `packages/mcp-server/src/room-wake.ts` depends on `LiveSessionMetadata`; `packages/mcp-server/src/route-policy.ts` depends on `routeKey` from `packages/mcp-server/src/insights/route.ts`.

## Review notes

- Check any new registry or scope parsing path for canonicalisation, overlap and fail-closed parse outcomes in `packages/mcp-server/src/repo-scope.ts`.
- Check any addition to `RESERVED_NOTE_ACTIONS` in `packages/mcp-server/src/reserved-actions.ts` against the special reconcile and host-job branches in `reservedEmitRefusal`.
- Check changes to `packages/mcp-server/src/route-policy.ts` for undeclared routes or tools, since both lookups return `undefined` for missing names.
- Check `packages/mcp-server/src/retain-outbox.ts` changes for replacement, bound, attempt-ceiling and mid-drain mutation cases, and `packages/mcp-server/src/room-watch.ts` changes for baseline, replay-slicing and notice-before-mark ordering.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/capsule.ts`
- `packages/cli/src/corpus/eval.ts`
- `packages/cli/src/docs/doc-refresh.ts`
- `packages/cli/src/docs/feedback.ts`
- `packages/cli/src/docs/ingest-all.ts`
- `packages/cli/src/index.ts`
- `packages/cli/src/lessons.ts`
- `packages/cli/src/migration-health.ts`
- `packages/cli/src/session/checkpoint.ts`
- `packages/cli/src/session/client.ts`
- `packages/cli/src/session/command.ts`
- `packages/cli/src/session/hook.ts`
- `packages/cli/src/session/omp-fork.ts`
- `packages/cli/src/session/pending.ts`
- `packages/cli/src/session/rollback.ts`
- `packages/cli/src/session/testkit.ts`
- `packages/cli/src/session/trigger-policy.ts`
- `packages/cli/src/worktree/command.ts`
- `packages/cli/src/worktree/merge-back.ts`
- `packages/cli/src/worktree/scope.ts`

## Files

- `packages/mcp-server/src/repo-scope.ts`
- `packages/mcp-server/src/reserved-actions.ts`
- `packages/mcp-server/src/retain-outbox.ts`
- `packages/mcp-server/src/retention-plan.ts`
- `packages/mcp-server/src/room-record.ts`
- `packages/mcp-server/src/room-wake.ts`
- `packages/mcp-server/src/room-watch.ts`
- `packages/mcp-server/src/route-policy.ts`
