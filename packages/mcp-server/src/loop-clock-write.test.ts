/**
 * `loop-clock-write`: the parameterized clock INSERT and the flag-gated
 * executor.
 *
 * Proved here: the SQL text is constant and carries no event value (a
 * hostile graph_id never appears in it) while `params` carry the event
 * exactly; with the flag off the store is never touched (a fake store that
 * throws if called is never called); with the flag on exactly one query
 * runs with the right params; and a store failure surfaces as
 * `{ applied: false, error: <name> }` without throwing (fail-open).
 */
import { describe, expect, test } from "bun:test";
import {
	LOOP_CLOCK_ENV,
	clockInsertSql,
	insertClockEvent,
	loopClockEnabled,
	type LoopClockStore,
} from "./loop-clock-write.ts";
import type { LoopTransition } from "./loop-clock.ts";

function event(overrides: Partial<LoopTransition> = {}): LoopTransition {
	return {
		graph_id: "graph-1",
		node_id: "node-a",
		ts: "2026-12-01T00:00:00Z",
		phase: "plan",
		from_state: "ready",
		to_state: "running",
		correlation_id: "run-1",
		seq: 1,
		recorded_ts: "2026-12-01T00:01:00Z",
		...overrides,
	};
}

/** A store that records calls; used to prove flag-off never touches it. */
function recordingStore(calls: Array<{ sql: string; params: readonly unknown[] }>): LoopClockStore {
	return {
		async query(sql: string, params: readonly unknown[]): Promise<void> {
			calls.push({ sql, params });
		},
	};
}

/** A store that throws when called: reaching it proves the flag was not honored. */
function explodingStore(): LoopClockStore {
	return {
		async query(): Promise<never> {
			throw new Error("store must not be called");
		},
	};
}

describe("clockInsertSql", () => {
	test("sql shape is constant and params carry every value exactly", () => {
		const first = clockInsertSql(event());
		const second = clockInsertSql(
			event({ graph_id: "g2'; drop table loop_transitions; --", node_id: "n2", phase: "execute", seq: 9 }),
		);
		expect(first.sql).toBe(second.sql);
		expect(first.sql).toContain(
			"insert into loop_transitions (graph_id, node_id, ts, phase, from_state, to_state, correlation_id, seq, recorded_ts) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
		);
		expect(first.params).toEqual([
			"graph-1",
			"node-a",
			"2026-12-01T00:00:00Z",
			"plan",
			"ready",
			"running",
			"run-1",
			1,
			"2026-12-01T00:01:00Z",
		]);
		expect(second.params[0]).toBe("g2'; drop table loop_transitions; --");
		// Values never interpolated: the hostile value lives only in params.
		expect(second.sql).not.toContain("drop table");
		expect(second.sql).not.toContain("g2");
		expect(second.sql).not.toContain("execute");
	});

	test("seq stays a number in params, never text", () => {
		const { params } = clockInsertSql(event({ seq: 42 }));
		expect(params[7]).toBe(42);
		expect(typeof params[7]).toBe("number");
	});
});

describe("loopClockEnabled", () => {
	test("default off; only on/1/true/yes (any case) enable", () => {
		expect(LOOP_CLOCK_ENV).toBe("SUBSTRATE_LOOP_CLOCK");
		expect(loopClockEnabled({})).toBe(false);
		expect(loopClockEnabled({ [LOOP_CLOCK_ENV]: "off" })).toBe(false);
		expect(loopClockEnabled({ [LOOP_CLOCK_ENV]: "on" })).toBe(true);
		expect(loopClockEnabled({ [LOOP_CLOCK_ENV]: "1" })).toBe(true);
		expect(loopClockEnabled({ [LOOP_CLOCK_ENV]: "TRUE" })).toBe(true);
		expect(loopClockEnabled({ [LOOP_CLOCK_ENV]: " yes " })).toBe(true);
		expect(loopClockEnabled({ [LOOP_CLOCK_ENV]: "banana" })).toBe(false);
	});
});

describe("insertClockEvent", () => {
	test("flag off returns applied false without touching the store", async () => {
		await expect(insertClockEvent(explodingStore(), event(), {})).resolves.toEqual({ applied: false });
		await expect(insertClockEvent(explodingStore(), event(), { [LOOP_CLOCK_ENV]: "off" })).resolves.toEqual({
			applied: false,
		});
	});

	test("flag on runs exactly one query with the right params", async () => {
		const calls: Array<{ sql: string; params: readonly unknown[] }> = [];
		const ev = event({ correlation_id: "run-9", seq: 7 });
		const result = await insertClockEvent(recordingStore(calls), ev, { [LOOP_CLOCK_ENV]: "on" });
		expect(result).toEqual({ applied: true });
		expect(calls).toHaveLength(1);
		const { sql, params } = clockInsertSql(ev);
		expect(calls[0]).toEqual({ sql, params });
	});

	test("store failure surfaces as applied false with the error name, without throwing", async () => {
		const failing: LoopClockStore = {
			async query(): Promise<never> {
				throw Object.assign(new Error("sensitive detail"), { name: "ConnectionClosed" });
			},
		};
		await expect(insertClockEvent(failing, event(), { [LOOP_CLOCK_ENV]: "on" })).resolves.toEqual({
			applied: false,
			error: "ConnectionClosed",
		});
	});

	test("non-Error throw still fails open with a name", async () => {
		const failing: LoopClockStore = {
			async query(): Promise<never> {
				// Throwing a non-Error is deliberate: the fail-open path must name it.
				throw "string failure";
			},
		};
		await expect(insertClockEvent(failing, event(), { [LOOP_CLOCK_ENV]: "on" })).resolves.toEqual({
			applied: false,
			error: "UnknownError",
		});
	});
});
