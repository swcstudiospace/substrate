/**
 * `planWavesGated`: the DAG wave planner behind `SUBSTRATE_LOOP_WAVES`
 * (default off).
 *
 * Proved here: with the flag off nothing is planned and `execute` is never
 * called — a cyclic graph that would name a cycle when planned still answers
 * `{ planned: false, waves: [] }`; with the flag on the answer carries the
 * planner's own waves; with an `execute` injected it runs once per wave in
 * wave order and the per-wave results return as `executed`; and a cycle with
 * the flag on fails open as `{ planned: false, cycle }` without calling
 * `execute`. Flag parsing matches `config.ts`'s `toggleOn`.
 */
import { describe, expect, test } from "bun:test";
import { isLoopWavesEnabled, planWavesGated } from "./loop-wave-wire.ts";
import { planWaves, type WaveEdge, type WaveNode } from "./loop-wave-plan.ts";

function nodes(...ids: string[]): WaveNode[] {
	return ids.map((id) => ({ id }));
}

function edges(...pairs: Array<[string, string]>): WaveEdge[] {
	return pairs.map(([from, to]) => ({ from, to }));
}

const ON = { SUBSTRATE_LOOP_WAVES: "on" };
const OFF = { SUBSTRATE_LOOP_WAVES: "off" };

describe("planWavesGated flag off", () => {
	test("flag off plans nothing and never calls execute", async () => {
		const calls: string[][] = [];
		const execute = async (wave: string[]) => {
			calls.push(wave);
			return wave.length;
		};
		const result = await planWavesGated(nodes("a", "b", "c", "d"), edges(["a", "b"], ["a", "c"], ["b", "d"], ["c", "d"]), {
			env: OFF,
			execute,
		});
		expect(result).toEqual({ planned: false, waves: [] });
		expect(calls).toHaveLength(0);
	});

	test("flag off does not plan: a cyclic graph names no cycle", async () => {
		const result = await planWavesGated(nodes("a", "b", "c"), edges(["a", "b"], ["b", "c"], ["c", "a"]), { env: {} });
		expect(result).toEqual({ planned: false, waves: [] });
	});
});

describe("planWavesGated flag on", () => {
	test("flag on answers the planner's own waves", async () => {
		const graphNodes = nodes("a", "b", "c", "d");
		const graphEdges = edges(["a", "b"], ["a", "c"], ["b", "d"], ["c", "d"]);
		const result = await planWavesGated(graphNodes, graphEdges, { env: ON });
		const planned = planWaves(graphNodes, graphEdges);
		expect(planned).toEqual({ ok: true, waves: [["a"], ["b", "c"], ["d"]] });
		expect(result).toEqual({ planned: true, waves: [["a"], ["b", "c"], ["d"]] });
	});

	test("execute runs once per wave in order and its results return as executed", async () => {
		const calls: string[][] = [];
		const execute = async (wave: string[]) => {
			calls.push(wave);
			return wave.join("+");
		};
		const result = await planWavesGated(nodes("a", "b", "c", "d"), edges(["a", "b"], ["a", "c"], ["b", "d"], ["c", "d"]), {
			env: ON,
			execute,
		});
		expect(calls).toEqual([["a"], ["b", "c"], ["d"]]);
		expect(result.planned).toBe(true);
		if ("executed" in result) {
			expect(result.waves).toEqual([["a"], ["b", "c"], ["d"]]);
			expect(result.executed as unknown).toEqual(["a", "b+c", "d"]);
		} else {
			throw new Error("expected executed waves");
		}
	});

	test("execute runs strictly in wave order, not concurrently", async () => {
		const order: string[] = [];
		const execute = async (wave: string[]) => {
			order.push(`start:${wave.join(",")}`);
			await Promise.resolve();
			order.push(`end:${wave.join(",")}`);
			return order.length;
		};
		await planWavesGated(nodes("a", "b", "c"), edges(["a", "b"], ["b", "c"]), { env: ON, execute });
		expect(order).toEqual(["start:a", "end:a", "start:b", "end:b", "start:c", "end:c"]);
	});
});

describe("planWavesGated cycle", () => {
	test("a cycle fails open with the cycle listed and execute uncalled", async () => {
		const calls: string[][] = [];
		const execute = async (wave: string[]) => {
			calls.push(wave);
			return wave.length;
		};
		const result = await planWavesGated(nodes("a", "b", "c"), edges(["a", "b"], ["b", "c"], ["c", "a"]), { env: ON, execute });
		expect(result).toEqual({ planned: false, cycle: ["a", "b", "c", "a"] });
		expect(calls).toHaveLength(0);
	});
});


describe("isLoopWavesEnabled", () => {
	test("only an explicit on value enables wave planning", () => {
		expect(isLoopWavesEnabled({})).toBe(false);
		expect(isLoopWavesEnabled(OFF)).toBe(false);
		expect(isLoopWavesEnabled({ SUBSTRATE_LOOP_WAVES: "0" })).toBe(false);
		expect(isLoopWavesEnabled({ SUBSTRATE_LOOP_WAVES: "false" })).toBe(false);
		expect(isLoopWavesEnabled({ SUBSTRATE_LOOP_WAVES: "bogus" })).toBe(false);
		expect(isLoopWavesEnabled({ SUBSTRATE_LOOP_WAVES: "" })).toBe(false);
		for (const value of ["on", "ON", " on ", "1", "true", "TRUE", "yes", "Yes"]) {
			expect(isLoopWavesEnabled({ SUBSTRATE_LOOP_WAVES: value }), value).toBe(true);
		}
	});
});
