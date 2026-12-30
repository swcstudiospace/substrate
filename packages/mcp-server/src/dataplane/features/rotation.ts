/** Bounded sweeps over a backlog: each run takes one capped page of records and the next continues after it. */
import type { FeatureDeps, FeatureFilter, FeatureId, FeatureRecord, ServerContext } from "../engine/types.ts";

/** The page after `after`, longest-unchanged first; past the end it starts over. */
async function pageAfter<D>(
	features: ServerContext["features"],
	feature: FeatureId,
	filter: Pick<FeatureFilter, "state" | "keyPrefix">,
	limit: number,
	after: FeatureRecord<D> | undefined,
): Promise<FeatureRecord<D>[]> {
	const read = { ...filter, order: "oldest" as const, limit };
	const page = await features.list<D>(feature, after === undefined ? read : { ...read, after });
	return page.length === 0 && after !== undefined ? features.list<D>(feature, read) : page;
}

/** True once `ms` of the engine's clock have passed since the call. */
export function deadline(deps: Pick<FeatureDeps, "now">, ms: number): () => boolean {
	const end = deps.now().getTime() + ms;
	return () => deps.now().getTime() >= end;
}

/**
 * At most `limit` records matching `filter` per call, longest-unchanged first. `handle` runs on them until `expired`, on
 * the first one regardless, and the next call continues after the last one handled, starting over once the end is
 * reached. One record's failure does not stop the others; the first is thrown at the end. The position is kept per
 * engine and in memory: a restart starts over.
 */
export function budgetedRotation<D = unknown>(
	feature: FeatureId,
	filter: Pick<FeatureFilter, "state" | "keyPrefix">,
	limit: number,
): (context: Pick<ServerContext, "features" | "deps">, expired: () => boolean, handle: (record: FeatureRecord<D>) => Promise<unknown>) => Promise<void> {
	const positions = new WeakMap<FeatureDeps, FeatureRecord<D>>();
	return async ({ features, deps }, expired, handle) => {
		const page = await pageAfter(features, feature, filter, limit, positions.get(deps));
		let handled: FeatureRecord<D> | undefined;
		let failure: unknown;
		for (const record of page) {
			if (handled !== undefined && expired()) break;
			handled = record;
			try {
				await handle(record);
			} catch (cause) {
				failure ??= cause;
			}
		}
		if (handled === undefined || (handled === page.at(-1) && page.length < limit)) positions.delete(deps);
		else positions.set(deps, handled);
		if (failure !== undefined) throw failure;
	};
}
