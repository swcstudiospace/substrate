<!-- openwiki:v1 {"module":"packages/observability/src (1/2)","sourcesHash":"153a58924a58e0369f492175c3d156c94f253f6be0545e151fef26ad4cd46920","sourceSha":"cc0434d147a8ff7badc3478a45aa8331e0d129ca","sources":["packages/observability/src/breaker.ts","packages/observability/src/burn.ts","packages/observability/src/checkpoint.ts","packages/observability/src/config.ts","packages/observability/src/consistency-slo.ts","packages/observability/src/correlation.ts","packages/observability/src/error-burn.ts","packages/observability/src/forecast.ts","packages/observability/src/index.ts","packages/observability/src/ingest-lag.ts","packages/observability/src/instruments.ts"]} -->
# packages/observability/src (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides metrics, tracing and SLO evaluation, circuit breaking for outbound plane calls, and restart-durable observability state for the substrate.

## Interface

`packages/observability/src/index.ts` re-exports the public surface of the files below and of `metrics.ts`, `trace.ts`, `plane-telemetry.ts`, `otlp.ts`, and `slo.ts`, whose contents are not shown here.

`packages/observability/src/breaker.ts` exports `PLANES`, `AUX_PLANES`, `CircuitBreaker`, `BreakerOpenError`, `PlaneRegistry`, `callPlane`, `gatedFetch`, `loadBreakerSettings`, `DEFAULT_BREAKER_SETTINGS` and the `PlaneGate`, `PlaneSample`, `PlaneObserver`, `PlaneFetch` types. `gatedFetch` wraps a `PlaneFetch` through `callPlane`; `PlaneRegistry.gate()` creates and caches one `PlaneGate` per plane.

`packages/observability/src/burn.ts` exports `BurnLedger`, `sharedBurnLedger`, `loadBurnThresholds`, `thresholdFrom`, `warnOnce`, `burnTargets`, `evaluateBurnSlos` and the `BURN_WINDOW_MS`, `BURN_MIN_SPAN_MS`, `BURN_MAX_SAMPLES` constants. `packages/observability/src/error-burn.ts` exports `evaluateErrorBurn`, `evaluateErrorBurnFromSnapshot` and `errorBurnRate`. `packages/observability/src/consistency-slo.ts` exports `CONSISTENCY_OBJECTIVES` and `evaluateConsistencySlos`. `packages/observability/src/forecast.ts` exports `holtForecast`, `forecastRow` and `forecastHistoryOff`.

`packages/observability/src/checkpoint.ts` exports `snapshotCheckpoint`, `serializeCheckpoint`, `restoreCheckpoint`, `CheckpointError`, `CHECKPOINT_VERSION` and `MAX_CHECKPOINT_BYTES`. `packages/observability/src/config.ts` exports `loadObservabilityConfig` and `parseKeyValueList`. `packages/observability/src/correlation.ts` exports `normalizeCorrelationId`, `safeCorrelationId`, `runWithCorrelation`, `currentCorrelation`, `applyCorrelationHeader`, `correlationFromHeaders` and `CORRELATION_HEADER`. `packages/observability/src/ingest-lag.ts` exports `IngestLagTracker` and `readIngestLag`. `packages/observability/src/instruments.ts` exports `METRIC`, closed label sets such as `BRIEF_STATES` and `CLAIM_OUTCOMES`, `SubstrateInstruments` with its `record*` methods, `extractUsage`, `estimateTokens`, `classifyPlaneReason` and `classifyEventRefusal`; `SubstrateInstruments.recordPlane` consumes the `PlaneSample` values produced through `breaker.ts`.

## Contracts

`CircuitBreaker` opens after `failureThreshold` consecutive failures (default 5), refuses calls while open, admits exactly one probe after `openMs` (default 30,000), closes on probe success and re-opens on probe failure. `onSuccess` resets the failure count; `onFailure` truncates the stored error to 200 characters. `callPlane` throws `BreakerOpenError` without invoking the function when the breaker refuses, rethrows the original error otherwise, counts a rejection as a failure only when `isFailure` (default always) accepts it, and reports `timeout` only for errors named `TimeoutError` or `AbortError`. `gatedFetch` buffers the response body inside the gate, returns 5xx responses to the caller while counting them as failures, and counts 4xx as success. `loadBreakerSettings` falls back to defaults for values outside `1..100` failures or `1000..600000` ms, and treats `0`, `false` or `no` in `SUBSTRATE_BREAKER` as disabled, in which case `PlaneRegistry` creates gates with a null breaker.

