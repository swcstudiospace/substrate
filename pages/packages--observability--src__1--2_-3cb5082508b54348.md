<!-- openwiki:v1 {"module":"packages/observability/src (1/2)","sourcesHash":"1b587d6ca130242c20995c018267496953c2db8d30877c45b1816e33659985f5","sourceSha":"c6a8aae11067da5ee4ccfb04cf86a2db4a95c303","sources":["packages/observability/src/breaker.ts","packages/observability/src/burn.ts","packages/observability/src/checkpoint.ts","packages/observability/src/config.ts","packages/observability/src/consistency-slo.ts","packages/observability/src/correlation.ts","packages/observability/src/error-burn.ts","packages/observability/src/forecast.ts","packages/observability/src/index.ts","packages/observability/src/ingest-lag.ts","packages/observability/src/instruments.ts"]} -->
# packages/observability/src (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides in-process observability primitives for plane-call protection, metrics and instrument definitions, SLO evaluation helpers, correlation propagation, and restart-durable SLO state in `packages/observability/src`.

## Interface

- `packages/observability/src/index.ts` re-exports the public surface of the files described here and of files not shown in this slice.
- `packages/observability/src/breaker.ts` exports `PLANES`, `AUX_PLANES`, `PlaneName`, `AuxPlaneName`, `GatePlaneName`, `BreakerState`, `BreakerSettings`, `DEFAULT_BREAKER_SETTINGS`, `BREAKER_ENV`, `BREAKER_FAILURES_ENV`, `BREAKER_OPEN_MS_ENV`, `loadBreakerSettings`, `BreakerSnapshot`, `CircuitBreaker`, `BreakerOpenError`, `PlaneOutcome`, `PlaneSample`, `PlaneObserver`, `PlaneGate`, `callPlane`, `PlaneFetch`, `gatedFetch`, and `PlaneRegistry`. Within the shown code, `gatedFetch` calls `callPlane`, and `PlaneRegistry.gate` constructs `CircuitBreaker` instances.
- `packages/observability/src/burn.ts` exports `BURN_WINDOW_MS`, `BURN_MIN_SPAN_MS`, `BURN_MAX_SAMPLES`, `BURN_TOKENS_ID`, `BURN_COST_ID`, `TOKENS_BURN_ENV`, `COST_BURN_ENV`, `BurnThresholds`, `BurnStatus`, `BurnResult`, `BurnReading`, `BurnSample`, `BurnLedger`, `sharedBurnLedger`, `warnOnce`, `thresholdFrom`, `loadBurnThresholds`, `BurnTarget`, `burnTargets`, `BurnEvalOptions`, and `evaluateBurnSlos`.
- `packages/observability/src/checkpoint.ts` exports `CHECKPOINT_VERSION`, `MAX_CHECKPOINT_BYTES`, `NOTIFY_STATES`, `NotifyState`, `NotifyRecord`, `CheckpointCounter`, `CheckpointHistogram`, `CheckpointMetric`, `SloCheckpoint`, `CheckpointExtras`, `CheckpointError`, `snapshotCheckpoint`, `serializeCheckpoint`, and `restoreCheckpoint`.
- `packages/observability/src/config.ts` exports `ObservabilityConfig`, `parseKeyValueList`, and `loadObservabilityConfig`.
- `packages/observability/src/consistency-slo.ts` exports `ConsistencyCounts`, `ConsistencyObjective`, `CONSISTENCY_OBJECTIVES`, `CONSISTENCY_MIN_SAMPLES`, `CONSISTENCY_BURNING_AT`, `BurnState`, `ConsistencySloResult`, and `evaluateConsistencySlos`.
- `packages/observability/src/correlation.ts` exports `CORRELATION_HEADER`, `normalizeCorrelationId`, `safeCorrelationId`, `runWithCorrelation`, `currentCorrelation`, `applyCorrelationHeader`, and `correlationFromHeaders`.
- `packages/observability/src/error-burn.ts` exports `ERROR_BURN_ID`, `ErrorBurnStatus`, `BurnCalls`, `PlaneBurn`, `ErrorBurnResult`, `ErrorBurnCounts`, `ErrorBurnOptions`, `DEFAULT_ERROR_BURN_TARGET`, `DEFAULT_ERROR_BURN_MIN_SAMPLES`, `errorBurnRate`, `evaluateErrorBurn`, and `evaluateErrorBurnFromSnapshot`.
- `packages/observability/src/forecast.ts` exports `FORECAST_ALPHA`, `FORECAST_BETA`, `FORECAST_MIN_POINTS`, `FORECAST_HORIZON_MS`, `FORECAST_WINDOW`, `FORECAST_STEP_S`, `ForecastDirection`, `ForecastBasis`, `ForecastStatus`, `ForecastRow`, `HoltFit`, `holtForecast`, `forecastRow`, and `forecastHistoryOff`.
- `packages/observability/src/ingest-lag.ts` exports `INGEST_P95_SLO_MS`, `INGEST_STALE_MS`, `INGEST_LAG_METRIC`, `INGEST_LATENCY_METRIC`, `INGEST_TOTAL_METRIC`, `INGEST_RETRIES_METRIC`, `INGEST_BACKLOG_METRIC`, `INGEST_LATENCY_BUCKETS_MS`, `INGEST_OUTCOMES`, `IngestOutcome`, `IngestLagReading`, `IngestLagCounts`, `IngestLagTracker`, and `readIngestLag`.
- `packages/observability/src/instruments.ts` exports `METRIC`, closed label sets such as `BRIEF_STATES`, `BRIEF_RESULTS`, `BRIEF_PROFILES`, `BRIEF_PROFILE_MODES`, `BRIEF_RECALL_MODES`, `BRIEF_RECALL_RESULTS`, `RECALL_PREFETCH_RESULTS`, `CACHE_METRIC_CLASSES`, `CACHE_METRIC_RESULTS`, `DOCS_SEARCH_OUTCOMES`, `CITATION_PROVENANCES`, `MEMORY_EXPIRED_MODES`, `PLANE_ERROR_REASONS`, `ADMISSION_CLASSES`, `ADMISSION_DECISIONS`, `EVENT_REFUSAL_REASONS`, `EVENT_REPLAY_RESULTS`, and `CLAIM_OUTCOMES`, plus `estimateTokens`, `DocsSearchSample`, `classifyPlaneReason`, `classifyEventRefusal`, `Usage`, `extractUsage`, `SubstrateInstruments`, and several metric-name constants. No external call sites are shown in the given source.

