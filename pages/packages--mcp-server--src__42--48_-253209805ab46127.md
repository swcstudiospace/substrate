<!-- openwiki:v1 {"module":"packages/mcp-server/src (42/48)","sourcesHash":"9465d5a0399ba8be17e16db5a3b06992333c7e4971e5bb36c67702e3ff5c22df","sourceSha":"6687e3deb9d5d18888a0d0fbfb0d77eaab5d2763","sources":["packages/mcp-server/src/redpanda-topics.ts","packages/mcp-server/src/rehearsal-env.ts","packages/mcp-server/src/rehearsal-fake-gh.ts","packages/mcp-server/src/rehearsal-skills.ts","packages/mcp-server/src/reinforcement.ts","packages/mcp-server/src/remote-tei-config.ts","packages/mcp-server/src/remote-tei-faults.ts","packages/mcp-server/src/remote-tei-pool.ts","packages/mcp-server/src/remote-tei-route.ts","packages/mcp-server/src/repo-allowlist.ts","packages/mcp-server/src/repo-executor.ts","packages/mcp-server/src/repo-scope.ts","packages/mcp-server/src/reserved-actions.ts","packages/mcp-server/src/retain-outbox.ts","packages/mcp-server/src/retention-plan.ts","packages/mcp-server/src/room-record.ts"]} -->
# packages/mcp-server/src (42/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides declarative infrastructure definitions, rehearsal-harness construction, scheduling and retention planners, remote embedding-plane routing, repository authorization gates, and ledger-write protections.

## Interface

- `packages/mcp-server/src/redpanda-topics.ts` exports `TopicSpec`, `BrokerObservation`, `BrokerOffsets`, `LagRow`, `TopicPlan`, `REDPANDA_TOPICS`, `lagRows`, `planTopics`, and `parseOffsetMetrics`; `planTopics` calls `lagRows`.
- `packages/mcp-server/src/rehearsal-env.ts` exports `LEDGER_KEYS`, `FIXTURE_ENV_KEYS`, `EXTRA_ENV_ALLOWLIST`, `EXTRA_ENV_KEYS`, `RehearsalEnvError`, `parseExtraEnv`, `assertLoopback`, `assertOperatorAllowed`, `assertDesktopSurfacesAllowed`, `buildRehearsalEnv`, `storesEnvRecord`, `consumerEnvRecord`, and `toShellExports`, plus their input and result interfaces; `buildRehearsalEnv` calls the assertion helpers and re-validates extra settings through `parseExtraEnv`.
- `packages/mcp-server/src/rehearsal-fake-gh.ts` exports `FakePr`, `FakeGhState`, `FakeGhResult`, `EMPTY_STATE`, `FAKE_GH_MODULE`, `OWNERLESS_LOCK_GRACE_MS`, `StateLockIo`, `fakeGh`, `readState`, `writeState`, `lockIsStale`, `acquireStateLock`, `runFakeGh`, and `fakeGhScript`; `runFakeGh` composes lock acquisition, state read/write, and `fakeGh`.
- `packages/mcp-server/src/rehearsal-skills.ts` exports `FIXTURE_REPO`, `SEED_SKILL`, `SkillsFixture`, `skillsPaths`, `buildSkillsFixture`, and `removeSkillsFixture`; it calls `fakeGhScript`, `writeState`, and `EMPTY_STATE` from the fake-`gh` module.
- `packages/mcp-server/src/reinforcement.ts` exports `ReinforceCandidate`, `ReinforceClass`, `ReinforceOptions`, `DueReinforcement`, and `dueReinforcements`.
- `packages/mcp-server/src/remote-tei-config.ts` exports `RemoteTeiConfig`, `RemoteTeiRefusal`, `RemoteTeiResult`, `parseRemoteTeiConfig`, and `remoteToTeiConfig`.
- `packages/mcp-server/src/remote-tei-faults.ts` exports the attempt/backoff constants, fault types, `REMOTE_TEI_FAULT_POLICY`, `retryAfterMsFromValue`, `classifyRemoteFault`, `remoteTeiBackoffMs`, `remoteTeiRetryDelayMs`, `isRemoteTeiTerminal`, and `describeRemoteFault`.
- `packages/mcp-server/src/remote-tei-pool.ts` exports gate and size constants, `RemotePoolOptions`, `RemotePool`, and `createRemotePool`, which constructs `createTeiClient` members. `packages/mcp-server/src/remote-tei-route.ts` exports `EmbedTarget`, `isRemoteTeiGateOn`, and `resolveEmbedTarget`.
- `packages/mcp-server/src/repo-allowlist.ts` exports `REPO_ALLOWLIST_ENV`, `RepoAllowlist`, `RepoGrant`, `RepoNotAllowedError`, `CredentialScopeError`, `EMPTY_REPO_ALLOWLIST`, `repoAllowlistFromEnv`, `allowlistFor`, `assertRepoAllowed`, `credentialValue`, and `describeRepoAllowlist`.
- `packages/mcp-server/src/repo-executor.ts` exports `ScopedGitResult`, `ScopedGitRunner`, `ScopedGitRequest`, `ScopedSession`, `ScopedLocation`, `ScopedGitOutcome`, `defaultScopedGitRunner`, and `scopedGit`; `scopedGit` calls allowlist, registry-location, and grant functions before invoking its runner.
- `packages/mcp-server/src/repo-scope.ts` exports registry/scope constants, registration and scope types, refusal types and messages, parsers, `repoScopeFromEnv`, path-location and grant predicates, digest/payload helpers, row filtering, and `describeRepoScope`.
- `packages/mcp-server/src/reserved-actions.ts` exports `RESERVED_NOTE_ACTIONS`, `reservedActionOf`, and `reservedEmitRefusal`.
- `packages/mcp-server/src/retain-outbox.ts` exports transient-reason data, outbox entry/candidate/outcome/options/stats types, defaults, `retainBackoffMs`, and `RetainOutbox`.
- `packages/mcp-server/src/retention-plan.ts` exports retention constants, policy/census/plan types, `retentionFromEnv`, `windowDaysFor`, `RETENTION_PLAN_NOTE`, and `planRetention`.
- `packages/mcp-server/src/room-record.ts` exports room action/session/budget constants, `RoomDelivery`, `roomDelivery`, `roomRecordSession`, `RoomLedger`, and `RoomRecorder`.

