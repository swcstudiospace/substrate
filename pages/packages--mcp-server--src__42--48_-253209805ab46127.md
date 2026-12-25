<!-- openwiki:v1 {"module":"packages/mcp-server/src (42/48)","sourcesHash":"d8a3078b9b7d45be6dc529647c44098f1a5a9cfc65a2345e6b2bcb3dbc899067","sourceSha":"5ad399a8319c1974d16cc7914802628fdca3cfda","sources":["packages/mcp-server/src/rehearsal-env.ts","packages/mcp-server/src/rehearsal-fake-gh.ts","packages/mcp-server/src/rehearsal-skills.ts","packages/mcp-server/src/reinforcement.ts","packages/mcp-server/src/remote-tei-config.ts","packages/mcp-server/src/remote-tei-faults.ts","packages/mcp-server/src/remote-tei-pool.ts","packages/mcp-server/src/remote-tei-route.ts","packages/mcp-server/src/repo-allowlist.ts","packages/mcp-server/src/repo-executor.ts","packages/mcp-server/src/repo-scope.ts","packages/mcp-server/src/reserved-actions.ts","packages/mcp-server/src/retain-outbox.ts","packages/mcp-server/src/retention-plan.ts","packages/mcp-server/src/room-record.ts","packages/mcp-server/src/room-wake.ts","packages/mcp-server/src/room-watch.ts"]} -->
# packages/mcp-server/src (42/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides rehearsal-environment construction, remote embedding configuration and fault policy, repository access scoping, reserved ledger-action checks, and room, retention, reinforcement, and retain-retry helpers.

Interface

