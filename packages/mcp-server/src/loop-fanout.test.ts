/**
 * `fanoutTransition`: one `loop.transition` drives every store writer.
 *
 * Proved here: on the happy path every writer is applied exactly once, in
 * order, with the same transition reference; a throwing or rejecting
 * writer is isolated — the rest still apply — and its failure is reported
 * by name with only the error's class name, never its message; async
 * writers are awaited before the report resolves; and an empty writer
 * list applies nothing.
 */
import { describe, expect, test } from "bun:test";
import type { LoopTransitionEvent } from "./loop-event.ts";
import { type FanoutWriter, fanoutTransition } from "./loop-fanout.ts";

function transition(): LoopTransitionEvent {
	return {
		graph_id: "graph-1",
		node_id: "node-a",
		phase: "execute",
		from_state: "ready",
		to_state: "running",
		correlation_id: "run-1",
		actor: "fanout-test",
		evidence_refs: [],
		idempotency_key: "fanout-test-1",
		wall_ts: "2026-12-02T00:00:00.000Z",
		seq: 1,
		schema_version: "1",
	};
}

describe("fanoutTransition happy path", () => {
	test("applies every writer once, in order, with the same transition", async () => {
		const event = transition();
		const calls: Array<{ name: string; transition: LoopTransitionEvent }> = [];
		const record = (name: string): FanoutWriter<LoopTransitionEvent> => ({
			name,
			write: (t) => {
				calls.push({ name, transition: t });
			},
		});
		const writers = [record("clock"), record("firehose"), record("graph"), record("hotstate"), record("notary")];

		const report = await fanoutTransition(event, writers);

		expect(report.applied).toEqual(["clock", "firehose", "graph", "hotstate", "notary"]);
		expect(report.failed).toEqual([]);
		expect(report.results).toEqual([
			{ name: "clock", ok: true },
			{ name: "firehose", ok: true },
			{ name: "graph", ok: true },
			{ name: "hotstate", ok: true },
			{ name: "notary", ok: true },
		]);
		expect(calls.map((call) => call.name)).toEqual(["clock", "firehose", "graph", "hotstate", "notary"]);
		for (const call of calls) expect(call.transition).toBe(event);
	});
});

describe("fanoutTransition failure isolation", () => {
	test("a throwing writer does not stop the others and is named by error class only", async () => {
		const event = transition();
		const appliedNames: string[] = [];
		const writers: Array<FanoutWriter<LoopTransitionEvent>> = [
			{
				name: "clock",
				write: () => {
					appliedNames.push("clock");
				},
			},
			{
				name: "firehose",
				write: () => {
					throw new TypeError("secret-payload-must-not-leak");
				},
			},
			{
				name: "graph",
				write: () => {
					appliedNames.push("graph");
				},
			},
			{
				name: "hotstate",
				write: () => Promise.reject(new RangeError("also-private")),
			},
			{
				name: "notary",
				write: () => {
					appliedNames.push("notary");
				},
			},
		];

		const report = await fanoutTransition(event, writers);

		expect(appliedNames).toEqual(["clock", "graph", "notary"]);
		expect(report.applied).toEqual(["clock", "graph", "notary"]);
		expect(report.failed).toEqual(["firehose", "hotstate"]);
		const firehose = report.results.find((result) => result.name === "firehose");
		expect(firehose).toEqual({ name: "firehose", ok: false, error: "TypeError" });
		expect(firehose?.error).not.toContain("secret-payload-must-not-leak");
		const hotstate = report.results.find((result) => result.name === "hotstate");
		expect(hotstate).toEqual({ name: "hotstate", ok: false, error: "RangeError" });
		expect(hotstate?.error).not.toContain("also-private");
	});

	test("a non-Error thrown value is reported as UnknownError, never its content", async () => {
		const report = await fanoutTransition(transition(), [
			{
				name: "clock",
				write: () => {
					throw "raw-string-payload";
				},
			},
		]);

		expect(report.applied).toEqual([]);
		expect(report.failed).toEqual(["clock"]);
		expect(report.results).toEqual([{ name: "clock", ok: false, error: "UnknownError" }]);
	});
});

describe("fanoutTransition async writers", () => {
	test("async writers are awaited before the report resolves", async () => {
		const order: string[] = [];
		// Deterministic gate: the slow writer cannot finish until released,
		// so a fanout that skipped the await would resolve before "slow".
		const { promise: gate, resolve: release } = Promise.withResolvers<void>();
		const pending = fanoutTransition(transition(), [
			{
				name: "slow",
				write: async () => {
					await gate;
					order.push("slow");
				},
			},
			{
				name: "fast",
				write: () => {
					order.push("fast");
				},
			},
		]);
		release();
		const report = await pending;

		expect(order).toEqual(["slow", "fast"]);
		expect(report.applied).toEqual(["slow", "fast"]);
		expect(report.failed).toEqual([]);
	});
});

describe("fanoutTransition empty writers", () => {
	test("no writers applies nothing", async () => {
		const report = await fanoutTransition(transition(), []);

		expect(report.applied).toHaveLength(0);
		expect(report.failed).toHaveLength(0);
		expect(report.results).toHaveLength(0);
	});
});
