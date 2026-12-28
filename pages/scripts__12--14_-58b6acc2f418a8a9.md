<!-- openwiki:v1 {"module":"scripts (12/14)","sourcesHash":"bd161de5c206875be51e475c5ccae418b78a51228b009950eecb93d0205de601","sourceSha":"19db5a78223694b016a0ad0871b2e3a13f70070d","sources":["scripts/promote-advisor.ts","scripts/recall-replay-run.ts","scripts/reconcile.ts","scripts/redpanda-topics.ts","scripts/rehearsal.ts"]} -->
# scripts (12/14)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides operator-facing command-line scripts for promotion advice, recall replay, cross-layer reconciliation, Redpanda topic checks, and isolated rehearsal environments.

## Interface

- `scripts/promote-advisor.ts` exports `VERDICTS`, `COVERAGE_MIN`, `MAX_GAP_FRACTION`, `parseSeriesAnswer`, `windowSeconds`, `keyOf`, `requiredSeries`, `judgeCriterion`, `judgeFlag`, `liveGetter`, `parseFixture`, `offlineGetter`, `sloHistoryOf`, `buildReport`, `formatReport`, `parseArgs`, and `main`; its `import.meta.main` block calls `main(process.argv.slice(2))`, which calls `buildReport`, and `buildReport` calls `requiredSeries`, `parseSeriesAnswer`, and `judgeFlag`.
- `scripts/recall-replay-run.ts` exports `ReplayRunDeps` and `runRecallReplay`; its `import.meta.main` block calls `runRecallReplay(process.argv.slice(2), process.env)`.
- `scripts/reconcile.ts` exports nothing shown; it calls `reconcileMain(process.argv.slice(2), {out, err})` from `packages/mcp-server/src/reconcile-main.ts` and passes the result to `process.exit`.
- `scripts/redpanda-topics.ts` exports `TopicsRunResult` and `main(argv, env, fetchImpl)`; its `import.meta.main` block writes `main`'s `stdout`/`stderr` and exits with its `code`.
- `scripts/rehearsal.ts` exports parsers and guards including `parseName`, `parseSurfaces`, `parseOperator`, `parseDesktopSurfaces`, `refusePort`, `refuseDockerEnv`, `refuseDockerEndpoint`, `refuseCheckoutDir`, `mayStop`, `ensurePrivateDir`, `acquireNameLock`, `withNameLock`, `confirmSpawnedTwin`, `pauseScratchStoreUnlocked`, `indexArchiveRestoreDrill`, and `runRehearsalHooks`; its `import.meta.main` block calls its internal `main`.

## Contracts

- In `scripts/promote-advisor.ts`, `parseSeriesAnswer` returns `{ok:false}` for status `0`, history-off `404`, `400`, `401`/`403`, `429`, `503`, other non-`200`, and malformed bodies; `judgeCriterion` returns `series-unavailable` when any required series is not `ok`, `insufficient-data` for truncated or window-capped answers, coverage below `COVERAGE_MIN`, gaps above `MAX_GAP_FRACTION`, missing extended own-series points, or sample counts below `minSamples`, and otherwise `ready` or `hold` from `compare`; `judgeFlag` applies precedence `hold`, then `series-unavailable`, then `insufficient-data`, else `ready`. `liveGetter` uses `GET`, `redirect:"manual"`, a 5000 ms abort signal, and a 4,000,000-byte body cap. `main` returns `0` after a report and `2` for usage errors, unknown or non-policy `--flag`, invalid `SUBSTRATE_URL`, or fixture errors.
- In `scripts/recall-replay-run.ts`, `parseArgs` returns `null` for duplicate, unknown, missing, or invalid arguments, including non-finite or negative weights; `runRecallReplay` returns `2` for usage/configuration failures, `1` when the topic or store read fails, and `0` after printing the JSON report, closing stream and store in `finally`.
- In `scripts/redpanda-topics.ts`, `main` returns `2` without `--dry-run` or on bad arguments/configuration, `3` when broker reads fail, `1` when topics must be created or lag state is `lagging`, and `0` otherwise, including when `SUBSTRATE_REDPANDA` is off.
- In `scripts/rehearsal.ts`, exported guards throw `RehearsalRefused` or return refusal strings for reserved ports, invalid names/surfaces/operators, non-local Docker settings/endpoints, production checkout paths, unverifiable processes, and missing store containers; `ensurePrivateDir` requires a non-symlink directory owned by the current user with mode `0700`; `acquireNameLock` uses non-blocking `flock` and throws when the lock is held; `mayStop` compares pid, start time, argv suffix, cwd, cgroup, and listening ports.

## Connections

- `scripts/promote-advisor.ts` imports from `packages/mcp-server/src/flag-registry.ts` and `scripts/doctor-runtime.ts`, and reads `node:fs`.
- `scripts/recall-replay-run.ts` imports `IndexStore`, Redpanda plane functions, `RECALL_REPLAY_TOPIC`, and replay helpers from `packages/mcp-server/src/`.
- `scripts/reconcile.ts` depends only on `packages/mcp-server/src/reconcile-main.ts` in the shown source.
- `scripts/redpanda-topics.ts` imports topic planning from `packages/mcp-server/src/redpanda-topics.ts`, `parsePlaneUrl` from `packages/mcp-server/src/planes/plane-kit.ts`, and `parseRedpandaMode` from `packages/mcp-server/src/planes/redpanda.ts`.
- `scripts/rehearsal.ts` imports from `packages/mcp-server/src/index-archive.ts`, `packages/corpus/src/guards.ts`, `packages/mcp-server/src/index-store.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/rehearsal-env.ts`, `packages/mcp-server/src/rehearsal-skills.ts`, `packages/mcp-server/src/types.ts`, and `packages/worktree-snapshot/src/proc-stat.ts`, plus Node and Bun APIs; it dynamically imports `scripts/chaos-planes.ts`.

## Review notes

- Check verdict precedence, coverage/gap arithmetic, sample thresholds, and status-to-result mapping in `scripts/promote-advisor.ts` when registry evidence shapes change.
- Check exit-code paths and cleanup in `finally` blocks in `scripts/recall-replay-run.ts` and `scripts/rehearsal.ts` when dependencies or argument parsing change.
- Check response-size caps, timeout use, and error text that may include configured values in `scripts/redpanda-topics.ts` and `scripts/promote-advisor.ts`.
- Check identity verification before signals, Docker label/name selection, lock release, and private-directory modes in `scripts/rehearsal.ts` when process, container, or filesystem handling changes.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/features/lakehouse/drift.ts`

## Files

- `scripts/promote-advisor.ts`
- `scripts/recall-replay-run.ts`
- `scripts/reconcile.ts`
- `scripts/redpanda-topics.ts`
- `scripts/rehearsal.ts`