## Contracts

- In `packages/observability/src/breaker.ts`, `CircuitBreaker.state` derives `half-open` from elapsed time, `allow` admits one half-open probe until `onSuccess` or `onFailure` clears `probing`, and `onFailure` opens at `failureThreshold` consecutive failures or re-opens after a failed probe. `callPlane` observes `open` with `durationMs: 0` and throws `BreakerOpenError` without invoking `fn`; on rejection it rethrows the original error, counting it as failure unless `opts.isFailure` returns false.
- In `packages/observability/src/breaker.ts`, `gatedFetch` buffers the response body inside `callPlane`, returns a reconstructed `Response`, converts status `>= 500` through the internal `PlaneServerError` path so it is counted then returned to the caller, and leaves other statuses to the returned-response path.
- In `packages/observability/src/burn.ts`, `BurnLedger.observe` drops samples older than `windowMs`, clears history when `total` decreases, coalesces same-second samples, and caps history at `BURN_MAX_SAMPLES`; `perHour` is `null` until `spanMs >= minSpanMs`. `evaluateBurnSlos` returns `unconfigured` for a `null` threshold and `insufficient-data` when the counter is absent or no rate exists.
- In `packages/observability/src/checkpoint.ts`, `restoreCheckpoint` rejects input over `MAX_CHECKPOINT_BYTES`, non-JSON, wrong `v`, invalid times, and malformed metric, plane, burn, capacity, or notify entries by throwing `CheckpointError`; missing `capacity` and `notify` default to empty. `snapshotCheckpoint` excludes gauges and slices capacity to `CAPACITY_RING_MAX`.
- In `packages/observability/src/config.ts`, numeric parsers fall back on non-finite or out-of-range input: interval minimum 1000, timeout minimum 100, trace buffer minimum 16, sample ratio clamped to `[0, 1]`, and `indexVolumeBytes` is `null` unless positive.
- In `packages/observability/src/correlation.ts`, only strings matching `/^[A-Za-z0-9._:-]{1,200}$/` pass `normalizeCorrelationId`; other values become `null`, and `applyCorrelationHeader` returns the input `init` unchanged for a null or invalid id.
- In `packages/observability/src/error-burn.ts`, negative and non-finite counts are cleaned to zero, totals below `minSamples` yield `insufficient-data`, and breach is strictly `observed > target`. In `packages/observability/src/consistency-slo.ts`, each budget is judged only at `CONSISTENCY_MIN_SAMPLES`, and breach requires `budget.remaining <​ 0`.
- In `packages/observability/src/forecast.ts`, `holtForecast` returns `null` for smoothing constants outside `(0, 1]`, non-positive or non-finite horizon steps, fewer than two finite values, or a non-finite projection; `forecastRow` requires `FORECAST_MIN_POINTS` finite points.
- In `packages/observability/src/ingest-lag.ts`, `IngestLagTracker` methods wrap their bodies in `try`/`catch` and ignore invalid project or instant input; `readIngestLag` returns `{ lagMs: null, asOf: null, degraded: false }` for a missing tracker, unknown project, or invalid clock.

