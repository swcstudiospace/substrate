<!-- openwiki:v1 {"module":"packages/mcp-server/src (44/51)","sourcesHash":"34b6c6308fe70af920f6d581bceed102954ec8fc1cc6e944973bfb40ef0db2f3","sourceSha":"f08d6acf3d689eec58253644c50ab724690e9178","sources":["packages/mcp-server/src/rehearsal-env.ts","packages/mcp-server/src/rehearsal-fake-gh.ts","packages/mcp-server/src/rehearsal-skills.ts","packages/mcp-server/src/reinforcement.ts","packages/mcp-server/src/remote-tei-config.ts","packages/mcp-server/src/remote-tei-faults.ts","packages/mcp-server/src/remote-tei-pool.ts","packages/mcp-server/src/remote-tei-route.ts","packages/mcp-server/src/repo-allowlist.ts","packages/mcp-server/src/repo-executor.ts","packages/mcp-server/src/repo-scope.ts","packages/mcp-server/src/reserved-actions.ts","packages/mcp-server/src/retain-outbox.ts","packages/mcp-server/src/retention-plan.ts","packages/mcp-server/src/room-record.ts","packages/mcp-server/src/room-wake.ts"]} -->
# packages/mcp-server/src (44/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase builds isolated rehearsal environments and fixtures, decides reinforcement and retention, configures remote embeddings, gates repository access, reserves ledger actions, retries retain delivery, and records room deliveries and wakes.

## Interface

