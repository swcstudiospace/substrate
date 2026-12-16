/**
 * The recorded-recall producer for counterfactual replay (v1.18 phase 121, NF21). One record per recall the substrate computes goes to
 * the CDC topic `fabric-cdc.recall`, in the shape `recall-replay.ts` reads: the recall's id and, for each served entry, its key and its
 * 1-based rank in each source's own list. The record holds ids and ranks only. The query is a hash inside the recall id and an entry is
 * its id, so no query text and no entry text leave the process.
 *
 * The caller's verdicts are not in the record. A verdict arrives later through the feedback door keyed by the same recall id, and a
 * consumer joins the two. Recording is fire-and-forget: a failed publish changes nothing the caller sees.
 */
import type { RedpandaPlane } from "./planes/redpanda.ts";
import { recallIdFor } from "./recall-feedback.ts";
import type { RecordedHit, RecordedRecall } from "./recall-replay.ts";

/** The CDC topic a recorded recall is published on. The replay reads the same record shape from it. */
export const RECALL_REPLAY_TOPIC = "fabric-cdc.recall";

export type RecallRecordOutcome = "published" | "skipped" | "failed";

/**
 * The record for one computed recall, or null when it served nothing. `ranks` maps an entry id to that entry's per-source ranks when the
 * enhancer fused the answer. An entry it does not name is ranked by its place in the served order, as the `index` source.
 */
export function recordedRecallOf(input: {
	query: string;
	caller: string;
	atMs: number;
	entries: readonly { id: string }[];
	derived: readonly { id: string }[];
	ranks: ReadonlyMap<string, Readonly<Record<string, number>>> | null;
}): RecordedRecall | null {
	if (input.entries.length === 0) return null;
	// The same id the feedback door issues for this answer, so a verdict and its recall join on it.
	const itemKeys = [...input.entries.map((entry) => entry.id), ...input.derived.map((hit) => hit.id)];
	const recallId = recallIdFor({ query: input.query, caller: input.caller, atMs: input.atMs, itemKeys });
	const hits: RecordedHit[] = input.entries.map((entry, i) => ({ key: entry.id, ranks: input.ranks?.get(entry.id) ?? { index: i + 1 } }));
	return { recallId, hits };
}

/** Publishes one record, keyed and deduplicated by its recall id. Never throws. */
export async function publishRecordedRecall(plane: Pick<RedpandaPlane, "publish">, record: RecordedRecall): Promise<RecallRecordOutcome> {
	try {
		const result = await plane.publish(RECALL_REPLAY_TOPIC, { key: record.recallId, value: JSON.stringify(record), dedupeKey: record.recallId });
		return result.ok ? "published" : result.outcome === "skipped" ? "skipped" : "failed";
	} catch {
		return "failed";
	}
}