## Connections

- `packages/observability/src/breaker.ts` depends on `normalizeCorrelationId` from `packages/observability/src/correlation.ts` and on `performance.now`, `Headers`, `Request`, `Response`, and `Promise.withResolvers` from the runtime.
- `packages/observability/src/burn.ts` depends on `MetricSnapshot`, `findCounter`, and `sumCounter` from `packages/observability/src/metrics.ts` and on `METRIC` from `packages/observability/src/instruments.ts`.
- `packages/observability/src/checkpoint.ts` depends on types and helpers from `packages/observability/src/metrics.ts`, `packages/observability/src/burn.ts`, `packages/observability/src/breaker.ts`, and `packages/observability/src/slo.ts`, and uses `Buffer.byteLength`.
- `packages/observability/src/config.ts` depends on `hostname` from `node:os`, `Attributes` from `packages/observability/src/metrics.ts`, `OtlpConfig` from `packages/observability/src/otlp.ts`, and `SloOverrides` from `packages/observability/src/slo.ts`.
- `packages/observability/src/consistency-slo.ts` depends on `packages/observability/src/slo.ts` and `PlaneName` from `packages/observability/src/breaker.ts`; `packages/observability/src/error-burn.ts` depends on `packages/observability/src/metrics.ts` and `packages/observability/src/instruments.ts`.
- `packages/observability/src/correlation.ts` depends on `AsyncLocalStorage` from `node:async_hooks`; `packages/observability/src/ingest-lag.ts` depends on `MetricRegistry` and `cleanAttributes` from `packages/observability/src/metrics.ts`; `packages/observability/src/instruments.ts` depends on `packages/observability/src/breaker.ts` and `packages/observability/src/metrics.ts`.

## Review notes

- Check env-parsing changes in `packages/observability/src/breaker.ts`, `packages/observability/src/burn.ts`, and `packages/observability/src/config.ts` against their fallback, range, and clamping behaviour, since invalid values are absorbed rather than thrown.
- Check `CircuitBreaker.allow`, `onSuccess`, and `onFailure` together in `packages/observability/src/breaker.ts` for the single-probe invariant, and check `gatedFetch` for changes to body buffering, 204/304 handling, status classification, or abort propagation.
- Check correlation changes in `packages/observability/src/correlation.ts`, `packages/observability/src/breaker.ts`, and the `x-correlation-id` header writes, since only the validated form is placed on samples and outgoing fetches in the shown code.
- Check `packages/observability/src/checkpoint.ts` for version, byte-limit, cap, and narrowing changes; a widened field or removed check changes what `restoreCheckpoint` accepts.
- Check label-set and attribute changes in `packages/observability/src/instruments.ts` against `cleanAttributes` use and the closed arrays, especially `recordCache`, `recordBriefRecall`, and `recordRecallPrefetch`, which coerce or drop out-of-set values.
- Check threshold and minimum-sample changes in `packages/observability/src/burn.ts`, `packages/observability/src/error-burn.ts`, `packages/observability/src/consistency-slo.ts`, and `packages/observability/src/forecast.ts`, since several verdicts flip on strict `>` comparisons or sample-count gates.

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
