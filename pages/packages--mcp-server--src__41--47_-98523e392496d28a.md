<!-- openwiki:v1 {"module":"packages/mcp-server/src (41/47)","sourcesHash":"d8a3078b9b7d45be6dc529647c44098f1a5a9cfc65a2345e6b2bcb3dbc899067","sourceSha":"cc0434d147a8ff7badc3478a45aa8331e0d129ca","sources":["packages/mcp-server/src/rehearsal-env.ts","packages/mcp-server/src/rehearsal-fake-gh.ts","packages/mcp-server/src/rehearsal-skills.ts","packages/mcp-server/src/reinforcement.ts","packages/mcp-server/src/remote-tei-config.ts","packages/mcp-server/src/remote-tei-faults.ts","packages/mcp-server/src/remote-tei-pool.ts","packages/mcp-server/src/remote-tei-route.ts","packages/mcp-server/src/repo-allowlist.ts","packages/mcp-server/src/repo-executor.ts","packages/mcp-server/src/repo-scope.ts","packages/mcp-server/src/reserved-actions.ts","packages/mcp-server/src/retain-outbox.ts","packages/mcp-server/src/retention-plan.ts","packages/mcp-server/src/room-record.ts","packages/mcp-server/src/room-wake.ts","packages/mcp-server/src/room-watch.ts"]} -->
# packages/mcp-server/src (41/47)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` builds isolated rehearsal environments and fixtures, routes and classifies remote TEI embedding traffic, enforces per-surface and per-session repository scope, guards reserved ledger actions, and records room, retention, reinforcement, and retain-outbox state.

## Interface (exported names and what calls them)

