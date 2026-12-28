<!-- openwiki:v1 {"module":"packages/mcp-server/src (43/50)","sourcesHash":"44ab7aaacbee98952175a0ee5e0c07391bf6e3f7208f588e5f048d8b92de4726","sourceSha":"1b1d2c0bb0e3dc693f9c562c156ec797bc651497","sources":["packages/mcp-server/src/redact.ts","packages/mcp-server/src/redpanda-topics.ts","packages/mcp-server/src/rehearsal-env.ts","packages/mcp-server/src/rehearsal-fake-gh.ts","packages/mcp-server/src/rehearsal-skills.ts","packages/mcp-server/src/reinforcement.ts","packages/mcp-server/src/remote-tei-config.ts","packages/mcp-server/src/remote-tei-faults.ts","packages/mcp-server/src/remote-tei-pool.ts","packages/mcp-server/src/remote-tei-route.ts","packages/mcp-server/src/repo-allowlist.ts","packages/mcp-server/src/repo-executor.ts"]} -->
# packages/mcp-server/src (43/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice provides credential redaction, Redpanda topic planning, rehearsal-harness construction, spaced-reinforcement scheduling, remote embedding-plane routing and fault handling, and repository-scoped git execution for `packages/mcp-server/src`.

## Interface

- `packages/mcp-server/src/redact.ts` exports `REDACTED`, `REDACTED_PEM`, `REDACTION_RULES`, `RedactionRuleName`, `redact()`, `applyRule()`, `redactValue()`, `redactKnown()`, `SKILL_HIGH_CONFIDENCE_RULES`, `redactSkillContent()`, `scanSkillFiles()`, `SKILL_EXCLUSIONS`, and `SKILL_RULE_NAMES`; `applyRule()` throws `no redaction rule <​name>` for an unknown name.
- `packages/mcp-server/src/redpanda-topics.ts` exports `TopicSpec`, `BrokerObservation`, `BrokerOffsets`, `LagRow`, `TopicPlan`, `REDPANDA_TOPICS`, `lagRows()`, `planTopics()`, and `parseOffsetMetrics()`.
- `packages/mcp-server/src/rehearsal-env.ts` exports `LEDGER_KEYS`, `FIXTURE_ENV_KEYS`, `EXTRA_ENV_ALLOWLIST`, `EXTRA_ENV_KEYS`, `RehearsalEnvError`, `parseExtraEnv()`, `assertLoopback()`, `assertOperatorAllowed()`, `assertDesktopSurfacesAllowed()`, `buildRehearsalEnv()`, `storesEnvRecord()`, `consumerEnvRecord()`, and `toShellExports()`.
- `packages/mcp-server/src/rehearsal-fake-gh.ts` exports `FakePr`, `FakeGhState`, `FakeGhResult`, `EMPTY_STATE`, `FAKE_GH_MODULE`, `fakeGh()`, `readState()`, `writeState()`, `OWNERLESS_LOCK_GRACE_MS`, `StateLockIo`, `lockIsStale()`, `acquireStateLock()`, `runFakeGh()`, and `fakeGhScript()`.
- `packages/mcp-server/src/rehearsal-skills.ts` exports `FIXTURE_REPO`, `SEED_SKILL`, `SkillsFixture`, `skillsPaths()`, `buildSkillsFixture()`, and `removeSkillsFixture()`.
- `packages/mcp-server/src/reinforcement.ts` exports `ReinforceCandidate`, `ReinforceClass`, `ReinforceOptions`, `DueReinforcement`, and `dueReinforcements()`; no write operation is exported.
- `packages/mcp-server/src/remote-tei-config.ts` exports `RemoteTeiConfig`, `RemoteTeiRefusal`, `RemoteTeiResult`, `parseRemoteTeiConfig()`, and `remoteToTeiConfig()`.
- `packages/mcp-server/src/remote-tei-faults.ts` exports `REMOTE_TEI_MAX_ATTEMPTS` (4), `REMOTE_TEI_BACKOFF_BASE_MS` (250), `REMOTE_TEI_BACKOFF_CAP_MS` (4000), `REMOTE_TEI_FAULT_POLICY`, `retryAfterMsFromValue()`, `classifyRemoteFault()`, `remoteTeiBackoffMs()`, `remoteTeiRetryDelayMs()`, `isRemoteTeiTerminal()`, and `describeRemoteFault()`.
- `packages/mcp-server/src/remote-tei-pool.ts` exports `REMOTE_TEI_ENV_VAR`, `REMOTE_TEI_ENV_ON`, `REMOTE_POOL_SIZE_MIN` (1), `REMOTE_POOL_SIZE_MAX` (64), `RemotePoolOptions`, `RemotePool`, and `createRemotePool()`.
- `packages/mcp-server/src/remote-tei-route.ts` exports `EmbedTarget`, `isRemoteTeiGateOn()`, and `resolveEmbedTarget()`.
- `packages/mcp-server/src/repo-allowlist.ts` exports `REPO_ALLOWLIST_ENV`, `RepoAllowlist`, `RepoGrant`, `RepoNotAllowedError`, `CredentialScopeError`, `EMPTY_REPO_ALLOWLIST`, `repoAllowlistFromEnv()`, `allowlistFor()`, `assertRepoAllowed()`, `credentialValue()`, and `describeRepoAllowlist()`.
- `packages/mcp-server/src/repo-executor.ts` exports `ScopedGitResult`, `ScopedGitRunner`, `ScopedGitRequest`, `ScopedSession`, `ScopedLocation`, `ScopedGitOutcome`, `defaultScopedGitRunner`, and `scopedGit()`.

