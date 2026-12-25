<!-- openwiki:v1 {"module":"packages/observability/src (2/2)","sourcesHash":"688ccd83f18765d9d6ff94af0e2052e6707a4d547a4a0d805afd72ba972d40c9","sourceSha":"affd89186974e332051bc73284587a1ff6cda136","sources":["packages/observability/src/metrics.ts","packages/observability/src/otlp.ts","packages/observability/src/plane-telemetry.ts","packages/observability/src/slo.ts","packages/observability/src/test-support.ts","packages/observability/src/trace.ts"]} -->
# packages/observability/src (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides in-process metrics, tracing, OTLP export, and SLO evaluation.

## Interface

`packages/observability/src/metrics.ts` exports `Counter`, `Histogram`, `Gauge`, and `MetricRegistry`, plus `attributeKey`, `boundValue`, `cleanAttributes`, `limitFor`, `mergeHistogram`, `sumCounter`, `matches`, `exactFractionAtOrBelow`, `exactFractionBelow`, `quantileFromBuckets`, `findCounter`, and `findHistogram`. It also exports `LATENCY_BUCKETS_MS`, `VOLATILE_ATTRIBUTES`, `OVERFLOW`, `DEFAULT_MAX_SERIES`, `HARD_MAX_SERIES`, `MAX_ATTRIBUTE_LENGTH`, `MAX_IDENTIFIER_ATTRIBUTE_LENGTH`, `IDENTIFIER_ATTRIBUTES`, and the snapshot and attribute types.

`packages/observability/src/trace.ts` exports `Tracer`, `SPAN_KIND`, `SPAN_STATUS`, `newTraceId`, `newSpanId`, `parseTraceparent`, `formatTraceparent`, `shouldSample`, `withSpan`, `runInSpanScope`, `setScopeSpan`, and `currentSpanContext`.

`packages/observability/src/otlp.ts` exports `OtlpExporter`, `PeriodicExporter`, `encodeMetrics`, `encodeSpans`, `unixNanoString`, `anyValue`, and `keyValues`.

`packages/observability/src/slo.ts` exports `sloCatalogue`, `DEFAULT_THRESHOLDS`, `evaluateSlos`, `evaluateAdmissionSlo`, `evaluateDocsSlos`, `briefBySurfaceObjectives`, `evaluatePlaneSlos`, `evaluateCapacitySlos`, `evaluateDocsFreshnessSlo`, `evaluatePublishingSlos`, `PlaneWindow`, `CapacityRing`, `sharedPlaneWindow`, and related result types.

`packages/observability/src/plane-telemetry.ts` exports `recordPlaneSpan`, `installPlaneGauges`, `opClass`, `TELEMETRY_PLANES`, and the plane gauge metric names.

`packages/observability/src/test-support.ts` exports `defined`.

Within these sources, `packages/observability/src/slo.ts` calls the snapshot helpers from `packages/observability/src/metrics.ts`, `packages/observability/src/plane-telemetry.ts` calls `Tracer` and `MetricRegistry` methods, and `packages/observability/src/otlp.ts` consumes snapshots and `SpanRecord` values.

## Contracts

In `packages/observability/src/metrics.ts`, `Counter.add` and `Histogram.record` ignore negative and non-finite values. `Histogram.record` assigns a value to the first bound greater than or equal to it, or to the final bucket when no bound matches. `Gauge.set` ignores non-finite values, and gauge observers that throw or return non-finite values produce no point.

Series admission in `packages/observability/src/metrics.ts` is capped. Below `maxSeries`, a new attribute set keeps its attributes. At that cap, volatile attributes collapse to `OVERFLOW`. At `hardMaxSeries`, all attributes collapse to `OVERFLOW`. The `distinct` count tracks series across the live and prior layers. `seedPrior` replaces the prior layer rather than adding to it, folds duplicate restored keys, and applies the same placement rules as live observations. `Counter.seed` skips negative or non-finite restored values. `Histogram.seed` skips points whose bucket count does not match the histogram bounds. `MetricRegistry.seed` skips unknown metrics and histograms whose bounds differ.