- `packages/mcp-server/src/rehearsal-env.ts`: `LEDGER_KEYS`, `FIXTURE_ENV_KEYS`, `EXTRA_ENV_ALLOWLIST`, `EXTRA_ENV_KEYS`, `RehearsalEnvError`, `parseExtraEnv`, `ScratchPorts`, `ScratchSecrets`, `BuildRehearsalEnvInput`, `TrackerBlockInput`, `assertLoopback`, `assertOperatorAllowed`, `assertDesktopSurfacesAllowed`, `buildRehearsalEnv`, `ScratchStoresInput`, `ConsumerEnvInput`, `storesEnvRecord`, `consumerEnvRecord`, `toShellExports`. No caller is shown in the given sources except internal use of `parseExtraEnv` by `buildRehearsalEnv` and of the assertion helpers by both.
- `packages/mcp-server/src/rehearsal-fake-gh.ts`: `FakePr`, `FakeGhState`, `FakeGhResult`, `EMPTY_STATE`, `FAKE_GH_MODULE`, `fakeGh`, `readState`, `writeState`, `OWNERLESS_LOCK_GRACE_MS`, `StateLockIo`, `lockIsStale`, `acquireStateLock`, `runFakeGh`, `fakeGhScript`. `runFakeGh` calls `acquireStateLock`, `readState`, `fakeGh`, and `writeState`.
- `packages/mcp-server/src/rehearsal-skills.ts`: `FIXTURE_REPO`, `SEED_SKILL`, `SkillsFixture`, `skillsPaths`, `buildSkillsFixture`, `removeSkillsFixture`. `buildSkillsFixture` calls `fakeGhScript` and `writeState` from `packages/mcp-server/src/rehearsal-fake-gh.ts`.
- `packages/mcp-server/src/reinforcement.ts`: `ReinforceCandidate`, `ReinforceClass`, `ReinforceOptions`, `DueReinforcement`, `dueReinforcements`.
- `packages/mcp-server/src/remote-tei-config.ts`: `RemoteTeiConfig`, `RemoteTeiRefusal`, `RemoteTeiResult`, `parseRemoteTeiConfig`, `remoteToTeiConfig`.
- `packages/mcp-server/src/remote-tei-faults.ts`: `REMOTE_TEI_MAX_ATTEMPTS`, `REMOTE_TEI_BACKOFF_BASE_MS`, `REMOTE_TEI_BACKOFF_CAP_MS`, `RemoteFaultClass`, `RemoteFaultDisposition`, `RemoteFaultPolicy`, `REMOTE_TEI_FAULT_POLICY`, `RemoteFault`, `retryAfterMsFromValue`, `classifyRemoteFault`, `remoteTeiBackoffMs`, `remoteTeiRetryDelayMs`, `isRemoteTeiTerminal`, `describeRemoteFault`.
- `packages/mcp-server/src/remote-tei-pool.ts`: `REMOTE_TEI_ENV_VAR`, `REMOTE_TEI_ENV_ON`, `REMOTE_POOL_SIZE_MIN`, `REMOTE_POOL_SIZE_MAX`, `RemotePoolOptions`, `RemotePool`, `createRemotePool`.
- `packages/mcp-server/src/remote-tei-route.ts`: `EmbedTarget`, `isRemoteTeiGateOn`, `resolveEmbedTarget`.
- `packages/mcp-server/src/repo-allowlist.ts`: `REPO_ALLOWLIST_ENV`, `RepoAllowlist`, `RepoGrant`, `RepoNotAllowedError`, `CredentialScopeError`, `EMPTY_REPO_ALLOWLIST`, `RepoAllowlistParse`, `repoAllowlistFromEnv`, `allowlistFor`, `assertRepoAllowed`, `credentialValue`, `RepoAllowlistSessionEntry`, `RepoAllowlistDescription`, `describeRepoAllowlist`. `packages/mcp-server/src/repo-executor.ts` calls `assertRepoAllowed` and `credentialValue`.
- `packages/mcp-server/src/repo-executor.ts`: `ScopedGitResult`, `ScopedGitRunner`, `ScopedGitRequest`, `ScopedSession`, `ScopedLocation`, `ScopedGitOutcome`, `defaultScopedGitRunner`, `scopedGit`. `scopedGit` calls helpers from `packages/mcp-server/src/repo-allowlist.ts` and `packages/mcp-server/src/repo-scope.ts`.
- `packages/mcp-server/src/repo-scope.ts`: `REPO_REGISTRY_ENV`, `REPO_SCOPES_ENV`, `RepoRegistration`, `RepoScope`, `REPO_SCOPE_OFF`, `RepoRefusalReason`, `REPO_REFUSAL_MESSAGES`, `RepoGate`, `RepoScopeRefusal`, `ParseOutcome`, `parseRepoRegistry`, `parseRepoScopes`, `repoScopeFromEnv`, `resolveContained`, `realDirectoryOrNull`, `locateRepoPath`, `isGranted`, `grantedRepos`, `authorizeRepo`, `authorizeRepoPath`, `refusalDigest`, `repoRefusalPayload`, `rowsInGrant`, `isSurfaceName`, `RepoScopeRegistryEntry`, `RepoScopeGrantEntry`, `RepoScopeRefusalCounts`, `RepoScopeDescription`, `describeRepoScope`, plus re-exported `scopeRepoId`.
- `packages/mcp-server/src/reserved-actions.ts`: `RESERVED_NOTE_ACTIONS`, `reservedActionOf`, `reservedEmitRefusal`.
- `packages/mcp-server/src/retain-outbox.ts`: `TRANSIENT_RETAIN_REASONS`, `isTransientRetainReason`, `RetainOutboxEntry`, `RetainOutboxCandidate`, `RetainDropCause`, `RetainDeliveryOutcome`, `RetainOutboxOptions`, `RetainOutboxStats`, `DEFAULT_RETAIN_OUTBOX_MAX`, `DEFAULT_RETAIN_MAX_ATTEMPTS`, `DEFAULT_RETAIN_DRAIN_MS`, `retainBackoffMs`, `RetainOutbox`.
- `packages/mcp-server/src/retention-plan.ts`: `RETENTION_DEFAULT_DAYS`, `RETENTION_MIN_DAYS`, `RETENTION_MAX_DAYS`, `RetentionPolicy`, `retentionFromEnv`, `windowDaysFor`, `KindCensus`, `RetentionPlanRow`, `RetentionPlan`, `RETENTION_PLAN_NOTE`, `planRetention`.
- `packages/mcp-server/src/room-record.ts`: `ROOM_MESSAGE_ACTION`, `ROOM_POST_ACTION`, `ROOM_POST_FAILED_ACTION`, `ROOM_WAKE_ACTION`, `ROOM_WATCH_ACTION`, `ROOM_WATCHED_ACTION`, `ROOM_WATCH_SESSION`, `ROOM_RECORD_BUDGET_MS`, `ROOM_RECORD_THREADS_MAX`, `ROOM_RECORD_IDS_MAX`, `RoomDelivery`, `roomDelivery`, `roomRecordSession`, `RoomLedger`, `RoomRecorder`.
- `packages/mcp-server/src/room-wake.ts`: `ROOM_WAKE_SESSIONS_MAX`, `ROOM_WAKE_BUDGET_MS`, `roomNotice`, `roomWakeTargets`.
- `packages/mcp-server/src/room-watch.ts`: `ROOM_WATCH_THREADS_MAX`, `ROOM_WATCH_BACKOFF_MIN_MS`, `ROOM_WATCH_BACKOFF_MAX_MS`, `WatchedThread`, `WatchedMessage`, `WatchSink`, `RoomWatchPorts`, `RoomWatcher`. Its behaviour is driven through the injected `RoomWatchPorts` object.

