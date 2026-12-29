<!-- openwiki:v1 {"module":"packages/mcp-server/src (43/50)","sourcesHash":"34b6c6308fe70af920f6d581bceed102954ec8fc1cc6e944973bfb40ef0db2f3","sourceSha":"4ff4faecd308796fc8db05dcd9b6992a0aee28cc","sources":["packages/mcp-server/src/rehearsal-env.ts","packages/mcp-server/src/rehearsal-fake-gh.ts","packages/mcp-server/src/rehearsal-skills.ts","packages/mcp-server/src/reinforcement.ts","packages/mcp-server/src/remote-tei-config.ts","packages/mcp-server/src/remote-tei-faults.ts","packages/mcp-server/src/remote-tei-pool.ts","packages/mcp-server/src/remote-tei-route.ts","packages/mcp-server/src/repo-allowlist.ts","packages/mcp-server/src/repo-executor.ts","packages/mcp-server/src/repo-scope.ts","packages/mcp-server/src/reserved-actions.ts","packages/mcp-server/src/retain-outbox.ts","packages/mcp-server/src/retention-plan.ts","packages/mcp-server/src/room-record.ts","packages/mcp-server/src/room-wake.ts"]} -->
# packages/mcp-server/src (43/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` builds isolated rehearsal environments and fixtures, schedules memory reinforcement, configures remote embeddings, gates repository access, reserves ledger actions, and handles retain, retention, and room bookkeeping.

## Interface

- `packages/mcp-server/src/rehearsal-env.ts` exports `buildRehearsalEnv`, `storesEnvRecord`, `consumerEnvRecord`, `toShellExports`, `parseExtraEnv`, `assertLoopback`, `assertOperatorAllowed`, `assertDesktopSurfacesAllowed`, `RehearsalEnvError`, `LEDGER_KEYS`, `FIXTURE_ENV_KEYS`, `EXTRA_ENV_ALLOWLIST`, and `EXTRA_ENV_KEYS`. `buildRehearsalEnv` internally calls `parseExtraEnv`, `fixtureEnv`, `trackerBlock`, and `scratchStoreRecords`.
- `packages/mcp-server/src/rehearsal-fake-gh.ts` exports `fakeGh`, `runFakeGh`, `fakeGhScript`, `readState`, `writeState`, `acquireStateLock`, `lockIsStale`, `EMPTY_STATE`, `FAKE_GH_MODULE`, and `OWNERLESS_LOCK_GRACE_MS`; `runFakeGh` calls `acquireStateLock`, `readState`, `fakeGh`, and `writeState`.
- `packages/mcp-server/src/rehearsal-skills.ts` exports `skillsPaths`, `buildSkillsFixture`, `removeSkillsFixture`, `FIXTURE_REPO`, and `SEED_SKILL`; it calls `fakeGhScript`, `writeState`, and `EMPTY_STATE` from `packages/mcp-server/src/rehearsal-fake-gh.ts`.
- `packages/mcp-server/src/reinforcement.ts` exports `dueReinforcements`.
- `packages/mcp-server/src/remote-tei-config.ts` exports `parseRemoteTeiConfig` and `remoteToTeiConfig`. `packages/mcp-server/src/remote-tei-route.ts` exports `isRemoteTeiGateOn` and `resolveEmbedTarget`. `packages/mcp-server/src/remote-tei-pool.ts` exports `createRemotePool` and its size and gate constants. `packages/mcp-server/src/remote-tei-faults.ts` exports `REMOTE_TEI_FAULT_POLICY`, `classifyRemoteFault`, `retryAfterMsFromValue`, `remoteTeiBackoffMs`, `remoteTeiRetryDelayMs`, `isRemoteTeiTerminal`, and `describeRemoteFault`.
- `packages/mcp-server/src/repo-scope.ts` exports parsers, location and grant checks including `parseRepoRegistry`, `parseRepoScopes`, `repoScopeFromEnv`, `locateRepoPath`, `authorizeRepo`, `authorizeRepoPath`, `rowsInGrant`, and `describeRepoScope`. `packages/mcp-server/src/repo-allowlist.ts` exports `repoAllowlistFromEnv`, `assertRepoAllowed`, `credentialValue`, and `describeRepoAllowlist`. `packages/mcp-server/src/repo-executor.ts` exports `scopedGit` and `defaultScopedGitRunner`, calling both modules before invoking its injected runner.
- `packages/mcp-server/src/reserved-actions.ts` exports `RESERVED_NOTE_ACTIONS`, `reservedActionOf`, and `reservedEmitRefusal`. `packages/mcp-server/src/retain-outbox.ts` exports `RetainOutbox`, `retainBackoffMs`, and `isTransientRetainReason`. `packages/mcp-server/src/retention-plan.ts` exports `retentionFromEnv`, `windowDaysFor`, and `planRetention`. `packages/mcp-server/src/room-record.ts` exports `RoomRecorder`, `roomDelivery`, and `roomRecordSession`. `packages/mcp-server/src/room-wake.ts` exports `roomWakeFresh`, `roomWakeTargets`, `roomNotice`, `huddleNotice`, `huddleClosedNotice`, and `unwoken`. No external callers are shown in the supplied source.

