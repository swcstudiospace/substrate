/**
 * What a data-plane call exports over OTLP (v1.19 phase 133, XFD-41 and XFD-42): one span per call, and the gauges a scrape reads
 * to see whether the planes keep up.
 *
 * A span carries the plane's name, the operation class and the outcome, each from a closed or shape-checked set. The sample's
 * `reason` holds the client's error text, which can quote a URL or a statement, so nothing here ever reads it.
 */
import type { BreakerState, PlaneOutcome } from "./breaker.ts";
import type { MetricRegistry } from "./metrics.ts";
import { currentSpanContext, SPAN_KIND, type Tracer } from "./trace.ts";

/** Every plane a span or gauge may name. A name outside it is exported as `other`. */
export const TELEMETRY_PLANES = ["greptime", "index", "cache", "hindsight", "lightrag", "tei", "anda", "databend", "qdrant", "redpanda", "clickhouse", "nats", "superset", "spacetime", "spacetime-control"] as const;

/** One finished plane call. `op` is the label its client fixed. */
export interface PlaneCallSample {
	plane: string;
	op: string;
	outcome: PlaneOutcome;
	durationMs: number;
}

/** The label shape every client's operation table uses (`select`, `graph.get`, `docs/query`). Anything else could be a statement or a URL. */
const OP_CLASS = /^[a-z][a-z0-9_./-]{0,47}$/i;

const boundedPlane = (plane: string): string => ((TELEMETRY_PLANES as readonly string[]).includes(plane) ? plane : "other");

/** The operation class of a call, or `other` for a label that does not look like one. */
export function opClass(op: string): string {
	return OP_CLASS.test(op) && !op.includes("//") ? op : "other";
}

/** Records one finished call as one client span, a child of the request that made it. */
export function recordPlaneSpan(tracer: Tracer, sample: PlaneCallSample): void {
	const plane = boundedPlane(sample.plane);
	const span = tracer.startSpan(`plane ${plane}`, {
		kind: SPAN_KIND.client,
		parent: currentSpanContext(),
		startEpochMs: tracer.clock() - Math.max(0, sample.durationMs),
		attributes: { "substrate.plane": plane, "substrate.plane.op_class": opClass(sample.op), "substrate.plane.outcome": sample.outcome },
	});
	if (sample.outcome !== "ok") span.fail(sample.outcome);
	span.end();
}

export const PLANE_BREAKER_METRIC = "substrate.plane.breaker_state";
export const PLANE_SYNC_LAG_METRIC = "substrate.plane.sync_lag_seconds";
export const FABRIC_OUTBOX_DEPTH_METRIC = "substrate.fabric.outbox.depth";
export const FABRIC_DLQ_DEPTH_METRIC = "substrate.fabric.dlq.depth";

const BREAKER_VALUE: Readonly<Record<BreakerState, number>> = { closed: 0, "half-open": 1, open: 2 };

/** What one scrape found. A plane that is off, or that could not say, is absent: it gets no point, never a zero. */
export interface PlaneGaugeReading {
	breakers: Readonly<Partial<Record<string, BreakerState>>>;
	lagSeconds: Readonly<Partial<Record<string, number>>>;
	/** Unpublished outbox rows; null when the outbox is off or was not read. */
	outboxDepth: number | null;
	/** Dead-lettered messages; null when the outbox is off or was not read. */
	dlqDepth: number | null;
}

/** Points for the known planes only, so the label has at most {@link TELEMETRY_PLANES} values whatever the reading names. */
function byPlane(values: Readonly<Partial<Record<string, number>>>): Array<{ attributes: { plane: string }; value: number }> {
	return TELEMETRY_PLANES.flatMap((plane) => {
		const value = values[plane];
		return value === undefined || !Number.isFinite(value) ? [] : [{ attributes: { plane }, value }];
	});
}

/** Installs the four gauges. Each reads `latest`, so a reading that is dropped takes its points with it. */
export function installPlaneGauges(registry: MetricRegistry, latest: () => PlaneGaugeReading | null): void {
	registry.gauge(PLANE_BREAKER_METRIC, { description: "Circuit breaker per data plane: 0 closed, 1 half-open, 2 open", unit: "1" }).observeSeries = () =>
		byPlane(Object.fromEntries(Object.entries(latest()?.breakers ?? {}).flatMap(([plane, state]) => (state === undefined ? [] : [[plane, BREAKER_VALUE[state]]]))));
	registry.gauge(PLANE_SYNC_LAG_METRIC, { description: "Seconds a derived plane is behind its source; no point while it cannot say", unit: "s" }).observeSeries = () => byPlane(latest()?.lagSeconds ?? {});
	registry.gauge(FABRIC_OUTBOX_DEPTH_METRIC, { description: "Fabric outbox rows not yet published; no point while the outbox is off", unit: "{row}" }).observe = () => latest()?.outboxDepth ?? null;
	registry.gauge(FABRIC_DLQ_DEPTH_METRIC, { description: "Fabric messages in the dead-letter table; no point while the outbox is off", unit: "{message}" }).observe = () => latest()?.dlqDepth ?? null;
}
