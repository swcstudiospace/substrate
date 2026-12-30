import { scopeRepoId } from "../../event.ts";
import type { FeatureStore, StoreFilter, Transition } from "./store.ts";
import type { FeatureId, FeatureRecord } from "./types.ts";

const slot = (feature: FeatureId, key: string): string => `${feature}\u0000${key}`;

/** The store in process memory, for tests. Records are copied in and out, as a database would. */
export class MemoryFeatureStore implements FeatureStore {
	private readonly records = new Map<string, FeatureRecord>();
	private readonly moves = new Map<string, Transition>();

	async get(feature: FeatureId, key: string): Promise<FeatureRecord | null> {
		const found = this.records.get(slot(feature, key));
		return found === undefined ? null : structuredClone(found);
	}

	async list(feature: FeatureId, filter: StoreFilter): Promise<FeatureRecord[]> {
		const states = filter.state === undefined ? null : new Set(typeof filter.state === "string" ? [filter.state] : filter.state);
		const visible = filter.visibleRepos === null ? null : new Set(filter.visibleRepos);
		const sign = filter.order === "oldest" ? 1 : -1;
		const compare = (a: Pick<FeatureRecord, "updatedAt" | "key">, b: Pick<FeatureRecord, "updatedAt" | "key">) => sign * a.updatedAt.localeCompare(b.updatedAt) || a.key.localeCompare(b.key);
		const after = filter.after;
		return [...this.records.values()]
			.filter(
				(record) =>
					record.feature === feature &&
					(states === null || states.has(record.state)) &&
					(filter.owner === undefined || record.owner === filter.owner) &&
					(filter.repo === undefined || record.repo === filter.repo) &&
					(visible === null || record.repo === null || visible.has(scopeRepoId(record.repo))) &&
					(filter.keyPrefix === undefined || record.key.startsWith(filter.keyPrefix)) &&
					(after === undefined || compare(record, after) > 0),
			)
			.sort(compare)
			.slice(0, filter.limit)
			.map((record) => structuredClone(record));
	}

	async insert(record: FeatureRecord, transition: Transition): Promise<boolean> {
		const id = slot(record.feature, record.key);
		if (this.records.has(id)) return false;
		this.records.set(id, structuredClone(record));
		this.moves.set(id, transition);
		return true;
	}

	async swap(record: FeatureRecord, transition: Transition): Promise<boolean> {
		const id = slot(record.feature, record.key);
		if (this.records.get(id)?.version !== record.version - 1) return false;
		this.records.set(id, structuredClone(record));
		this.moves.set(id, transition);
		return true;
	}

	async lastTransition(feature: FeatureId, key: string): Promise<Transition | null> {
		return this.moves.get(slot(feature, key)) ?? null;
	}
}
