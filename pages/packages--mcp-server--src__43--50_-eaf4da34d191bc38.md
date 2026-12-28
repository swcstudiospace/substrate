<!-- openwiki:v1 {"module":"packages/mcp-server/src (43/50)","sourcesHash":"aa00cf0ed13beb8b79f7b62d85c804a996e6608620688230249e47b2d8b31325","sourceSha":"ae5e445b4e644224bfea93a486b3ed0bfbbc67e3","sources":["packages/mcp-server/src/rehearsal-env.ts","packages/mcp-server/src/rehearsal-fake-gh.ts","packages/mcp-server/src/rehearsal-skills.ts","packages/mcp-server/src/reinforcement.ts","packages/mcp-server/src/remote-tei-config.ts","packages/mcp-server/src/remote-tei-faults.ts","packages/mcp-server/src/remote-tei-pool.ts","packages/mcp-server/src/remote-tei-route.ts","packages/mcp-server/src/repo-allowlist.ts","packages/mcp-server/src/repo-executor.ts","packages/mcp-server/src/repo-scope.ts","packages/mcp-server/src/reserved-actions.ts","packages/mcp-server/src/retain-outbox.ts","packages/mcp-server/src/retention-plan.ts","packages/mcp-server/src/room-record.ts","packages/mcp-server/src/room-wake.ts"]} -->
# packages/mcp-server/src (43/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice builds isolated rehearsal environments, scopes repository and remote-embedding access, and implements reinforcement, retention, room-recording and reserved-action policy for the MCP server.

## Interface

