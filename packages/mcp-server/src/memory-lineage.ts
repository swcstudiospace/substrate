/**
 * Memory lineage (v1.18 phase 122, NF25): for one memory entry, the chain of records that vouch for it, with every gap named.
 *
 *   entry -> supersession (earlier and later versions) -> receipt (MF21 verdict) -> source event -> anchor (MF17 period)
 *
 * Each stage reports `present`, `absent`, `failed` (a check ran and did not pass), `pending` (not yet anchored) or `unknown`
 * (the reader could not answer). Two stages are named, never papered over: `outbox` is `not-applicable` (a memory write is not
 * published through the fabric outbox; only lease changes are) and `cdc` is `not-recorded` (the CDC relay does not keep the offset
 * a message landed at). A reader that rejects leaves its stage `unknown`; the lineage itself never throws.
 */
export type LineageStatus = "present" | "absent" | "failed" | "pending" | "unknown" | "not-applicable" | "not-recorded";

export interface LineageEntry {
	id: string;
	scope: string;
	kind: string;
	writer: string;
	created: string;
	supersedes?: string | undefined;
	superseded_by?: string | undefined;
	source_event?: string | undefined;
}

export type ReceiptAnswer =
	| { state: "verified"; anchor_period: string | null }
	| { state: "failed"; reason: string }
	| { state: "not_found" }
	| { state: "unavailable"; reason: string };

export interface LineageReaders {
	/** The entry the caller may read, or null (absent or hidden: the two are indistinguishable by design). */
	entry(id: string): Promise<LineageEntry | null>;
	receipt(id: string): Promise<ReceiptAnswer>;
}

export interface LineageStage {
	stage: "entry" | "supersession" | "receipt" | "source-event" | "anchor" | "outbox" | "cdc";
	status: LineageStatus;
	detail?: string;
}

export interface MemoryLineage {
	id: string;
	stages: LineageStage[];
	/** Ancestors, nearest first, then descendants, nearest first. */
	versions: { id: string; relation: "supersedes" | "superseded-by" }[];
	/** True when every stage that can be checked came back present, verified or pending, and none is unknown or failed. */
	complete: boolean;
}

export const LINEAGE_MAX_HOPS = 10;

async function safely<T>(work: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false }> {
	try {
		return { ok: true, value: await work() };
	} catch {
		return { ok: false };
	}
}

export async function buildLineage(id: string, readers: LineageReaders, options: { maxHops?: number } = {}): Promise<MemoryLineage> {
	const maxHops = options.maxHops ?? LINEAGE_MAX_HOPS;
	const stages: LineageStage[] = [];
	const versions: MemoryLineage["versions"] = [];
	const head = await safely(() => readers.entry(id));
	if (!head.ok || head.value === null) {
		stages.push({ stage: "entry", status: head.ok ? "absent" : "unknown" });
		return { id, stages, versions, complete: false };
	}
	const entry = head.value;
	stages.push({ stage: "entry", status: "present", detail: `${entry.kind} by ${entry.writer}` });

	// Supersession: walk back through `supersedes`, forward through `superseded_by`, each bounded and cycle-safe.
	const seen = new Set([id]);
	let supersessionStatus: LineageStatus = "present";
	let detail: string | undefined;
	for (const [relation, start] of [["supersedes", entry.supersedes], ["superseded-by", entry.superseded_by]] as const) {
		let next = start;
		for (let hop = 0; next !== undefined && next !== ""; hop++) {
			if (hop >= maxHops) {
				detail = `stopped after ${maxHops} hops`;
				break;
			}
			if (seen.has(next)) {
				supersessionStatus = "failed";
				detail = "cycle in the supersession chain";
				break;
			}
			seen.add(next);
			versions.push({ id: next, relation });
			const step = await safely(() => readers.entry(next as string));
			if (!step.ok) {
				supersessionStatus = "unknown";
				break;
			}
			if (step.value === null) break;
			next = relation === "supersedes" ? step.value.supersedes : step.value.superseded_by;
		}
	}
	stages.push({ stage: "supersession", status: supersessionStatus, ...(detail !== undefined ? { detail } : versions.length === 0 ? { detail: "no other version" } : {}) });

	const receipt = await safely(() => readers.receipt(id));
	let anchor: LineageStage;
	if (!receipt.ok || receipt.value.state === "unavailable") {
		stages.push({ stage: "receipt", status: "unknown", ...(receipt.ok && receipt.value.state === "unavailable" ? { detail: receipt.value.reason } : {}) });
		anchor = { stage: "anchor", status: "unknown" };
	} else if (receipt.value.state === "not_found") {
		stages.push({ stage: "receipt", status: "absent" });
		anchor = { stage: "anchor", status: "unknown", detail: "no receipt to anchor" };
	} else if (receipt.value.state === "failed") {
		stages.push({ stage: "receipt", status: "failed", detail: receipt.value.reason });
		anchor = { stage: "anchor", status: "unknown", detail: "receipt did not verify" };
	} else {
		stages.push({ stage: "receipt", status: "present", detail: "verified" });
		anchor = receipt.value.anchor_period === null ? { stage: "anchor", status: "pending", detail: "not anchored yet" } : { stage: "anchor", status: "present", detail: receipt.value.anchor_period };
	}
	stages.push({ stage: "source-event", status: entry.source_event === undefined || entry.source_event === "" ? "absent" : "present", ...(entry.source_event ? { detail: entry.source_event } : {}) });
	stages.push(anchor);
	stages.push({ stage: "outbox", status: "not-applicable", detail: "memory writes are not published through the fabric outbox" });
	stages.push({ stage: "cdc", status: "not-recorded", detail: "the CDC relay does not keep the offset a message landed at" });
	const complete = stages.every((s) => s.status === "present" || s.status === "pending" || s.status === "not-applicable" || s.status === "not-recorded");
	return { id, stages, versions, complete };
}