No external callers are shown in the given source except internal calls above.

## Contracts

`lagRows` omits consumer-less topics, returns `unknown` with null lag when offsets are absent or no matching partition ends exist, treats an uncommitted partition as offset `0`, and marks lag above `maxLag` as `lagging`. `planTopics` always returns `dry_run: true`, builds `rpk topic create` strings for missing declared topics, and lists undeclared broker topics with the imported prefix without removing them.

`parseExtraEnv` throws `RehearsalEnvError` for malformed entries, unlisted keys, values failing the listed regular expression, and duplicates. `buildRehearsalEnv` throws for unknown surfaces, operators without a token or on a swarm surface, desktop surfaces without tokens, missing surface tokens, non-loopback tracker or store URLs, fixture keys outside its list, fixture paths outside the run directory, a non-`file:​//` fixture remote, and an existing fixture mirror when no fixture is supplied. It starts from `PATH`, `HOME`, and `BUN_*` parent entries only, then adds generated scratch values.

`fakeGh` records every argv in state before dispatch, supports only `pr create`, `pr view`, and `pr list`, and returns exit code `2` for unsupported commands or missing required flags and `1` for repository, duplicate-open-PR, missing-ref, and missing-PR failures. `readState` returns an empty state on missing, unreadable, or invalid content. `acquireStateLock` retries for five seconds before throwing `fake gh state lock busy`; its release function re-reads the pid file and removes the lock only when the pid still matches.

`dueReinforcements` skips unknown kinds, utility below the threshold, and entries inside cooldown; it keeps factors in `[floor, dueBelow]`, sorts by factor then `id`, and caps the result at `limit`.

`parseRemoteTeiConfig` returns `disabled` for a blank remote URL, `refused` for an unparsable or non-HTTPS URL or blank key, and `refused-overlap` for a loopback hostname on port `8080`; invalid dimension pins are omitted rather than causing refusal. `classifyRemoteFault` checks reason, status, error code, error name, then message in that order, defaults unrecognized input to transient `transport`, caps parsed `Retry-After` at the backoff cap, and always sets `mayCacheWrite: false`. Terminal faults get one attempt; `remoteTeiRetryDelayMs` returns `0` for them.

`createRemotePool` throws unless the gate value trims and lower-cases to `on`, size is an integer from `1` to `64`, idle timeout is positive and finite when supplied, and an API key is not paired with a non-HTTPS URL. Multi-member `embed` returns `input-refused` above `MAX_TEXTS_PER_CALL`, shards contiguously with rotating member start, returns the first member-order failure, and concatenates successful vectors in shard order. After `close`, `configured` is false and `embed`, `info`, `health`, and `probe` return `breaker-open` without calling a member; `probe` otherwise requires every member to succeed.

