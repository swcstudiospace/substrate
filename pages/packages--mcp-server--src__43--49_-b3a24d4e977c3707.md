<!-- openwiki:v1 {"module":"packages/mcp-server/src (43/49)","sourcesHash":"8ce1140f380bb8482184665985e0a0151dcd089f03885fb8c8079b390c84d58b","sourceSha":"19db5a78223694b016a0ad0871b2e3a13f70070d","sources":["packages/mcp-server/src/repo-scope.ts","packages/mcp-server/src/reserved-actions.ts","packages/mcp-server/src/retain-outbox.ts","packages/mcp-server/src/retention-plan.ts","packages/mcp-server/src/room-record.ts","packages/mcp-server/src/room-wake.ts","packages/mcp-server/src/room-watch.ts","packages/mcp-server/src/route-policy.ts"]} -->
# packages/mcp-server/src (43/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements repository-scoped authorization, reserved ledger-action gating, retain-retry and retention planning, and room delivery, wake, and watch bookkeeping.

## Interface (exported names and what calls them)

- `packages/mcp-server/src/repo-scope.ts` exports `REPO_REGISTRY_ENV`, `REPO_SCOPES_ENV`, `RepoRegistration`, `RepoScope`, `REPO_SCOPE_OFF`, `RepoRefusalReason`, `REPO_REFUSAL_MESSAGES`, `RepoGate`, `RepoScopeRefusal`, `ParseOutcome<​T>`, `parseRepoRegistry`, `parseRepoScopes`, `repoScopeFromEnv`, `resolveContained`, `realDirectoryOrNull`, `locateRepoPath`, `isGrantedAllRepos`, `isGranted`, `grantedRepos`, `authorizeRepo`, `authorizeRepoPath`, `refusalDigest`, `repoRefusalPayload`, `rowsInGrant`, `isSurfaceName`, `RepoScopeRegistryEntry`, `RepoScopeGrantEntry`, `RepoScopeRefusalCounts`, `RepoScopeDescription`, `describeRepoScope`, and re-exports `scopeRepoId`.
- `packages/mcp-server/src/reserved-actions.ts` exports `RESERVED_NOTE_ACTIONS`, `reservedActionOf`, and `reservedEmitRefusal`; internally it also builds `HOST_JOB_ACTIONS` and `RECONCILE_ACTIONS`.
- `packages/mcp-server/src/retain-outbox.ts` exports `TRANSIENT_RETAIN_REASONS`, `isTransientRetainReason`, `RetainOutboxEntry`, `RetainOutboxCandidate`, `RetainDropCause`, `RetainDeliveryOutcome`, `RetainOutboxOptions`, `RetainOutboxStats`, `DEFAULT_RETAIN_OUTBOX_MAX`, `DEFAULT_RETAIN_MAX_ATTEMPTS`, `DEFAULT_RETAIN_DRAIN_MS`, `retainBackoffMs`, and `RetainOutbox`.
- `packages/mcp-server/src/retention-plan.ts` exports `RETENTION_DEFAULT_DAYS`, `RETENTION_MIN_DAYS`, `RETENTION_MAX_DAYS`, `RetentionPolicy`, `retentionFromEnv`, `windowDaysFor`, `KindCensus`, `RetentionPlanRow`, `RetentionPlan`, `RETENTION_PLAN_NOTE`, and `planRetention`.
- `packages/mcp-server/src/room-record.ts` exports room action and limit constants, `RoomDelivery`, `roomDelivery`, `roomRecordSession`, `RoomLedger`, and `RoomRecorder`.
- `packages/mcp-server/src/room-wake.ts` exports wake limits, `WakeReason`, `SurfaceWake`, `WakeReceipt`, `unwoken`, `roomWakeFresh`, `roomNotice`, `huddleNotice`, `huddleClosedNotice`, and `roomWakeTargets`.
- `packages/mcp-server/src/room-watch.ts` exports watch limits, `WatchedThread`, `WatchedMessage`, `WatchSink`, `RoomWatchPorts`, and `RoomWatcher`.
- `packages/mcp-server/src/route-policy.ts` exports `Declaration`, `REST_ROUTE_POLICY`, `MCP_TOOL_POLICY`, `restDeclaration`, and `toolDeclaration`.
- No external call sites are shown in the supplied sources; visible internal use is `RetainOutbox` constructing `OutboxFile`, `RoomRecorder` using its injected `RoomLedger`, and `RoomWatcher` using its injected `RoomWatchPorts`.

