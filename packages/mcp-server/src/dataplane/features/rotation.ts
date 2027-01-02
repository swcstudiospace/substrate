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
 * `dataplane_sweep_cursors`, one row per deployment scope (config host and port) and rotation (feature, filter and
 * limit), so a restart resumes after the last handled record and deployments sharing a database do not collide. An
 * in-process cursor takes precedence over the durable row, so a failed cursor write cannot let a stale or absent row
 * rewind the rotation. Reaching the end clears the in-process cursor and deletes the durable row; if that delete fails,
 * the rotation stays at the last handled record in memory and best-effort rewrites the durable row to it, so this
 * process wraps to the start and a fresh context resumes after that record instead of repeating from a stale row.
 * Without an index database, without a deployment scope (a non-empty string config host and a finite numeric config
 * port), or when a cursor read or write fails, it falls back to memory per engine. When a durable read fails, that
 * engine is marked unreadable for this rotation and does no durable writes or deletes at all, even on later runs with an
 * in-memory cursor, so an unreadable row is never overwritten, rewound or deleted by this process's in-memory position;
 * a fresh engine after a restart retries the read and recovers once the table is readable again.
 */
export function budgetedRotation<D = unknown>(
	feature: FeatureId,
	filter: Pick<FeatureFilter, "state" | "keyPrefix">,
	limit: number,
): (context: Pick<ServerContext, "features" | "deps">, expired: () => boolean, handle: (record: FeatureRecord<D>) => Promise<unknown>) => Promise<void> {
	const positions = new WeakMap<FeatureDeps, Cursor>();
	const unreadable = new WeakSet<FeatureDeps>();
	return async ({ features, deps }, expired, handle) => {
		const host = deps.config?.host;
		const port = deps.config?.port;
		const scoped = typeof host === "string" && host.length > 0 && typeof port === "number" && Number.isFinite(port);
		const sql = scoped ? (deps.sql ?? null) : null;
		let durable = sql !== null && !unreadable.has(deps);
		const cursorName = JSON.stringify([feature, limit, filter.state ?? null, filter.keyPrefix ?? null, host ?? "", port ?? 0]);
		let after: Cursor | undefined = positions.get(deps);
		if (durable && sql !== null && after === undefined) {
			try {
				const rows = (await sql`select record_key, record_updated_at from dataplane_sweep_cursors where cursor_name = ${cursorName}`) as Array<{ record_key: string; record_updated_at: string | Date }>;
				const row = rows[0];
				if (row !== undefined) after = { key: row.record_key, updatedAt: (row.record_updated_at instanceof Date ? row.record_updated_at : new Date(row.record_updated_at)).toISOString() };
				unreadable.delete(deps);
			} catch {
				// Fail open: keep any in-memory cursor and remember this engine's read failed, so later runs with the same
				// engine do not touch the durable row (no writes or deletes) either; a fresh engine retries the read.
				unreadable.add(deps);
				durable = false;
			}
		}
		const writeDurable = async (next: Cursor): Promise<void> => {
			if (!durable || sql === null) return;
			try {
				await sql`insert into dataplane_sweep_cursors (cursor_name, record_key, record_updated_at) values (${cursorName}, ${next.key}, ${next.updatedAt}::timestamptz) on conflict (cursor_name) do update set record_key = excluded.record_key, record_updated_at = excluded.record_updated_at, updated_at = now()`;
			} catch {
				// Fail open: the in-memory cursor still continues this process's rotation.
			}
		};
		const page = await pageAfter<D>(features, feature, filter, limit, after);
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
			if (!durable || sql === null) {
				positions.delete(deps);
			} else {
				try {
					await sql`delete from dataplane_sweep_cursors where cursor_name = ${cursorName}`;
					positions.delete(deps);
				} catch {
					// Fail open: hold the rotation at the last handled record so this process wraps to the start instead of
					// rewinding, and best-effort move the durable row there so a fresh context does not repeat from a stale one.
					if (handled !== undefined) {
						const next: Cursor = { updatedAt: handled.updatedAt, key: handled.key };
						positions.set(deps, next);
						await writeDurable(next);
					}
				}
			}
		} else {
			const next: Cursor = { updatedAt: handled.updatedAt, key: handled.key };
			positions.set(deps, next);
			await writeDurable(next);
		}
		if (failure !== undefined) throw failure;
	};
}
