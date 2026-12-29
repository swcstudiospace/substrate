<!-- openwiki:v1 {"module":"packages/observability/src (1/2)","sourcesHash":"806787a2577be60cdaf6c928e37119a84bd92dc1f560696b58a91a414571a15c","sourceSha":"971a65ee15b8fdfa765dd0306f0c222e444e309a","sources":["packages/observability/src/breaker.ts","packages/observability/src/burn.ts","packages/observability/src/checkpoint.ts","packages/observability/src/config.ts","packages/observability/src/consistency-slo.ts","packages/observability/src/correlation.ts","packages/observability/src/error-burn.ts","packages/observability/src/forecast.ts","packages/observability/src/index.ts","packages/observability/src/ingest-lag.ts","packages/observability/src/instruments.ts"]} -->
# packages/observability/src (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This package provides in-process metrics, SLO evaluation, and failure isolation for outbound data-plane calls in `packages/observability/src`.

## Interface

`packages/observability/src/index.ts` is the barrel, re-exporting names from all modules below and from `metrics.ts`, `trace.ts`, `plane-telemetry.ts`, `otlp.ts`, and `slo.ts`, whose contents are not in this excerpt.

`packages/observability/src/breaker.ts` exports `PLANES`, `AUX_PLANES`, `CircuitBreaker`, `BreakerOpenError`, `callPlane`, `gatedFetch`, `PlaneRegistry`, `loadBreakerSettings`, and the `PlaneGate`/`PlaneSample`/`PlaneObserver` types. `callPlane` is called by `gatedFetch`; `PlaneRegistry.gate()` creates and caches one `PlaneGate` per plane.

`packages/observability/src/burn.ts` exports `BurnLedger`, `sharedBurnLedger`, `loadBurnThresholds`, `burnTargets`, and `evaluateBurnSlos`. `packages/observability/src/error-burn.ts` exports `evaluateErrorBurn`, `evaluateErrorBurnFromSnapshot`, and `errorBurnRate`. `packages/observability/src/consistency-slo.ts` exports `CONSISTENCY_OBJECTIVES` and `evaluateConsistencySlos`. `packages/observability/src/forecast.ts` exports `holtForecast`, `forecastRow`, and `forecastHistoryOff`.

`packages/observability/src/checkpoint.ts` exports `snapshotCheckpoint`, `serializeCheckpoint`, `restoreCheckpoint`, `SloCheckpoint`, and `CheckpointError`. `packages/observability/src/config.ts` exports `loadObservabilityConfig` and `parseKeyValueList`. `packages/observability/src/correlation.ts` exports `normalizeCorrelationId`, `safeCorrelationId`, `runWithCorrelation`, `currentCorrelation`, `applyCorrelationHeader`, and `correlationFromHeaders`. `packages/observability/src/ingest-lag.ts` exports `IngestLagTracker` and `readIngestLag`. `packages/observability/src/instruments.ts` exports the `METRIC` name map, closed label vocabularies, `extractUsage`, `classifyPlaneReason`, `classifyEventRefusal`, `estimateTokens`, and `SubstrateInstruments` with its `record*` methods.

## Contracts

In `packages/observability/src/breaker.ts`, `CircuitBreaker.state()` derives `closed`/`open`/`half-open` from `openedAt` and `openMs`; `allow()` admits exactly one half-open probe via the `probing` flag; `onFailure` re-opens when `openedAt` is already set or `failureThreshold` is reached and truncates `lastError` to 200 characters. `callPlane` throws `BreakerOpenError` without calling `fn` when refused, rethrows the original error otherwise, and counts an error as a failure only when `isFailure` (default always-true) accepts it. `gatedFetch` buffers the body inside the gate, converts status `>=500` to a thrown `PlaneServerError` for counting then returns that response, and counts `4xx` as success. `loadBreakerSettings` falls back to defaults for out-of-range or non-decimal env values and never throws.

In `packages/observability/src/burn.ts`, `BurnLedger.observe` drops samples older than the window, clears history when the total decreases, coalesces samples within the same second, caps retention at `BURN_MAX_SAMPLES`, and returns a per-hour rate only when span is at least `minSpanMs`. `evaluateBurnSlos` returns `unconfigured` for a `null` threshold and `insufficient-data` when the counter is absent or the rate is `null`; breach is strictly greater than the threshold. `packages/observability/src/error-burn.ts` floors positive counts, reads negatives and non-finite values as zero, and requires `minSamples` (default 20) before judging.

`packages/observability/src/checkpoint.ts` refuses input over `MAX_CHECKPOINT_BYTES` before parsing and throws `CheckpointError` for any field failing its narrowing functions; restored rings are sliced to their caps keeping the newest entries. `packages/observability/src/correlation.ts` accepts only strings matching `^[A-Za-z0-9._:-]{1,200}$`, returning `null` otherwise, and only that validated form is placed on samples or headers. `packages/observability/src/ingest-lag.ts` wraps every tracker method in try/catch and `readIngestLag` returns `{lagMs: null, asOf: null, degraded: false}` for unknown projects, invalid clocks, or errors. In `packages/observability/src/instruments.ts`, `recordCache`, `recordBriefRecall`, and `recordRecallPrefetch` drop or relabel values outside their closed vocabularies, and `extractUsage` returns `null` when no usage field is positive.

## Connections

`packages/observability/src/breaker.ts` imports `normalizeCorrelationId` from `packages/observability/src/correlation.ts`. `packages/observability/src/burn.ts` imports `findCounter`/`sumCounter` from `packages/observability/src/metrics.ts` and `METRIC` from `packages/observability/src/instruments.ts`; `packages/observability/src/error-burn.ts` does the same for histograms. `packages/observability/src/checkpoint.ts` imports from `burn.ts`, `breaker.ts`, and `slo.ts`. `packages/observability/src/config.ts` imports types from `otlp.ts` and `slo.ts` and `hostname` from `node:os`. `packages/observability/src/instruments.ts` imports `PlaneSample` from `breaker.ts` and registry types from `metrics.ts`. `packages/observability/src/consistency-slo.ts` imports `errorBudget` and `DEFAULT_THRESHOLDS` from `slo.ts`. `packages/observability/src/correlation.ts` uses `AsyncLocalStorage` from `node:async_hooks`.

## Review notes

Check that any new plane is added to `PLANES` or `AUX_PLANES` consistently, since `PlaneRegistry.snapshots()` iterates only `PLANES`. Preserve the single-probe invariant in `allow()`/`onSuccess`/`onFailure` and keep the body read inside `gatedFetch`'s gate. Keep correlation ids validated before they reach a sample, header, or log field. When changing burn logic, verify the counter-reset, same-second coalescing, and `minSpanMs` paths together. For checkpoint changes, bump or handle `CHECKPOINT_VERSION` and keep every restored ring capped. For instruments, add new label values to the closed constant arrays rather than passing caller strings through.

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
