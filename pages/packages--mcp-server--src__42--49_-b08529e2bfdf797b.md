<!-- openwiki:v1 {"module":"packages/mcp-server/src (42/49)","sourcesHash":"c0a5056acf0b2a2c7eac64149725ba0083964012591344a4b9a1dc2b8520d925","sourceSha":"6b96feacb20ffadc8ae5af5745dd79ae32d13246","sources":["packages/mcp-server/src/redact.ts","packages/mcp-server/src/redpanda-topics.ts","packages/mcp-server/src/rehearsal-env.ts","packages/mcp-server/src/rehearsal-fake-gh.ts","packages/mcp-server/src/rehearsal-skills.ts","packages/mcp-server/src/reinforcement.ts","packages/mcp-server/src/remote-tei-config.ts","packages/mcp-server/src/remote-tei-faults.ts","packages/mcp-server/src/remote-tei-pool.ts","packages/mcp-server/src/remote-tei-route.ts","packages/mcp-server/src/repo-allowlist.ts","packages/mcp-server/src/repo-executor.ts"]} -->
# packages/mcp-server/src (42/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides credential redaction, declarative Redpanda topics, isolated rehearsal fixtures, reinforcement scheduling, remote embedding configuration and fault handling, and repository-scoped git execution.

## Interface

- `packages/mcp-server/src/redact.ts` exports `REDACTED`, `REDACTED_PEM`, `REDACTION_RULES`, `redact`, `applyRule`, `redactValue`, `redactKnown`, `redactSkillContent`, `scanSkillFiles`, `SKILL_HIGH_CONFIDENCE_RULES`, `SKILL_EXCLUSIONS`, and `SKILL_RULE_NAMES`.
- `packages/mcp-server/src/redpanda-topics.ts` exports `REDPANDA_TOPICS`, `lagRows`, `planTopics`, and `parseOffsetMetrics`.
- `packages/mcp-server/src/rehearsal-env.ts` exports `buildRehearsalEnv`, `parseExtraEnv`, `assertLoopback`, `assertOperatorAllowed`, `assertDesktopSurfacesAllowed`, `storesEnvRecord`, `consumerEnvRecord`, `toShellExports`, `LEDGER_KEYS`, `FIXTURE_ENV_KEYS`, `EXTRA_ENV_ALLOWLIST`, and `RehearsalEnvError`.
- `packages/mcp-server/src/rehearsal-fake-gh.ts` exports `fakeGh`, `readState`, `writeState`, `lockIsStale`, `acquireStateLock`, `runFakeGh`, `fakeGhScript`, `EMPTY_STATE`, and `FAKE_GH_MODULE`; `packages/mcp-server/src/rehearsal-skills.ts` exports `buildSkillsFixture`, `removeSkillsFixture`, `skillsPaths`, `FIXTURE_REPO`, and `SEED_SKILL`.
- `packages/mcp-server/src/reinforcement.ts` exports `dueReinforcements`.
- `packages/mcp-server/src/remote-tei-config.ts` exports `parseRemoteTeiConfig` and `remoteToTeiConfig`; `packages/mcp-server/src/remote-tei-route.ts` exports `isRemoteTeiGateOn` and `resolveEmbedTarget`; `packages/mcp-server/src/remote-tei-pool.ts` exports `createRemotePool`; `packages/mcp-server/src/remote-tei-faults.ts` exports `classifyRemoteFault`, `remoteTeiBackoffMs`, `remoteTeiRetryDelayMs`, `isRemoteTeiTerminal`, `describeRemoteFault`, and `REMOTE_TEI_FAULT_POLICY`.
- `packages/mcp-server/src/repo-allowlist.ts` exports `repoAllowlistFromEnv`, `allowlistFor`, `assertRepoAllowed`, `credentialValue`, and `describeRepoAllowlist`; `packages/mcp-server/src/repo-executor.ts` exports `scopedGit` and `defaultScopedGitRunner`.

## Contracts

`redact` applies private-tag and PEM spans together on the original text, then applies remaining rules in order; rules with `apply` use that function instead of directly replacing with `pattern`. Placeholder and environment-reference values are excluded from several assignment rules. `redactValue` replaces whole values under sensitive keys, except counter keys whose values are finite numbers or digit strings. `redactKnown` ignores empty needles, replaces the union of overlapping occurrences, and skips only `[REDACTED]`, `[REDACTED_PEM]`, and `[REDACTED_TSKEY]`. In `redactSkillContent`, private blocks are claimed first; high-confidence matches become findings unless `pem` or `jwt` is allowed as a documentation example.

`lagRows` returns `unknown` when offsets are absent or a topic has no end offsets, and treats an uncommitted partition as offset 0. `planTopics` only reports creation commands and undeclared prefixed topics.

`buildRehearsalEnv` starts from `PATH`, `HOME`, and `BUN_*` parent values, requires loopback store URLs, validates fixture paths inside the run directory, and revalidates extra settings through `parseExtraEnv`. `parseExtraEnv` throws `RehearsalEnvError` for malformed entries, unlisted keys, invalid values, and duplicates.

`fakeGh` records every argv, supports only `pr create`, `pr view`, and `pr list`, and returns nonzero codes for unsupported or invalid calls. `acquireStateLock` throws after 5 seconds if acquisition does not succeed.

`parseRemoteTeiConfig` returns `disabled` for an unset URL, `refused` for an unparsable or non-HTTPS URL or missing key, and `refused-overlap` for a loopback URL on port 8080. `createRemotePool` throws unless its environment gate is `on`, size is 1–64, and an API key is paired with an HTTPS URL. After `close`, pool methods return `breaker-open` without calling members.

`repoAllowlistFromEnv` returns an empty allowlist for unset input and a problem result for malformed input. `assertRepoAllowed` throws the same `RepoNotAllowedError` for unknown and disallowed repositories. `scopedGit` performs its checks before invoking the runner.

## Connections

`packages/mcp-server/src/redpanda-topics.ts` imports constants from `packages/mcp-server/src/cdc-relay.ts`, `packages/mcp-server/src/recall-telemetry.ts`, `packages/mcp-server/src/recall-replay-producer.ts`, and `packages/mcp-server/src/planes/redpanda.ts`. `packages/mcp-server/src/rehearsal-env.ts` imports `tokenEnvName`, `SURFACES`, and `isSwarmSurface` from sibling modules. `packages/mcp-server/src/rehearsal-skills.ts` calls `fakeGhScript` and `writeState` from `packages/mcp-server/src/rehearsal-fake-gh.ts`. `packages/mcp-server/src/reinforcement.ts` calls `decayFactor`. The remote TEI modules depend on `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/planes/tei.ts`, and `packages/mcp-server/src/corpus/validate.ts`. `packages/mcp-server/src/repo-executor.ts` depends on `packages/mcp-server/src/repo-allowlist.ts` and `packages/mcp-server/src/repo-scope.ts`.

## Review notes

Check parity between each rule `pattern` and its `apply`, `scan`, or `accept` implementation, and between event and skill rule sets. Check claim ordering, overlap handling, placeholder boundaries, and line-number calculation in skill redaction. Check lock takeover, stale-lock restoration, and duplicate-PR prevention under concurrent fake-`gh` calls. Check that new environment keys cannot bypass loopback, run-directory, allowlist, or repository-scope checks. Check pool sharding order, first-failure propagation, and post-close behaviour.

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