- `packages/mcp-server/src/rehearsal-env.ts` exports `LEDGER_KEYS`, `FIXTURE_ENV_KEYS`, `EXTRA_ENV_ALLOWLIST`, `EXTRA_ENV_KEYS`, `RehearsalEnvError`, `ScratchPorts`, `ScratchSecrets`, `BuildRehearsalEnvInput`, `TrackerBlockInput`, `parseExtraEnv`, `assertLoopback`, `assertOperatorAllowed`, `assertDesktopSurfacesAllowed`, `buildRehearsalEnv`, `storesEnvRecord`, `consumerEnvRecord`, and `toShellExports`.
- `packages/mcp-server/src/rehearsal-fake-gh.ts` exports `FakePr`, `FakeGhState`, `FakeGhResult`, `EMPTY_STATE`, `FAKE_GH_MODULE`, `OWNERLESS_LOCK_GRACE_MS`, `StateLockIo`, `fakeGh`, `readState`, `writeState`, `lockIsStale`, `acquireStateLock`, `runFakeGh`, and `fakeGhScript`.
- `packages/mcp-server/src/rehearsal-skills.ts` exports `FIXTURE_REPO`, `SEED_SKILL`, `SkillsFixture`, `skillsPaths`, `buildSkillsFixture`, and `removeSkillsFixture`.
- `packages/mcp-server/src/reinforcement.ts` exports `ReinforceCandidate`, `ReinforceClass`, `ReinforceOptions`, `DueReinforcement`, and `dueReinforcements`.
- `packages/mcp-server/src/remote-tei-config.ts` exports `RemoteTeiConfig`, `RemoteTeiRefusal`, `RemoteTeiResult`, `parseRemoteTeiConfig`, and `remoteToTeiConfig`; `packages/mcp-server/src/remote-tei-route.ts` exports `EmbedTarget`, `isRemoteTeiGateOn`, and `resolveEmbedTarget`.
- `packages/mcp-server/src/remote-tei-faults.ts` exports `REMOTE_TEI_MAX_ATTEMPTS`, `REMOTE_TEI_BACKOFF_BASE_MS`, `REMOTE_TEI_BACKOFF_CAP_MS`, `RemoteFaultClass`, `RemoteFaultDisposition`, `RemoteFaultPolicy`, `REMOTE_TEI_FAULT_POLICY`, `RemoteFault`, `retryAfterMsFromValue`, `classifyRemoteFault`, `remoteTeiBackoffMs`, `remoteTeiRetryDelayMs`, `isRemoteTeiTerminal`, and `describeRemoteFault`.
- `packages/mcp-server/src/remote-tei-pool.ts` exports `REMOTE_TEI_ENV_VAR`, `REMOTE_TEI_ENV_ON`, `REMOTE_POOL_SIZE_MIN`, `REMOTE_POOL_SIZE_MAX`, `RemotePoolOptions`, `RemotePool`, and `createRemotePool`.
- `packages/mcp-server/src/repo-allowlist.ts` exports `REPO_ALLOWLIST_ENV`, `RepoAllowlist`, `RepoGrant`, `RepoNotAllowedError`, `CredentialScopeError`, `EMPTY_REPO_ALLOWLIST`, `RepoAllowlistParse`, `repoAllowlistFromEnv`, `allowlistFor`, `assertRepoAllowed`, `credentialValue`, and `describeRepoAllowlist`; `packages/mcp-server/src/repo-executor.ts` exports `ScopedGitResult`, `ScopedGitRunner`, `ScopedGitRequest`, `ScopedSession`, `ScopedLocation`, `ScopedGitOutcome`, `defaultScopedGitRunner`, and `scopedGit`.
- `packages/mcp-server/src/repo-scope.ts` exports `scopeRepoId`, `REPO_REGISTRY_ENV`, `REPO_SCOPES_ENV`, `RepoRegistration`, `RepoScope`, `REPO_SCOPE_OFF`, `RepoRefusalReason`, `REPO_REFUSAL_MESSAGES`, `RepoGate`, `RepoScopeRefusal`, `ParseOutcome`, `parseRepoRegistry`, `parseRepoScopes`, `repoScopeFromEnv`, `resolveContained`, `realDirectoryOrNull`, `locateRepoPath`, `isGranted`, `grantedRepos`, `authorizeRepo`, `authorizeRepoPath`, `refusalDigest`, `repoRefusalPayload`, `rowsInGrant`, `isSurfaceName`, and `describeRepoScope`.
- `packages/mcp-server/src/reserved-actions.ts` exports `RESERVED_NOTE_ACTIONS`, `reservedActionOf`, and `reservedEmitRefusal`.
- `packages/mcp-server/src/retain-outbox.ts` exports `TRANSIENT_RETAIN_REASONS`, `isTransientRetainReason`, `RetainOutboxEntry`, `RetainOutboxCandidate`, `RetainDropCause`, `RetainDeliveryOutcome`, `RetainOutboxOptions`, `RetainOutboxStats`, the default limit constants, `retainBackoffMs`, and `RetainOutbox`.
- `packages/mcp-server/src/retention-plan.ts` exports retention constants, `RetentionPolicy`, `retentionFromEnv`, `windowDaysFor`, `KindCensus`, `RetentionPlanRow`, `RetentionPlan`, `RETENTION_PLAN_NOTE`, and `planRetention`.
- `packages/mcp-server/src/room-record.ts` exports room action constants, `RoomDelivery`, `roomDelivery`, `roomRecordSession`, `RoomLedger`, and `RoomRecorder`; `packages/mcp-server/src/room-wake.ts` exports `ROOM_WAKE_SESSIONS_MAX`, `ROOM_WAKE_BUDGET_MS`, `roomNotice`, and `roomWakeTargets`; `packages/mcp-server/src/room-watch.ts` exports watch limits, `WatchedThread`, `WatchedMessage`, `WatchSink`, `RoomWatchPorts`, and `RoomWatcher`.

Contracts

