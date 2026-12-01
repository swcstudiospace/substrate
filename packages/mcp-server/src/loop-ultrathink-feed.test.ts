/**
 * loop-ultrathink-feed: drift findings render as a brief section, and
 * projected FSM metadata becomes inferred loop transitions.
 *
 * Pinned here: a drifted graph lists per-view counts with the last reconcile
 * instant and the lag; a clean graph renders one explicit "no drift, fresh"
 * line; missing or malformed findings render "unknown" and never read as
 * clean; an inferred transition always carries `inferred: true` and parses
 * as an inferred event downstream. The feed never writes FSM state.
 */
import { describe, expect, test } from "bun:test";
import { parseLoopTransition } from "./loop-event.ts";
import { driftFindingToBrief, ultrathinkToLoopTransition } from "./loop-ultrathink-feed.ts";

const T0 = Date.UTC(2026, 0, 15, 12, 0, 0);
const T0_ISO = new Date(T0).toISOString();

describe("driftFindingToBrief", () => {
	test("a drifted graph lists counts, reconcile time and lag", () => {
		const { section } = driftFindingToBrief({
			graphId: "g1",
			findings: [
				{ view: "leases", count: 3, lastReconcileAtMs: T0 },
				{ view: "memory", count: 1, lastReconcileAtMs: T0 },
			],
			lagMs: 250,
		});
		expect(section).toContain("leases");
		expect(section).toContain("count 3");
		expect(section).toContain("memory");
		expect(section).toContain("count 1");
		expect(section).toContain(T0_ISO);
		expect(section).toContain("250 ms");
	});

	test("a clean graph renders one explicit no-drift, fresh line", () => {
		const { section } = driftFindingToBrief({
			graphId: "g1",
			findings: [
				{ view: "leases", count: 0, lastReconcileAtMs: T0 },
				{ view: "memory", count: 0, lastReconcileAtMs: T0 },
			],
			lagMs: 100,
		});
		expect(section.split("\n")).toHaveLength(1);
		expect(section).toContain("no drift");
		expect(section).toContain("fresh");
	});

	test("an empty findings list is a clean graph, one line", () => {
		const { section } = driftFindingToBrief({ graphId: "g1", findings: [], lagMs: 100 });
		expect(section.split("\n")).toHaveLength(1);
		expect(section).toContain("no drift");
	});

	test("missing findings render unknown, never clean", () => {
		const missingSection = driftFindingToBrief({ graphId: "g1", lagMs: 100 }).section;
		const nullSection = driftFindingToBrief({ graphId: "g1", findings: null, lagMs: 100 }).section;
		for (const section of [missingSection, nullSection]) {
			expect(section).toContain("unknown");
			expect(section).not.toContain("no drift");
			expect(section).not.toContain("fresh");
		}
	});

	test("a malformed count renders unknown, never clean", () => {
		const { section } = driftFindingToBrief({
			graphId: "g1",
			findings: [{ view: "leases", count: Number.NaN, lastReconcileAtMs: T0 }],
			lagMs: 100,
		});
		expect(section).toContain("unknown");
		expect(section).not.toContain("no drift");
	});

	test("a null lag and a null reconcile instant render unknown", () => {
		const { section } = driftFindingToBrief({
			graphId: "g1",
			findings: [{ view: "leases", count: 2, lastReconcileAtMs: null }],
			lagMs: null,
		});
		expect(section).toContain("count 2");
		expect(section).toContain("unknown");
		expect(section).not.toContain("no drift");
	});
});

describe("ultrathinkToLoopTransition", () => {
	const input = {
		graphId: "g1",
		nodeId: "n1",
		phase: "plan" as const,
		fromState: "discuss",
		toState: "execute",
		correlationId: "corr-1",
		seq: 0,
	};

	test("maps projected metadata onto the loop event fields, inferred", () => {
		const event = ultrathinkToLoopTransition(input);
		expect(event.graph_id).toBe("g1");
		expect(event.node_id).toBe("n1");
		expect(event.phase).toBe("plan");
		expect(event.from_state).toBe("discuss");
		expect(event.to_state).toBe("execute");
		expect(event.correlation_id).toBe("corr-1");
		expect(event.seq).toBe(0);
		expect(event.inferred).toBe(true);
	});

	test("the inferred marker is always true", () => {
		for (const seq of [0, 1, 42]) {
			expect(ultrathinkToLoopTransition({ ...input, seq }).inferred).toBe(true);
		}
	});

	test("the produced event parses downstream as an inferred event", () => {
		const parsed = parseLoopTransition(ultrathinkToLoopTransition(input), "inferred");
		expect(parsed.type).toBe("inferred");
		if (parsed.type === "inferred") expect(parsed.event.inferred).toBe(true);
	});

	test("the input is not mutated", () => {
		const snapshot = { ...input };
		ultrathinkToLoopTransition(input);
		expect(input).toEqual(snapshot);
	});
});
