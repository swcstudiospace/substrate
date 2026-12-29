<!-- openwiki:v1 {"module":"packages/observability/src (2/2)","sourcesHash":"bc68d40fce00d3ba13bbc526266e4169ea9044bbec79d2f1111e3cadb954fc60","sourceSha":"f08d6acf3d689eec58253644c50ab724690e9178","sources":["packages/observability/src/metrics.ts","packages/observability/src/otlp.ts","packages/observability/src/plane-telemetry.ts","packages/observability/src/slo.ts","packages/observability/src/test-support.ts","packages/observability/src/trace.ts"]} -->
# packages/observability/src (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides in-process metrics, tracing, OTLP export, data-plane telemetry, and SLO evaluation for the observability package.

## Interface

- `packages/observability/src/metrics.ts` exports `Counter`, `Histogram`, `Gauge`, and `MetricRegistry`; snapshot types (`CounterSnapshot`, `HistogramSnapshot`, `GaugeSnapshot`, `MetricSnapshot`); helpers `attributeKey`, `boundValue`, `cleanAttributes`, `limitFor`, `mergeHistogram`, `sumCounter`, `matches`, `exactFractionAtOrBelow`, `exactFractionBelow`, `quantileFromBuckets`, `findCounter`, and `findHistogram`; and constants including `LATENCY_BUCKETS_MS`, `VOLATILE_ATTRIBUTES`, `OVERFLOW`, `DEFAULT_MAX_SERIES`, and `HARD_MAX_SERIES`. `MetricRegistry.counter`/`histogram`/`gauge` return an existing instrument for a repeated name. `MetricRegistry.snapshot`, `seed`, and `labelGuard` are used by the exporter and seeding paths in the given files.
- `packages/observability/src/trace.ts` exports `SPAN_KIND`, `SPAN_STATUS`, `newTraceId`, `newSpanId`, `parseTraceparent`, `formatTraceparent`, `shouldSample`, `Tracer`, `withSpan`, `runInSpanScope`, `setScopeSpan`, and `currentSpanContext`. `recordPlaneSpan` in `packages/observability/src/plane-telemetry.ts` calls `Tracer.startSpan` and `currentSpanContext`.
- `packages/observability/src/otlp.ts` exports `unixNanoString`, `anyValue`, `keyValues`, `encodeMetrics`, `encodeSpans`, `OtlpExporter`, and `PeriodicExporter`. `PeriodicExporter.flush` calls `OtlpExporter.exportMetrics`/`exportSpans` with the injected `snapshot` and `drainSpans` callbacks.
- `packages/observability/src/plane-telemetry.ts` exports `TELEMETRY_PLANES`, `opClass`, `recordPlaneSpan`, `installPlaneGauges`, and metric-name constants `PLANE_BREAKER_METRIC`, `PLANE_SYNC_LAG_METRIC`, `FABRIC_OUTBOX_DEPTH_METRIC`, and `FABRIC_DLQ_DEPTH_METRIC`. `installPlaneGauges` registers gauges on a `MetricRegistry`.
- `packages/observability/src/slo.ts` exports `sloCatalogue`, `DEFAULT_THRESHOLDS`, `evaluateSlos`, `sampleRatioSlos`, `ADMISSION_SLO`, `evaluateAdmissionSlo`, `breaches`, `docsSearchObjective`, `evaluateDocsSlos`, `briefBySurfaceObjectives`, `CountWindow`, `PlaneWindow`, `ratioSloWindow`, `sharedPlaneWindow`, `evaluatePlaneSlos`, `CapacityRing`, `evaluateCapacitySlos`, `servedTokensBySurface`, `evaluateDocsFreshnessSlo`, `errorBudget`, `publishingObjective`, and `evaluatePublishingSlos`.
- `packages/observability/src/test-support.ts` exports `defined`, which returns a non-null value or throws.

## Contracts

