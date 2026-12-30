/** What a data plane recall must not serve: retracted, unredacted, superseded or stale documents. */
import type { RecallHit } from "../../../../planes/hindsight.ts";
import type { ServerContext } from "../../../engine/types.ts";
import { allRecords } from "../common.ts";
import { inForce, indexOf, readEntries, type DocumentRef } from "./shared.ts";

export interface RecallFilter {
	/** Cheap test applied per hit before the per-bank cap. */
	keep(bank: string, hit: RecallHit): boolean;
	/** The hits left once their entries and summaries are checked against the index. */
	current<H extends { readonly entryId?: string | undefined; readonly summaryId?: string | undefined }>(hits: readonly H[]): Promise<H[]>;
}

const key = (ref: DocumentRef): string => `${ref.bank}/${ref.documentId}`;

export async function recallFilter(context: ServerContext): Promise<RecallFilter> {
	const { features, deps } = context;
	const [tombstones, rewrites, rejected] = await Promise.all([
		allRecords<{ sourceEntryId: string; documents: DocumentRef[] }>(context, "CF-MEMORY-03", { state: ["RETRACTING", "PARTIAL", "RETRACTED"] }),
		allRecords<DocumentRef>(context, "CF-MEMORY-12", { state: ["MATCHED", "REWRITING", "FAILED"] }),
		allRecords<DocumentRef & { toBank: string }>(context, "CF-MEMORY-02", { state: "REJECTED" }),
	]);
	const documents = new Set([
		...tombstones.flatMap((row) => row.data.documents.map(key)),
		...rewrites.map((row) => key(row.data)),
		...rejected.map((row) => key({ bank: row.data.toBank, documentId: row.data.documentId })),
	]);
	const retracted = new Set(tombstones.map((row) => row.data.sourceEntryId));

	const summaryCurrent = async (summaryId: string): Promise<boolean> => {
		const rows = await features.list<{ memberEntryIds: string[] }>("CF-MEMORY-14", { keyPrefix: `${summaryId}:`, state: "FRESH", limit: 1 });
		const members = rows[0]?.data.memberEntryIds;
		return members !== undefined && (await readEntries(deps, members)).every(inForce);
	};

	return {
		keep: (bank, hit) => {
			const entryId = hit.metadata["entry_id"];
			return !documents.has(`${bank}/${hit.document_id ?? hit.id}`) && !(typeof entryId === "string" && retracted.has(entryId));
		},
		current: async (hits) => {
			const ids = hits.flatMap((hit) => (hit.entryId === undefined ? [] : [hit.entryId]));
			const markers = ids.length === 0 ? new Map<string, string | null>() : await indexOf(deps).memoryMarkers(ids);
			const summaries = new Map<string, boolean>();
			for (const hit of hits) {
				if (hit.summaryId !== undefined && !summaries.has(hit.summaryId)) summaries.set(hit.summaryId, await summaryCurrent(hit.summaryId));
			}
			return hits.filter((hit) => !(hit.entryId !== undefined && markers.get(hit.entryId)) && (hit.summaryId === undefined || summaries.get(hit.summaryId) === true));
		},
	};
}
