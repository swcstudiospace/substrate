<!-- openwiki:v1 {"module":"packages/observability/src (2/2)","sourcesHash":"b78ff4d82e0f00e4189b05582cf68c6334fbec5dba4b4f29aef94305451aa026","sourceSha":"c6a8aae11067da5ee4ccfb04cf86a2db4a95c303","sources":["packages/observability/src/metrics.ts","packages/observability/src/otlp.ts","packages/observability/src/plane-telemetry.ts","packages/observability/src/slo.ts","packages/observability/src/test-support.ts","packages/observability/src/trace.ts"]} -->
# packages/observability/src (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides in-process metrics, tracing, OTLP export, and SLO evaluation for the substrate.

## Interface

- `packages/observability/src/metrics.ts` exports `Counter`, `Histogram`, `Gauge`, and `MetricRegistry`, snapshot types including `CounterSnapshot`, `HistogramSnapshot`, and `GaugeSnapshot`, and helpers `attributeKey`, `boundValue`, `cleanAttributes`, `limitFor`, `mergeHistogram`, `sumCounter`, `matches`, `exactFractionAtOrBelow`, `exactFractionBelow`, `quantileFromBuckets`, `findCounter`, and `findHistogram`. Constants include `LATENCY_BUCKETS_MS`, `VOLATILE_ATTRIBUTES`, `OVERFLOW`, `DEFAULT_MAX_SERIES`, `HARD_MAX_SERIES`, `MAX_ATTRIBUTE_LENGTH`, `MAX_IDENTIFIER_ATTRIBUTE_LENGTH`, and `IDENTIFIER_ATTRIBUTES`.
- `packages/observability/src/otlp.ts` exports `OtlpExporter`, `PeriodicExporter`, `encodeMetrics`, `encodeSpans`, `unixNanoString`, `anyValue`, `keyValues`, and the `OtlpConfig`, `OtlpResource`, `ExportResult`, and `FetchLike` types. `PeriodicExporter.flush` calls the injected snapshot and span-drain functions and the exporter's metric and span methods.
- `packages/observability/src/trace.ts` exports `Tracer`, `Span`, `SpanRecord`, `SpanContext`, `SPAN_KIND`, `SPAN_STATUS`, `newTraceId`, `newSpanId`, `parseTraceparent`, `formatTraceparent`, `shouldSample`, `withSpan`, `runInSpanScope`, `setScopeSpan`, and `currentSpanContext`.
- `packages/observability/src/slo.ts` exports `sloCatalogue`, `evaluateSlos`, `evaluateAdmissionSlo`, `evaluateDocsSlos`, `briefBySurfaceObjectives`, `evaluatePlaneSlos`, `PlaneWindow`, `evaluateCapacitySlos`, `CapacityRing`, `servedTokensBySurface`, `evaluateDocsFreshnessSlo`, `evaluatePublishingSlos`, `errorBudget`, and `breaches`, with their result and option types.
- `packages/observability/src/plane-telemetry.ts` exports `recordPlaneSpan`, `opClass`, `installPlaneGauges`, `TELEMETRY_PLANES`, metric-name constants, and the `PlaneCallSample` and `PlaneGaugeReading` types.
- `packages/observability/src/test-support.ts` exports `defined`.

## Contracts

- `Counter.add` and `Histogram.record` ignore negative and non-finite values. `Gauge.set` ignores non-finite values. Throwing or non-finite gauge observers produce no point.
- Instruments collapse volatile attributes to `_overflow` at `maxSeries` and collapse every attribute at `hardMaxSeries`; observations are still recorded. Seeded prior points are merged under the same distinct-series accounting, and reseeding replaces the prior layer.
- `Histogram.record` places a value in the first bucket whose bound is greater than or equal to it. `exactFractionAtOrBelow`, `exactFractionBelow`, and `quantileFromBuckets` return `null` for empty input; the exact-fraction functions also return `null` when the bound is absent, and `quantileFromBuckets` returns `null` in the unbounded top bucket.
- SLO latency evaluation returns `insufficient-data` below `minSamples` and `unmeasurable` when the threshold is not a histogram bound. Ratio evaluation returns `insufficient-data` below its denominator floor.
- `OtlpExporter` returns `{ ok: true, items: 0 }` for an empty endpoint or empty batch, increments `consecutiveFailures` on non-OK responses and caught errors, resets it on success, and truncates error text to 300 characters after applying the optional redactor.
- `parseTraceparent` accepts only version `00` with non-zero lowercase-hex trace and span ids. `Tracer` buffers only sampled spans, drops the oldest when `maxSpans` is reached, increments `dropped`, and makes `Span.end` idempotent with end time clamped to at least the start time. `withSpan` marks failure and rethrows.

## Connections

- `packages/observability/src/otlp.ts` imports snapshot types from `packages/observability/src/metrics.ts` and `SpanRecord` from `packages/observability/src/trace.ts`.
- `packages/observability/src/trace.ts` imports `cleanAttributes` and attribute types from `packages/observability/src/metrics.ts`, plus `AsyncLocalStorage` from `node:async_hooks` and `randomBytes` from `node:crypto`.
- `packages/observability/src/slo.ts` imports metric helpers from `packages/observability/src/metrics.ts`, `METRIC` from `instruments.ts`, burn-ledger helpers from `burn.ts`, and plane types from `breaker.ts` in the same directory.
- `packages/observability/src/plane-telemetry.ts` imports from `breaker.ts`, `metrics.ts`, and `trace.ts` in the same directory.
- `packages/observability/src/metrics.ts` uses `Bun.CryptoHasher` in `boundValue`. `OtlpExporter` uses injected `fetch` and `redact` functions when provided.

## Review notes

- Check bucket-bound changes against SLO thresholds, because latency verdicts require the threshold to be an exact bound.
- Check series-cap changes against both live and seeded-prior paths, including distinct counting and overflow folding.
- Check OTLP integer fields remain string-encoded and that `startedAt` handling stays consistent for cumulative points.
- Check new attributes for unbounded values, length bounding, and whether they bypass the volatile or hard caps.
- Check sampling, traceparent parsing, span-buffer eviction, and gauge observer failures for dropped or misattributed records.

<!-- openwiki:generated -->

## Used by

- `scripts/dashboards.ts`
- `scripts/docs-golden.ts`

## Files

- `packages/observability/src/metrics.ts`
- `packages/observability/src/otlp.ts`
- `packages/observability/src/plane-telemetry.ts`
- `packages/observability/src/slo.ts`
- `packages/observability/src/test-support.ts`
- `packages/observability/src/trace.ts`
