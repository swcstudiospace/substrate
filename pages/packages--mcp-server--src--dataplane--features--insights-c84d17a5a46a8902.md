<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/insights","sourcesHash":"c17332edf1227ad35b1c686d9e2988e148896a02791a7f297b622711dada163d","sourceSha":"a41410f2be2970f3a86090972111dca6a08fac3c","sources":["packages/mcp-server/src/dataplane/features/insights/cache.ts","packages/mcp-server/src/dataplane/features/insights/calibration.ts","packages/mcp-server/src/dataplane/features/insights/digests.ts","packages/mcp-server/src/dataplane/features/insights/findings.ts","packages/mcp-server/src/dataplane/features/insights/health.ts","packages/mcp-server/src/dataplane/features/insights/index.ts","packages/mcp-server/src/dataplane/features/insights/notices.ts","packages/mcp-server/src/dataplane/features/insights/objectives.ts","packages/mcp-server/src/dataplane/features/insights/ports.ts","packages/mcp-server/src/dataplane/features/insights/rollup.ts","packages/mcp-server/src/dataplane/features/insights/scan.ts","packages/mcp-server/src/dataplane/features/insights/shared.ts","packages/mcp-server/src/dataplane/features/insights/subscriptions.ts","packages/mcp-server/src/dataplane/features/insights/suggestions.ts","packages/mcp-server/src/dataplane/features/insights/testkit.ts","packages/mcp-server/src/dataplane/features/insights/thresholds.ts","packages/mcp-server/src/dataplane/features/insights/unregistered.ts","packages/mcp-server/src/dataplane/features/insights/watch.ts","packages/mcp-server/src/dataplane/features/insights/watermarks.ts"]} -->
# packages/mcp-server/src/dataplane/features/insights

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the Continuum data plane insights surface, CF-INSIGHTS-01 to CF-INSIGHTS-16, as stateful feature modules over stored snapshots, samples and subscriptions.

## Interface

`insightsModules(ports, registered?)` in `packages/mcp-server/src/dataplane/features/insights/index.ts` returns the modules in fixed order from `watchModule`, `findingModule`, `thresholdModule`, `digestModule`, `scanModule`, `calibrationModule`, `bankHealthModule`, `noticeModule`, `subscriptionModule`, `watermarkModule`, `ownerModule`, `rollupModule`, `suggestionModule`, `cacheClassModule`, `unregisteredModule` and `attainmentModule`; `INSIGHTS_MODULES` is that list built with `LIVE_PORTS` from `packages/mcp-server/src/dataplane/features/insights/ports.ts`. The same file re-exports `recordCalibrationSample`, `composeFindingNotices`, `ownedBreachLines`, `activeSubscriptions`, `seedSubscriptions`, `subscriptionKey`, `digestBatchFor` and the `InsightsHost` type for callers outside the feature registry. Each submodule factory in `packages/mcp-server/src/dataplane/features/insights/watch.ts`, `packages/mcp-server/src/dataplane/features/insights/findings.ts`, `packages/mcp-server/src/dataplane/features/insights/thresholds.ts`, `packages/mcp-server/src/dataplane/features/insights/digests.ts`, `packages/mcp-server/src/dataplane/features/insights/scan.ts`, `packages/mcp-server/src/dataplane/features/insights/calibration.ts`, `packages/mcp-server/src/dataplane/features/insights/health.ts`, `packages/mcp-server/src/dataplane/features/insights/notices.ts`, `packages/mcp-server/src/dataplane/features/insights/subscriptions.ts`, `packages/mcp-server/src/dataplane/features/insights/watermarks.ts`, `packages/mcp-server/src/dataplane/features/insights/objectives.ts`, `packages/mcp-server/src/dataplane/features/insights/rollup.ts`, `packages/mcp-server/src/dataplane/features/insights/suggestions.ts`, `packages/mcp-server/src/dataplane/features/insights/cache.ts` and `packages/mcp-server/src/dataplane/features/insights/unregistered.ts` returns one `FeatureModule` with a `CF-INSIGHTS-*` id, `create`, `actions`, optional `queries`, `sweep` and sometimes `observe`. Internally, `watch.ts` calls `reconcileFindings` and `evaluateRules` after captures, `digests.ts` and `findings.ts` read watch records, `notices.ts` reads findings, and `watermarks.ts` reads subscriptions. `packages/mcp-server/src/dataplane/features/insights/testkit.ts` exports `kit`, `answer`, `event`, `stateOf`, `must` and the `omp`, `codex` and `operator` actors over replaceable ports.

