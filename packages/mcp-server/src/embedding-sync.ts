/**
 * The embedding sync (v1.18 phase 119, NF8): memory entries -> TEI embeddings -> Qdrant upserts, de-duplicated by
 * `content_hash`, with a backfill cursor that only advances after a successful upsert.
 *
 * Dependencies are injected so this module owns the algorithm and nothing else. Real mappings, for the wiring step:
 * - `embed`      <- `createTeiClient(...).embed(texts)` in `planes/tei.ts` (returns `{ ok, vectors }`).
 * - `readBatch`  <- a cursor read over memory entries in `index-store.ts` (`toMemoryEntry`: id, scope, text, created, entry_hash).
 * - `plane`      <- the `QdrantPlane` from `planes/qdrant.ts`.
 * It never touches the authoritative store: it only reads entries and writes derived vectors.
 */
import type { QdrantPlane, VectorPoint } from "./planes/qdrant.ts";
import { payloadIsSafe } from "./memory-quota.ts";
import { redact } from "./redact.ts";
import { collectionNameForBank } from "./vector-collections.ts";

export const EMBEDDING_SYNC_DEFAULT_BATCH = 64;
export const EMBEDDING_SYNC_MAX_BATCH = 256;

export interface SyncEntry {
	id: string;
	bank: string;
	body: string;
	contentHash: string;
	createdAt: string;
}

export interface EmbeddingSyncDeps {
	readBatch(cursor: string | null, limit: number): Promise<{ entries: readonly SyncEntry[]; nextCursor: string | null }>;
	embed(texts: readonly string[]): Promise<{ ok: true; vectors: readonly (readonly number[])[] } | { ok: false }>;
	plane: Pick<QdrantPlane, "upsert" | "findIds">;
	/** Called after a successful embed and before any upsert with the banks of the batch and the vector dimension: the place to ensure collections. `false` reports the plane unavailable and leaves the cursor unmoved. */
	prepare?: ((banks: readonly string[], dimension: number) => Promise<boolean>) | undefined;
	/** Called with each bank's freshly embedded vectors after a successful embed (the drift detector's feed). Never awaited for its result; a throw is ignored. */
	onEmbedded?: ((bank: string, vectors: readonly (readonly number[])[]) => void) | undefined;
	loadCursor(): Promise<string | null>;
	saveCursor(cursor: string): Promise<void>;
	batchSize?: number | undefined;
	/** Schema version of the collections to write into; defaults to the current one. */
	schemaVersion?: number | undefined;
}

export type SyncStatus = "synced" | "caught-up" | "embed-unavailable" | "plane-unavailable";

export interface SyncReport {
	status: SyncStatus;
	read: number;
	embedded: number;
	skippedDuplicate: number;
	upserted: number;
	cursorAdvanced: boolean;
	/** Points refused because their payload failed the safety check (NF29). Their content is never sent. */
	refusedPayloads: number;
}

/** A stable point id (UUID-shaped) derived from the content hash, so re-embedding the same content overwrites the same point. */
export function pointIdForHash(contentHash: string): string {
	const hex = new Bun.CryptoHasher("sha256").update(`substrate:vector:${contentHash}`).digest("hex");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Runs one bounded sync step. Never rejects on a plane or TEI fault: it reports a status instead. The cursor is saved only
 * when every entry of the batch is either already present or upserted.
 */
export async function runEmbeddingSync(deps: EmbeddingSyncDeps): Promise<SyncReport> {
	const limit = Math.max(1, Math.min(deps.batchSize ?? EMBEDDING_SYNC_DEFAULT_BATCH, EMBEDDING_SYNC_MAX_BATCH));
	const report: SyncReport = { status: "caught-up", read: 0, embedded: 0, skippedDuplicate: 0, upserted: 0, cursorAdvanced: false, refusedPayloads: 0 };
	const cursor = await deps.loadCursor();
	const { entries, nextCursor } = await deps.readBatch(cursor, limit);
	report.read = entries.length;
	if (entries.length === 0 || nextCursor === null) return report;

	// Which entries still need a vector? Ask the plane per distinct content hash, per bank collection.
	const fresh: SyncEntry[] = [];
	const hashes = new Set<string>();
	for (const entry of entries) {
		const collection = collectionNameForBank(entry.bank, deps.schemaVersion);
		const key = `${collection}\u0000${entry.contentHash}`;
		if (hashes.has(key)) {
			report.skippedDuplicate += 1;
			continue;
		}
		hashes.add(key);
		const found = await deps.plane.findIds(collection, { content_hash: entry.contentHash }, 1);
		if (!found.ok) return { ...report, status: "plane-unavailable" };
		if (found.value.length > 0) report.skippedDuplicate += 1;
		else fresh.push(entry);
	}

	if (fresh.length > 0) {
		const embedded = await deps.embed(fresh.map((e) => redact(e.body)));
		if (!embedded.ok || embedded.vectors.length !== fresh.length) return { ...report, status: "embed-unavailable" };
		report.embedded = fresh.length;
		const dimension = embedded.vectors[0]?.length ?? 0;
		if (deps.prepare !== undefined && !(await deps.prepare([...new Set(fresh.map((e) => e.bank))], dimension))) return { ...report, status: "plane-unavailable" };
		if (deps.onEmbedded !== undefined) {
			const perBank = new Map<string, number[][]>();
			fresh.forEach((entry, i) => {
				const list = perBank.get(entry.bank) ?? [];
				list.push(embedded.vectors[i] as number[]);
				perBank.set(entry.bank, list);
			});
			for (const [bank, vectors] of perBank) {
				try {
					deps.onEmbedded(bank, vectors);
				} catch {
					// a monitor never fails the sync
				}
			}
		}
		const byCollection = new Map<string, VectorPoint[]>();
		fresh.forEach((entry, i) => {
			const collection = collectionNameForBank(entry.bank, deps.schemaVersion);
			const points = byCollection.get(collection) ?? [];
			const payload = { bank: entry.bank, content_hash: entry.contentHash, kind: "memory", created_at: entry.createdAt, entry_id: entry.id };
			// NF29: a payload that is not safe is refused, never stored. The text was redacted before it was embedded.
			if (!payloadIsSafe(payload)) {
				report.refusedPayloads += 1;
				return;
			}
			points.push({ id: pointIdForHash(entry.contentHash), vector: embedded.vectors[i] as readonly number[], payload });
			byCollection.set(collection, points);
		});
		for (const [collection, points] of byCollection) {
			const done = await deps.plane.upsert(collection, points);
			if (!done.ok) return { ...report, status: "plane-unavailable" };
			report.upserted += points.length;
		}
	}

	await deps.saveCursor(nextCursor);
	return { ...report, status: "synced", cursorAdvanced: true };
}
