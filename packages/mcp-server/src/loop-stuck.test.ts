/**
 * `loop-stuck`: stuck-loop detection (Phase 7, unit U2).
 *
 * Proved here: a node over the loop threshold escalates with the full
 * evidence pack and HTIL item; a node over its severity SLA escalates with
 * reason `sla`; a node within both thresholds — including one exactly at
 * them — does not; the brief line is exact; and the HTIL item carries the
 * caller-attached history count and timing. The shared thresholds from the
 * assignment ({ loopBackMax: 3, critical 4 h, high 24 h, normal 72 h }) are
 * the defaults, also asserted.
 */
import { describe, expect, test } from "bun:test";
import {
	DEFAULT_LOOP_BACK_MAX,
	DEFAULT_STUCK_SLA,
	detectStuckLoops,
	type StuckNodeInput,
} from "./loop-stuck.ts";

const HOUR_MS = 3_600_000;

function node(overrides: Partial<StuckNodeInput> & { id: string }): StuckNodeInput {
	return { loopBackCount: 0, stateAgeMs: 0, severity: "normal", ...overrides };
}

describe("detectStuckLoops loop threshold", () => {
	test("node over the loop threshold escalates with the evidence pack", () => {
		const [escalation] = detectStuckLoops({
			nodes: [node({ id: "node-a", loopBackCount: 4, stateAgeMs: 60 * 1000, severity: "high" })],
		});
		expect(escalation).toEqual({
			nodeId: "node-a",
			reason: "loopback",
			evidence: { loopBackCount: 4, stateAgeMs: 60 * 1000, slaMs: 24 * HOUR_MS },
			brief: "STUCK node-a loopback loops=4 age=0h",
			htil: {
				nodeId: "node-a",
				reason: "loopback",
				attached: { historyCount: 0, timing: { loopBacks: 4, ageMs: 60 * 1000 } },
			},
		});
	});

	test("node exactly at the loop threshold is not stuck", () => {
		expect(detectStuckLoops({ nodes: [node({ id: "node-a", loopBackCount: 3 })] })).toEqual([]);
	});
});

describe("detectStuckLoops SLA threshold", () => {
	test("node over its severity SLA escalates with reason sla", () => {
		const [escalation] = detectStuckLoops({
			nodes: [node({ id: "node-b", loopBackCount: 1, stateAgeMs: 5 * HOUR_MS, severity: "critical" })],
		});
		expect(escalation?.nodeId).toBe("node-b");
		expect(escalation?.reason).toBe("sla");
		expect(escalation?.evidence).toEqual({
			loopBackCount: 1,
			stateAgeMs: 5 * HOUR_MS,
			slaMs: 4 * HOUR_MS,
		});
	});

	test("each severity uses its own SLA bucket", () => {
		const escalations = detectStuckLoops({
			nodes: [
				node({ id: "n-critical", stateAgeMs: 5 * HOUR_MS, severity: "critical" }),
				node({ id: "n-high", stateAgeMs: 5 * HOUR_MS, severity: "high" }),
				node({ id: "n-normal", stateAgeMs: 5 * HOUR_MS, severity: "normal" }),
			],
		});
		// Only the critical node (4 h SLA) breaches at 5 h.
		expect(escalations.map((e) => e.nodeId)).toEqual(["n-critical"]);
	});

	test("node exactly at the SLA is not stuck", () => {
		expect(
			detectStuckLoops({ nodes: [node({ id: "node-c", stateAgeMs: 72 * HOUR_MS, severity: "normal" })] }),
		).toEqual([]);
	});

	test("a node breaching both yields one loopback escalation", () => {
		const escalations = detectStuckLoops({
			nodes: [node({ id: "node-d", loopBackCount: 9, stateAgeMs: 100 * HOUR_MS, severity: "normal" })],
		});
		expect(escalations).toHaveLength(1);
		expect(escalations[0]?.reason).toBe("loopback");
	});
});

describe("detectStuckLoops within thresholds", () => {
	test("node within both thresholds does not escalate", () => {
		expect(
			detectStuckLoops({
				nodes: [node({ id: "node-e", loopBackCount: 2, stateAgeMs: HOUR_MS, severity: "critical" })],
			}),
		).toEqual([]);
	});

	test("empty input yields no escalations", () => {
		expect(detectStuckLoops({ nodes: [] })).toEqual([]);
	});
});

describe("detectStuckLoops brief and thresholds", () => {
	test("brief line format is exact", () => {
		const [escalation] = detectStuckLoops({
			nodes: [node({ id: "phase/7", loopBackCount: 6, stateAgeMs: 5 * HOUR_MS, severity: "normal" })],
		});
		expect(escalation?.brief).toBe("STUCK phase/7 loopback loops=6 age=5h");
	});

	test("explicit thresholds override the defaults", () => {
		const [escalation] = detectStuckLoops({
			nodes: [node({ id: "node-f", loopBackCount: 2, stateAgeMs: 10 * HOUR_MS, severity: "normal" })],
			thresholds: { loopBackMax: 1, sla: { normalMs: 5 * HOUR_MS } },
		});
		expect(escalation?.reason).toBe("loopback");
		expect(escalation?.evidence.slaMs).toBe(5 * HOUR_MS);
	});

	test("defaults are loopBackMax 3 and the HTIL SLAs (4 h / 24 h / 72 h)", () => {
		expect(DEFAULT_LOOP_BACK_MAX).toBe(3);
		expect(DEFAULT_STUCK_SLA).toEqual({
			criticalMs: 14_400_000,
			highMs: 86_400_000,
			normalMs: 259_200_000,
		});
	});

	test("detection does not mutate its input", () => {
		const input = { nodes: [node({ id: "node-g", loopBackCount: 7 })] };
		const before = structuredClone(input);
		detectStuckLoops(input);
		expect(input).toEqual(before);
	});
});

describe("detectStuckLoops HTIL attachment", () => {
	test("HTIL carries the caller-attached historyCount and timing", () => {
		const [escalation] = detectStuckLoops({
			nodes: [node({ id: "node-h", loopBackCount: 4, stateAgeMs: 2 * HOUR_MS, severity: "high" })],
			historyCount: 17,
		});
		expect(escalation?.htil).toEqual({
			nodeId: "node-h",
			reason: "loopback",
			attached: { historyCount: 17, timing: { loopBacks: 4, ageMs: 2 * HOUR_MS } },
		});
	});

	test("per-node historyCounts win over the batch historyCount", () => {
		const escalations = detectStuckLoops({
			nodes: [
				node({ id: "node-i", loopBackCount: 4 }),
				node({ id: "node-j", loopBackCount: 5 }),
			],
			historyCount: 3,
			historyCounts: { "node-j": 42 },
		});
		expect(escalations.map((e) => e.htil.attached.historyCount)).toEqual([3, 42]);
	});
});
