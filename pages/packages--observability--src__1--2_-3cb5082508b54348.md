<!-- openwiki:v1 {"module":"packages/observability/src (1/2)","sourcesHash":"891fabaab753c4a8919d366ddc3ed0c2d2e9238ada0fefe3db3b1e284ed68e86","sourceSha":"d8fb36e46a6dd14ab516d355bad51b6ebfc2364a","sources":["packages/observability/src/breaker.ts","packages/observability/src/burn.ts","packages/observability/src/checkpoint.ts","packages/observability/src/config.ts","packages/observability/src/consistency-slo.ts","packages/observability/src/correlation.ts","packages/observability/src/error-burn.ts","packages/observability/src/forecast.ts","packages/observability/src/index.ts","packages/observability/src/ingest-lag.ts","packages/observability/src/instruments.ts"]} -->
# packages/observability/src (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements in-process observability for the substrate: metric instruments, plane-call gating, correlation propagation, and pure evaluators that turn metric snapshots into SLO, burn, consistency, and forecast verdicts.

## Interface

`packages/observability/src/index.ts` is the barrel export for the package, re-exporting the modules below and additional names from `packages/observability/src/metrics.ts`, `packages/observability/src/trace.ts`, `packages/observability/src/otlp.ts`, `packages/observability/src/plane-telemetry.ts`, and `packages/observability/src/slo.ts`, whose contents are not shown here.

`packages/observability/src/breaker.ts` exports `PLANES`, `AUX_PLANES`, `CircuitBreaker`, `BreakerOpenError`, `PlaneRegistry`, `callPlane`, `gatedFetch`, `loadBreakerSettings`, and the `PlaneGate`, `PlaneSample`, and `PlaneObserver` types. `packages/observability/src/correlation.ts` exports `normalizeCorrelationId`, `safeCorrelationId`, `runWithCorrelation`, `currentCorrelation`, `applyCorrelationHeader`, and `correlationFromHeaders`. `packages/observability/src/instruments.ts` exports `METRIC`, `SubstrateInstruments`, `extractUsage`, `classifyPlaneReason`, `classifyEventRefusal`, `estimateTokens`, and closed label vocabularies. `packages/observability/src/burn.ts` exports `BurnLedger`, `evaluateBurnSlos`, `burnTargets`, `loadBurnThresholds`, and `sharedBurnLedger`; `packages/observability/src/error-burn.ts` exports `evaluateErrorBurn`, `evaluateErrorBurnFromSnapshot`, and `errorBurnRate`; `packages/observability/src/consistency-slo.ts` exports `CONSISTENCY_OBJECTIVES` and `evaluateConsistencySlos`; `packages/observability/src/forecast.ts` exports `holtForecast`, `forecastRow`, and `forecastHistoryOff`. `packages/observability/src/ingest-lag.ts` exports `IngestLagTracker` and `readIngestLag`. `packages/observability/src/config.ts` exports `loadObservabilityConfig` and `parseKeyValueList`. `packages/observability/src/checkpoint.ts` exports `snapshotCheckpoint`, `serializeCheckpoint`, `restoreCheckpoint`, and `CheckpointError`.

## Contracts

In `packages/observability/src/breaker.ts`, `CircuitBreaker.state()` is derived from `openedAt`; `allow()` admits one half-open probe and sets `probing` until `onSuccess` or `onFailure` clears it. `onFailure` truncates `lastError` to 200 characters, and reopens immediately when `openedAt` is already set. `callPlane` throws `BreakerOpenError` without invoking `fn` when refused, rethrows the original error otherwise, and calls `onSuccess` for rejections that `isFailure` classifies as non-failures. `gatedFetch` buffers the response body inside the gate, throws an internal `PlaneServerError` for status ≥500 so the gate counts it, then returns that buffered response to the caller; 204 and 304 responses get a null body. Environment parsing in `loadBreakerSettings` and `packages/observability/src/config.ts` falls back to defaults on malformed or out-of-range input.

In `packages/observability/src/burn.ts`, `BurnLedger.observe` mutates retained samples: it prunes by window, clears history when a total decreases, coalesces same-second reads, and caps at `BURN_MAX_SAMPLES`. A rate is only returned when span is at least `minSpanMs`; unconfigured thresholds produce `unconfigured`, and `evaluateBurn` breaches only when the extrapolated rate exceeds the threshold. `packages/observability/src/error-burn.ts` floors positive finite counts, treats other values as zero, returns `insufficient-data` below `minSamples`, and breaches only on a strict excess. `packages/observability/src/consistency-slo.ts` judges each counter only at `CONSISTENCY_MIN_SAMPLES` and breaches when a budget's `remaining` is negative. `packages/observability/src/forecast.ts` returns `null` from `holtForecast` for fewer than two finite points or invalid parameters, and `forecastRow` requires `FORECAST_MIN_POINTS`. `packages/observability/src/correlation.ts` accepts only strings matching 1–200 characters of `[A-Za-z0-9._:-]`. In `packages/observability/src/checkpoint.ts`, `restoreCheckpoint` rejects input over `MAX_CHECKPOINT_BYTES` before parsing, throws `CheckpointError` on any failed narrowing, and slices rings to their caps; gauges are excluded from `snapshotCheckpoint`. `packages/observability/src/ingest-lag.ts` wraps tracker methods in `try/catch`, ignores invalid project or timestamp input, and returns `{lagMs: null, asOf: null, degraded: false}` on failure paths.

## Connections

`packages/observability/src/breaker.ts` depends only on `packages/observability/src/correlation.ts` within this set. `packages/observability/src/burn.ts` and `packages/observability/src/error-burn.ts` read metric snapshot types and helpers from `packages/observability/src/metrics.ts` and metric names from `packages/observability/src/instruments.ts`. `packages/observability/src/checkpoint.ts` imports types and caps from `packages/observability/src/burn.ts`, `packages/observability/src/breaker.ts`, `packages/observability/src/metrics.ts`, and `packages/observability/src/slo.ts`. `packages/observability/src/consistency-slo.ts` imports from `packages/observability/src/slo.ts` and `packages/observability/src/breaker.ts`. `packages/observability/src/config.ts` imports types from `packages/observability/src/metrics.ts`, `packages/observability/src/otlp.ts`, and `packages/observability/src/slo.ts`, plus `hostname` from `node:os`. `packages/observability/src/correlation.ts` uses `AsyncLocalStorage` from `node:async_hooks`. `packages/observability/src/instruments.ts` uses `MetricRegistry` and attribute cleaning from `packages/observability/src/metrics.ts`.

## Review notes

Check that changes to `PLANES` account for `PlaneRegistry.snapshots()` iterating only `PLANES`, while gates accept `GatePlaneName`. Check that any new rejection path in `callPlane` or `gatedFetch` preserves outcome classification (`ok`, `error`, `timeout`, `open`) and that correlation IDs pass `normalizeCorrelationId` before reaching a sample or header. In `packages/observability/src/burn.ts`, check every evaluator call site, since evaluation mutates the ledger. In `packages/observability/src/checkpoint.ts`, check version, cap, and narrowing changes together, and confirm new metric kinds are handled. In `packages/observability/src/instruments.ts`, check that new labels come from the closed exported vocabularies or guarded checks such as those in `recordBriefRecall`, `recordRecallPrefetch`, and `recordCache`.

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