- `packages/mcp-server/src/rehearsal-env.ts` exports `LEDGER_KEYS`, `FIXTURE_ENV_KEYS`, `EXTRA_ENV_ALLOWLIST`, `EXTRA_ENV_KEYS`, `RehearsalEnvError`, `parseExtraEnv`, `assertLoopback`, `assertOperatorAllowed`, `assertDesktopSurfacesAllowed`, `buildRehearsalEnv`, `storesEnvRecord`, `consumerEnvRecord`, `toShellExports`, and scratch input types. `buildRehearsalEnv` internally calls `parseExtraEnv`, `assertLoopback`, and the surface assertions; `consumerEnvRecord` and `storesEnvRecord` reuse `scratchStoreRecords`.
- `packages/mcp-server/src/rehearsal-fake-gh.ts` exports `FakePr`, `FakeGhState`, `FakeGhResult`, `EMPTY_STATE`, `FAKE_GH_MODULE`, `fakeGh`, `readState`, `writeState`, `OWNERLESS_LOCK_GRACE_MS`, `StateLockIo`, `lockIsStale`, `acquireStateLock`, `runFakeGh`, and `fakeGhScript`.
- `packages/mcp-server/src/rehearsal-skills.ts` exports `FIXTURE_REPO`, `SEED_SKILL`, `SkillsFixture`, `skillsPaths`, `buildSkillsFixture`, and `removeSkillsFixture`; it calls `fakeGhScript` and `writeState` from `packages/mcp-server/src/rehearsal-fake-gh.ts`.
- `packages/mcp-server/src/reinforcement.ts` exports `ReinforceCandidate`, `ReinforceClass`, `ReinforceOptions`, `DueReinforcement`, and `dueReinforcements`.
- `packages/mcp-server/src/remote-tei-config.ts` exports `RemoteTeiConfig`, `RemoteTeiRefusal`, `RemoteTeiResult`, `parseRemoteTeiConfig`, and `remoteToTeiConfig`.
- `packages/mcp-server/src/remote-tei-faults.ts` exports `REMOTE_TEI_MAX_ATTEMPTS`, `REMOTE_TEI_BACKOFF_BASE_MS`, `REMOTE_TEI_BACKOFF_CAP_MS`, `RemoteFaultClass`, `RemoteFaultDisposition`, `RemoteFaultPolicy`, `REMOTE_TEI_FAULT_POLICY`, `RemoteFault`, `retryAfterMsFromValue`, `classifyRemoteFault`, `remoteTeiBackoffMs`, `remoteTeiRetryDelayMs`, `isRemoteTeiTerminal`, and `describeRemoteFault`.
- `packages/mcp-server/src/remote-tei-pool.ts` exports `REMOTE_TEI_ENV_VAR`, `REMOTE_TEI_ENV_ON`, `REMOTE_POOL_SIZE_MIN`, `REMOTE_POOL_SIZE_MAX`, `RemotePoolOptions`, `RemotePool`, and `createRemotePool`.
- `packages/mcp-server/src/remote-tei-route.ts` exports `EmbedTarget`, `isRemoteTeiGateOn`, and `resolveEmbedTarget`.
- `packages/mcp-server/src/repo-allowlist.ts` exports `REPO_ALLOWLIST_ENV`, `RepoAllowlist`, `RepoGrant`, `RepoNotAllowedError`, `CredentialScopeError`, `EMPTY_REPO_ALLOWLIST`, `RepoAllowlistParse`, `repoAllowlistFromEnv`, `allowlistFor`, `assertRepoAllowed`, `credentialValue`, and `describeRepoAllowlist`.
- `packages/mcp-server/src/repo-executor.ts` exports `ScopedGitResult`, `ScopedGitRunner`, `ScopedGitRequest`, `ScopedSession`, `ScopedLocation`, `ScopedGitOutcome`, `defaultScopedGitRunner`, and `scopedGit`; it calls `assertRepoAllowed`, `credentialValue`, `isGranted`, `locateRepoPath`, `realDirectoryOrNull`, and `scopeRepoId`.
- `packages/mcp-server/src/repo-scope.ts` exports `REPO_REGISTRY_ENV`, `REPO_SCOPES_ENV`, `RepoRegistration`, `RepoScope`, `REPO_SCOPE_OFF`, `RepoRefusalReason`, `REPO_REFUSAL_MESSAGES`, `RepoGate`, `RepoScopeRefusal`, `ParseOutcome`, `parseRepoRegistry`, `parseRepoScopes`, `repoScopeFromEnv`, `resolveContained`, `realDirectoryOrNull`, `locateRepoPath`, `isGrantedAllRepos`, `isGranted`, `grantedRepos`, `authorizeRepo`, `authorizeRepoPath`, `refusalDigest`, `repoRefusalPayload`, `rowsInGrant`, `isSurfaceName`, and `describeRepoScope`.
- `packages/mcp-server/src/reserved-actions.ts` exports `RESERVED_NOTE_ACTIONS`, `reservedActionOf`, and `reservedEmitRefusal`.
- `packages/mcp-server/src/retain-outbox.ts` exports `TRANSIENT_RETAIN_REASONS`, `isTransientRetainReason`, `RetainOutboxEntry`, `RetainOutboxCandidate`, `RetainDropCause`, `RetainDeliveryOutcome`, `RetainOutboxOptions`, `RetainOutboxStats`, `DEFAULT_RETAIN_OUTBOX_MAX`, `DEFAULT_RETAIN_MAX_ATTEMPTS`, `DEFAULT_RETAIN_DRAIN_MS`, `retainBackoffMs`, and `RetainOutbox`.
- `packages/mcp-server/src/retention-plan.ts` exports `RETENTION_DEFAULT_DAYS`, `RETENTION_MIN_DAYS`, `RETENTION_MAX_DAYS`, `RetentionPolicy`, `retentionFromEnv`, `windowDaysFor`, `KindCensus`, `RetentionPlanRow`, `RetentionPlan`, `RETENTION_PLAN_NOTE`, and `planRetention`.
- `packages/mcp-server/src/room-record.ts` exports room action constants, `ROOM_RECORD_BUDGET_MS`, `ROOM_RECORD_THREADS_MAX`, `ROOM_RECORD_IDS_MAX`, `RoomDelivery`, `roomDelivery`, `roomRecordSession`, `RoomLedger`, and `RoomRecorder`.
- `packages/mcp-server/src/room-wake.ts` exports `ROOM_WAKE_SESSIONS_MAX`, `ROOM_WAKE_BUDGET_MS`, `ROOM_WAKE_FRESH_MS`, `WakeReason`, `SurfaceWake`, `WakeReceipt`, `unwoken`, `roomWakeFresh`, `roomNotice`, `huddleNotice`, `huddleClosedNotice`, and `roomWakeTargets`.

## Contracts

