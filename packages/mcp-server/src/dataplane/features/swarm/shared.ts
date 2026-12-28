import { walkRecords } from "../../engine/types.ts";
import type { FeatureFilter, FeatureId, FeatureRecord, ServerContext } from "../../engine/types.ts";

export function sha256Hex(text: string): string {
	return new Bun.CryptoHasher("sha256").update(text).digest("hex");
}

export function reason(cause: unknown): string {
	return (cause instanceof Error ? cause.message : String(cause)).slice(0, 300);
}

/** Oldest first: creation time, then key. */
export function byAge(a: FeatureRecord, b: FeatureRecord): number {
	if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
	return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}

/**
 * Every record matching the filter, however many pages that is. The newest page is read again after the walk, which
 * stops at records stamped later than it began: another replica's clock may run ahead of this one's.
 */
export async function everyRecord<D>(
	context: Pick<ServerContext, "features" | "deps">,
	feature: FeatureId,
	filter: Pick<FeatureFilter, "state" | "repo" | "keyPrefix"> = {},
): Promise<FeatureRecord<D>[]> {
	const found = new Map<string, FeatureRecord<D>>();
	for await (const record of walkRecords<D>(context, feature, filter)) found.set(record.key, record);
	for (const record of await context.features.list<D>(feature, { ...filter, limit: 500 })) found.set(record.key, record);
	return [...found.values()];
}
