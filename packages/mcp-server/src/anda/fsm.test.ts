import { describe, expect, test } from "bun:test";
import {
	NEXUS_EVENTS,
	NEXUS_STATES,
	NEXUS_TRANSITIONS,
	OPERATION_EVENTS,
	OPERATION_STATES,
	isServing,
	retryDelayMs,
	transitionNexus,
	transitionOperation,
	type NexusEvent,
	type NexusState,
	type OperationEvent,
	type OperationState,
} from "./fsm.ts";
import { SHARED_SPACE, spaceForSurface } from "./port.ts";

describe("transitionNexus", () => {
	const accepted: ReadonlyArray<readonly [NexusState, NexusEvent, NexusState]> = [
		["unconfigured", "configure", "connecting"],
		["connecting", "connect_ok", "ready"],
		["connecting", "connect_failed", "failed"],
		["connecting", "timeout", "failed"],
		["connecting", "cancel", "failed"],
		["ready", "probe_ok", "ready"],
		["ready", "probe_partial", "degraded"],
		["ready", "probe_failed", "failed"],
		["ready", "timeout", "failed"],
		["degraded", "probe_ok", "ready"],
		["degraded", "probe_partial", "degraded"],
		["degraded", "probe_failed", "failed"],
		["degraded", "timeout", "failed"],
		["failed", "configure", "connecting"],
	];

	for (const [from, event, to] of accepted) {
		test(`${from} + ${event} -> ${to}`, () => {
			expect(transitionNexus(from, event)).toEqual({ state: to, accepted: true });
			expect(NEXUS_TRANSITIONS[from][event]).toBe(to);
		});
	}

	for (const from of NEXUS_STATES) {
		test(`${from} + reset -> unconfigured`, () => {
			expect(transitionNexus(from, "reset")).toEqual({ state: "unconfigured", accepted: true });
		});
	}

	test("exactly the specified pairs are accepted", () => {
		const specified = new Set(accepted.map(([from, event]) => `${from}:${event}`));
		for (const from of NEXUS_STATES) specified.add(`${from}:reset`);
		for (const from of NEXUS_STATES) {
			for (const event of NEXUS_EVENTS) {
				expect(transitionNexus(from, event).accepted).toBe(specified.has(`${from}:${event}`));
			}
		}
	});

	test("rejected events keep the state", () => {
		expect(transitionNexus("ready", "configure")).toEqual({ state: "ready", accepted: false });
		expect(transitionNexus("unconfigured", "connect_ok")).toEqual({ state: "unconfigured", accepted: false });
		expect(transitionNexus("connecting", "probe_ok")).toEqual({ state: "connecting", accepted: false });
		expect(transitionNexus("failed", "probe_partial")).toEqual({ state: "failed", accepted: false });
	});

	test("never throws on a garbage event or state", () => {
		expect(transitionNexus("ready", "explode" as NexusEvent)).toEqual({ state: "ready", accepted: false });
		const result = transitionNexus("nowhere" as NexusState, "reset");
		expect(result.accepted).toBe(false);
		expect(result.state as string).toBe("nowhere");
	});
});

describe("isServing", () => {
	test("true only for ready and degraded", () => {
		const expected: Record<NexusState, boolean> = {
			unconfigured: false,
			connecting: false,
			ready: true,
			degraded: true,
			failed: false,
		};
		for (const state of NEXUS_STATES) expect(isServing(state)).toBe(expected[state]);
	});
});

describe("transitionOperation", () => {
	const accepted: ReadonlyArray<readonly [OperationState, OperationEvent, OperationState]> = [
		["idle", "start", "loading"],
		["loading", "succeed", "success"],
		["loading", "no_results", "empty"],
		["loading", "fail", "error"],
		["loading", "degrade", "degraded"],
		["loading", "cancel", "cancelled"],
		["loading", "timeout", "error"],
	];

	for (const [from, event, to] of accepted) {
		test(`${from} + ${event} -> ${to}`, () => {
			expect(transitionOperation(from, event)).toEqual({ state: to, accepted: true });
		});
	}

	test("exactly the specified pairs are accepted", () => {
		const specified = new Set(accepted.map(([from, event]) => `${from}:${event}`));
		for (const from of OPERATION_STATES) {
			for (const event of OPERATION_EVENTS) {
				expect(transitionOperation(from, event).accepted).toBe(specified.has(`${from}:${event}`));
			}
		}
	});

	test("terminal states reject every event and keep the state", () => {
		for (const from of ["success", "empty", "error", "degraded", "cancelled"] as const) {
			for (const event of OPERATION_EVENTS) {
				expect(transitionOperation(from, event)).toEqual({ state: from, accepted: false });
			}
		}
	});

	test("never throws on a garbage event or state", () => {
		expect(transitionOperation("loading", "explode" as OperationEvent)).toEqual({
			state: "loading",
			accepted: false,
		});
		const result = transitionOperation("nowhere" as OperationState, "start");
		expect(result.accepted).toBe(false);
		expect(result.state as string).toBe("nowhere");
	});
});

describe("retryDelayMs", () => {
	test("doubles from the default base", () => {
		expect(retryDelayMs(0)).toBe(250);
		expect(retryDelayMs(1)).toBe(500);
		expect(retryDelayMs(2)).toBe(1000);
		expect(retryDelayMs(3)).toBe(2000);
		expect(retryDelayMs(6)).toBe(16_000);
	});

	test("caps at the default 30s", () => {
		expect(retryDelayMs(7)).toBe(30_000);
		expect(retryDelayMs(20)).toBe(30_000);
	});

	test("honours baseMs and maxMs overrides", () => {
		expect(retryDelayMs(0, 100, 1000)).toBe(100);
		expect(retryDelayMs(3, 100, 1000)).toBe(800);
		expect(retryDelayMs(4, 100, 1000)).toBe(1000);
	});

	test("clamps a negative attempt to 0", () => {
		expect(retryDelayMs(-1)).toBe(250);
		expect(retryDelayMs(-10, 100, 1000)).toBe(100);
	});
});

describe("spaceForSurface", () => {
	test("prefixes a valid surface", () => {
		expect(spaceForSurface("mcp")).toBe("sub-mcp");
		expect(spaceForSurface("memory-fabric")).toBe("sub-memory-fabric");
		expect(spaceForSurface("a".repeat(64))).toBe(`sub-${"a".repeat(64)}`);
	});

	test("returns null for a surface a space may not carry", () => {
		expect(spaceForSurface("")).toBeNull();
		expect(spaceForSurface("-leading-dash")).toBeNull();
		expect(spaceForSurface("Upper")).toBeNull();
		expect(spaceForSurface("under_score")).toBeNull();
		expect(spaceForSurface("with space")).toBeNull();
		expect(spaceForSurface("a".repeat(65))).toBeNull();
	});

	test("the shared space is the surface named shared", () => {
		expect(SHARED_SPACE).toBe("sub-shared");
		expect(spaceForSurface("shared")).toBe(SHARED_SPACE);
	});
});
