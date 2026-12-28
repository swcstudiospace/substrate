<!-- openwiki:v1 {"module":"packages/mcp-server/src (44/50)","sourcesHash":"aa6f9128c68c8ab5d8940e1a989e1a0f6055ff4680449beeb206a8123eca22fb","sourceSha":"1b1d2c0bb0e3dc693f9c562c156ec797bc651497","sources":["packages/mcp-server/src/repo-scope.ts","packages/mcp-server/src/reserved-actions.ts","packages/mcp-server/src/retain-outbox.ts","packages/mcp-server/src/retention-plan.ts","packages/mcp-server/src/room-record.ts","packages/mcp-server/src/room-wake.ts","packages/mcp-server/src/room-watch.ts","packages/mcp-server/src/route-policy.ts"]} -->
# packages/mcp-server/src (44/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` enforces repository scoping and route/tool declarations, guards reserved ledger actions, retries memory retains, plans retention, and records, wakes, and watches room deliveries.

## Interface

- `packages/mcp-server/src/repo-scope.ts` exports `parseRepoRegistry`, `parseRepoScopes`, `repoScopeFromEnv`, `resolveContained`, `realDirectoryOrNull`, `locateRepoPath`, `isGranted`, `isGrantedAllRepos`, `grantedRepos`, `authorizeRepo`, `authorizeRepoPath`, `refusalDigest`, `repoRefusalPayload`, `rowsInGrant`, `isSurfaceName`, `describeRepoScope`, plus types, `REPO_SCOPE_OFF`, refusal reasons/messages, and env names. No external call site is shown in the supplied source.
- `packages/mcp-server/src/reserved-actions.ts` exports `RESERVED_NOTE_ACTIONS`, `reservedActionOf`, and `reservedEmitRefusal` for callers writing through the emit door.
- `packages/mcp-server/src/retain-outbox.ts` exports `RetainOutbox`, `TRANSIENT_RETAIN_REASONS`, `isTransientRetainReason`, `retainBackoffMs`, entry/candidate/options/stats types, and size/attempt/drain defaults.
- `packages/mcp-server/src/retention-plan.ts` exports `retentionFromEnv`, `windowDaysFor`, `planRetention`, policy/census/plan types, day bounds, and `RETENTION_PLAN_NOTE`.
- `packages/mcp-server/src/room-record.ts` exports action constants, `RoomDelivery`, `roomDelivery`, `roomRecordSession`, `RoomLedger`, and `RoomRecorder`.
- `packages/mcp-server/src/room-wake.ts` exports wake limits, `WakeReason`, `SurfaceWake`, `WakeReceipt`, `unwoken`, `roomWakeFresh`, `roomNotice`, `huddleNotice`, `huddleClosedNotice`, and `roomWakeTargets`; it contains helpers only, no service.
- `packages/mcp-server/src/room-watch.ts` exports watch limits, `WatchedThread`, `WatchedMessage`, `WatchSink`, `RoomWatchPorts`, and `RoomWatcher` with `follow`, `resume`, and `stop`.
- `packages/mcp-server/src/route-policy.ts` exports `REST_ROUTE_POLICY`, `MCP_TOOL_POLICY`, `Declaration`, `restDeclaration`, and `toolDeclaration`.

## Contracts

- In `repo-scope.ts`, registry keys and scope repos must already be canonical lowercase `owner/name`; directories must be absolute, NUL-free strings; extra registry fields and cross-repo shared/nested canonical directories fail the whole parse. Unset scopes produce `enforced: false`; set scopes give missing surfaces and `null` surfaces no grants. Path authorization resolves via `resolveContained`, picks the longest containing registered root, then checks grant and named-repo match. Refusals return only a reason code; `repoRefusalPayload` stores a 16-hex-character HMAC digest of the requested value. `describeRepoScope` emits repo names, root counts/existence, grants over all `SURFACES`, and sorted refusal counts, not directory paths.
- In `reserved-actions.ts`, `reservedActionOf` returns null for non-object/array payloads or non-reserved `action`. `reservedEmitRefusal` always refuses reconcile actions through this door, allows the docs-canary action only for its host-job surface acting as itself (or a null caller surface with `isOperator`), otherwise requires an operator whose attributed surface equals its caller surface.
- In `retain-outbox.ts`, entries are keyed by `bank` plus `document_id`; re-enqueue replaces and resets attempts. `enqueue` drops immediately at the attempt ceiling, drops oldest beyond `max`, and appends or compacts through `OutboxFile` when file-backed. `drain` coalesces overlapping calls, consumes no attempt when `allow()` is false, stops mid-pass if it becomes false, deletes on `delivered`/`gone`/`permanent`, otherwise increments attempts, reschedules with capped jittered backoff, and drops at the ceiling. Hydration keeps the last line per key and compacts once.
- In `retention-plan.ts`, invalid env values are collected in `problems` and ignored; valid days are floored and clamped to 1–3650. `planRetention` omits empty kinds, sorts by `beyond_window` descending then kind, and always returns `destructive: false`.
- In `room-record.ts`, `RoomRecorder.record` serializes per thread, writes nothing when `ledger.recorded` returns null, stops appending after abort, and caps remembered threads at 500 by evicting the least recently used.
- In `room-watch.ts`, at most 32 threads are held, evicting oldest; first sight baselines without notices, later replay delivers only messages after the last known id, notices precede marking, and failures reconnect with 1s-doubling backoff capped at 60s.

## Connections

`repo-scope.ts` depends on `node:crypto`, `node:fs`, `node:path`, `scopeRepoId` from `packages/mcp-server/src/event.ts`, and `SURFACES`/`Surface` from `packages/mcp-server/src/types.ts`. `reserved-actions.ts` imports action constants from `@​substrate/ledger` and many sibling modules. `retain-outbox.ts` depends on `OutboxFile`/`outboxBackoffMs` from `packages/mcp-server/src/outbox-file.ts`. `retention-plan.ts` uses `envFlag` and `EVENT_KINDS`. `room-record.ts` takes a `RoomLedger` port; `room-wake.ts` only types `LiveSessionMetadata`; `room-watch.ts` is driven entirely through `RoomWatchPorts`. `route-policy.ts` imports `routeKey` from `packages/mcp-server/src/insights/route.ts`.

## Review notes

Check any new route or tool against `route-policy.ts`: undeclared names return `undefined` from the lookup functions. Check new authoritative ledger actions against all three sets in `reserved-actions.ts`, including host-job and reconcile exceptions. For `repo-scope.ts`, test symlink/`..`/new-path resolution, overlap canonicalization, empty-registry grants, and that no new output field leaks paths. For `retain-outbox.ts`, test attempt counting, replacement, gate-held drains, and compaction after drops. For room code, test abort, null-ledger, replay-boundary, and eviction behaviour.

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