- `packages/mcp-server/src/rehearsal-env.ts`: `LEDGER_KEYS`, `FIXTURE_ENV_KEYS`, `EXTRA_ENV_ALLOWLIST`, `EXTRA_ENV_KEYS`, `RehearsalEnvError`, `parseExtraEnv`, `assertLoopback`, `assertOperatorAllowed`, `assertDesktopSurfacesAllowed`, `buildRehearsalEnv`, `storesEnvRecord`, `consumerEnvRecord`, `toShellExports`, plus `ScratchPorts`, `ScratchSecrets`, `BuildRehearsalEnvInput`, `TrackerBlockInput`, `ScratchStoresInput`, `ConsumerEnvInput`.
- `packages/mcp-server/src/rehearsal-fake-gh.ts`: `FakePr`, `FakeGhState`, `FakeGhResult`, `EMPTY_STATE`, `FAKE_GH_MODULE`, `fakeGh`, `readState`, `writeState`, `OWNERLESS_LOCK_GRACE_MS`, `StateLockIo`, `lockIsStale`, `acquireStateLock`, `runFakeGh`, `fakeGhScript`.
- `packages/mcp-server/src/rehearsal-skills.ts`: `FIXTURE_REPO`, `SEED_SKILL`, `SkillsFixture`, `skillsPaths`, `buildSkillsFixture`, `removeSkillsFixture`.
- `packages/mcp-server/src/reinforcement.ts`: `ReinforceCandidate`, `ReinforceClass`, `ReinforceOptions`, `DueReinforcement`, `dueReinforcements`.
- `packages/mcp-server/src/remote-tei-config.ts`: `RemoteTeiConfig`, `RemoteTeiRefusal`, `RemoteTeiResult`, `parseRemoteTeiConfig`, `remoteToTeiConfig`; `packages/mcp-server/src/remote-tei-route.ts`: `EmbedTarget`, `isRemoteTeiGateOn`, `resolveEmbedTarget`.
- `packages/mcp-server/src/remote-tei-faults.ts`: `REMOTE_TEI_MAX_ATTEMPTS`, `REMOTE_TEI_BACKOFF_BASE_MS`, `REMOTE_TEI_BACKOFF_CAP_MS`, `REMOTE_TEI_FAULT_POLICY`, `RemoteFaultClass`, `RemoteFaultDisposition`, `RemoteFaultPolicy`, `RemoteFault`, `retryAfterMsFromValue`, `classifyRemoteFault`, `remoteTeiBackoffMs`, `remoteTeiRetryDelayMs`, `isRemoteTeiTerminal`, `describeRemoteFault`.
- `packages/mcp-server/src/remote-tei-pool.ts`: `REMOTE_TEI_ENV_VAR`, `REMOTE_TEI_ENV_ON`, `REMOTE_POOL_SIZE_MIN`, `REMOTE_POOL_SIZE_MAX`, `RemotePoolOptions`, `RemotePool`, `createRemotePool`.
- `packages/mcp-server/src/repo-allowlist.ts`: `REPO_ALLOWLIST_ENV`, `RepoAllowlist`, `RepoGrant`, `RepoNotAllowedError`, `CredentialScopeError`, `EMPTY_REPO_ALLOWLIST`, `repoAllowlistFromEnv`, `allowlistFor`, `assertRepoAllowed`, `credentialValue`, `describeRepoAllowlist`.
- `packages/mcp-server/src/repo-scope.ts`: `REPO_REGISTRY_ENV`, `REPO_SCOPES_ENV`, `RepoRegistration`, `RepoScope`, `REPO_SCOPE_OFF`, `RepoRefusalReason`, `REPO_REFUSAL_MESSAGES`, `RepoGate`, `RepoScopeRefusal`, `parseRepoRegistry`, `parseRepoScopes`, `repoScopeFromEnv`, `resolveContained`, `realDirectoryOrNull`, `locateRepoPath`, `isGrantedAllRepos`, `isGranted`, `grantedRepos`, `authorizeRepo`, `authorizeRepoPath`, `refusalDigest`, `repoRefusalPayload`, `rowsInGrant`, `isSurfaceName`, `describeRepoScope`.
- `packages/mcp-server/src/repo-executor.ts`: `ScopedGitResult`, `ScopedGitRunner`, `ScopedGitRequest`, `ScopedSession`, `ScopedLocation`, `ScopedGitOutcome`, `defaultScopedGitRunner`, `scopedGit`, which calls the allowlist and scope checks before invoking the runner.
- `packages/mcp-server/src/reserved-actions.ts`: `RESERVED_NOTE_ACTIONS`, `reservedActionOf`, `reservedEmitRefusal`.
- `packages/mcp-server/src/retain-outbox.ts`: `TRANSIENT_RETAIN_REASONS`, `isTransientRetainReason`, `RetainOutboxEntry`, `RetainOutboxCandidate`, `RetainDropCause`, `RetainDeliveryOutcome`, `RetainOutboxOptions`, `RetainOutboxStats`, `DEFAULT_RETAIN_OUTBOX_MAX`, `DEFAULT_RETAIN_MAX_ATTEMPTS`, `DEFAULT_RETAIN_DRAIN_MS`, `retainBackoffMs`, `RetainOutbox`.
- `packages/mcp-server/src/retention-plan.ts`: `RETENTION_DEFAULT_DAYS`, `RETENTION_MIN_DAYS`, `RETENTION_MAX_DAYS`, `RetentionPolicy`, `retentionFromEnv`, `windowDaysFor`, `KindCensus`, `RetentionPlanRow`, `RetentionPlan`, `RETENTION_PLAN_NOTE`, `planRetention`.
- `packages/mcp-server/src/room-record.ts`: `ROOM_MESSAGE_ACTION`, `ROOM_POST_ACTION`, `ROOM_POST_FAILED_ACTION`, `ROOM_WAKE_ACTION`, `ROOM_WATCH_ACTION`, `ROOM_WATCHED_ACTION`, `ROOM_WATCH_SESSION`, `ROOM_RECORD_BUDGET_MS`, `ROOM_RECORD_THREADS_MAX`, `ROOM_RECORD_IDS_MAX`, `RoomDelivery`, `roomDelivery`, `roomRecordSession`, `RoomLedger`, `RoomRecorder`; `packages/mcp-server/src/room-wake.ts`: `ROOM_WAKE_SESSIONS_MAX`, `ROOM_WAKE_BUDGET_MS`, `ROOM_WAKE_FRESH_MS`, `WakeReason`, `SurfaceWake`, `WakeReceipt`, `unwoken`, `roomWakeFresh`, `roomNotice`, `huddleNotice`, `huddleClosedNotice`, `roomWakeTargets`.

## Contracts