## Contracts

- In `redact.ts`, `redact()` runs `redactStructural()` first, then iterates `RULES` skipping `private-tag` and `pem`; rules with `apply` use it instead of `pattern`. `redactValue()` replaces a whole value under a sensitive key unless `COUNTER_KEY` matches and `isCount()` accepts it (finite number or digit string). `redactKnown()` deduplicates and drops empty needles, replaces unioned overlapping spans, and skips exact `EMITTED_MARKER` spans. `redactSkillContent()` claims `<​private>` spans first; overlapping high-confidence matches become findings unless `pem`/`jwt` is in `allowDocExamples`, in which case kind is `redaction`; non-high-confidence placeholders are `kept` with no replacement.
- In `redpanda-topics.ts`, `lagRows()` emits one row per non-null consumer, returns `unknown`/`null` lag when `offsets` is null or no `name/` end keys exist, treats missing commits as `0`, and sums `max(0, end-committed)`; `planTopics()` always sets `dry_run: true`, builds `rpk topic create <​name> -p <​partitions> -c retention.ms=<​retentionMs>` for missing topics, and lists undeclared `REDPANDA_TOPIC_PREFIX` topics sorted.
- In `rehearsal-env.ts`, `parseExtraEnv()` throws `RehearsalEnvError` for missing `=`, non-allowlisted key (checked with `Object.hasOwn`), regex-mismatched value, or duplicate. `assertLoopback()` accepts only `127.0.0.1`, `::1`, or `localhost` after bracket stripping. `buildRehearsalEnv()` copies only `PATH`, `HOME`, and `BUN_*` from `parentEnv`, validates surfaces/operator/desktop subsets, rejects a swarm operator, rejects a fixture mirror left in `runDir` without `skillsFixture`, and re-validates `extraEnv` via `parseExtraEnv()`.
- In `rehearsal-fake-gh.ts`, `fakeGh()` records argv before dispatch, handles only `pr create|view|list`, and returns code `2` or `1` failures otherwise; `pr create` requires `--repo`, `--head`, `--base`, `--title` and rejects duplicate open PRs and, when `origin` is set, refs failing `safeRef()`/`refExists()`. `acquireStateLock()` throws `fake gh state lock busy` after 5s, releases only when the pid file still holds its own pid, and `lockIsStale()` treats an unparsable pid as owned and a pid-less lock as stale only after `OWNERLESS_LOCK_GRACE_MS`.
- In `rehearsal-skills.ts`, `skillsPaths()` throws for non-absolute `runDir` or derived paths outside it; `buildSkillsFixture()` deletes `state` and `fixture` before rebuilding and sets `receive.denyNonFastForwards` and `receive.denyDeletes` on the bare origin; `removeSkillsFixture()` throws if either directory still exists after deletion.
- In `reinforcement.ts`, `dueReinforcements()` skips unknown kinds, `utility <​ minUtility` (default `0.6`), entries inside `cooldownMs` (default 7 days), and factors outside `[floor, dueBelow]` (defaults `0.82`, `0.9`); results sort by factor then id and are truncated to `max(0, limit ?? 20)`.
- In `remote-tei-config.ts`, unset/blank URL yields `disabled`; unparsable or non-`https:` URL or blank API key yields `refused`; loopback host with port `8080` yields `refused-overlap`. A dimension outside `1..8192` or non-digits yields `dim: undefined` without refusing.
- In `remote-tei-faults.ts`, `classifyRemoteFault()` checks reason, status, code, name, then message over a cycle-safe cause chain of at most 4 hops, defaults to `transport`, and sets `mayCacheWrite: false` for every class. Terminal classes have `attempts: 1` and `remoteTeiRetryDelayMs()` returns `0` for them; transient delay is `min(cap, max(backoff, retryAfterMs))`.
- In `remote-tei-pool.ts`, `createRemotePool()` throws unless `SUBSTRATE_TEI_REMOTE` trimmed/lowercased equals `on`, `size` is an integer in `1..64`, `idleTimeoutMs` is positive finite, and an `apiKey` implies an `https:​//` URL. `embed()` returns `input-refused` for multi-member pools over `MAX_TEXTS_PER_CALL`, shards contiguously from a rotating cursor, and after `close()` all operations return `{ok:false, reason:"breaker-open"}` without calling members; `close()` awaits in-flight promises.
- In `remote-tei-route.ts`, `resolveEmbedTarget()` returns `remote` only when `isRemoteTeiGateOn(env)` and `parsed.ok` are both true, otherwise `default` with no remote state.
- In `repo-allowlist.ts`, unset/blank env is `EMPTY_REPO_ALLOWLIST`; malformed JSON, non-object, empty session id, non-canonical repo id (via `scopeRepoId(repo) !== repo`), or invalid credential name all return `{ok:false}`. `assertRepoAllowed()` throws the same `RepoNotAllowedError` for unknown and disallowed repos; `credentialValue()` throws `CredentialScopeError` when `grant.repo !== repoId`.
- In `repo-executor.ts`, `scopedGit()` returns `{ok:false}` before calling `run` when the session grant, registration, grant check, or path/repo match fails; on success it passes `GIT_CEILING_DIRECTORIES` set to `dirname(root)` and, only for an admitted grant, `SUBSTRATE_REPO_CREDENTIAL` from `process.env`.

