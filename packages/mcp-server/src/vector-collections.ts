/**
 * The vector collection manager (v1.18 phase 119, NF2): one Qdrant collection per Hindsight bank, named
 * `substrate_<bank>_v<schemaVersion>`, with a declared set of payload indexes. `ensureBankCollections` is idempotent and
 * never destructive: a collection that exists with another vector size, distance or schema version is REPORTED as a
 * mismatch and left alone. Dropping or migrating a collection is an operator decision, not this module's.
 */
import type { CollectionSpec, QdrantPlane } from "./planes/qdrant.ts";

export const VECTOR_SCHEMA_VERSION = 1;

/** Payload fields every bank collection indexes. */
export const BANK_PAYLOAD_INDEXES: CollectionSpec["payloadIndexes"] = [
	{ field: "bank", type: "keyword" },
	{ field: "content_hash", type: "keyword" },
	{ field: "kind", type: "keyword" },
	{ field: "created_at", type: "datetime" },
];

/** Lower-cases a bank name and replaces anything outside [a-z0-9] with `_`; an empty result becomes `bank`. */
export function sanitizeBank(bank: string): string {
	const s = bank.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
	return s === "" ? "bank" : s;
}

export function collectionNameForBank(bank: string, schemaVersion: number = VECTOR_SCHEMA_VERSION): string {
	return `substrate_${sanitizeBank(bank)}_v${schemaVersion}`;
}

export interface EnsureOptions {
	/** Dense vector size; the embedding model's dimension. */
	size: number;
	distance?: CollectionSpec["distance"] | undefined;
	schemaVersion?: number | undefined;
}

export type CollectionEnsureStatus = "created" | "present" | "mismatch" | "unavailable";

export interface CollectionEnsureEntry {
	bank: string;
	collection: string;
	status: CollectionEnsureStatus;
	/** For `mismatch`: what differs. For `unavailable`: the plane's closed reason. */
	detail?: string;
}

export interface EnsureResult {
	entries: CollectionEnsureEntry[];
	created: number;
	mismatches: number;
}

/** Ensures one collection per bank. Banks are de-duplicated by their sanitized name. Never rejects on a transport fault. */
export async function ensureBankCollections(plane: Pick<QdrantPlane, "getCollection" | "createCollection">, banks: readonly string[], options: EnsureOptions): Promise<EnsureResult> {
	const schemaVersion = options.schemaVersion ?? VECTOR_SCHEMA_VERSION;
	const distance = options.distance ?? "Cosine";
	const seen = new Set<string>();
	const entries: CollectionEnsureEntry[] = [];
	for (const bank of banks) {
		const collection = collectionNameForBank(bank, schemaVersion);
		if (seen.has(collection)) continue;
		seen.add(collection);
		const existing = await plane.getCollection(collection);
		if (!existing.ok) {
			entries.push({ bank, collection, status: "unavailable", detail: existing.outcome === "skipped" ? existing.reason : existing.reason });
			continue;
		}
		if (existing.value !== null) {
			const diffs: string[] = [];
			if (existing.value.size !== options.size) diffs.push(`size ${existing.value.size} != ${options.size}`);
			if (existing.value.distance.toLowerCase() !== distance.toLowerCase()) diffs.push(`distance ${existing.value.distance} != ${distance}`);
			if (existing.value.schemaVersion !== null && existing.value.schemaVersion !== schemaVersion) diffs.push(`schema ${existing.value.schemaVersion} != ${schemaVersion}`);
			entries.push(diffs.length === 0 ? { bank, collection, status: "present" } : { bank, collection, status: "mismatch", detail: diffs.join("; ") });
			continue;
		}
		const made = await plane.createCollection({ name: collection, size: options.size, distance, schemaVersion, payloadIndexes: BANK_PAYLOAD_INDEXES });
		entries.push(made.ok ? { bank, collection, status: "created" } : { bank, collection, status: "unavailable", detail: made.reason });
	}
	return { entries, created: entries.filter((e) => e.status === "created").length, mismatches: entries.filter((e) => e.status === "mismatch").length };
}