- `buildRehearsalEnv` copies only `PATH`, `HOME` and `BUN_*` keys from `parentEnv`, sets loopback host and scratch store values, and throws `RehearsalEnvError` for unknown surfaces, operator or desktop surfaces without tokens, missing tokens, non-loopback tracker or store URLs, fixture keys outside `FIXTURE_ENV_KEYS`, fixture paths outside `runDir`, a leftover `skills/mirror.git/HEAD` without a fixture, and extra-env entries failing `parseExtraEnv`. `parseExtraEnv` throws for malformed entries, non-allowlisted keys via `Object.hasOwn`, values failing the per-key `RegExp`, and duplicates.
- `fakeGh` records every argv in `state.calls`, supports only `pr create`, `pr view` and `pr list`, and returns non-zero codes for missing flags, repo mismatch, duplicate open PRs, or missing refs when `state.origin` is set. `acquireStateLock` retries for 5,000 ms, reclaims only locks judged stale by `lockIsStale`, and its release function re-reads the pid file before removing the lock directory. `readState` returns the empty state on any read or parse failure.
- `buildSkillsFixture` deletes and recreates `skills` and `skills-fixture` under an absolute `runDir`, throws if derived paths escape it, and `removeSkillsFixture` throws if either path still exists afterwards.
- `dueReinforcements` includes only candidates whose class exists, whose utility is at least `minUtility` (default `0.6`), whose `decayFactor` lies in [`floor` default `0.82`, `dueBelow` default `0.9`], and whose last scheduling is at least `cooldownMs` old (default 7 days); it sorts by factor then id and slices to `limit` (default `20`).
- `parseRemoteTeiConfig` returns `disabled` for an unset or blank URL, `refused` for an unparsable URL, a non-`https:` scheme or a missing key, and `refused-overlap` for a loopback hostname on port `8080`; otherwise it trims trailing slashes and includes `model` or `dim` only when present or valid in `1..8192`. `classifyRemoteFault` never throws, walks `cause` links for at most four hops, classifies by reason, status, code, name, then message, and defaults to `transport`; every `RemoteFault` has `mayCacheWrite: false`. `createRemotePool` throws unless the gate value is `on`, `size` is an integer in `1..64`, `idleTimeoutMs` is positive and finite, and an API key is paired with an `https:` URL; after `close()`, methods return `{ ok: false, reason: "breaker-open" }` without calling members.
- `repoAllowlistFromEnv` returns the empty allowlist for unset or blank input and a problem for invalid JSON, non-object JSON, empty session ids, non-canonical repo ids or invalid credential variable names. `assertRepoAllowed` throws the same `RepoNotAllowedError` for unknown and disallowed repos; `credentialValue` throws `CredentialScopeError` when `repoId` differs from `grant.repo`. `scopedGit` returns `{ ok: false, reason }` before calling the runner when session grants, registration, path location, surface grant or named-versus-located repo checks fail, and only then passes `GIT_CEILING_DIRECTORIES` and any `SUBSTRATE_REPO_CREDENTIAL` to the runner.
- `parseRepoRegistry` returns a problem for non-canonical keys, extra fields, non-absolute or NUL-containing directories, and directories shared or nested across repos. `repoScopeFromEnv` returns `enforced: false` when `SUBSTRATE_REPO_SCOPES` is undefined. `resolveContained` returns `null` for relative or NUL-containing paths; `locateRepoPath` picks the deepest matching registered root.
- `reservedActionOf` returns `null` for non-object payloads or actions outside `RESERVED_NOTE_ACTIONS`. `reservedEmitRefusal` returns a `reserved-action` string for reconcile actions for every caller, for host-job actions unless caller and surface both match or the caller is an untokened operator, for non-operators, and for operators attributing to another surface; otherwise `null`.
- `RetainOutbox.enqueue` replaces any entry for the same bank and document, drops the oldest with `outbox-full` past `max`, and calls `onDrop` with `exhausted` when `attempts` reaches `maxAttempts`. `drain` shares one in-flight pass, skips without consuming attempts when `allow()` is false, and deletes entries on `delivered`, `gone` or `permanent` outcomes.
- `retentionFromEnv` records ignored settings in `problems` and clamps day values to `1..3650`; `planRetention` omits kinds with zero total and sets `destructive: false`.
- `RoomRecorder.record` serialises writes per thread through a promise lane, writes nothing when `ledger.recorded` returns `null`, stops appending when the `AbortSignal` is aborted, and evicts least-recently-used threads past `ROOM_RECORD_THREADS_MAX`. `roomWakeTargets` filters by recipient surface, sorts by last-seen then session id, and slices to `ROOM_WAKE_SESSIONS_MAX`.

## Connections

