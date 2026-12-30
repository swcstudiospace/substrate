import { describe, expect, test } from "bun:test";
import type { SubstrateEvent } from "../../../types.ts";
import { testHarness } from "../../engine/testing.ts";
import { OPERATOR, OMP, at, clock, event } from "./fixtures.testkit.ts";
import { type ExemplarData, TRACE_MODULES, type TraceData } from "./trace.ts";

const TRACE = "a".repeat(32);
const PARENT = "b".repeat(16);
const CHILD = "c".repeat(16);

async function propagated(ledger: SubstrateEvent[]) {
	const spawn = event("spawn", { kind: "tool.call", trace_id: TRACE, span_id: PARENT, payload: { traceparent: `00-${TRACE}-${PARENT}-01` } });
	ledger.push(spawn);
	const h = testHarness(TRACE_MODULES, { ledger, now: clock().now });
	await h.create(OMP, "CF-OBSERVABILITY-01", { traceId: TRACE, spanId: PARENT, eventId: "spawn", origin: "subagent" });
	const moved = await h.act(OMP, "CF-OBSERVABILITY-01", `${TRACE}:${PARENT}`, "propagate", { eventId: "spawn", origin: "subagent" });
	expect(moved.ok).toBe(true);
	return h;
}

describe("trace propagation", () => {
	test("Given a tool call that spawns a subagent, when both finish, then one trace holds parent and child.", async () => {
		const ledger: SubstrateEvent[] = [];
		const h = await propagated(ledger);
		const child = event("child", { kind: "session.end", session_id: "sub", trace_id: TRACE, span_id: CHILD, payload: { traceparent: `00-${TRACE}-${PARENT}-01` } });
		ledger.push(child);
		await h.observe(child);
		const record = await h.features.get<TraceData>("CF-OBSERVABILITY-01", `${TRACE}:${PARENT}`);
		expect(record?.state).toBe("complete");
		expect(record?.data.childSpanIds).toEqual([CHILD]);
		const view = await h.query(OMP, "CF-OBSERVABILITY-01", "trace", { traceId: TRACE });
		expect(view).toMatchObject({ ok: true, result: { spans: expect.arrayContaining([expect.objectContaining({ spanId: PARENT }), expect.objectContaining({ spanId: CHILD })]) } });
	});

	test("a receiver is found behind more than one page of later events", async () => {
		const ledger: SubstrateEvent[] = [];
		const h = await propagated(ledger);
		ledger.push(event("child", { ts: at(1), trace_id: TRACE, span_id: CHILD }), ...Array.from({ length: 600 }, (_, i) => event(`noise-${i}`, { ts: at(2 + i) })));
		expect((await h.act(OMP, "CF-OBSERVABILITY-01", `${TRACE}:${PARENT}`, "continue")).ok).toBe(true);
	});

	test("Given a malformed carrier, when received, then a new trace starts and the break is counted.", async () => {
		const ledger: SubstrateEvent[] = [];
		const h = await propagated(ledger);
		const received = event("received", { span_id: CHILD, payload: { traceparent: "garbage", causation_id: "spawn" } });
		ledger.push(received);
		await h.observe(received);
		const record = await h.features.get<TraceData>("CF-OBSERVABILITY-01", `${TRACE}:${PARENT}`);
		expect(record?.state).toBe("broken");
		expect(record?.data.replacementTraceId).not.toBe(TRACE);
		const started = await h.features.list<TraceData>("CF-OBSERVABILITY-01", { state: "started" });
		expect(started.map((entry) => entry.data.traceId)).toEqual([record?.data.replacementTraceId ?? ""]);
		expect(await h.query(OMP, "CF-OBSERVABILITY-01", "breaks")).toMatchObject({ ok: true, result: { broken: 1 } });
	});
});

describe("metric exemplars", () => {
	const policy = { metric: "substrate.request.duration", bucket: 1600, perBucket: 3 };
	const KEY = "substrate.request.duration:1600:300";
	const slow = (id: string, ms: number) => event(id, { ts: at(-10), trace_id: TRACE, payload: { duration_ms: ms } });
	const harness = (ledger: SubstrateEvent[]) => testHarness(TRACE_MODULES, { ledger, now: clock().now, substrate: { scopedRepoRefusal: async () => null } });

	test("Given a slow request, when its bucket is opened, then the event id resolves to a ledger row.", async () => {
		const h = harness([slow("slow", 1200), event("fast", { ts: at(-5), trace_id: TRACE, payload: { duration_ms: 3 } })]);
		await h.create(OPERATOR, "CF-OBSERVABILITY-02", policy);
		expect((await h.act(OPERATOR, "CF-OBSERVABILITY-02", KEY, "attach")).ok).toBe(true);
		const opened = await h.query(OMP, "CF-OBSERVABILITY-02", "resolve", { key: KEY });
		expect(opened).toMatchObject({ ok: true, result: { exemplars: [{ eventId: "slow", event: { id: "slow" } }] } });
	});

	test("Given many samples in one window, when exported, then the per bucket cap holds.", async () => {
		const h = harness(Array.from({ length: 20 }, (_, i) => slow(`slow-${i}`, 900 + i)));
		await h.create(OPERATOR, "CF-OBSERVABILITY-02", policy);
		await h.act(OPERATOR, "CF-OBSERVABILITY-02", KEY, "attach");
		const record = await h.features.get<ExemplarData>("CF-OBSERVABILITY-02", KEY);
		expect(record?.data.samples.map((entry) => entry.value)).toEqual([919, 918, 917]);
	});
});