## Contracts (invariants and failure behaviour the code enforces)

- `packages/mcp-server/src/repo-scope.ts`: `parseRepoRegistry` returns a problem for invalid JSON, non-object input, non-canonical registry keys, non-object entries, extra fields, non-string directory lists, non-absolute or NUL-containing directories, and cross-repository shared or nested canonical directories; unset or blank input returns an empty registry. `parseRepoScopes` rejects unknown surfaces, non-list values, and non-canonical repository names. `repoScopeFromEnv` returns `enforced: false` when scopes are undefined and `enforced: true` when scopes parse. `resolveContained` returns `null` for relative or NUL paths and for paths with no existing ancestor, otherwise it resolves through the nearest existing ancestor. `locateRepoPath` returns `null` when no registered real directory contains the target, otherwise the longest matching root wins. `authorizeRepo` and `authorizeRepoPath` return refusal objects with reason codes `repo-not-granted`, `path-not-registered`, or `path-repo-mismatch` in the cases coded; when `enforced` is false they return the coded pass-through shapes. `isGranted` and `isGrantedAllRepos` return `false` for anonymous callers when enforced. `repoRefusalPayload` returns `route`, `reason`, and `requested_sha256` from `refusalDigest`, not the raw requested string. `rowsInGrant` drops rows whose `repo` is `null` when enforced.
- `packages/mcp-server/src/reserved-actions.ts`: `reservedActionOf` returns `null` for non-object, array, missing-action, non-string-action, and non-reserved payloads. `reservedEmitRefusal` always refuses reconcile actions, restricts the host-job action to the matching caller and attributed surface or to a null-caller operator case, refuses non-operators for other reserved actions, and refuses an operator when a non-null caller surface differs from the attributed surface; otherwise it returns `null`.
- `packages/mcp-server/src/retain-outbox.ts`: `enqueue` replaces an existing entry for the same bank and document key, starts `attempts` at `1`, schedules with `retainBackoffMs(0, random)`, immediately drops with `exhausted` when `attempts >= maxAttempts`, and drops oldest entries with `outbox-full` past `max`. `drain` shares one in-flight pass, skips without consuming attempts when `allow()` is false, stops mid-pass when `allow()` becomes false, deletes entries on `delivered`, `gone`, or `permanent`, converts thrown delivery errors into transient outcomes, increments attempts and reschedules on transient outcomes, and drops with `exhausted` at the attempt ceiling. `forget` deletes by bank and document key and compacts when it removed an entry. `abandonAll` clears all entries and reports each as `abandoned`. `durable` returns `this.file?.durable ?? false`.
- `packages/mcp-server/src/retention-plan.ts`: `retentionFromEnv` enables only trimmed case-insensitive `on`, records problems for invalid default days and invalid per-kind JSON or values, ignores unknown kinds with a problem entry, and clamps accepted day values to `RETENTION_MIN_DAYS` through `RETENTION_MAX_DAYS`. `planRetention` omits zero-total kinds, sorts by descending `beyond_window` then ascending kind, and returns `destructive: false`.
- `packages/mcp-server/src/room-record.ts`: `RoomRecorder.record` resolves immediately for empty input, serializes work per thread through a lane promise, writes nothing when `ledger.recorded` returns `null`, appends only ids not in the merged known set, stops appending when `cutoff` is aborted, keeps only the current read's noted ids per thread, and evicts least-recently-used thread entries past `ROOM_RECORD_THREADS_MAX`.
- `packages/mcp-server/src/room-wake.ts`: `roomWakeFresh` requires a defined `last_seen_at` within `ROOM_WAKE_FRESH_MS`; `roomWakeTargets` filters to recipient surfaces, sorts by most recent sighting then `session_id`, and slices to `ROOM_WAKE_SESSIONS_MAX`. The notice builders construct strings from graph, huddle, and sender arguments.
- `packages/mcp-server/src/room-watch.ts`: `RoomWatcher.follow` and `resume` hold at most `ROOM_WATCH_THREADS_MAX` threads and abort the oldest held watch when over the cap. `resume` retries reading watched threads with backoff until non-null or stopped. `keep` reconnects with capped exponential backoff. `connect` throws when `seen` returns `null`, treats first-time threads as a baseline, otherwise delivers only messages after the last known id, and aborts the connection when a step fails. `deliver` notices once per sender in a batch and marks each message after its notice succeeds. `stop` aborts all controllers and awaits running work.
- `packages/mcp-server/src/route-policy.ts`: `toolDeclaration` returns the stored declaration or `undefined` for an unlisted tool. `restDeclaration` returns the stored declaration or `undefined` for an unlisted route key. The policy records themselves store `repo-gated` declarations with a `by` string or `global` declarations with a `reason` string.