- `packages/mcp-server/src/rehearsal-env.ts` starts from `PATH`, `HOME`, and `BUN_*` parent entries only, emits loopback store URLs via `assertLoopback`, requires known surfaces, requires operator and desktop surfaces to be included in `surfaces`, rejects swarm operators, throws on a missing surface token, restricts skills-fixture keys to `FIXTURE_ENV_KEYS` with run-directory containment and `file:​//` remote handling, re-validates `extraEnv` through `parseExtraEnv`, and throws if a prior skills mirror exists without a fixture. `parseExtraEnv` throws `RehearsalEnvError` for bad format, non-allowlisted key checked with `Object.hasOwn`, bad value, or duplicate key.
- `packages/mcp-server/src/rehearsal-fake-gh.ts` records every argv in `state.calls`, supports only `pr create`, `pr view`, and `pr list`, otherwise returns code 2, rejects duplicate open PRs for the same head/base/repo, and checks refs through `git rev-parse` when `origin` is set. `readState` returns the empty state on missing, unreadable, or invalid data; `writeState` writes a temp file then renames. `acquireStateLock` uses `mkdir` plus exclusive pid-file creation, treats EEXIST/ENOENT pid writes as lost races, retries stale takeover by rename, throws after 5,000 ms, and releases only when the pid file still names the owner.
- `packages/mcp-server/src/rehearsal-skills.ts` throws for a non-absolute or escaping run directory, deletes and rebuilds `skills` and `skills-fixture`, creates a bare origin, sets `receive.denyNonFastForwards`, `receive.denyDeletes`, and `core.logAllRefUpdates` via git config, seeds one skill, clones a bare mirror fetching only `main`, and writes the fake `gh` script with mode `0o700`.
- `packages/mcp-server/src/reinforcement.ts` defaults to `minUtility` 0.6, `dueBelow` 0.9, `floor` 0.82, cooldown 7 days, and limit 20; it skips unknown kinds, low-utility classes, and cooldown entries, includes factors in `[floor, dueBelow]`, sorts by factor then id, and truncates to a non-negative limit.
- `packages/mcp-server/src/remote-tei-config.ts` returns `disabled` for an unset or blank URL, `refused` for an unparsable URL, non-https scheme, or missing key, and `refused-overlap` for a loopback host with port `8080`; a dim pin outside digits or 1..8192 becomes absent. `remoteToTeiConfig` applies default timeout and batch values.
- `packages/mcp-server/src/remote-tei-faults.ts` maps transient classes to `attempts: 4` and terminal classes to `attempts: 1` in `REMOTE_TEI_FAULT_POLICY`; `RemoteFault.mayCacheWrite` is always `false`. `classifyRemoteFault` checks reason, status, code, name, then message, defaults to `transport`, and catches its own errors. `remoteTeiRetryDelayMs` returns 0 for non-retryable faults and caps `Retry-After` at `REMOTE_TEI_BACKOFF_CAP_MS`.
- `packages/mcp-server/src/remote-tei-pool.ts` throws unless `SUBSTRATE_TEI_REMOTE` trims and lowercases to `on`, size is an integer 1..64, `idleTimeoutMs` is positive and finite, and an API key is paired with an https URL. `embed` shards contiguously across members and reassembles in input order, returns `input-refused` above `MAX_TEXTS_PER_CALL` for multi-member pools, and after `close` all operations return `breaker-open`; `close` sets the closed flag before awaiting in-flight promises.
- `packages/mcp-server/src/remote-tei-route.ts` returns remote only when the gate is on and `parsed.ok` is true, otherwise `default`.
- `packages/mcp-server/src/repo-allowlist.ts` returns an empty allowlist for unset or blank input and a problem result for malformed JSON, non-object JSON, empty session ids, non-canonical repo ids, or invalid credential variable names. `assertRepoAllowed` throws the same `RepoNotAllowedError` for unknown and disallowed repos; `credentialValue` throws `CredentialScopeError` when the grant repo differs. `describeRepoAllowlist` reports names and presence only.
- `packages/mcp-server/src/repo-scope.ts` rejects non-canonical registry keys, extra entry fields, non-absolute directories, and shared or nested directories across repos; rejects unknown surfaces and non-canonical repos in scopes. `resolveContained` returns null for relative or NUL-containing paths and resolves through the nearest existing ancestor. `repoRefusalPayload` stores a 16-character HMAC digest, not the requested value.
- `packages/mcp-server/src/repo-executor.ts` returns a refusal object before calling the runner when session grant, location, surface grant, or named/path repo checks fail; on success it sets `GIT_CEILING_DIRECTORIES` to the parent of the registered root and adds `SUBSTRATE_REPO_CREDENTIAL` only when a session grant exists and the env value is defined.
- `packages/mcp-server/src/reserved-actions.ts` returns a reserved action only for a non-array object payload whose `action` is in `RESERVED_NOTE_ACTIONS`. `reservedEmitRefusal` always refuses reconcile actions, restricts host-job actions to the matching caller and surface or a null-caller operator case, refuses non-operators, and refuses operators attributing to a different surface.
- `packages/mcp-server/src/retain-outbox.ts` keys entries by bank and document id, replaces an existing parked document, drops the oldest entries past `max` with `onDrop`, drops immediately when attempts reach `maxAttempts`, skips draining when `allow()` is false, rechecks entry identity during drain, and treats thrown delivery errors as transient outcomes.
- `packages/mcp-server/src/retention-plan.ts` clamps valid day values to 1..3650, records ignored settings in `problems`, omits zero-total kinds in `planRetention`, sorts by `beyond_window` descending then kind, and sets `destructive: false`.
- `packages/mcp-server/src/room-record.ts` serializes writes per thread through a lane promise, writes nothing when `ledger.recorded` returns null, appends only ids absent from the merged known/stored set, stops appending after abort, and caps remembered threads at 500.
- `packages/mcp-server/src/room-wake.ts` treats a session as fresh only when `last_seen_at` exists and is within 15 minutes, sorts targets by most recent sighting then session id, and caps targets at 8.

