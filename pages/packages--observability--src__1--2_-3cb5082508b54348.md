<!-- openwiki:v1 {"module":"packages/observability/src (1/2)","sourcesHash":"30707e93d771391290b8c2cd596a1977dd49f3d29aac5fb48737d1bef41d41c1","sourceSha":"c0aafe5d623813460325189925f91d6ee60c285f","sources":["packages/observability/src/breaker.ts","packages/observability/src/burn.ts","packages/observability/src/checkpoint.ts","packages/observability/src/config.ts","packages/observability/src/consistency-slo.ts","packages/observability/src/correlation.ts","packages/observability/src/error-burn.ts","packages/observability/src/forecast.ts","packages/observability/src/index.ts","packages/observability/src/ingest-lag.ts","packages/observability/src/instruments.ts"]} -->
# packages/observability/src (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This package provides the substrate's observability primitives: named metric instruments and recorders, per-plane circuit breaking and call measurement, SLO and burn evaluators, restart checkpointing, correlation-id handling, environment configuration, forecasting, and ingest-lag tracking.

## Interface

`packages/observability/src/index.ts` re-exports the public surface of the files below; external call sites are not in the given source.

`packages/observability/src/breaker.ts` exports `PLANES`, `AUX_PLANES`, `DEFAULT_BREAKER_SETTINGS`, `BREAKER_ENV`, `BREAKER_FAILURES_ENV`, `BREAKER_OPEN_MS_ENV`, `loadBreakerSettings`, `CircuitBreaker`, `BreakerOpenError`, `callPlane`, `gatedFetch`, `PlaneRegistry`, and the `PlaneGate`, `PlaneSample`, `PlaneObserver`, `PlaneFetch`, and related types. `gatedFetch` calls `callPlane` internally.

`packages/observability/src/instruments.ts` exports `METRIC`, `SubstrateInstruments` with recorders such as `recordBrief`, `recordEmit`, `recordPlane`, `recordDocsSearch`, gauge installers such as `observeIndexArchiveAge` and `setHindsightOutbox`, helpers `estimateTokens`, `extractUsage`, `classifyPlaneReason`, `classifyEventRefusal`, and closed label sets such as `BRIEF_STATES`, `ADMISSION_CLASSES`, and `CACHE_METRIC_CLASSES`.

`packages/observability/src/burn.ts` exports `BurnLedger`, `sharedBurnLedger`, `loadBurnThresholds`, `thresholdFrom`, `warnOnce`, `burnTargets`, `evaluateBurnSlos`. `packages/observability/src/error-burn.ts` exports `evaluateErrorBurn`, `evaluateErrorBurnFromSnapshot`, `errorBurnRate`. `packages/observability/src/consistency-slo.ts` exports `CONSISTENCY_OBJECTIVES`, `CONSISTENCY_MIN_SAMPLES`, `evaluateConsistencySlos`. `packages/observability/src/forecast.ts` exports `holtForecast`, `forecastRow`, `forecastHistoryOff`. `packages/observability/src/ingest-lag.ts` exports `IngestLagTracker`, `readIngestLag`. `packages/observability/src/correlation.ts` exports `normalizeCorrelationId`, `safeCorrelationId`, `runWithCorrelation`, `currentCorrelation`, `applyCorrelationHeader`, `correlationFromHeaders`. `packages/observability/src/checkpoint.ts` exports `snapshotCheckpoint`, `serializeCheckpoint`, `restoreCheckpoint`, `CheckpointError`. `packages/observability/src/config.ts` exports `loadObservabilityConfig`, `parseKeyValueList`.

## Contracts

In `packages/observability/src/breaker.ts`, `CircuitBreaker` opens after `failureThreshold` consecutive failures (default 5), refuses while open for `openMs` (default 30,000), then admits exactly one half-open probe via the `probing` flag; `onSuccess` resets failures and clears `openedAt`, `onFailure` truncates `lastError` to 200 characters and re-opens on a failed probe. `callPlane` with no gate runs `fn` unmeasured; with an open breaker it observes outcome `open` at duration 0 and throws `BreakerOpenError` without calling `fn`; rejections are rethrown unchanged, counted as failures only when `isFailure` (default always-true) accepts them, otherwise recorded as `ok`. `gatedFetch` buffers the body inside the gate, throws an internal `PlaneServerError` for status ≥500 so it counts as failure, then returns that buffered response; 4xx counts as success. `loadBreakerSettings` never throws on malformed env values: non-decimal or out-of-range values fall back to defaults, and `SUBSTRATE_BREAKER=0|false|no` disables breakers (`breaker: null` in `PlaneRegistry.gate`, calls still observed).

In `packages/observability/src/burn.ts`, a null threshold yields `unconfigured` and is never judged breached; a rate requires span ≥ `minSpanMs` (default 5 minutes) else `insufficient-data`; breach is strictly `perHour > threshold`. `BurnLedger.observe` drops samples older than the window, clears history when the total decreases, coalesces same-second reads, and caps retained samples at `BURN_MAX_SAMPLES` (480). `thresholdFrom` treats unset, blank, non-finite, or negative values as null.

