/** Bounded sweeps over a backlog: each run takes one capped page of records and the next continues after it. */
import type { FeatureDeps, FeatureFilter, FeatureId, FeatureRecord, ServerContext } from "../engine/types.ts";

/** The position a rotation continues from: the last record it handled. */
type Cursor = Pick<FeatureRecord, "updatedAt" | "key">;

/** The page after `after`, longest-unchanged first; past the end it starts over. */
async function pageAfter<D>(
	features: ServerContext["features"],
	feature: FeatureId,
	filter: Pick<FeatureFilter, "state" | "keyPrefix">,
	limit: number,
	after: Cursor | undefined,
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
 * reached. One record's failure does not stop the others; the first is thrown at the end. The cursor is kept durably in
 * `dataplane_sweep_cursors`, one row per rotation (feature, filter and limit), so a restart resumes after the last
 * handled record. Without an index database, or when a cursor read or write fails, it falls back to memory per engine.
 */
export function budgetedRotation<D = unknown>(
	feature: FeatureId,
	filter: Pick<FeatureFilter, "state" | "keyPrefix">,
	limit: number,
): (context: Pick<ServerContext, "features" | "deps">, expired: () => boolean, handle: (record: FeatureRecord<D>) => Promise<unknown>) => Promise<void> {
	const positions = new WeakMap<FeatureDeps, Cursor>();
	const cursorName = JSON.stringify([feature, limit, filter.state ?? null, filter.keyPrefix ?? null]);
	return async ({ features, deps }, expired, handle) => {
		const sql = deps.sql ?? null;
		let after: Cursor | undefined = positions.get(deps);
		if (sql !== null) {
			try {
				const rows = (await sql`select record_key, record_updated_at from dataplane_sweep_cursors where cursor_name = ${cursorName}`) as Array<{ record_key: string; record_updated_at: string | Date }>;
				const row = rows[0];
				after = row === undefined ? undefined : { key: row.record_key, updatedAt: (row.record_updated_at instanceof Date ? row.record_updated_at : new Date(row.record_updated_at)).toISOString() };
			} catch {
				// Fail open: keep the in-memory cursor when the cursor table cannot be read.
			}
		}
		const page = await pageAfter(features, feature, filter, limit, after);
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
		if (handled === undefined || (handled === page.at(-1) && page.length < limit)) {
			positions.delete(deps);
			if (sql !== null) {
				try {
					await sql`delete from dataplane_sweep_cursors where cursor_name = ${cursorName}`;
				} catch {
					// Fail open: a stale row only means the next run repeats records.
				}
			}
		} else {
			const next: Cursor = { updatedAt: handled.updatedAt, key: handled.key };
			positions.set(deps, next);
			if (sql !== null) {
				try {
					await sql`insert into dataplane_sweep_cursors (cursor_name, record_key, record_updated_at) values (${cursorName}, ${next.key}, ${next.updatedAt}::timestamptz) on conflict (cursor_name) do update set record_key = excluded.record_key, record_updated_at = excluded.record_updated_at, updated_at = now()`;
				} catch {
					// Fail open: the in-memory cursor still continues this process's rotation.
				}
			}
		}
		if (failure !== undefined) throw failure;
	};
}