## Contracts (invariants and failure behaviour the code enforces)

- `buildRehearsalEnv` in `packages/mcp-server/src/rehearsal-env.ts` throws `RehearsalEnvError` for unknown surfaces, an operator outside `surfaces` or a swarm operator, desktop surfaces outside `surfaces`, missing surface tokens, non-loopback store or tracker URLs, fixture keys outside `FIXTURE_ENV_KEYS`, fixture paths outside `runDir`, a non-`file:​//` fixture remote, and a leftover `skills/mirror.git/HEAD` when no fixture is supplied. `parseExtraEnv` throws for malformed entries, non-allowlisted keys via `Object.hasOwn`, values failing the key's regex, and duplicate keys. `assertLoopback` accepts only `127.0.0.1`, `::1`, and `localhost`.
- `fakeGh` in `packages/mcp-server/src/rehearsal-fake-gh.ts` records every argv in `state.calls`, returns code `2` for unsupported commands and missing required flags, code `1` for repo mismatch, duplicate open PR, missing refs, and unknown PR on `view`. `readState` returns `{ next: 1, prs: [], calls: [] }` on any read or parse failure. `writeState` writes a pid-suffixed temp file then renames. `acquireStateLock` throws `fake gh state lock busy` after 5,000 ms and releases only a lock whose pid file still holds the acquiring pid.
- `buildSkillsFixture` in `packages/mcp-server/src/rehearsal-skills.ts` throws when `runDir` is not absolute or derived paths escape it, deletes and recreates `skills` and `skills-fixture`, and `removeSkillsFixture` throws if either path still exists after removal.
- `dueReinforcements` in `packages/mcp-server/src/reinforcement.ts` skips candidates with no class, utility below `minUtility` (default `0.6`), or a schedule inside `cooldownMs` (default 7 days); it keeps factors in `[floor, dueBelow]` (defaults `0.82`, `0.9`), sorts by factor then id, and truncates to `limit` (default `20`, clamped at `0`).
- `parseRemoteTeiConfig` in `packages/mcp-server/src/remote-tei-config.ts` returns `disabled` for a blank URL, `refused` for an unparsable URL, a non-`https:` scheme, or a blank API key, and `refused-overlap` for a loopback host on port `8080`; a dimension pin outside `1..8192` or non-numeric becomes absent rather than a refusal.
- `REMOTE_TEI_FAULT_POLICY` in `packages/mcp-server/src/remote-tei-faults.ts` marks `transport`, `timeout`, `dns`, `connection-refused`, `rate-limited`, `server`, and `breaker-open` retryable with `REMOTE_TEI_MAX_ATTEMPTS` attempts, and the remaining classes single-attempt. Every `RemoteFault` built by `build` has `mayCacheWrite: false`. `classifyRemoteFault` catches all exceptions and falls back to `transport`. `remoteTeiRetryDelayMs` returns `0` for non-retryable faults.
- `createRemotePool` in `packages/mcp-server/src/remote-tei-pool.ts` throws unless `SUBSTRATE_TEI_REMOTE` trimmed and lower-cased equals `on`, throws `RangeError` for a size outside `1..64` or a non-positive non-finite `idleTimeoutMs`, and throws when an API key is set with a non-`https:​//` URL. After `close`, `embed`, `info`, `health`, and `probe` return `{ ok: false, reason: "breaker-open" }` without calling members. Multi-member `embed` returns `input-refused` above `MAX_TEXTS_PER_CALL` and returns the first non-ok shard result.
- `resolveEmbedTarget` in `packages/mcp-server/src/remote-tei-route.ts` returns `remote` only when the gate is `on` and `parsed.ok` is true.
- `repoAllowlistFromEnv` in `packages/mcp-server/src/repo-allowlist.ts` returns an empty allowlist for unset or blank input and `{ ok: false }` for invalid JSON, non-object shapes, empty session ids, non-canonical repo ids, and invalid credential variable names. `assertRepoAllowed` throws `RepoNotAllowedError` for both unknown and disallowed repos. `credentialValue` throws `CredentialScopeError` when `grant.repo !== repoId`.
- `scopedGit` in `packages/mcp-server/src/repo-executor.ts` returns `{ ok: false, reason }` before invoking the runner for session-grant failure, unregistered repo or path, grant failure via `isGranted`, and named/path repo mismatch; it sets `GIT_CEILING_DIRECTORIES` to the parent of the registered root and adds `SUBSTRATE_REPO_CREDENTIAL` only from the admitted grant.
- `parseRepoRegistry` in `packages/mcp-server/src/repo-scope.ts` rejects non-canonical keys, extra entry fields, non-absolute or NUL-containing directories, and any cross-repo containment between registered directories. `isGranted` returns `true` for every repo when `enforced` is false, and `false` for a null surface when enforced. `resolveContained` returns null for relative or NUL-containing paths and resolves through the nearest existing ancestor.
- `reservedEmitRefusal` in `packages/mcp-server/src/reserved-actions.ts` returns a `reserved-action:` string for reconcile actions for every caller, for host-job actions unless the caller surface and attributed surface both equal the mapped surface or the caller is an untokened operator, for non-operators on other reserved actions, and for operators attributing to a different surface; it returns null otherwise.
- `RetainOutbox` in `packages/mcp-server/src/retain-outbox.ts` replaces an existing entry for the same bank and document, drops the oldest entries past `max` with cause `outbox-full`, drops immediately with cause `exhausted` when `attempts >= maxAttempts`, and `drain` shares one in-flight promise, consumes no attempts while `allow()` is false, and increments `attempts` only on transient outcomes.
- `retentionFromEnv` in `packages/mcp-server/src/retention-plan.ts` records malformed days, unknown kinds, and malformed per-kind JSON in `problems` and falls back to defaults; `planRetention` omits kinds with `total === 0` and always sets `destructive: false`.
- `RoomRecorder.record` in `packages/mcp-server/src/room-record.ts` serializes writes per thread through a promise lane, writes nothing when `ledger.recorded` returns null, stops appending when the cutoff is aborted, and evicts least-recently-used threads past `ROOM_RECORD_THREADS_MAX`. `RoomWatcher` in `packages/mcp-server/src/room-watch.ts` holds at most `ROOM_WATCH_THREADS_MAX` threads, aborts the least recently used, reconnects with backoff capped at `ROOM_WATCH_BACKOFF_MAX_MS`, and treats a first-seen thread as a baseline that sends no notice.