## Contracts

- `packages/mcp-server/src/rehearsal-env.ts` rejects non-loopback store or tracker URLs, unknown surfaces, operators without surface tokens or that are swarm surfaces, desktop surfaces without tokens, unknown fixture keys, fixture paths outside `runDir`, non-`file:​//` fixture remotes, duplicates or disallowed values in extra environment entries, and reuse of a run directory containing `skills/mirror.git/HEAD` without a fixture. Errors are `RehearsalEnvError`.
- `packages/mcp-server/src/rehearsal-fake-gh.ts` records every invocation before dispatch, accepts only `pr create`, `pr view`, and `pr list`, rejects duplicate open pull requests for the same head/base/repo, optionally checks refs in `origin`, and serializes state access through a directory lock with stale-owner recovery and a 5-second busy failure.
- `packages/mcp-server/src/rehearsal-skills.ts` requires an absolute `runDir`, deletes and rebuilds `skills` and `skills-fixture` on every `buildSkillsFixture` call, and throws from `removeSkillsFixture` if either path still exists after deletion.
- `packages/mcp-server/src/reinforcement.ts` includes only candidates whose class utility is at least `minUtility` (default `0.6`), whose decay factor is within `[floor, dueBelow]` (defaults `0.82`–`0.9`), and outside `cooldownMs` (default 7 days); it sorts by factor then `id` and slices to `limit` (default `20`).
- `packages/mcp-server/src/remote-tei-config.ts` returns `disabled` for a blank URL, `refused` for an unparsable or non-https URL or missing key, and `refused-overlap` for a loopback host on port `8080`; invalid dimensions become an absent pin rather than a refusal. `packages/mcp-server/src/remote-tei-pool.ts` throws at creation unless `SUBSTRATE_TEI_REMOTE=on`, size is an integer in `1..64`, `idleTimeoutMs` is positive and finite, and any API key is paired with an https URL; after `close()` its methods return `{ ok: false, reason: "breaker-open" }` without calling members.
- `packages/mcp-server/src/remote-tei-faults.ts` assigns transient classes `attempts: REMOTE_TEI_MAX_ATTEMPTS` and terminal classes `attempts: 1`; every `RemoteFault` has `mayCacheWrite: false`. `classifyRemoteFault` is total: unrecognised or exceptional input yields `transport`.
- `packages/mcp-server/src/repo-scope.ts` rejects non-canonical `owner/name` keys, non-absolute or NUL-containing directories, unknown registry fields, and directories shared or nested across repositories. `packages/mcp-server/src/repo-executor.ts` returns a refusal outcome before calling the runner when session grants, registration, path location, surface grants, or named/path repository agreement fail.
- `packages/mcp-server/src/reserved-actions.ts` gives reconcile actions no permitted caller through `reservedEmitRefusal`, restricts host-job actions to their named surface (or a null caller surface with `isOperator`), and otherwise requires operators to write under their own surface.
- `packages/mcp-server/src/retain-outbox.ts` deduplicates by `bank` plus `document_id`, drops oldest entries beyond `max` with cause `outbox-full`, drops at `maxAttempts` with cause `exhausted`, and gates drains through `allow()` without consuming attempts when refused. `packages/mcp-server/src/retention-plan.ts` always returns `destructive: false` and collects ignored settings in `problems` instead of throwing.
- `packages/mcp-server/src/room-record.ts` writes nothing when the ledger returns `null` from `recorded`, serializes writes per thread through promise lanes, and stops appending after `cutoff` aborts.

## Connections

These files depend on Node `node:crypto`, `node:fs`, `node:path`, `node:url`, and `node:child_process`, on `zod` in `packages/mcp-server/src/rehearsal-fake-gh.ts`, and on sibling modules including `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/types.ts`, `packages/mcp-server/src/recall-decay.ts`, `packages/mcp-server/src/planes/tei.ts`, `packages/mcp-server/src/corpus/validate.ts`, `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/outbox-file.ts`, `packages/mcp-server/src/env-flag.ts`, and `packages/mcp-server/src/delta-rooms.ts`. `packages/mcp-server/src/reserved-actions.ts` imports action constants from many sibling modules and from `@​substrate/ledger`.

## Review notes

- Check that any new environment key, surface, fault class, refusal reason, or reserved action is added to every closed set, policy table, allowlist, and exporter that enumerates it.
- Check error paths for values echoed into messages, especially URLs, keys, paths, and extra-environment values in `packages/mcp-server/src/rehearsal-env.ts`, `packages/mcp-server/src/remote-tei-faults.ts`, and `packages/mcp-server/src/repo-scope.ts`.
- Check ordering and subset invariants when `surfaces`, `operator`, `desktopSurfaces`, named repositories, and paths change, and that refusal still precedes process spawning in `packages/mcp-server/src/repo-executor.ts`.
- Check concurrency changes against the lock takeover, drain sharing, per-thread lanes, and in-flight tracking in `packages/mcp-server/src/rehearsal-fake-gh.ts`, `packages/mcp-server/src/retain-outbox.ts`, `packages/mcp-server/src/room-record.ts`, and `packages/mcp-server/src/remote-tei-pool.ts`.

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