Repository parsing returns a problem string instead of a partial result for malformed JSON, non-object values, non-canonical repository ids, invalid credential variable names, non-absolute or NUL-containing directories, unknown surfaces, extra registry fields, and shared or nested registered directories. `assertRepoAllowed` throws the same `RepoNotAllowedError` for unknown and disallowed repositories. `credentialValue` throws `CredentialScopeError` when the requested repository differs from the grant repository. `scopedGit` returns `{ ok: false, reason }` before calling the runner for session-allowlist, registration, path-location, grant, and named-versus-path repository mismatches; on success it passes `GIT_CEILING_DIRECTORIES` and, for session calls, `SUBSTRATE_REPO_CREDENTIAL` only when that credential variable is set.

`reservedEmitRefusal` returns null for non-reserved actions. Reconcile actions are refused for every caller through this function. The host-job action is allowed only for its matching caller and attributed surface, or for a null caller surface with `isOperator`; other reserved actions require `isOperator` and, when a caller surface exists, attribution to that same surface.

`RetainOutbox.enqueue` replaces an existing entry for the same bank and document, resets its schedule, drops the oldest entries beyond the bound as `outbox-full`, and immediately reports `exhausted` when the configured attempt ceiling is already reached. `drain` shares one in-flight pass, consumes no attempt when the gate refuses, stops mid-pass if the gate closes, deletes entries on `delivered`, `gone`, or `permanent`, increments attempts and reschedules on transient outcomes, and reports `exhausted` at the ceiling. `abandonAll` reports every remaining entry as `abandoned`.

`retentionFromEnv` clamps day values to `1..3650`, records malformed settings in `problems`, and ignores unknown kinds. `planRetention` omits empty kinds, always sets `destructive: false`, and sorts rows by descending `beyond_window` then kind.

`RoomRecorder.record` serializes writes per thread through a promise lane, writes nothing when the ledger cannot report recorded ids, appends each missing message at most once within that pass, stops appending after the cutoff aborts, and retains at most `ROOM_RECORD_THREADS_MAX` thread id sets.

## Connections

`redpanda-topics.ts` depends on prefix and topic constants from `cdc-relay.ts`, `recall-telemetry.ts`, `recall-replay-producer.ts`, and `planes/redpanda.ts`. `rehearsal-env.ts` depends on `tokenEnvName`, surface definitions, Node crypto/filesystem/path/url APIs, and generated randomness. `rehearsal-fake-gh.ts` depends on Node filesystem/process APIs, `Bun.spawnSync`, and `zod`; `rehearsal-skills.ts` depends on Node child-process/filesystem/path/url APIs and the fake-`gh` module. `reinforcement.ts` depends only on `decayFactor`. Remote TEI modules depend on TEI types/defaults from `config.ts` and `planes/tei.ts`, plus `isRecord` for fault inspection. Repository modules depend on `scopeRepoId`, surface types, Node filesystem/crypto/path APIs, and `spawnSync` in the default runner. `reserved-actions.ts` aggregates action constants from many sibling modules and `@​substrate/ledger`. `retain-outbox.ts` depends on `OutboxFile` and `outboxBackoffMs`. `retention-plan.ts` depends on `EVENT_KINDS`. `room-record.ts` depends on the `RoomMessage` type and a caller-supplied `RoomLedger`.

## Review notes

Check any change to prefixes, topic names, partition counts, retention, or consumer lag thresholds against every producer and consumer named by the imported constants, and check the `${name}/` prefix match in `lagRows` for similarly named topics. Review allowlist additions in `rehearsal-env.ts`, `repo-allowlist.ts`, and inherited environment names in `repo-executor.ts` for new keys or values that could carry secrets, hosts, or paths. Verify fake-`gh` lock changes under concurrent processes, missing pid files, owner changes during takeover, and state files with malformed fields. For the remote pool, test size `1` equivalence, empty input, oversized input, shard ordering, first-failure selection, timeout pass-through, and post-close behaviour. For fault classification, preserve the reason/status/code/name/message precedence and the terminal cache rule. For repository scope, test symlink and non-existent-path resolution, nested registrations, anonymous callers, and named/path mismatches. When adding a reserved action, confirm the emitting path and the host-job, operator, and reconcile exceptions. For the outbox, test replacement by bank/document key, bound eviction, gate closure mid-drain, attempt ceilings after hydration, and failed persistence.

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

- `packages/mcp-server/src/redpanda-topics.ts`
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
