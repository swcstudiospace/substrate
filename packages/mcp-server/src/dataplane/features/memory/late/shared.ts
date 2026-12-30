/** Ports and helpers shared by CF-MEMORY-15..28. External services are reached only through {@link LatePorts}. */
import { createHash } from "node:crypto";
import { hindsightBankPrefixFromEnv, hindsightFromEnv, type FetchLike, type HindsightConfig } from "../../../../planes/hindsight.ts";
import { retainDocumentId } from "../../../../memory-retain.ts";
import { isForgetMarker } from "../../../../memory-forget.ts";
import type { IndexStore } from "../../../../index-store.ts";
import type { MemoryEntry } from "../../../../types.ts";
import type { FeatureDeps } from "../../../engine/types.ts";

export interface LatePorts {
	/** Null while Hindsight is not configured. */
	readonly hindsight: () => HindsightConfig | null;
	readonly fetchImpl: FetchLike;
	readonly prefix: () => string;
}

/** The bound for a request whose caller set none. */
const FETCH_TIMEOUT_MS = 30_000;

export const defaultPorts: LatePorts = {
	hindsight: () => hindsightFromEnv(),
	fetchImpl: (input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(FETCH_TIMEOUT_MS) }),
	prefix: () => hindsightBankPrefixFromEnv(),
};

export const sha = (text: string): string => createHash("sha256").update(text).digest("hex");
/** A bounded key part for free text. */
export const shortHash = (text: string): string => sha(text).slice(0, 32);
export const normalizeText = (text: string): string => text.toLowerCase().replace(/\s+/g, " ").trim().replace(/[.!]$/, "");
export const textHash = (text: string): string => sha(normalizeText(text));
export const tokens = (text: string): Set<string> => new Set(text.toLowerCase().match(/[a-z0-9_./-]{3,}/g) ?? []);

export function requireIndex(deps: FeatureDeps): IndexStore {
	const index = deps.substrate.index;
	if (index === null) throw new Error("the index (SUBSTRATE_PG_URL) is not configured");
	return index;
}

export const NO_INDEX = "the index (SUBSTRATE_PG_URL) is not configured";

/** Superseded by a later write or forgotten. */
export const isRetired = (entry: MemoryEntry): boolean => entry.superseded_by !== undefined;
export const isForgotten = (entry: MemoryEntry): boolean => entry.superseded_by !== undefined && isForgetMarker(entry.superseded_by);

/** The newest version an entry was superseded by, or itself. Forget markers end the chain. */
export async function chainHead(index: IndexStore, entry: MemoryEntry): Promise<MemoryEntry> {
	let head = entry;
	const seen = new Set([entry.id]);
	while (head.superseded_by !== undefined && !isForgetMarker(head.superseded_by) && !seen.has(head.superseded_by)) {
		seen.add(head.superseded_by);
		const next = await index.readEntry(head.superseded_by);
		if (next === null) break;
		head = next;
	}
	return head;
}

/** The document id a surface bank holds an entry under; the ct2 tree banks prefix it with `ct2_`. */
export const documentIdOf = (entry: MemoryEntry): string => retainDocumentId(entry, entry.idempotency_key ?? entry.id);
export const treeDocumentId = (entry: MemoryEntry): string => `ct2_${retainDocumentId(entry, entry.id)}`;

/** Every live entry, oldest first, at most `pages` pages of 200. */
export async function liveEntries(index: IndexStore, pages = 50): Promise<MemoryEntry[]> {
	const entries: MemoryEntry[] = [];
	let cursor: string | null = null;
	for (let page = 0; page < pages; page++) {
		const read: { entries: MemoryEntry[]; nextCursor: string | null } = await index.memoryEntriesAfterCursor(cursor, 200);
		entries.push(...read.entries);
		cursor = read.nextCursor;
		if (cursor === null) break;
	}
	return entries;
}
