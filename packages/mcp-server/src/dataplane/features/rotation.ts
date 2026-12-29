/** Bounded sweeps over a backlog: each run takes one capped page of records and the next continues after it. */
import type { FeatureDeps, FeatureFilter, FeatureId, FeatureRecord, ServerContext } from "../engine/types.ts";

/**
 * At most `limit` records matching `filter` per call, longest-unchanged first, continuing after the previous call's page
 * and starting over once the end is reached. The position is kept per engine and in memory: a restart starts over.
 */
export function rotation<D = unknown>(
	feature: FeatureId,
	filter: Pick<FeatureFilter, "state" | "keyPrefix">,
	limit: number,
): (context: Pick<ServerContext, "features" | "deps">) => Promise<FeatureRecord<D>[]> {
	const positions = new WeakMap<FeatureDeps, FeatureRecord<D>>();
	return async ({ features, deps }) => {
		const after = positions.get(deps);
		const read = { ...filter, order: "oldest" as const, limit };
		let page = await features.list<D>(feature, after === undefined ? read : { ...read, after });
		if (page.length === 0 && after !== undefined) page = await features.list<D>(feature, read);
		const last = page.at(-1);
		if (page.length < limit || last === undefined) positions.delete(deps);
		else positions.set(deps, last);
		return page;
	};
}