`attributeKey` sorts attribute keys and joins keys and values with control characters. `cleanAttributes` drops `null` and `undefined`, and string values are shortened by `boundValue`, which appends a SHA-256 digest prefix when truncating.

In `packages/observability/src/trace.ts`, `parseTraceparent` accepts only version `00`, rejects all-zero trace and span ids, and requires lowercase hex fields of fixed length. `Span.end` is idempotent and clamps `endEpochMs` to at least `startEpochMs`. Unsampled spans are not buffered. When the buffer is full, `Tracer` drops the oldest span and increments `droppedSpans`. `withSpan` marks the span failed, rethrows the cause, and ends the span.

In `packages/observability/src/otlp.ts`, `unixNanoString` returns `"0"` for negative or non-finite input and otherwise builds the nanosecond string from whole milliseconds plus a padded microsecond remainder. `encodeMetrics` omits metrics with no points. `OtlpExporter` returns `{ ok: true, items: 0 }` for an empty endpoint or zero items, increments `consecutiveFailures` on non-OK responses and caught errors, resets it on success, truncates error text to 300 characters after applying the injected `redact`, and does not throw from `send`. `PeriodicExporter.flush` ignores a rejected `beforeSnapshot`.

In `packages/observability/src/slo.ts`, latency results are `insufficient-data` below `minSamples`, `unmeasurable` when the threshold is not a histogram bound, and otherwise decided by `exactFractionAtOrBelow`. Ratio results are `insufficient-data` when the denominator is below `minSamples`. `exactFractionAtOrBelow`, `exactFractionBelow`, and `quantileFromBuckets` return `null` for empty points or, for the first two, a bound that is not present. `quantileFromBuckets` also returns `null` when the quantile lands in the unbounded top bucket.

## Connections

`packages/observability/src/metrics.ts` uses `Bun.CryptoHasher` in `boundValue`.

`packages/observability/src/trace.ts` imports `AsyncLocalStorage` from `node:async_hooks`, `randomBytes` from `node:crypto`, and `cleanAttributes` from `packages/observability/src/metrics.ts`.

`packages/observability/src/otlp.ts` imports snapshot types from `packages/observability/src/metrics.ts` and `SpanRecord` from `packages/observability/src/trace.ts`. It uses the global `fetch` unless a `FetchLike` is injected, and uses `AbortSignal.timeout` with `timeoutMs`.

`packages/observability/src/slo.ts` imports from `packages/observability/src/metrics.ts`, `packages/observability/src/instruments.ts`, `packages/observability/src/burn.ts`, and `packages/observability/src/breaker.ts`.

`packages/observability/src/plane-telemetry.ts` imports from `packages/observability/src/breaker.ts`, `packages/observability/src/metrics.ts`, and `packages/observability/src/trace.ts`.

## Review notes

When changing `packages/observability/src/metrics.ts`, check series-cap placement, `distinct` accounting across live and prior layers, overflow counting, restored-point folding, and attribute truncation collisions.

When changing `packages/observability/src/otlp.ts`, check that 64-bit integer fields remain strings, empty metrics stay omitted, span parent omission stays conditional, and failure results keep status, item count, redaction, and truncation.

When changing `packages/observability/src/trace.ts`, check traceparent validation, sampled-flag inheritance, buffer eviction, `droppedSpans`, and scope propagation through `AsyncLocalStorage`.

When changing `packages/observability/src/slo.ts`, check numerators, denominators, `where` filters, minimum-sample gates, histogram-bound requirements, and the separate denominators used by `evaluateAdmissionSlo` and `evaluatePlaneSlos`.

When changing `packages/observability/src/plane-telemetry.ts`, check that unknown planes and malformed operation labels still map to `other`, and that gauge readings omit missing or non-finite plane values.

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
