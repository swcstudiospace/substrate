import { describe, expect, test } from "bun:test";
import { BreakerOpenError, callPlane, PlaneRegistry } from "./breaker.ts";
import { MetricRegistry } from "./metrics.ts";
import { encodeMetrics, encodeSpans, OtlpExporter, PeriodicExporter } from "./otlp.ts";
import { FABRIC_DLQ_DEPTH_METRIC, FABRIC_OUTBOX_DEPTH_METRIC, installPlaneGauges, opClass, PLANE_BREAKER_METRIC, PLANE_SYNC_LAG_METRIC, type PlaneGaugeReading, recordPlaneSpan, TELEMETRY_PLANES } from "./plane-telemetry.ts";
import { runInSpanScope, setScopeSpan, SPAN_KIND, Tracer } from "./trace.ts";

const RESOURCE = { serviceName: "t", serviceVersion: "0", serviceInstanceId: "i" };
const SECRET = "https://user:hunter2@db.internal/q?key=sk-live SELECT * FROM memory";

describe("one span per plane call (XFD-41)", () => {
	test("plane, op class and outcome, and nothing else: no payload, URL, key or error text", async () => {
		const tracer = new Tracer();
		const planes = new PlaneRegistry({ enabled: true, failureThreshold: 2, openMs: 60_000 }, (sample) => recordPlaneSpan(tracer, sample));
		const gate = planes.gate("greptime");
		await callPlane(gate, "select", async () => SECRET);
		await callPlane(gate, "insert", async () => { throw new Error(SECRET); }).catch(() => undefined);
		await callPlane(gate, "insert", async () => { throw new DOMException(SECRET, "TimeoutError"); }).catch(() => undefined);
		await expect(callPlane(gate, "select", async () => 1)).rejects.toBeInstanceOf(BreakerOpenError);
		const spans = tracer.drain();
		expect(spans.map((span) => [span.name, span.kind, span.attributes, span.status])).toEqual([
			["plane greptime", SPAN_KIND.client, { "substrate.plane": "greptime", "substrate.plane.op_class": "select", "substrate.plane.outcome": "ok" }, { code: 1 }],
			["plane greptime", SPAN_KIND.client, { "substrate.plane": "greptime", "substrate.plane.op_class": "insert", "substrate.plane.outcome": "error" }, { code: 2, message: "error" }],
			["plane greptime", SPAN_KIND.client, { "substrate.plane": "greptime", "substrate.plane.op_class": "insert", "substrate.plane.outcome": "timeout" }, { code: 2, message: "timeout" }],
			["plane greptime", SPAN_KIND.client, { "substrate.plane": "greptime", "substrate.plane.op_class": "select", "substrate.plane.outcome": "open" }, { code: 2, message: "open" }],
		]);
		const wire = JSON.stringify(encodeSpans(spans, RESOURCE).body);
		for (const secret of ["hunter2", "sk-live", "db.internal", "SELECT", "memory"]) expect(wire).not.toContain(secret);
	});

	test("a label that is not an operation, or a plane nobody knows, is exported as other", () => {
		for (const op of ["graph.get", "docs/query", "select", "points.search"]) expect(opClass(op)).toBe(op);
		for (const op of [SECRET, "https://x", "", "a b", "x".repeat(49)]) expect(opClass(op)).toBe("other");
		const tracer = new Tracer();
		recordPlaneSpan(tracer, { plane: SECRET, op: "x", outcome: "ok", durationMs: 1 });
		expect(tracer.drain()[0]?.attributes["substrate.plane"]).toBe("other");
	});

	test("the span covers the call's time and is a child of its own request's span, never another's", async () => {
		const tracer = new Tracer({ now: () => 10_000 });
		const call = (): void => recordPlaneSpan(tracer, { plane: "index", op: "graph.get", outcome: "ok", durationMs: 250 });
		const request = (ms: number) => runInSpanScope(async () => {
			const span = tracer.startSpan("GET /brief");
			setScopeSpan(span.context);
			await Bun.sleep(ms);
			call();
			return span.context;
		});
		const [a, b] = await Promise.all([request(8), request(1)]);
		call();
		const [second, first, background] = tracer.drain();
		expect([first?.traceId, first?.parentSpanId]).toEqual([a.traceId, a.spanId]);
		expect([second?.traceId, second?.parentSpanId]).toEqual([b.traceId, b.spanId]);
		expect(background?.parentSpanId).toBeNull();
		expect([background?.startEpochMs, background?.endEpochMs]).toEqual([9750, 10_000]);
	});
});