`BurnLedger.observe` drops samples older than the window, caps history at 480 samples, coalesces observations in the same wall-clock second, clears history when a total decreases, and returns a null per-hour rate until samples span at least `minSpanMs`. `evaluateBurnSlos` always returns both objectives, reports `unconfigured` with a null observed value when a threshold is unset, `insufficient-data` when no rate exists, and `breached` only when the rate strictly exceeds the threshold. `thresholdFrom` returns null for unset, blank, non-finite or negative values and calls the warning sink once per distinct message through `warnOnce`.

`restoreCheckpoint` throws `CheckpointError` for input over 4 MiB, non-JSON, wrong version, or any field failing its narrowing checks, and slices plane, burn and capacity rings to their caps keeping the newest entries. `snapshotCheckpoint` excludes gauges and copies all retained state. `loadObservabilityConfig` substitutes fallbacks for non-finite or below-minimum numbers, clamps the trace sample ratio to `[0, 1]`, strips trailing slashes and trailing `/v1/metrics` or `/v1/traces` from endpoints, and resolves metrics and traces endpoints separately, each falling back to the generic endpoint.

`normalizeCorrelationId` returns the input only when it matches 1–200 characters of `[A-Za-z0-9._:-]`, otherwise null; `applyCorrelationHeader` and `withCorrelation` in `breaker.ts` build new header objects rather than mutating inputs. `evaluateErrorBurn` floors positive finite counts and treats negative or non-finite counts as zero, returning `insufficient-data` below `minSamples` and `breached` only above the target. `errorBurnRate` returns null for shares outside `[0, 1]` or non-positive targets. `holtForecast` returns null for fewer than two finite points, smoothing constants outside `(0, 1]`, or a non-positive horizon; `forecastRow` requires 12 finite points before judging.

`IngestLagTracker` methods wrap their bodies in try/catch and ignore invalid project names or unparseable instants; `readIngestLag` returns `{lagMs: null, asOf: null, degraded: false}` for a missing tracker, unknown project or invalid clock. `extractUsage` returns null when no usage fields are present and credits a total-only report to input tokens. `recordBriefRecall` and `recordRecallPrefetch` drop results outside their closed sets, and `recordCache` maps unknown cache classes to `unknown`.

## Connections

`breaker.ts` imports `normalizeCorrelationId` from `correlation.ts`. `burn.ts` imports `findCounter` and `sumCounter` from `metrics.ts` and `METRIC` from `instruments.ts`; `error-burn.ts` imports histogram helpers from `metrics.ts` and `METRIC` from `instruments.ts`. `checkpoint.ts` imports types and caps from `burn.ts`, `breaker.ts` and `slo.ts`. `config.ts` imports `hostname` from `node:os` and types from `metrics.ts`, `otlp.ts` and `slo.ts`. `consistency-slo.ts` imports `errorBudget` and thresholds from `slo.ts` and `PlaneName` from `breaker.ts`. `ingest-lag.ts` and `instruments.ts` import registry and attribute helpers from `metrics.ts`; `correlation.ts` uses `AsyncLocalStorage` from `node:async_hooks`.

## Review notes

Check that any new plane is added to `PLANES` or `AUX_PLANES` consistently, since `PlaneRegistry.snapshots()` iterates only `PLANES` while gates accept both. Check half-open changes against the single-probe flag in `allow`, `onSuccess` and `onFailure`. Check new metric labels against the closed sets in `instruments.ts` and the bounded `op` labels passed to `callPlane` and `gatedFetch`. Check env parsing changes for fallback rather than throwing behaviour. Check checkpoint changes against `CHECKPOINT_VERSION`, the byte limit, and every narrowing function, and check that `snapshotCheckpoint` and `restoreCheckpoint` stay symmetric. Check correlation changes so unvalidated values cannot reach samples, headers or logs.

<!-- openwiki:generated -->

## Used by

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
