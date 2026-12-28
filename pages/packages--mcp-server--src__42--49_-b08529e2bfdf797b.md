<!-- openwiki:v1 {"module":"packages/mcp-server/src (42/49)","sourcesHash":"44ab7aaacbee98952175a0ee5e0c07391bf6e3f7208f588e5f048d8b92de4726","sourceSha":"b128a95d61b4f4f78008cae3ef044cf2c984f6e9","sources":["packages/mcp-server/src/redact.ts","packages/mcp-server/src/redpanda-topics.ts","packages/mcp-server/src/rehearsal-env.ts","packages/mcp-server/src/rehearsal-fake-gh.ts","packages/mcp-server/src/rehearsal-skills.ts","packages/mcp-server/src/reinforcement.ts","packages/mcp-server/src/remote-tei-config.ts","packages/mcp-server/src/remote-tei-faults.ts","packages/mcp-server/src/remote-tei-pool.ts","packages/mcp-server/src/remote-tei-route.ts","packages/mcp-server/src/repo-allowlist.ts","packages/mcp-server/src/repo-executor.ts"]} -->
# packages/mcp-server/src (42/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides credential redaction, rehearsal isolation, remote embedding routing, repository scoping, topic declarations, and memory reinforcement scheduling.

## Interface

- `packages/mcp-server/src/redact.ts`: exports `REDACTED`, `REDACTED_PEM`, `REDACTION_RULES`, `RedactionRuleName`, `redact()`, `applyRule()`, `redactValue()`, `redactKnown()`, `SKILL_HIGH_CONFIDENCE_RULES`, `SKILL_EXCLUSIONS`, `SKILL_RULE_NAMES`, `redactSkillContent()`, `scanSkillFiles()`, and skill hit/option types.
- `packages/mcp-server/src/redpanda-topics.ts`: exports `TopicSpec`, `REDPANDA_TOPICS`, `BrokerObservation`, `BrokerOffsets`, `LagRow`, `lagRows()`, `TopicPlan`, `planTopics()`, and `parseOffsetMetrics()`.
- `packages/mcp-server/src/rehearsal-env.ts`: exports `LEDGER_KEYS`, `FIXTURE_ENV_KEYS`, `EXTRA_ENV_ALLOWLIST`, `EXTRA_ENV_KEYS`, `RehearsalEnvError`, `parseExtraEnv()`, `assertLoopback()`, `assertOperatorAllowed()`, `assertDesktopSurfacesAllowed()`, `buildRehearsalEnv()`, `storesEnvRecord()`, `consumerEnvRecord()`, `toShellExports()`, and input types.
- `packages/mcp-server/src/rehearsal-fake-gh.ts`: exports `FakePr`, `FakeGhState`, `FakeGhResult`, `EMPTY_STATE`, `FAKE_GH_MODULE`, `fakeGh()`, `readState()`, `writeState()`, `OWNERLESS_LOCK_GRACE_MS`, `StateLockIo`, `lockIsStale()`, `acquireStateLock()`, `runFakeGh()`, and `fakeGhScript()`.
- `packages/mcp-server/src/rehearsal-skills.ts`: exports `FIXTURE_REPO`, `SEED_SKILL`, `SkillsFixture`, `skillsPaths()`, `buildSkillsFixture()`, and `removeSkillsFixture()`.
- `packages/mcp-server/src/reinforcement.ts`: exports `ReinforceCandidate`, `ReinforceClass`, `ReinforceOptions`, `DueReinforcement`, and `dueReinforcements()`.
- `packages/mcp-server/src/remote-tei-config.ts`: exports `RemoteTeiConfig`, `RemoteTeiRefusal`, `RemoteTeiResult`, `parseRemoteTeiConfig()`, and `remoteToTeiConfig()`. `packages/mcp-server/src/remote-tei-faults.ts` exports fault constants, `REMOTE_TEI_FAULT_POLICY`, `classifyRemoteFault()`, `remoteTeiBackoffMs()`, `remoteTeiRetryDelayMs()`, `isRemoteTeiTerminal()`, `describeRemoteFault()`, and `retryAfterMsFromValue()`. `packages/mcp-server/src/remote-tei-pool.ts` exports `createRemotePool()` and pool types/constants. `packages/mcp-server/src/remote-tei-route.ts` exports `EmbedTarget`, `isRemoteTeiGateOn()`, and `resolveEmbedTarget()`.
- `packages/mcp-server/src/repo-allowlist.ts`: exports `REPO_ALLOWLIST_ENV`, `RepoAllowlist`, `RepoGrant`, `RepoNotAllowedError`, `CredentialScopeError`, `repoAllowlistFromEnv()`, `allowlistFor()`, `assertRepoAllowed()`, `credentialValue()`, and `describeRepoAllowlist()`. `packages/mcp-server/src/repo-executor.ts` exports `ScopedGitRequest`, `ScopedGitOutcome`, `ScopedGitRunner`, `defaultScopedGitRunner`, and `scopedGit()`.

