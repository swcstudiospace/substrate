import { describe, expect, test } from "bun:test";
import { FEATURES } from "./index.ts";
import { CatalogueCycleError, planWaves, type WaveFeature } from "./waves.ts";

const feature = (n: number, priority: WaveFeature["priority"], ...dependsOn: number[]): WaveFeature => ({
	id: `CF-CORE-${n}`,
	priority,
	dependsOn: dependsOn.map((other) => `CF-CORE-${other}`),
});

describe("catalogue delivery waves", () => {
	test("a dependency cycle is reported", () => {
		const cyclic = [feature(1, "P0", 3), feature(2, "P0", 1), feature(3, "P0", 2), feature(4, "P0")];
		let caught: unknown;
		try {
			planWaves(cyclic);
		} catch (error) {
			caught = error;
		}
		expect(caught).toBeInstanceOf(CatalogueCycleError);
		expect((caught as CatalogueCycleError).cycle).toEqual(["CF-CORE-1", "CF-CORE-2", "CF-CORE-3", "CF-CORE-1"]);
	});

	test("priorities go in order, and a dependency still comes first", () => {
		const waves = planWaves([feature(5, "P2"), feature(4, "P1"), feature(3, "P0", 2), feature(2, "P1"), feature(1, "P0")]);
		expect(waves).toEqual([["CF-CORE-1"], ["CF-CORE-2", "CF-CORE-4"], ["CF-CORE-3"], ["CF-CORE-5"]]);
	});

	test("a dependency outside the features is refused", () => {
		expect(() => planWaves([feature(1, "P0", 9)])).toThrow("CF-CORE-9");
	});

	test("the catalogue plans every feature once, after its dependencies, P0 then P1 then P2", () => {
		const byId = new Map(FEATURES.map((spec) => [spec.id as string, spec]));
		const waves = planWaves(FEATURES);
		const waveOf = new Map(waves.flatMap((wave, at) => wave.map((id) => [id, at] as const)));
		expect(waves.flat()).toHaveLength(byId.size);
		expect(waveOf.size).toBe(byId.size);
		const early = FEATURES.flatMap((spec) => spec.dependsOn.filter((id) => (waveOf.get(id) ?? Number.POSITIVE_INFINITY) >= (waveOf.get(spec.id) ?? 0)).map((id) => `${spec.id} -> ${id}`));
		expect(early).toEqual([]);
		const priorities = waves.map((wave) => wave.map((id) => byId.get(id)?.priority ?? "").join());
		const order = priorities.map((joined) => joined.slice(0, 2));
		expect(order).toEqual([...order].sort());
	});

	test("no catalogue feature depends on a less urgent one", () => {
		const byId = new Map(FEATURES.map((spec) => [spec.id as string, spec]));
		const inverted = FEATURES.flatMap((spec) => spec.dependsOn.filter((id) => (byId.get(id)?.priority ?? "") > spec.priority).map((id) => `${spec.id} -> ${id}`));
		expect(inverted).toEqual([]);
	});
});