describe("plane gauges (XFD-42)", () => {
	const reading: PlaneGaugeReading = { breakers: { greptime: "closed", qdrant: "half-open", nats: "open" }, lagSeconds: { databend: 42, qdrant: 0 }, outboxDepth: 7, dlqDepth: 3 };
	const gauges = (latest: PlaneGaugeReading | null) => {
		const registry = new MetricRegistry();
		installPlaneGauges(registry, () => latest);
		return Object.fromEntries(registry.snapshot().map((metric) => [metric.name, metric.points]));
	};

	test("breaker state, outbox and dead-letter depth and sync lag, each plane one point", () => {
		expect(gauges(reading)).toEqual({
			[PLANE_BREAKER_METRIC]: [{ attributes: { plane: "greptime" }, value: 0 }, { attributes: { plane: "qdrant" }, value: 1 }, { attributes: { plane: "nats" }, value: 2 }],
			[PLANE_SYNC_LAG_METRIC]: [{ attributes: { plane: "databend" }, value: 42 }, { attributes: { plane: "qdrant" }, value: 0 }],
			[FABRIC_OUTBOX_DEPTH_METRIC]: [{ attributes: {}, value: 7 }],
			[FABRIC_DLQ_DEPTH_METRIC]: [{ attributes: {}, value: 3 }],
		});
	});

	test("the label set is bounded by the plane list, whatever the reading names", () => {
		const names = [...TELEMETRY_PLANES, ...Array.from({ length: 5000 }, (_, i) => `tenant-${i}`)];
		const points = gauges({ breakers: Object.fromEntries(names.map((name) => [name, "open"])), lagSeconds: Object.fromEntries(names.map((name) => [name, 1])), outboxDepth: null, dlqDepth: null });
		for (const metric of [PLANE_BREAKER_METRIC, PLANE_SYNC_LAG_METRIC]) {
			expect(points[metric]).toHaveLength(TELEMETRY_PLANES.length);
			expect(new Set(points[metric]?.flatMap((point) => Object.keys(point.attributes)))).toEqual(new Set(["plane"]));
		}
	});

	test("no reading is no point, never a zero", () => {
		expect(gauges(null)).toEqual({ [PLANE_BREAKER_METRIC]: [], [PLANE_SYNC_LAG_METRIC]: [], [FABRIC_OUTBOX_DEPTH_METRIC]: [], [FABRIC_DLQ_DEPTH_METRIC]: [] });
	});

	test("the exporter refreshes the reading before each push, and a refresh that fails does not stop it", async () => {
		const registry = new MetricRegistry();
		let latest: PlaneGaugeReading | null = null;
		installPlaneGauges(registry, () => latest);
		const bodies: string[] = [];
		let fail = false;
		const exporter = new PeriodicExporter({
			exporter: new OtlpExporter({ metricsEndpoint: "http://c", tracesEndpoint: "", headers: {}, timeoutMs: 1000, resource: RESOURCE }, { fetch: async (_url, init) => { bodies.push(String(init.body)); return new Response("{}"); } }),
			beforeSnapshot: async () => { if (fail) throw new Error("down"); latest = reading; },
			snapshot: () => registry.snapshot(),
			drainSpans: () => [],
			startedAt: 0,
			intervalMs: 1000,
		});
		expect((await exporter.flush()).metrics).toMatchObject({ ok: true, items: 7 });
		fail = true;
		expect((await exporter.flush()).metrics.ok).toBe(true);
		expect(bodies[0]).toContain(PLANE_BREAKER_METRIC);
		expect(encodeMetrics(registry.snapshot(), RESOURCE, 0, 1).items).toBe(7);
	});
});
