import { describe, expect, test } from "bun:test";
import { FEATURES, FEATURES_BY_SURFACE } from "./index.ts";
import { FEATURE_SURFACES, type FeatureSpec, type FeatureSurface } from "./spec.ts";

const all: readonly FeatureSpec<Record<string, unknown>>[] = FEATURES;
const byId = new Map(all.map((feature) => [feature.id, feature]));

describe("Continuum data plane feature catalogue", () => {
	test("holds 400 features with the promised count per surface", () => {
		for (const [surface, count] of Object.entries(FEATURE_SURFACES)) {
			const features = FEATURES_BY_SURFACE[surface as FeatureSurface];
			expect({ surface, count: features.length }).toEqual({ surface, count });
			expect(features.filter((feature) => feature.surface !== surface || !feature.id.startsWith(`CF-${surface.toUpperCase()}-`))).toEqual([]);
		}
		expect(all).toHaveLength(400);
	});

	test("ids and names are unique", () => {
		expect(byId.size).toBe(all.length);
		expect(new Set(all.map((feature) => feature.name.toLowerCase())).size).toBe(all.length);
	});

	test("transitions move between declared states", () => {
		const broken = all.flatMap((feature) =>
			feature.transitions.filter((transition) => {
				const match = /^(\S+?)\s*->\s*(\S+)\s+when\s+\S/.exec(transition);
				return match === null || !feature.states.includes(match[1] ?? "") || !feature.states.includes(match[2] ?? "");
			}).map((transition) => `${feature.id}: ${transition}`),
		);
		expect(broken).toEqual([]);
	});

	test("dependencies name catalogued features and form no cycle", () => {
		const broken = all.flatMap((feature) => feature.dependsOn.filter((id) => id === feature.id || !byId.has(id as `CF-${Uppercase<FeatureSurface>}-${string}`)).map((id) => `${feature.id} -> ${id}`));
		expect(broken).toEqual([]);
		const state = new Map<string, "open" | "done">();
		const cycles: string[] = [];
		const visit = (id: string, path: string[]): void => {
			if (state.get(id) === "done") return;
			if (state.get(id) === "open") {
				cycles.push([...path, id].join(" -> "));
				return;
			}
			state.set(id, "open");
			for (const next of byId.get(id as `CF-${Uppercase<FeatureSurface>}-${string}`)?.dependsOn ?? []) visit(next, [...path, id]);
			state.set(id, "done");
		};
		for (const feature of all) visit(feature.id, []);
		expect(cycles).toEqual([]);
	});
});
