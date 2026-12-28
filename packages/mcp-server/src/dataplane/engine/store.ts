/**
 * Where the feature engine keeps records (ADR 0033): the current state of each record and an append-only row per move.
 * The engine owns every rule; a store only makes insert-if-absent and compare-and-swap atomic with their history row.
 */
import type { Surface } from "../../types.ts";
import type { FeatureFilter, FeatureId, FeatureRecord } from "./types.ts";

export interface Transition {
	readonly feature: FeatureId;
	readonly key: string;
	/** The record's version after the move. */
	readonly version: number;
	/** `create`, or the action's name. */
	readonly action: string;
	readonly from: string | null;
	readonly to: string;
	readonly actor: Surface;
	/** Digest of the parsed action input; null for a creation. */
	readonly inputDigest: string | null;
	readonly event: string | null;
	readonly at: string;
}

/** A list as the engine asks for it: the limit bounded, and the repositories the caller may see. */
export interface StoreFilter extends FeatureFilter {
	readonly limit: number;
	/** Canonical `owner/name`s whose records may be listed beside records of no repository; null lists every record. */
	readonly visibleRepos: readonly string[] | null;
}

export interface FeatureStore {
	get(feature: FeatureId, key: string): Promise<FeatureRecord | null>;
	/** In the filter's order (default most recently updated first, then by key), strictly after its cursor. */
	list(feature: FeatureId, filter: StoreFilter): Promise<FeatureRecord[]>;
	/** Stores a new record and its row, or neither when the key is taken. */
	insert(record: FeatureRecord, transition: Transition): Promise<boolean>;
	/** Stores `record` and its row only while the stored version is `record.version - 1`. */
	swap(record: FeatureRecord, transition: Transition): Promise<boolean>;
	/** The row of the record's latest move. */
	lastTransition(feature: FeatureId, key: string): Promise<Transition | null>;
}

/** The store of a server without an index database: every call fails, so no record is ever claimed to be kept. */
export class UnavailableFeatureStore implements FeatureStore {
	private fail(): Promise<never> {
		return Promise.reject(new Error("no index database is configured (SUBSTRATE_PG_URL), so the data plane stores nothing"));
	}

	get(): Promise<never> {
		return this.fail();
	}

	list(): Promise<never> {
		return this.fail();
	}

	insert(): Promise<never> {
		return this.fail();
	}

	swap(): Promise<never> {
		return this.fail();
	}

	lastTransition(): Promise<never> {
		return this.fail();
	}
}
