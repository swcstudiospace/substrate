<!-- openwiki:v1 {"module":"packages/mcp-server/src (45/52)","sourcesHash":"34b6c6308fe70af920f6d581bceed102954ec8fc1cc6e944973bfb40ef0db2f3","sourceSha":"afc0f5e2d2dca2d98d2289ff5f7b68c9a8e5f140","sources":["packages/mcp-server/src/rehearsal-env.ts","packages/mcp-server/src/rehearsal-fake-gh.ts","packages/mcp-server/src/rehearsal-skills.ts","packages/mcp-server/src/reinforcement.ts","packages/mcp-server/src/remote-tei-config.ts","packages/mcp-server/src/remote-tei-faults.ts","packages/mcp-server/src/remote-tei-pool.ts","packages/mcp-server/src/remote-tei-route.ts","packages/mcp-server/src/repo-allowlist.ts","packages/mcp-server/src/repo-executor.ts","packages/mcp-server/src/repo-scope.ts","packages/mcp-server/src/reserved-actions.ts","packages/mcp-server/src/retain-outbox.ts","packages/mcp-server/src/retention-plan.ts","packages/mcp-server/src/room-record.ts","packages/mcp-server/src/room-wake.ts"]} -->
# packages/mcp-server/src (45/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` builds isolated rehearsal environments and fixtures, routes and pools remote embeddings, enforces repository and reserved-action access, and manages retain, retention, and room-delivery records.

## Interface

- `packages/mcp-server/src/rehearsal-env.ts`: `LEDGER_KEYS`, `FIXTURE_ENV_KEYS`, `EXTRA_ENV_ALLOWLIST`, `EXTRA_ENV_KEYS`, `RehearsalEnvError`, `parseExtraEnv`, `assertLoopback`, `assertOperatorAllowed`, `assertDesktopSurfacesAllowed`, `buildRehearsalEnv`, `storesEnvRecord`, `consumerEnvRecord`, `toShellExports`, plus `ScratchPorts`, `ScratchSecrets`, `BuildRehearsalEnvInput`, `ConsumerEnvInput` types.
- `packages/mcp-server/src/rehearsal-fake-gh.ts`: `EMPTY_STATE`, `FAKE_GH_MODULE`, `OWNERLESS_LOCK_GRACE_MS`, `fakeGh`, `readState`, `writeState`, `lockIsStale`, `acquireStateLock`, `runFakeGh`, `fakeGhScript`, and `FakePr`/`FakeGhState`/`FakeGhResult`/`StateLockIo` types.
- `packages/mcp-server/src/rehearsal-skills.ts`: `FIXTURE_REPO`, `SEED_SKILL`, `skillsPaths`, `buildSkillsFixture`, `removeSkillsFixture`, `SkillsFixture`.
- `packages/mcp-server/src/reinforcement.ts`: `dueReinforcements` with `ReinforceCandidate`/`ReinforceClass`/`ReinforceOptions`/`DueReinforcement`.
- `packages/mcp-server/src/remote-tei-config.ts`: `parseRemoteTeiConfig`, `remoteToTeiConfig`, `RemoteTeiConfig`/`RemoteTeiResult`; `packages/mcp-server/src/remote-tei-faults.ts`: `REMOTE_TEI_FAULT_POLICY`, `REMOTE_TEI_MAX_ATTEMPTS`, `REMOTE_TEI_BACKOFF_BASE_MS`, `REMOTE_TEI_BACKOFF_CAP_MS`, `classifyRemoteFault`, `retryAfterMsFromValue`, `remoteTeiBackoffMs`, `remoteTeiRetryDelayMs`, `isRemoteTeiTerminal`, `describeRemoteFault`; `packages/mcp-server/src/remote-tei-pool.ts`: `createRemotePool`, `REMOTE_TEI_ENV_VAR`, pool size bounds; `packages/mcp-server/src/remote-tei-route.ts`: `isRemoteTeiGateOn`, `resolveEmbedTarget`.
- `packages/mcp-server/src/repo-allowlist.ts`: `repoAllowlistFromEnv`, `allowlistFor`, `assertRepoAllowed`, `credentialValue`, `describeRepoAllowlist`, `RepoNotAllowedError`, `CredentialScopeError`; `packages/mcp-server/src/repo-scope.ts`: `parseRepoRegistry`, `parseRepoScopes`, `repoScopeFromEnv`, `resolveContained`, `locateRepoPath`, `isGranted`, `isGrantedAllRepos`, `grantedRepos`, `authorizeRepo`, `authorizeRepoPath`, `rowsInGrant`, `refusalDigest`, `repoRefusalPayload`, `describeRepoScope`; `packages/mcp-server/src/repo-executor.ts`: `scopedGit`, `defaultScopedGitRunner`.
- `packages/mcp-server/src/reserved-actions.ts`: `RESERVED_NOTE_ACTIONS`, `reservedActionOf`, `reservedEmitRefusal`; `packages/mcp-server/src/retain-outbox.ts`: `RetainOutbox`, `isTransientRetainReason`, `retainBackoffMs`, defaults; `packages/mcp-server/src/retention-plan.ts`: `retentionFromEnv`, `windowDaysFor`, `planRetention`; `packages/mcp-server/src/room-record.ts`: `RoomRecorder`, `roomDelivery`, `roomRecordSession`, action constants; `packages/mcp-server/src/room-wake.ts`: `roomWakeFresh`, `roomNotice`, `huddleNotice`, `huddleClosedNotice`, `roomWakeTargets`, `unwoken`.