## Connections

- `redpanda-topics.ts` imports `CDC_TOPIC_PREFIX` from `cdc-relay.ts`, `RECALL_TELEMETRY_GROUP`/`RECALL_TELEMETRY_TOPIC` from `recall-telemetry.ts`, `RECALL_REPLAY_TOPIC` from `recall-replay-producer.ts`, and `REDPANDA_TOPIC_PREFIX` from `planes/redpanda.ts`.
- `rehearsal-env.ts` imports `tokenEnvName` from `config.ts`, `SURFACES`/`isSwarmSurface`/`Surface` from `types.ts`, and `node:crypto`, `node:fs`, `node:path`, `node:url`.
- `rehearsal-fake-gh.ts` imports `zod` and `node:fs`/`node:path`; `refExists()` spawns `git` via `Bun.spawnSync` with config files set to `/dev/null`.
- `rehearsal-skills.ts` imports `FIXTURE_ENV_KEYS` type from `rehearsal-env.ts`, `EMPTY_STATE`/`fakeGhScript`/`writeState` from `rehearsal-fake-gh.ts`, and runs `git` via `node:child_process`.
- `reinforcement.ts` imports `decayFactor` from `recall-decay.ts`.
- `remote-tei-config.ts` imports `DEFAULT_TEI_BATCH`, `DEFAULT_TEI_TIMEOUT_MS`, and `TeiConfig` from `config.ts`; `remoteToTeiConfig()` drops an empty `apiKey`.
- `remote-tei-faults.ts` imports `TeiReason` as a type from `planes/tei.ts` and `isRecord` from `corpus/validate.ts`; it reads no environment and performs no I/O in the shown code.
- `remote-tei-pool.ts` imports `createTeiClient`/`MAX_TEXTS_PER_CALL` from `planes/tei.ts` and creates one client per member, each with its own fetch closure delegating to `options.fetch ?? global fetch`.
- `remote-tei-route.ts` imports only types from `remote-tei-config.ts`.
- `repo-allowlist.ts` imports `scopeRepoId` from `event.ts`; `repo-executor.ts` imports `assertRepoAllowed`/`credentialValue`/`RepoNotAllowedError` from `repo-allowlist.ts`, `isGranted`/`locateRepoPath`/`realDirectoryOrNull`/`scopeRepoId` from `repo-scope.ts`, and spawns `git` with `spawnSync` in `defaultScopedGitRunner` using an inherited-env allowlist.

## Review notes

- In `redact.ts`, check `RULES` against `SKILL_RULES` for name, pattern, and replacement parity, and check any new `apply` function against its `pattern` on unterminated delimiters and repeated prefixes; check placeholder boundaries as whole-value tests in the skill pass and prefix lookaheads in the event pass, and check the counter exemption remains tied to `isCount()`.
- In `redpanda-topics.ts`, check key formatting in `parseOffsetMetrics()` (`topic/partition` and `group|topic/partition`) against the lookups in `lagRows()`, and that unknown lag never becomes `ok`.
- In `rehearsal-env.ts`, check every new key emitted by `buildRehearsalEnv()`, `storesEnvRecord()`, or `consumerEnvRecord()` for whether it crosses into a record that should not hold it, and that error messages interpolate keys/hosts rather than values.
- In `rehearsal-fake-gh.ts` and `rehearsal-skills.ts`, check lock takeover and release interleavings, and that `buildSkillsFixture()` still deletes before rebuilding inside the run directory.
- In `remote-tei-*.ts`, check that a new fault class maps to an existing `TeiReason`, keeps `mayCacheWrite: false`, and that gate checks remain exact-match on `on`; check pool sharding preserves input order and that post-`close()` paths call no member.
- In `repo-allowlist.ts` and `repo-executor.ts`, check that every refusal path returns before the runner is invoked, that `credentialValue()` is only called with the located `repo`, and that `childEnvironment()` still inherits only the listed names plus the call's own variables.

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

- `packages/mcp-server/src/redact.ts`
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
