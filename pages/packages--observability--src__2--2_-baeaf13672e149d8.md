<!-- openwiki:v1 {"module":"packages/observability/src (2/2)","sourcesHash":"48653d855374b2a49147b371ed1325059a25a51277003855c90b7a07c08f00e4","sourceSha":"c0aafe5d623813460325189925f91d6ee60c285f","sources":["packages/observability/src/metrics.ts","packages/observability/src/otlp.ts","packages/observability/src/plane-telemetry.ts","packages/observability/src/slo.ts","packages/observability/src/test-support.ts","packages/observability/src/trace.ts"]} -->
# packages/observability/src (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides in-process metrics, tracing, OTLP export, plane telemetry, and SLO evaluation.

## Interface

- `packages/observability/src/metrics.ts` exports `MetricRegistry` (`counter`, `histogram`, `gauge`, `snapshot`, `seed`), `Counter`, `Histogram`, `Gauge`, constants `LATENCY_BUCKETS_MS`, `VOLATILE_ATTRIBUTES`, `OVERFLOW`, `DEFAULT_MAX_SERIES`, `HARD_MAX_SERIES`, `MAX_ATTRIBUTE_LENGTH`, `MAX_IDENTIFIER_ATTRIBUTE_LENGTH`, `IDENTIFIER_ATTRIBUTES`, and helpers `attributeKey`, `boundValue`, `limitFor`, `cleanAttributes`, `mergeHistogram`, `sumCounter`, `matches`, `exactFractionAtOrBelow`, `exactFractionBelow`, `quantileFromBuckets`, `findCounter`, `findHistogram`.
- `packages/observability/src/otlp.ts` exports `OtlpExporter`, `PeriodicExporter`, `encodeMetrics`, `encodeSpans`, `unixNanoString`, `anyValue`, `keyValues`, and types `OtlpResource`, `OtlpConfig`, `ExportResult`, `FetchLike`.
- `packages/observability/src/trace.ts` exports `Tracer`, `SPAN_KIND`, `SPAN_STATUS`, `newTraceId`, `newSpanId`, `parseTraceparent`, `formatTraceparent`, `shouldSample`, `withSpan`, `runInSpanScope`, `setScopeSpan`, `currentSpanContext`, and span types.
- `packages/observability/src/plane-telemetry.ts` exports `TELEMETRY_PLANES`, `opClass`, `recordPlaneSpan`, `installPlaneGauges`, gauge name constants, and `PlaneCallSample`/`PlaneGaugeReading`.
- `packages/observability/src/slo.ts` exports `sloCatalogue`, `evaluateSlos`, `sampleRatioSlos`, `evaluateAdmissionSlo`, `evaluateDocsSlos`, `briefBySurfaceObjectives`, `evaluatePlaneSlos`, `evaluateCapacitySlos`, `evaluateDocsFreshnessSlo`, `evaluatePublishingSlos`, `CountWindow`, `PlaneWindow`, `CapacityRing`, `ratioSloWindow`, `sharedPlaneWindow`, plus threshold and result types/constants.
- `packages/observability/src/test-support.ts` exports `defined`, which returns a non-null value or throws.

Internal callers shown include `installPlaneGauges` calling `MetricRegistry.gauge`, `recordPlaneSpan` calling `Tracer.startSpan` and `currentSpanContext`, and `PeriodicExporter.flush` calling `OtlpExporter.exportMetrics`/`exportSpans`.

## Contracts