In `packages/observability/src/checkpoint.ts`, `restoreCheckpoint` throws `CheckpointError` for input over `MAX_CHECKPOINT_BYTES` (4 MiB), non-JSON, wrong `v`, or any field failing its narrowing functions; rings are sliced to their caps keeping the newest. `snapshotCheckpoint` excludes gauges and copies points, attributes, and bucket counts. Absent `ratios`, `capacity`, or `notify` narrow to empty rather than throwing.

In `packages/observability/src/correlation.ts`, only strings matching 1–200 characters of `[A-Za-z0-9._:-]` pass `normalizeCorrelationId`; everything else, including non-strings, returns null, and only the validated form is placed on samples or headers by `callPlane`, `gatedFetch`, and `applyCorrelationHeader`.

In `packages/observability/src/error-burn.ts`, negative or non-finite counts are cleaned to zero, bad outcomes are `error + timeout + open`, totals below `minSamples` (default 20) give `insufficient-data`, and breach is strictly above `target` (default 0.01). In `packages/observability/src/consistency-slo.ts`, each counter is judged only at or above `CONSISTENCY_MIN_SAMPLES`; breach requires a budget's `remaining <​ 0`. In `packages/observability/src/forecast.ts`, `holtForecast` returns null for fewer than two finite values, smoothing constants outside (0, 1], non-positive horizon, or non-finite projection; `forecastRow` requires `FORECAST_MIN_POINTS` (12) finite points. In `packages/observability/src/ingest-lag.ts`, tracker methods wrap bodies in try/catch and ignore invalid project or instant inputs; `readIngestLag` returns `{lagMs: null, asOf: null, degraded: false}` for null trackers, unknown projects, and faults. In `packages/observability/src/config.ts`, export is enabled only when a metrics or traces endpoint is non-empty after stripping trailing slashes and a trailing `/v1/metrics` or `/v1/traces`; numeric env values fall back when non-finite or below their minimum.

## Connections

`packages/observability/src/breaker.ts` imports `normalizeCorrelationId` from `packages/observability/src/correlation.ts`. `packages/observability/src/burn.ts` and `packages/observability/src/error-burn.ts` read snapshots via helpers from `packages/observability/src/metrics.ts` and metric names from `packages/observability/src/instruments.ts`; the implementation of `packages/observability/src/metrics.ts` is not in the given source. `packages/observability/src/checkpoint.ts` imports caps and types from `packages/observability/src/burn.ts`, `packages/observability/src/breaker.ts`, and `packages/observability/src/slo.ts`, whose implementation is not in the given source. `packages/observability/src/consistency-slo.ts` imports `errorBudget` and thresholds from `packages/observability/src/slo.ts`. `packages/observability/src/config.ts` imports types from `packages/observability/src/metrics.ts`, `packages/observability/src/otlp.ts`, and `packages/observability/src/slo.ts`, plus `hostname` from `node:os`. `packages/observability/src/correlation.ts` uses `AsyncLocalStorage` from `node:async_hooks`. `packages/observability/src/instruments.ts` consumes `PlaneSample` from `packages/observability/src/breaker.ts` in `recordPlane` and constructs instruments on a `MetricRegistry` from `packages/observability/src/metrics.ts`.

## Review notes

Check that new metric labels stay within the closed sets in `packages/observability/src/instruments.ts` or are collapsed (for example `recordCache` maps unknown classes to `unknown`, `recordBriefRecall` and `recordRecallPrefetch` drop out-of-set results), and that no caller-supplied string, URL, or raw correlation id reaches a sample, header, or attribute. Check breaker changes preserve the single-probe guarantee in `allow`/`onFailure`/`onSuccess` and that `isFailure` classification in `callPlane` is not inverted. Check `gatedFetch` still reads the body inside the gate and preserves status and headers on the buffered `Response`, including the 204/304 null-body case. Check env parsers in `packages/observability/src/breaker.ts`, `packages/observability/src/burn.ts`, and `packages/observability/src/config.ts` keep falling back instead of throwing. Check `packages/observability/src/checkpoint.ts` narrowing stays exhaustive per field and caps keep the newest samples. Check strict-versus-equal comparisons at thresholds in the burn, consistency, error-burn, and forecast evaluators, and that insufficient-data paths never report `ok`.

<!-- openwiki:generated -->

## Used by

- `packages/projector/src/dataplane/session.ts`
- `scripts/dashboards.ts`
- `scripts/docs-golden.ts`

## Files

- `packages/observability/src/breaker.ts`
- `packages/observability/src/burn.ts`
- `packages/observability/src/checkpoint.ts`
- `packages/observability/src/config.ts`
- `packages/observability/src/consistency-slo.ts`
- `packages/observability/src/correlation.ts`
- `packages/observability/src/error-burn.ts`
- `packages/observability/src/forecast.ts`
- `packages/observability/src/index.ts`
- `packages/observability/src/ingest-lag.ts`
- `packages/observability/src/instruments.ts`
