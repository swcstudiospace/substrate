/**
 * Delivery waves over the catalogue (CDP-165-02). A feature lands in a later wave than everything it
 * depends on, and every P0 wave comes before every P1 wave, and every P1 before every P2, as far as the
 * dependencies allow.
 */
import { planWaves as layerGraph } from "../../loop-wave-plan.ts";
import type { FeatureSpec } from "./spec.ts";

export type WaveFeature = Pick<FeatureSpec<Record<string, unknown>>, "id" | "priority" | "dependsOn">;

/** The dependencies form a cycle; `cycle` names its ids, the first repeated at the end. */
export class CatalogueCycleError extends Error {
	constructor(readonly cycle: readonly string[]) {
		super(`dependency cycle: ${cycle.join(" -> ")}`);
		this.name = "CatalogueCycleError";
	}
}

/**
 * The ids of `features` in delivery waves, sorted within a wave. Throws `CatalogueCycleError` on a
 * dependency cycle, and an `Error` on a dependency that is not among `features`.
 */
export function planWaves(features: readonly WaveFeature[]): string[][] {
	const ids = new Set<string>(features.map((feature) => feature.id));
	const edges = features.flatMap((feature) =>
		feature.dependsOn.map((from) => {
			if (!ids.has(from)) throw new Error(`${feature.id} depends on ${from}, which is not among the features`);
			return { from, to: feature.id };
		}),
	);
	const layered = layerGraph(features, edges);
	if (!layered.ok) throw new CatalogueCycleError(layered.cycle);

	const waves: string[][] = [];
	const placed = new Set<string>();
	let pending = [...features].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
	while (pending.length > 0) {
		// Acyclic, so something is always ready; only the most urgent ready priority goes into this wave.
		const ready = pending.filter((feature) => feature.dependsOn.every((id) => placed.has(id)));
		// "P0" < "P1" < "P2" as strings.
		const urgent = ready.map((feature) => feature.priority).sort()[0];
		const wave: string[] = ready.filter((feature) => feature.priority === urgent).map((feature) => feature.id);
		waves.push(wave);
		for (const id of wave) placed.add(id);
		pending = pending.filter((feature) => !placed.has(feature.id));
	}
	return waves;
}