## Contracts

Creation inputs are Zod-validated and keyed deterministically, for example watch and threshold keys from `watchKey` plus argument hashes in `packages/mcp-server/src/dataplane/features/insights/shared.ts`, finding keys as watch key plus fingerprint, and notice keys as finding, surface and session hash. Actions are role-gated (`surface`, `owner`, `operator`, `server`) and guarded by current stored state: findings resolve only when the newest snapshot is complete and lacks the fingerprint, thresholds fire only after `consecutive` breaching snapshots and treat unavailable or missing-column snapshots as unevaluable, and digests compose only after a period ends. Judgements use fixed windows and floors: cache classes use 5-minute windows, 50 minimum lookups and a default 0.5 hit floor in `cache.ts`; calibration uses 30 days, at most 500 samples, 30 minimum samples and Brier bounds 0.15 and 0.25; attainment requires 80% of 96 daily 15-minute slots; suggestions clear only after two evaluations neither produce nor cannot read the resource; bank health breaches use the bounds encoded in `breaches` in `health.ts`. Null port results are treated as unreadable and cause sweeps to skip, queries to report not granted or fallback, or moves to fail their guards. `recordCalibrationSample` catches storage errors, increments a module-level `dropped` counter and returns `false`; `composeFindingNotices` races an 800 ms budget and returns empty lines on timeout or error; `digestBatchFor` returns `fallback: true` on error; `ownedBreachLines` returns an empty array on error.

## Connections

All modules depend on `feature`, `action`, `creation`, `query`, `walkRecords` and related types from `../../engine/types.ts`, on catalogue types from `../../catalogue/insights.ts`, and on helpers in `shared.ts` for time flooring, hashing, `insightRefusal`, `repoGranted` and `selfOrOperator`. `ports.ts` defines `InsightsPorts` and `InsightsHost`, with `LIVE_PORTS` delegating to `listInsights`, `runHostInsight`, `runInsight` and `substrateSources`, and mapping absent host methods to `null` or `false`. `subscriptions.ts` and `health.ts` use memory-scope authorization, `shared.ts` uses repository-scope authorization and operator-surface configuration, `unregistered.ts` uses the event-schema registry, and `rollup.ts` and `objectives.ts` read the ledger through `walkLedger`.

## Review notes

Check key construction and prefix scans when adding record kinds, since several modules share one feature id for two data shapes discriminated only by key prefix and runtime casts. Check every new state against the sweep move tables, action `from` lists and guard recomputation, especially two-hop limits in calibration and attainment sealing. Check time handling at window, hour, day and period boundaries, replay handling (`replayed`, `repeat: "move"`, locks), bounded history and row-byte trimming in `watch.ts` and `scan.ts`, and that null, partial, truncated and unavailable results never become a clearing, healthy or complete signal.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`
- `packages/mcp-server/src/dataplane/hooks/brief.ts`
- `packages/mcp-server/src/dataplane/hooks/insights.ts`

## Files

- `packages/mcp-server/src/dataplane/features/insights/cache.ts`
- `packages/mcp-server/src/dataplane/features/insights/calibration.ts`
- `packages/mcp-server/src/dataplane/features/insights/digests.ts`
- `packages/mcp-server/src/dataplane/features/insights/findings.ts`
- `packages/mcp-server/src/dataplane/features/insights/health.ts`
- `packages/mcp-server/src/dataplane/features/insights/index.ts`
- `packages/mcp-server/src/dataplane/features/insights/notices.ts`
- `packages/mcp-server/src/dataplane/features/insights/objectives.ts`
- `packages/mcp-server/src/dataplane/features/insights/ports.ts`
- `packages/mcp-server/src/dataplane/features/insights/rollup.ts`
- `packages/mcp-server/src/dataplane/features/insights/scan.ts`
- `packages/mcp-server/src/dataplane/features/insights/shared.ts`
- `packages/mcp-server/src/dataplane/features/insights/subscriptions.ts`
- `packages/mcp-server/src/dataplane/features/insights/suggestions.ts`
- `packages/mcp-server/src/dataplane/features/insights/testkit.ts`
- `packages/mcp-server/src/dataplane/features/insights/thresholds.ts`
- `packages/mcp-server/src/dataplane/features/insights/unregistered.ts`
- `packages/mcp-server/src/dataplane/features/insights/watch.ts`
- `packages/mcp-server/src/dataplane/features/insights/watermarks.ts`