## Connections (what it depends on)

- `packages/mcp-server/src/rehearsal-env.ts` imports `randomBytes` from `node:crypto`, filesystem and path helpers from `node:fs` and `node:path`, `fileURLToPath` from `node:url`, `tokenEnvName` from `packages/mcp-server/src/config.ts`, and `SURFACES`, `isSwarmSurface`, `Surface` from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/rehearsal-fake-gh.ts` imports `node:fs`, `node:path`, and `z` from `zod`, and shells out to `git` via `Bun.spawnSync` in `refExists`.
- `packages/mcp-server/src/rehearsal-skills.ts` imports `execFileSync` from `node:child_process`, `node:fs`, `node:path`, `node:url`, the `FIXTURE_ENV_KEYS` type from `packages/mcp-server/src/rehearsal-env.ts`, and `EMPTY_STATE`, `fakeGhScript`, `writeState` from `packages/mcp-server/src/rehearsal-fake-gh.ts`.
- `packages/mcp-server/src/reinforcement.ts` imports `decayFactor` from `packages/mcp-server/src/recall-decay.ts`.
- `packages/mcp-server/src/remote-tei-config.ts` imports `DEFAULT_TEI_BATCH`, `DEFAULT_TEI_TIMEOUT_MS`, and `TeiConfig` from `packages/mcp-server/src/config.ts`. `packages/mcp-server/src/remote-tei-faults.ts` imports the `TeiReason` type from `packages/mcp-server/src/planes/tei.ts` and `isRecord` from `packages/mcp-server/src/corpus/validate.ts`. `packages/mcp-server/src/remote-tei-pool.ts` imports `createTeiClient`, `MAX_TEXTS_PER_CALL`, and TEI types from `packages/mcp-server/src/planes/tei.ts` and `TeiConfig` from `packages/mcp-server/src/config.ts`. `packages/mcp-server/src/remote-tei-route.ts` imports types only from `packages/mcp-server/src/remote-tei-config.ts`.
- `packages/mcp-server/src/repo-allowlist.ts` imports `scopeRepoId` from `packages/mcp-server/src/event.ts`. `packages/mcp-server/src/repo-executor.ts` imports `node:child_process`, `node:path`, `packages/mcp-server/src/repo-allowlist.ts`, `packages/mcp-server/src/repo-scope.ts`, and the `Surface` type from `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/repo-scope.ts` imports `node:crypto`, `node:fs`, `node:path`, `scopeRepoId` from `packages/mcp-server/src/event.ts`, and `SURFACES`, `Surface` from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/reserved-actions.ts` imports action constants from `@​substrate/ledger` and from 24 sibling modules under `packages/mcp-server/src`, including `packages/mcp-server/src/cross-layer-reconcile.ts`, `packages/mcp-server/src/corpus/slo.ts`, and `packages/mcp-server/src/session-events.ts`.
- `packages/mcp-server/src/retain-outbox.ts` imports `randomBytes` from `node:crypto` and `OutboxFile`, `outboxBackoffMs` from `packages/mcp-server/src/outbox-file.ts`.
- `packages/mcp-server/src/retention-plan.ts` imports `EVENT_KINDS` from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/room-record.ts` imports the `RoomMessage` type from `packages/mcp-server/src/delta-rooms.ts`. `packages/mcp-server/src/room-wake.ts` imports `LiveSessionMetadata` from `packages/mcp-server/src/planning/steering-sessions-store.ts`. `packages/mcp-server/src/room-watch.ts` has no imports in the given source.

## Review notes (what to check when it changes)

- In `packages/mcp-server/src/rehearsal-env.ts`, check that new env keys added to `buildRehearsalEnv` do not bypass `assertLoopback`, `assertInsideRun` (via `fixtureEnv`), or the `parseExtraEnv` re-validation of `extraEnv`, and that error messages still interpolate only key names, surfaces, hosts, and truncated values as the existing throws do.
- In `packages/mcp-server/src/rehearsal-fake-gh.ts`, check any change to `acquireStateLock` against the `ENOENT`/`EEXIST` lost-race branch and the release-time pid re-read, and any change to `fakeGh` for new argv shapes that fall through to the unsupported-command return.
- In `packages/mcp-server/src/remote-tei-faults.ts`, check precedence in `classifyRemoteFault` (reason, then status, then code, then name, then message) before adding a new class or mapping, since earlier stages shadow later ones.
- In `packages/mcp-server/src/remote-tei-pool.ts`, check shard reassembly order in `embed` and that `close` still drains `inFlight` via `Promise.allSettled`.
- In `packages/mcp-server/src/repo-executor.ts` and `packages/mcp-server/src/repo-scope.ts`, check that refusal paths still return before the runner is invoked and that `locateRepoPath` still picks the deepest registered root.
- In `packages/mcp-server/src/reserved-actions.ts`, check additions to `RESERVED_NOTE_ACTIONS` against the three refusal branches in `reservedEmitRefusal` — reconcile, host-job, and operator — since membership alone does not determine which branch applies.
- In `packages/mcp-server/src/retain-outbox.ts`, check `enqueue` replacement, `enforceBound`, and `runDrain` identity re-checks (`entries.get(key) !== entry`) together; changing one without the others affects which entry a delivery applies to.
- In `packages/mcp-server/src/room-record.ts` and `packages/mcp-server/src/room-watch.ts`, check the per-thread lane map and the `held` map eviction for unbounded growth when thread ids churn.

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
- `packages/mcp-server/src/room-watch.ts`