- `Counter.add` and `Histogram.record` ignore negative or non-finite values. `Counter.snapshot` rounds values when `valueType` is `"int"`. Histograms assign a value to the first bound it is at or below, otherwise to the overflow bucket.
- Instruments cap series: at `DEFAULT_MAX_SERIES`, `collapse` replaces volatile attributes with `OVERFLOW`; at `HARD_MAX_SERIES`, `collapseAll` replaces every attribute. Overflow observations are still recorded in a collapsed series, and `overflowedTotal` combines live and prior-layer counts. Code sections marked `[redacted]` in `packages/observability/src/metrics.ts` are not described here.
- `cleanAttributes` drops `null`/`undefined` and bounds strings with `boundValue`; identifier attributes (`graph_id`, `session_id`, `node_id`) use a 512-character limit, others 120. `boundValue` appends a 12-hex-character SHA-256 digest prefix when truncating.
- Seeding replaces the prior layer via `seedPrior`; `Counter.seed` skips negative/non-finite points, `Histogram.seed` skips points whose bucket count does not match its bounds, and `MetricRegistry.seed` skips unknown metrics and histograms with different bounds, returning skipped names. Gauges are not seeded.
- `Gauge.set` ignores non-finite values; a throwing or non-finite `observe`/`observeSeries` yields no points. `Tracer` buffers at most `maxSpans` (default 2048), drops the oldest when full, increments `dropped`, and does not buffer unsampled spans. `Span.end` is idempotent and clamps `endEpochMs` to at least `startEpochMs`. `withSpan` marks failure and rethrows.
- `parseTraceparent` accepts only version `00`, 32-hex trace IDs, 16-hex span IDs, 2-hex flags, and rejects all-zero IDs. `shouldSample` derives sampling from the trace ID tail.
- SLO evaluation returns `insufficient-data` below `minSamples`, `unmeasurable` when a latency threshold is not a histogram bound, and uses `exactFractionAtOrBelow` for the latency verdict. `quantileFromBuckets` returns `null` for empty data or a quantile in the unbounded top bucket. `CountWindow.observe` drops samples older than its window, coalesces same-bucket readings, and clears history when totals go backwards.
- `OtlpExporter.send` catches fetch errors and non-OK responses: it increments `consecutiveFailures`, truncates error text to 300 characters after the injected `redact`, and returns `ok: false`; success resets the counter. Empty endpoints or zero items return `{ ok: true, items: 0 }` without sending.

## Connections

- `packages/observability/src/otlp.ts` imports snapshot types from `packages/observability/src/metrics.ts` and `SpanRecord` from `packages/observability/src/trace.ts`.
- `packages/observability/src/trace.ts` imports `cleanAttributes` and attribute types from `packages/observability/src/metrics.ts`, plus `AsyncLocalStorage` from `node:async_hooks` and `randomBytes` from `node:crypto`.
- `packages/observability/src/plane-telemetry.ts` imports from `packages/observability/src/breaker.ts`, `packages/observability/src/metrics.ts`, and `packages/observability/src/trace.ts`; those imported files' unseen contents are not described here.
- `packages/observability/src/slo.ts` imports from `packages/observability/src/metrics.ts`, `packages/observability/src/instruments.ts`, `packages/observability/src/burn.ts`, and `packages/observability/src/breaker.ts`.
- `packages/observability/src/metrics.ts` uses `Bun.CryptoHasher` in `boundValue`. `OtlpExporter` uses an injected `fetch` or the global `fetch`, with `AbortSignal.timeout`.

## Review notes

- Check changes to `LATENCY_BUCKETS_MS`, histogram bounds, or seeding: SLO latency and publishing checks depend on thresholds being exact bucket bounds, and mismatched bounds are skipped or reported `unmeasurable`.
- Check changes to volatile/identifier attribute lists, length limits, `attributeKey`, or cap placement, since these affect series cardinality and whether distinct attribute sets merge.
- Check changes to sampling, `traceparent` parsing, or the span buffer, since unsampled spans are dropped and a full buffer discards the oldest record.
- Check changes to `CountWindow`, `CapacityRing`, or ratio denominators, since window resets, bucket coalescing, and the admission denominator exclusion of `bypass`/`refused` change verdicts.
- Check changes to OTLP encoding in `unixNanoString`, `anyValue`, and the metric encoders, since 64-bit values are emitted as strings and empty metrics are omitted from `encodeMetrics` output.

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