## Contracts

- `redact()` applies structural `<​private>` and PEM spans on the original text via `redactStructural()`, then applies `RULES` in order, skipping `private-tag` and `pem` in the second pass; rules with `apply` use that function instead of `pattern`. `redactValue()` recurses through arrays/objects and replaces whole values under `SENSITIVE_KEY` keys with `REDACTED`, except counter keys passing `COUNTER_KEY` with `isCount()` values. `redactKnown()` deduplicates non-empty values, replaces unioned overlapping occurrences, and splits around `EMITTED_MARKER` spans. `redactSkillContent()` claims private blocks first, treats `SKILL_HIGH_CONFIDENCE_RULES` as findings unless `pem`/`jwt` are in `allowDocExamples`, records `redactions` and `findings` with 1-based lines, and returns replaced text.
- `lagRows()` returns no rows for `consumer: null`, `unknown` with `lag: null` when offsets are absent or no end offsets match, otherwise summed `max(0, end - committed)` lag and `lagging` above `maxLag`. `planTopics()` always returns `dry_run: true`, `rpk topic create` commands for missing topics, and sorted undeclared `fabric-*` topics. `parseOffsetMetrics()` ignores unrecognized lines and non-finite or unlabeled values.
- `buildRehearsalEnv()` validates surfaces, operator, and desktop surfaces, copies only `PATH`, `HOME`, and `BUN_*` from `parentEnv`, asserts loopback store URLs, revalidates `extraEnv` via `parseExtraEnv()`, validates fixture keys/paths, and throws `RehearsalEnvError` on refusal. `parseExtraEnv()` throws on bad format, unknown key, disallowed value, or duplicate. `fakeGh()` records every argv in `state.calls`, supports only `pr create|view|list`, and returns non-zero results for unsupported or invalid calls. `acquireStateLock()` throws `fake gh state lock busy` after 5,000 ms.
- `dueReinforcements()` skips unknown kinds, utility below `minUtility` (default 0.6), and entries inside `cooldownMs` (default 7 days); it includes factors in `[floor, dueBelow]` (defaults 0.82, 0.9), sorts by factor then id, and slices to `limit` (default 20).
- `parseRemoteTeiConfig()` returns `disabled` for blank URL, `refused` for unparsable/non-https URL or blank key, `refused-overlap` for loopback host with port `8080`, and otherwise config with trimmed trailing slashes. `classifyRemoteFault()` never throws, checks reason, status, code, name, then message, and defaults to `transport`; every `RemoteFault` has `mayCacheWrite: false`. `createRemotePool()` throws unless the gate is exactly `on`, size is 1..64, idle timeout is positive finite, and an API key implies an https URL; after `close()`, methods return `breaker-open` without calling members. `resolveEmbedTarget()` returns remote only when gate is on and `parsed.ok`.
- `repoAllowlistFromEnv()` returns empty allowlist for unset/blank, and `ok: false` for invalid JSON, non-object, empty session id, non-canonical repo id, or invalid credential name. `assertRepoAllowed()` throws `RepoNotAllowedError` without the repo id; `credentialValue()` throws `CredentialScopeError` on repo mismatch. `scopedGit()` returns refusal before calling `run` when session grant, registration, path location, surface grant, or path/repo match fails.