## Connections (what it depends on)

- `packages/mcp-server/src/repo-scope.ts` imports Node `node:crypto`, `node:fs`, and `node:path`, plus `scopeRepoId` from `packages/mcp-server/src/event.ts` and `SURFACES` and `Surface` from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/reserved-actions.ts` imports action constants from `@​substrate/ledger` and from many sibling modules under `packages/mcp-server/src`, including `cross-layer-reconcile.ts`, `corpus/slo.ts`, `corpus/root.ts`, `memory-forget.ts`, `loop-actions-queue.ts`, `steering-messaging.ts`, `loop-htil-bus.ts`, `loop-conformance.ts`, `reanchor-plan.ts`, `session-events.ts`, `session-rollback.ts`, `loop-phase-checkpoint.ts`, `event-ack.ts`, `consumer-checkpoint.ts`, `consumer-registry.ts`, `verdict-graph.ts`, `gate-precedent.ts`, `diff-risk.ts`, `failure-modes.ts`, `loop-budget.ts`, `loop-dependencies.ts`, `programme-graph.ts`, `subgraph-library.ts`, `loop-health.ts`, `aggregate-lease.ts`, `drills.ts`, `event-gate.ts`, `event-schema.ts`, `steering-phase.ts`, `huddle.ts`, and `room-record.ts`.
- `packages/mcp-server/src/retain-outbox.ts` imports `randomBytes` from `node:crypto` and `OutboxFile` and `outboxBackoffMs` from `packages/mcp-server/src/outbox-file.ts`.
- `packages/mcp-server/src/retention-plan.ts` imports `EVENT_KINDS` from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/room-record.ts` imports the `RoomMessage` type from `packages/mcp-server/src/delta-rooms.ts`.
- `packages/mcp-server/src/room-wake.ts` imports the `LiveSessionMetadata` type from `packages/mcp-server/src/planning/steering-sessions-store.ts`.
- `packages/mcp-server/src/room-watch.ts` shows no imports in the supplied source.
- `packages/mcp-server/src/route-policy.ts` imports `routeKey` from `packages/mcp-server/src/insights/route.ts`.

## Review notes (what to check when it changes)

- Check that any new refusal reason is added consistently to `RepoRefusalReason` and `REPO_REFUSAL_MESSAGES` in `packages/mcp-server/src/repo-scope.ts`, and that registry parsing still rejects overlapping directories across repositories.
- Check that changes to `authorizeRepo`, `authorizeRepoPath`, `locateRepoPath`, and `resolveContained` preserve the null, mismatch, and not-registered branches and the longest-root choice.
- Check that additions to `RESERVED_NOTE_ACTIONS` in `packages/mcp-server/src/reserved-actions.ts` also consider the special `HOST_JOB_ACTIONS` and `RECONCILE_ACTIONS` branches in `reservedEmitRefusal`.
- Check that `packages/mcp-server/src/retain-outbox.ts` still keys entries by bank and document, rechecks entry identity during `drain`, and routes every give-up through `onDrop` with the intended cause.
- Check that `packages/mcp-server/src/retention-plan.ts` remains read-only in its returned shape and that invalid environment values append to `problems` instead of changing the computed windows.
- Check that `packages/mcp-server/src/room-record.ts` still avoids appending when the ledger cannot report recorded ids, and that `packages/mcp-server/src/room-watch.ts` still baselines first-seen threads and delivers only messages after the last known id.
- Check that every new route or tool name is either present in `packages/mcp-server/src/route-policy.ts` or intentionally returns `undefined` from `restDeclaration` or `toolDeclaration`.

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