## Contracts

- `buildRehearsalEnv` in `packages/mcp-server/src/rehearsal-env.ts` copies only `PATH`, `HOME`, and `BUN_*` from the parent, emits loopback store URLs, requires tokens for listed surfaces, requires operator/desktop surfaces to be in that set, forbids swarm operators, validates extra env against regexes with duplicate rejection via `parseExtraEnv`, confines fixture paths to `runDir`, and refuses reuse of a `runDir` containing `skills/mirror.git/HEAD` without a fixture.
- `fakeGh` in `packages/mcp-server/src/rehearsal-fake-gh.ts` records every argv in `state.calls`, answers only `pr create|view|list`, rejects unsupported commands, duplicate open PRs, wrong `--repo`, and missing refs when `origin` is set; `acquireStateLock` retries for 5s, reclaims only stale locks, and releases only if the pid file still matches.
- `parseRemoteTeiConfig` returns `disabled` for blank URL, `refused` for non-https/unparsable URL or blank key, and `refused-overlap` for loopback host with port `8080`; invalid dim pins become absent. `classifyRemoteFault` never throws, defaults unknown errors to `transport`, and always sets `mayCacheWrite: false`; terminal classes have `attempts: 1`.
- `createRemotePool` throws unless `SUBSTRATE_TEI_REMOTE=on`, size is an integer in 1..64, `idleTimeoutMs` is positive when given, and an API key is not paired with a non-https URL; after `close()`, methods return `{ok:false, reason:"breaker-open"}` without calling members.
- `repoAllowlistFromEnv` treats blank as empty and malformed/non-canonical entries as `{ok:false}`; `assertRepoAllowed` throws the same `RepoNotAllowedError` for unknown and disallowed repos, and `credentialValue` throws `CredentialScopeError` on repo mismatch. `scopedGit` checks session grant, registration, surface grant, and path/repo match before invoking its runner, and passes `GIT_CEILING_DIRECTORIES` plus only the admitted repo credential.
- `reservedEmitRefusal` returns a refusal string starting `reserved-action` for non-operators, for operators attributing to another surface, and for all callers on reconcile actions; host-job actions pass only for the matching caller and surface, or a null caller with `isOperator`.
- `RetainOutbox.enqueue` caps size by dropping oldest with `onDrop(..., "outbox-full")`, drops immediately when `attempts >= maxAttempts`, and `drain` skips when `allow()` is false without consuming attempts. `planRetention` is pure and always returns `destructive: false`. `RoomRecorder.record` serializes per thread, writes nothing when `ledger.recorded` returns `null`, and caps remembered threads at 500.

## Connections

These files import from `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/types.ts`, `packages/mcp-server/src/recall-decay.ts`, `packages/mcp-server/src/planes/tei.ts`, `packages/mcp-server/src/corpus/validate.ts`, `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/outbox-file.ts`, `packages/mcp-server/src/env-flag.ts`, `packages/mcp-server/src/delta-rooms.ts`, and numerous action-constant modules listed in `packages/mcp-server/src/reserved-actions.ts`; they also use Node `crypto`, `fs`, `path`, `child_process`, `url`, and `zod` in `packages/mcp-server/src/rehearsal-fake-gh.ts`.

## Review notes

- Check any widening of `EXTRA_ENV_ALLOWLIST`, `FIXTURE_ENV_KEYS`, inherited env names in `packages/mcp-server/src/repo-executor.ts`, or loopback host handling in `packages/mcp-server/src/rehearsal-env.ts` and `packages/mcp-server/src/remote-tei-config.ts`.
- Check error messages still name rules, keys, surfaces, or hosts without echoing secret values, and that new reserved actions are added to the single set in `packages/mcp-server/src/reserved-actions.ts`.
- Check lock takeover, pool shard ordering and close-drain behaviour, repo directory nesting/canonicalisation, and outbox drop/backoff paths against existing callers before changing bounds or defaults.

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
