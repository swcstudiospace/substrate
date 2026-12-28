/** Bounded walks past one page, for sweeps and reads that must see every match (ADR 0033). */
import type { SubstrateEvent } from "../../types.ts";
import type { FeatureDeps, FeatureFilter, FeatureId, FeatureRecord, LedgerFilter, ServerContext } from "./types.ts";

const PAGE = 500;
/** How many records or events a walk yields at most, unless the caller says otherwise. */
export const WALK_MAX = 10_000;

/**
 * Every record matching `filter`, longest-unchanged first, as it stood when the walk began: each is yielded once, and
 * one that moves during the walk is not yielded again. At most `max`.
 */
export async function* walkRecords<D = unknown>(
	context: Pick<ServerContext, "features" | "deps">,
	feature: FeatureId,
	filter: Pick<FeatureFilter, "state" | "owner" | "repo" | "keyPrefix"> = {},
	max: number = WALK_MAX,
): AsyncGenerator<FeatureRecord<D>> {
	const started = context.deps.now().toISOString();
	const seen = new Set<string>();
	let after: FeatureRecord<D> | undefined;
	while (seen.size < max) {
		const page: FeatureRecord<D>[] = await context.features.list<D>(feature, { ...filter, order: "oldest", limit: PAGE, ...(after === undefined ? {} : { after }) });
		for (const record of page) {
			if (record.updatedAt > started) return;
			if (seen.has(record.key)) continue;
			seen.add(record.key);
			yield record;
			if (seen.size >= max) return;
		}
		if (page.length < PAGE) return;
		after = page.at(-1);
	}
}

/** Every ledger event matching `filter`, newest first, at most `max`. Throws as `deps.ledger` does. */
export async function* walkLedger(deps: Pick<FeatureDeps, "ledger">, filter: Omit<LedgerFilter, "limit"> = {}, max: number = WALK_MAX): AsyncGenerator<SubstrateEvent> {
	const seen = new Set<string>();
	let before = filter.before;
	while (seen.size < max) {
		const page = await deps.ledger({ ...filter, limit: PAGE, ...(before === undefined ? {} : { before }) });
		let fresh = false;
		for (const event of page) {
			if (seen.has(event.id)) continue;
			fresh = true;
			seen.add(event.id);
			yield event;
			if (seen.size >= max) return;
		}
		// A page may be short of its limit while older events exist, so only one with nothing new ends the walk.
		if (!fresh) return;
		before = page.at(-1);
	}
}