## Connections

- `packages/mcp-server/src/rehearsal-env.ts` imports `tokenEnvName` from `packages/mcp-server/src/config.ts`, surface types from `packages/mcp-server/src/types.ts`, and Node crypto, fs, path, and url modules.
- `packages/mcp-server/src/rehearsal-fake-gh.ts` depends on Node fs, path, `zod`, and `Bun.spawnSync` in `refExists`.
- `packages/mcp-server/src/rehearsal-skills.ts` depends on Node child_process, fs, path, url, `packages/mcp-server/src/rehearsal-env.ts` types, and `packages/mcp-server/src/rehearsal-fake-gh.ts`.
- `packages/mcp-server/src/reinforcement.ts` depends only on `decayFactor` from `packages/mcp-server/src/recall-decay.ts`.
- `packages/mcp-server/src/remote-tei-config.ts` depends on TEI defaults and `TeiConfig` from `packages/mcp-server/src/config.ts`; `packages/mcp-server/src/remote-tei-pool.ts` depends on `createTeiClient` and TEI types from `packages/mcp-server/src/planes/tei.ts`; `packages/mcp-server/src/remote-tei-faults.ts` imports `TeiReason` as a type from the same file and `isRecord` from `packages/mcp-server/src/corpus/validate.ts`.
- `packages/mcp-server/src/repo-allowlist.ts` and `packages/mcp-server/src/repo-scope.ts` use `scopeRepoId` from `packages/mcp-server/src/event.ts`; `packages/mcp-server/src/repo-executor.ts` uses Node child_process and path, plus the allowlist and scope modules.
- `packages/mcp-server/src/reserved-actions.ts` imports action constants from `@​substrate/ledger` and many sibling modules under `packages/mcp-server/src`.
- `packages/mcp-server/src/retain-outbox.ts` depends on Node crypto and `OutboxFile`/`outboxBackoffMs` from `packages/mcp-server/src/outbox-file.ts`; `packages/mcp-server/src/retention-plan.ts` depends on `envFlag` and `EVENT_KINDS`; `packages/mcp-server/src/room-record.ts` depends on `RoomMessage` from `packages/mcp-server/src/delta-rooms.ts`; `packages/mcp-server/src/room-wake.ts` depends on `LiveSessionMetadata` from `packages/mcp-server/src/planning/steering-sessions-store.ts`.

## Review notes

- Check any new rehearsal env key against the allowlist construction, loopback assertions, fixture containment, `parseExtraEnv` rules, and the separate `storesEnvRecord`/`consumerEnvRecord` key sets in `packages/mcp-server/src/rehearsal-env.ts`.
- Check `packages/mcp-server/src/rehearsal-fake-gh.ts` lock changes for pid ownership, stale-lock grace, rename takeover, and release checks; check state parsing for fields silently dropped by `readState`.
- Check `packages/mcp-server/src/remote-tei-pool.ts` sharding, cursor rotation, `MAX_TEXTS_PER_CALL` handling, and post-close behaviour against single-member behaviour.
- Check repo changes across `packages/mcp-server/src/repo-allowlist.ts`, `packages/mcp-server/src/repo-scope.ts`, and `packages/mcp-server/src/repo-executor.ts` together: canonical ids, refusal reasons, grant ordering, credential injection, and `GIT_CEILING_DIRECTORIES`.
- Check additions to `RESERVED_NOTE_ACTIONS` in `packages/mcp-server/src/reserved-actions.ts` for host-job and reconcile exceptions in `reservedEmitRefusal`.
- Check `packages/mcp-server/src/retain-outbox.ts` bound, attempt, gate, and identity-recheck logic whenever delivery outcomes or persistence change.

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