- `Counter.add` and `Histogram.record` ignore negative or non-finite values. `Gauge.set` ignores non-finite values. `Counter.snapshot` rounds values when `valueType` is `"int"`.
- `Instrument` placement in `packages/observability/src/metrics.ts` admits new series below `maxSeries`, collapses `VOLATILE_ATTRIBUTES` to `OVERFLOW` at that cap, and collapses all attributes at `hardMaxSeries`, enforced as at least `maxSeries + 1`. `overflowedTotal` combines live and prior overflow counts.
- `seedPrior` replaces the prior layer, folds duplicate restored keys via `fold`, and recomputes distinct series across live and prior layers. `Counter.seed` skips negative/non-finite points; `Histogram.seed` skips points whose `bucketCounts` length differs from `bounds.length + 1` or containing negative/non-finite count, sum, or bucket values.
- `cleanAttributes` drops `null`/`undefined` and bounds strings via `boundValue`. `boundValue` appends a 12-hex-character SHA-256 digest suffix when truncating. `limitFor` returns 512 for `IDENTIFIER_ATTRIBUTES`, otherwise 120.
- `Histogram.record` uses the first bound where `value <​= bound`, else the final overflow bucket. `exactFractionAtOrBelow` and `exactFractionBelow` return `null` for zero count or a bound not present in `bounds`. `quantileFromBuckets` returns `null` for zero count or when the quantile lands in the unbounded top bucket.
- `Gauge.snapshot` returns no points when the current value is `null`; observer exceptions or non-finite observer results produce no point, and `observeSeries` exceptions produce an empty point list.
- `OtlpExporter.exportMetrics`/`exportSpans` return `{ ok: true, items: 0 }` for empty endpoints or zero items. `send` catches fetch errors, increments `consecutiveFailures`, redacts error text through the injected `redact` function if supplied, truncates it to 300 characters, and resets failures on success.
- `PeriodicExporter.start` is a no-op if already started; `flush` ignores `beforeSnapshot` rejections.
- `Tracer.finish` buffers only sampled spans, drops the oldest span and increments `droppedSpans` when the buffer reaches `maxSpans` (default 2048). `Span.end` is idempotent and clamps `endEpochMs` to at least `startEpochMs`. `parseTraceparent` accepts only version `00`, 32-hex trace ids, 16-hex span ids, 2-hex flags, and rejects all-zero ids.
- In `packages/observability/src/slo.ts`, latency evaluation returns `insufficient-data` below `minSamples` and `unmeasurable` when the threshold is not a histogram bound. Ratio evaluation uses cumulative counts unless a `CountWindow` is supplied. `CountWindow.observe` drops samples older than the window, coalesces same-bucket readings, and clears history when totals go backwards. `CapacityRing.record` ignores non-finite/negative sizes, backwards times, and same-bucket reads.

## Connections

- `packages/observability/src/otlp.ts` imports snapshot types from `packages/observability/src/metrics.ts` and `SpanRecord` from `packages/observability/src/trace.ts`.
- `packages/observability/src/trace.ts` imports `cleanAttributes` and attribute types from `packages/observability/src/metrics.ts`, plus `AsyncLocalStorage` from `node:async_hooks` and `randomBytes` from `node:crypto`. `packages/observability/src/metrics.ts` uses `Bun.CryptoHasher` in `boundValue`.
- `packages/observability/src/plane-telemetry.ts` imports types from `packages/observability/src/breaker.ts`, `MetricRegistry` from `packages/observability/src/metrics.ts`, and tracing helpers from `packages/observability/src/trace.ts`.
- `packages/observability/src/slo.ts` imports metric helpers from `packages/observability/src/metrics.ts`, `METRIC` from `packages/observability/src/instruments.ts`, burn-ledger helpers from `packages/observability/src/burn.ts`, and `PLANES`/`PlaneName` from `packages/observability/src/breaker.ts`.

## Review notes

- Check changes to bucket bounds against `Histogram.seed`, `MetricRegistry.seed`, `exactFractionAtOrBelow`, `quantileFromBuckets`, and any SLO threshold expected to match a bound.
- Check series-cap changes against `placement`, `seriesFor`, `seedPrior`, `distinct` accounting, and overflow folding for counters and histograms separately.
- Check attribute-name or length changes against `VOLATILE_ATTRIBUTES`, `IDENTIFIER_ATTRIBUTES`, `limitFor`, `cleanAttributes`, and lookup by exact attribute value in `matches`, `sumCounter`, and `mergeHistogram`.
- Check OTLP encoding changes for string encoding of 64-bit fields in `unixNanoString`, counter `asInt`, histogram `count`/`bucketCounts`, sorted `keyValues`, and omission of empty-point metrics in `encodeMetrics`.
- Check exporter changes for empty-endpoint behaviour, injected `redact` use, failure counting, and `PeriodicExporter` timer handling.
- Check trace changes for sampling inheritance from a parent context, all-zero id rejection, buffer drop order, and `AsyncLocalStorage` scope behaviour in `runInSpanScope`/`setScopeSpan`/`currentSpanContext`.
- Check SLO changes for `minSamples` gating, window bucket coalescing in `CountWindow`, backwards-total reset, `CapacityRing` grid-bucket retention, and status values returned when data is missing.

<!-- openwiki:generated -->

## Used by

- `packages/projector/src/dataplane/session.ts`
- `scripts/dashboards.ts`
- `scripts/docs-golden.ts`

## Files

- `packages/observability/src/metrics.ts`
- `packages/observability/src/otlp.ts`
- `packages/observability/src/plane-telemetry.ts`
- `packages/observability/src/slo.ts`
- `packages/observability/src/test-support.ts`
- `packages/observability/src/trace.ts`
