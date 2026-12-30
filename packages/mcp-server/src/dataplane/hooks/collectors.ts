/** The collectors surface (CF-COLLECTORS-08 and 12) on recall and brief reads. Everything here is inert while it is not running. */
import type { MemoryEntry, SubstrateEvent } from "../../types.ts";
import type { FeatureEngine } from "../engine/engine.ts";
import { writerOf } from "../engine/types.ts";
import { recallHold, withoutSuppressed } from "../features/collectors/index.ts";

export type Held = Awaited<ReturnType<typeof recallHold>>;

const SUMMARIES = "claude-mem:summaries:";

/** Whether a stored event changes what a brief or a recall may show. Only the server's own events say so. */
export function changesRecall(event: SubstrateEvent): boolean {
	const action = event.payload?.["action"];
	return typeof action === "string" && (action.startsWith("collectors.sensitive.") || action.startsWith("collectors.duplicate.")) && writerOf(event) === "server";
}

/**
 * The test for an entry no recall may serve, or null while the collectors surface is not running. When the held records
 * cannot be read, every forwarded summary is withheld.
 */
export async function heldEntries(engine: FeatureEngine | null): Promise<Held | null> {
	if (engine === null || !engine.runs("collectors")) return null;
	try {
		return await recallHold(engine.features());
	} catch {
		return (entry) => entry.source_event?.startsWith(SUMMARIES) === true;
	}
}

export function unheld<E extends Pick<MemoryEntry, "id" | "session_id" | "source_event" | "writer">>(held: Held | null, entries: E[]): E[] {
	return held === null ? entries : entries.filter((entry) => !held(entry));
}

/** `hits` without the held ones; a hit that names an entry is judged by that entry. */
export async function unheldHits<H extends { readonly id: string; readonly entry_id?: string | undefined }>(
	held: Held | null,
	hits: H[],
	readEntry: ((id: string) => Promise<MemoryEntry | null>) | null,
): Promise<H[]> {
	if (held === null) return hits;
	const kept = await Promise.all(
		hits.map(async (hit) => {
			if (hit.entry_id === undefined) return !held({ id: hit.id, writer: "" });
			if (held({ id: hit.entry_id, writer: "" })) return false;
			if (readEntry === null) return true;
			try {
				const entry = await readEntry(hit.entry_id);
				return entry === null || !held(entry);
			} catch {
				return false;
			}
		}),
	);
	return hits.filter((_, at) => kept[at]);
}

/** Ledger rows without the confirmed duplicates (CF-COLLECTORS-08). */
export async function unsuppressedRows<R extends Record<string, unknown>>(engine: FeatureEngine | null, rows: R[]): Promise<R[]> {
	if (engine === null || !engine.runs("collectors") || rows.length === 0) return rows;
	const kept = await withoutSuppressed(engine.features(), rows.map((row) => ({ id: String(row.id), row })));
	return kept.map((item) => item.row);
}