- `buildRehearsalEnv` copies only `PATH`, `HOME`, and `BUN_*` entries from `parentEnv`, then sets loopback host, scratch store, token, audit, desktop, handoff, and skills values. Unknown surfaces, an operator outside `surfaces`, a swarm operator, desktop surfaces outside `surfaces`, and missing surface tokens throw `RehearsalEnvError`. Store and tracker URLs are checked by `assertLoopback`, which accepts only `127.0.0.1`, `::1`, and `localhost`.
- `parseExtraEnv` requires `KEY=[redacted], checks keys with `Object.hasOwn(EXTRA_ENV_ALLOWLIST, key)`, tests values against the listed regular expressions, and rejects duplicates. `buildRehearsalEnv` re-runs that parser for `extraEnv`.
- `fixtureEnv` accepts only `FIXTURE_ENV_KEYS`; `SUBSTRATE_SKILLS_STATE` and `SUBSTRATE_SKILLS_GH` must be absolute paths inside `runDir`, and `SUBSTRATE_SKILLS_REMOTE_URL` must parse through `fileURLToPath` to a path inside `runDir`.
- `fakeGh` records every argv in `state.calls`, then handles only `pr create`, `pr view`, and `pr list`; other groups or verbs return code `2`. `pr create` requires `--repo`, `--head`, `--base`, and `--title`, rejects a different configured repo, rejects an existing open PR for the same head, base, and repo URL prefix, and checks refs through `refExists` when `origin` is set.
- `readState` returns `{ next: 1, prs: [], calls: [] }` on read or parse failure. `writeState` writes `${statePath}.${process.pid}.tmp` with mode `0o600` and renames it over `statePath`. `acquireStateLock` creates `${statePath}.lock`, writes `pid` with flag `wx`, reclaims only locks judged stale by `lockIsStale`, and throws `fake gh state lock busy` after 5,000 ms.
- `skillsPaths` throws for a non-absolute `runDir` or a derived path outside it. `buildSkillsFixture` deletes and recreates the state and fixture directories with mode `0o700`, runs `git` with `GIT_CONFIG_GLOBAL=/dev/null`, `GIT_CONFIG_SYSTEM=/dev/null`, and `GIT_TERMINAL_PROMPT=0`, and sets `receive.denyNonFastForwards`, `receive.denyDeletes`, and `core.logAllRefUpdates` on the bare origin.
- `dueReinforcements` skips candidates whose kind is missing from `classes`, below `minUtility`, inside `cooldownMs`, or whose `decayFactor` result is outside `floor` to `dueBelow`; defaults are `0.6`, `0.9`, `0.82`, seven days, and limit `20`. Results sort by factor, then id, and are sliced to `Math.max(0, limit)`.
- `parseRemoteTeiConfig` returns `disabled` for a missing or blank URL, `refused` for an unparsable URL, a non-`https:` URL, or a missing API key, and `refused-overlap` for a loopback hostname with port `8080`. A dimension pin outside all digits or `1..8192` is omitted from the returned config.
- `REMOTE_TEI_FAULT_POLICY` marks `transport`, `timeout`, `dns`, `connection-refused`, `rate-limited`, `server`, and `breaker-open` as retryable with `REMOTE_TEI_MAX_ATTEMPTS`; `auth`, `input-refused`, `bad-response`, `model-mismatch`, `dim-mismatch`, and `not-configured` have one attempt. `classifyRemoteFault` catches its own errors and returns a `transport` fault; every built `RemoteFault` has `mayCacheWrite: false`.
- `createRemotePool` throws unless the gate value trims and lower-cases to `on`, unless `size` is an integer from `1` to `64`, unless `idleTimeoutMs` is positive and finite when given, and when an API key is paired with a non-`https:​//` URL. After `close()`, `embed`, `info`, `health`, and `probe` return `{ ok: false, reason: "breaker-open" }` without tracking a member call.
- `repoAllowlistFromEnv` returns an empty allowlist for unset or blank input and `{ ok: false, problem }` for invalid JSON, non-object JSON, empty session ids, non-canonical repository ids, or credential names not matching `/^[A-Za-z_][A-Za-z0-9_]*$/`. `assertRepoAllowed` throws `RepoNotAllowedError` with the same message for unknown and disallowed repositories; `credentialValue` throws `CredentialScopeError` when `grant.repo !== repoId`.
- `parseRepoRegistry` rejects non-lowercase `owner/name` keys, extra entry fields, non-absolute or NUL-containing directories, and directories shared or nested across repositories. `repoScopeFromEnv` returns `enforced: false` when `SUBSTRATE_REPO_SCOPES` is undefined. `resolveContained` returns null for relative or NUL-containing paths.
- `scopedGit` returns `{ ok: false, reason: "repo-not-granted" }` before calling `run` when a session grant is null; it also returns before `run` for unregistered repositories, unregistered paths, surface-grant failures, and `path-repo-mismatch`. On success it passes `GIT_CEILING_DIRECTORIES` and, when a grant credential exists, `SUBSTRATE_REPO_CREDENTIAL` to the runner.
- `reservedEmitRefusal` returns a string beginning `reserved-action` for reconcile actions for every caller, for host-job actions unless the caller and attributed surface both match the mapped surface or the caller is an untokened operator, for non-operators, and for operators attributing to a different surface. `reservedActionOf` returns null for non-object payloads and non-reserved actions.
- `RetainOutbox.enqueue` replaces an existing entry for the same bank and document, drops the oldest entries through `onDrop` with `outbox-full` when size exceeds `max`, and drops immediately with `exhausted` when `attempts >= maxAttempts`. `runDrain` sets `heldByGate` and attempts nothing when `allow()` is false, and converts a thrown delivery into a transient outcome.
- `retentionFromEnv` clamps valid day values to `1..3650`, records malformed settings in `problems`, and ignores unknown kinds. `planRetention` omits kinds with `total` of `0`, sets `destructive: false`, and sorts rows by descending `beyond_window`, then kind.
- `RoomRecorder.record` serializes writes per thread through `lanes`; when `ledger.recorded` returns null it writes nothing. `RoomWatcher.connect` throws when `seen` returns null, and `deliver` returns false when `notice` or `mark` returns false.

