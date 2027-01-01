import { describe, expect, test } from "bun:test";
import { testHarness } from "../../engine/testing.ts";
import { OMP, at, clock, event } from "./fixtures.testkit.ts";
import { type SamplingData, samplingModule } from "./sampling.ts";

const span = (trace: string, id: string, extra: Parameters<typeof event>[1] = {}) =>
	event(`${trace}-${id}`, { session_id: trace, trace_id: trace, span_id: id, ...extra });

describe("tail sampling", () => {
	test("Given a trace with an error late in its life, when it ends, then every buffered span is kept.", async () => {
		const ledger = [span("t1", "root", { kind: "session.end", ts: at(30) }), span("t1", "late", { outcome: "error", ts: at(20) }), span("t1", "early", { ts: at(1) })];
		const h = testHarness([samplingModule()], { ledger, now: clock().now });
		await h.create(OMP, "CF-OBSERVABILITY-03", { traceId: "t1", rootSpanId: "root", sessionId: "t1" });
		await h.sweep();
		const record = await h.features.get<SamplingData>("CF-OBSERVABILITY-03", "t1");
		expect(record?.state).toBe("kept");
		expect(record?.data.decision).toMatchObject({ kept: true, rule: "errors", spanCount: 3 });
	});

	test("an error older than one ledger page still keeps the trace", async () => {
		const rest = Array.from({ length: 600 }, (_, i) => span("t1", `s${i}`, { ts: at(2 + i) }));
		const ledger = [span("t1", "root", { kind: "session.end", ts: at(700) }), span("t1", "early", { outcome: "error", ts: at(1) }), ...rest];
		const h = testHarness([samplingModule()], { ledger, now: clock().now });
		await h.create(OMP, "CF-OBSERVABILITY-03", { traceId: "t1", rootSpanId: "root", sessionId: "t1" });
		await h.sweep();
		expect((await h.features.get<SamplingData>("CF-OBSERVABILITY-03", "t1"))?.data.decision).toMatchObject({ kept: true, rule: "errors", spanCount: 602 });
	});

	test("Given memory pressure, when evicting, then error traces outlast baseline ones.", async () => {
		const time = clock();
		const ledger = [span("bad", "a", { outcome: "error" }), span("plain", "a"), span("newer", "a")];
		const h = testHarness([samplingModule(2)], { ledger, now: time.now });
		for (const traceId of ["bad", "plain", "newer"]) {
			await h.create(OMP, "CF-OBSERVABILITY-03", { traceId, rootSpanId: "root", sessionId: traceId });
			time.advance(1);
		}
		const states = Object.fromEntries((await h.features.list("CF-OBSERVABILITY-03")).map((record) => [record.key, record.state]));
		expect(states).toEqual({ bad: "buffering", plain: "dropped", newer: "buffering" });
		expect(await h.query(OMP, "CF-OBSERVABILITY-03", "stats")).toMatchObject({ ok: true, result: { evicted: 1 } });
	});
});