- `packages/mcp-server/src/rehearsal-env.ts` depends on `node:crypto`, `node:fs`, `node:path`, `node:url`, `tokenEnvName` from `packages/mcp-server/src/config.ts`, and `SURFACES`, `isSwarmSurface`, `Surface` from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/rehearsal-skills.ts` depends on `node:child_process`, `node:fs`, `node:path`, `node:url`, `FIXTURE_ENV_KEYS` from `packages/mcp-server/src/rehearsal-env.ts`, and `EMPTY_STATE`, `fakeGhScript`, `writeState` from `packages/mcp-server/src/rehearsal-fake-gh.ts`, which itself depends on `node:fs`, `node:path`, `zod` and `Bun.spawnSync`.
- `packages/mcp-server/src/reinforcement.ts` depends on `decayFactor` from `packages/mcp-server/src/recall-decay.ts`. `packages/mcp-server/src/remote-tei-config.ts` depends on `DEFAULT_TEI_BATCH`, `DEFAULT_TEI_TIMEOUT_MS`, `TeiConfig` from `packages/mcp-server/src/config.ts`; `packages/mcp-server/src/remote-tei-faults.ts` depends on the `TeiReason` type from `packages/mcp-server/src/planes/tei.ts` and `isRecord` from `packages/mcp-server/src/corpus/validate.ts`; `packages/mcp-server/src/remote-tei-pool.ts` depends on `createTeiClient`, `MAX_TEXTS_PER_CALL` and Tei types from `packages/mcp-server/src/planes/tei.ts`.
- `packages/mcp-server/src/repo-allowlist.ts` and `packages/mcp-server/src/repo-scope.ts` depend on `scopeRepoId` from `packages/mcp-server/src/event.ts`; `repo-scope.ts` also depends on `node:crypto`, `node:fs`, `node:path` and `SURFACES` from `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/repo-executor.ts` depends on `node:child_process`, `node:path`, and both repo modules.
- `packages/mcp-server/src/reserved-actions.ts` imports action constants from `@​substrate/ledger` and from `cross-layer-reconcile.ts`, `corpus/slo.ts`, `corpus/root.ts`, `memory-forget.ts`, `loop-actions-queue.ts`, `steering-messaging.ts`, `loop-htil-bus.ts`, `loop-conformance.ts`, `reanchor-plan.ts`, `session-events.ts`, `session-rollback.ts`, `loop-phase-checkpoint.ts`, `event-ack.ts`, `consumer-checkpoint.ts`, `consumer-registry.ts`, `verdict-graph.ts`, `gate-precedent.ts`, `diff-risk.ts`, `failure-modes.ts`, `loop-budget.ts`, `loop-dependencies.ts`, `programme-graph.ts`, `subgraph-library.ts`, `loop-health.ts`, `aggregate-lease.ts`, `drills.ts`, `event-gate.ts`, `event-schema.ts`, `steering-phase.ts`, `huddle.ts` and `room-record.ts` under `packages/mcp-server/src/`.
- `packages/mcp-server/src/retain-outbox.ts` depends on `node:crypto` and `OutboxFile`, `outboxBackoffMs` from `packages/mcp-server/src/outbox-file.ts`. `packages/mcp-server/src/retention-plan.ts` depends on `envFlag` from `packages/mcp-server/src/env-flag.ts` and `EVENT_KINDS` from `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/room-record.ts` depends on `RoomMessage` from `packages/mcp-server/src/delta-rooms.ts`; `packages/mcp-server/src/room-wake.ts` depends on `LiveSessionMetadata` from `packages/mcp-server/src/planning/steering-sessions-store.ts`.

## Review notes

- Check any change to allowlists (`EXTRA_ENV_ALLOWLIST`, `FIXTURE_ENV_KEYS`, `INHERITED_ENV_NAMES`, `TRANSIENT_RETAIN_REASONS`, `RESERVED_NOTE_ACTIONS`) against every key or action the emitting and reading code now uses, since unlisted values are refused or dropped.
- Check error paths keep values out of messages: several throw sites slice or omit values, name only keys, surfaces, hosts or reason codes, and `describeRepoAllowlist`, `describeRepoScope` and `describeRemoteFault` expose names, counts and classes only.
- Check boundary arithmetic: `dueBelow`/`floor` inclusivity, pool shard slicing and reassembly order, backoff caps and `Retry-After` clamping, retention clamping, and outbox bound and attempt-ceiling handling at exactly `max` and `maxAttempts`.
- Check concurrency changes in `acquireStateLock`, `RetainOutbox.drain` and `RoomRecorder.record` for lost updates, double delivery, or removal of another owner's lock or entry, and check `close()` in the pool for calls admitted after closing begins.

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

- `packages/mcp-server/src/rehearsal-env.ts`
- `packages/mcp-server/src/rehearsal-fake-gh.ts`
- `packages/mcp-server/src/rehearsal-skills.ts`
- `packages/mcp-server/src/reinforcement.ts`
- `packages/mcp-server/src/remote-tei-config.ts`
- `packages/mcp-server/src/remote-tei-faults.ts`
- `packages/mcp-server/src/remote-tei-pool.ts`
- `packages/mcp-server/src/remote-tei-route.ts`
- `packages/mcp-server/src/repo-allowlist.ts`
- `packages/mcp-server/src/repo-executor.ts`
- `packages/mcp-server/src/repo-scope.ts`
- `packages/mcp-server/src/reserved-actions.ts`
- `packages/mcp-server/src/retain-outbox.ts`
- `packages/mcp-server/src/retention-plan.ts`
- `packages/mcp-server/src/room-record.ts`
- `packages/mcp-server/src/room-wake.ts`