Connections

- `packages/mcp-server/src/rehearsal-env.ts` imports `tokenEnvName` from `packages/mcp-server/src/config.ts` and `SURFACES`, `isSwarmSurface`, and `Surface` from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/rehearsal-skills.ts` imports `FIXTURE_ENV_KEYS` as a type from `packages/mcp-server/src/rehearsal-env.ts` and `EMPTY_STATE`, `fakeGhScript`, and `writeState` from `packages/mcp-server/src/rehearsal-fake-gh.ts`; the latter imports `z` from `zod`.
- `packages/mcp-server/src/reinforcement.ts` imports `decayFactor` from `packages/mcp-server/src/recall-decay.ts`.
- `packages/mcp-server/src/remote-tei-config.ts` imports `DEFAULT_TEI_BATCH`, `DEFAULT_TEI_TIMEOUT_MS`, and `TeiConfig` from `packages/mcp-server/src/config.ts`. `packages/mcp-server/src/remote-tei-faults.ts` imports `TeiReason` as a type from `packages/mcp-server/src/planes/tei.ts` and `isRecord` from `packages/mcp-server/src/corpus/validate.ts`. `packages/mcp-server/src/remote-tei-pool.ts` imports `MAX_TEXTS_PER_CALL`, `createTeiClient`, and TEI types from `packages/mcp-server/src/planes/tei.ts`.
- `packages/mcp-server/src/repo-allowlist.ts` and `packages/mcp-server/src/repo-scope.ts` import `scopeRepoId` from `packages/mcp-server/src/event.ts`; `packages/mcp-server/src/repo-executor.ts` imports from both files and uses `node:child_process` `spawnSync` in `defaultScopedGitRunner`.
- `packages/mcp-server/src/reserved-actions.ts` imports action constants from `@​substrate/ledger` and from multiple sibling modules under `packages/mcp-server/src`, including `cross-layer-reconcile.ts`, `corpus/slo.ts`, `corpus/root.ts`, `memory-forget.ts`, and `session-events.ts`.
- `packages/mcp-server/src/retain-outbox.ts` imports `OutboxFile` and `outboxBackoffMs` from `packages/mcp-server/src/outbox-file.ts`. `packages/mcp-server/src/retention-plan.ts` imports `EVENT_KINDS` from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/room-record.ts` imports `RoomMessage` as a type from `packages/mcp-server/src/delta-rooms.ts`; `packages/mcp-server/src/room-wake.ts` imports `LiveSessionMetadata` as a type from `packages/mcp-server/src/planning/steering-sessions-store.ts`; `packages/mcp-server/src/room-watch.ts` has no imports in the shown source.

Review notes

- Check any change to allowlists, regular expressions, loopback hosts, ports, or env key names in `packages/mcp-server/src/rehearsal-env.ts`, `packages/mcp-server/src/remote-tei-config.ts`, and `packages/mcp-server/src/repo-scope.ts` against every refusal branch that consumes them.
- Check `packages/mcp-server/src/rehearsal-fake-gh.ts` lock changes for the `wx` pid write, stale-lock rename, restore-on-owner-arrival, release ownership check, and the 5,000 ms busy limit.
- Check `packages/mcp-server/src/remote-tei-pool.ts` shard slicing, cursor advance, first-failure return, `MAX_TEXTS_PER_CALL`, and close draining; check `packages/mcp-server/src/repo-executor.ts` that each new refusal still returns before `run` is called.
- Check `packages/mcp-server/src/retain-outbox.ts` bound, attempt, backoff, hydration, and `durable` changes against `enqueue`, `runDrain`, `enforceBound`, and `hydrate`; check `packages/mcp-server/src/room-record.ts` and `packages/mcp-server/src/room-watch.ts` dedupe, baseline, backlog slicing, and thread-cap behaviour when their limits or ports change.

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