## Connections

- `packages/mcp-server/src/redpanda-topics.ts` imports from `packages/mcp-server/src/cdc-relay.ts`, `packages/mcp-server/src/recall-telemetry.ts`, `packages/mcp-server/src/recall-replay-producer.ts`, and `packages/mcp-server/src/planes/redpanda.ts`.
- `packages/mcp-server/src/rehearsal-env.ts` imports `node:crypto`, `node:fs`, `node:path`, `node:url`, `packages/mcp-server/src/config.ts`, and `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/rehearsal-fake-gh.ts` imports `node:fs`, `node:path`, and `zod`, and uses `Bun.spawnSync` in `refExists()`. `packages/mcp-server/src/rehearsal-skills.ts` imports `node:child_process`, `node:fs`, `node:path`, `node:url`, `packages/mcp-server/src/rehearsal-env.ts`, and `packages/mcp-server/src/rehearsal-fake-gh.ts`, and invokes `git` via `execFileSync`.
- `packages/mcp-server/src/reinforcement.ts` imports `decayFactor` from `packages/mcp-server/src/recall-decay.ts`.
- `packages/mcp-server/src/remote-tei-config.ts` imports from `packages/mcp-server/src/config.ts`. `packages/mcp-server/src/remote-tei-faults.ts` imports types from `packages/mcp-server/src/planes/tei.ts` and `isRecord` from `packages/mcp-server/src/corpus/validate.ts`. `packages/mcp-server/src/remote-tei-pool.ts` imports `createTeiClient` and `MAX_TEXTS_PER_CALL` from `packages/mcp-server/src/planes/tei.ts` and types from `packages/mcp-server/src/config.ts`. `packages/mcp-server/src/remote-tei-route.ts` imports types from `packages/mcp-server/src/remote-tei-config.ts`.
- `packages/mcp-server/src/repo-allowlist.ts` imports `scopeRepoId` from `packages/mcp-server/src/event.ts`. `packages/mcp-server/src/repo-executor.ts` imports `node:child_process`, `node:path`, `packages/mcp-server/src/repo-allowlist.ts`, `packages/mcp-server/src/repo-scope.ts`, and `packages/mcp-server/src/types.ts`; `defaultScopedGitRunner` uses `spawnSync("git", ...)`.

## Review notes

- Check `RULES` order, `apply` versus `pattern` parity, placeholder guards, and structural overlap handling in `packages/mcp-server/src/redact.ts`; check `SENSITIVE_KEY`/`COUNTER_KEY` interaction and skill finding versus redaction classification.
- Check topic names built from imported prefixes, lag handling for missing committed offsets, and metric label parsing in `packages/mcp-server/src/redpanda-topics.ts`.
- Check allowlist expansion, loopback checks, fixture path containment, and error messages that embed keys or truncated values in `packages/mcp-server/src/rehearsal-env.ts`; check lock stale/takeover races and state schema defaults in `packages/mcp-server/src/rehearsal-fake-gh.ts`; check deletion/rebuild and git env in `packages/mcp-server/src/rehearsal-skills.ts`.
- Check gate parsing, https/key checks, shard order, post-close behavior, and primary-only `snapshot`/`info`/`health` in the remote TEI files; check status/reason precedence and `Retry-After` capping in `packages/mcp-server/src/remote-tei-faults.ts`.
- Check canonical repo validation, credential scoping, refusal indistinguishability, and that `scopedGit()` never calls the runner on refusal in the repo files.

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
