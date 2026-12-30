/**
 * The data plane's pass over a live recall: retracted, unredacted and stale copies are dropped (CF-MEMORY-03, 12, 14),
 * linked collector copies collapse into the governed entry (19), trust reorders (15), corroboration and open conflicts
 * are marked (16, 18), and a bank that is rebuilding is answered from the index (25). Every step but the first is
 * advisory: one that cannot be read changes nothing.
 */
import type { FeatureEngine } from "./dataplane/engine/engine.ts";
import { allRecords } from "./dataplane/features/memory/common.ts";
import { recallFilter } from "./dataplane/features/memory/early/filter.ts";
import { claimKeyOf } from "./dataplane/features/memory/late/claims.ts";
import { contestedClaims } from "./dataplane/features/memory/late/conflicts.ts";
import { edgeKey } from "./dataplane/features/memory/late/exposure.ts";
import type { MemoryBankEdge } from "./memory-banks.ts";
import type { DerivedMemoryHit, RecallReply } from "./memory-recall.ts";
import type { RecallHit } from "./planes/hindsight.ts";
import { redactValue } from "./redact.ts";
import { MEMORY_KINDS, SURFACES, type MemoryEntry, type MemoryKind } from "./types.ts";

export interface RecallPassContext {
	readonly engine: FeatureEngine | null;
	readonly query: string;
	/** Whether this caller may be shown an index entry: scope grants and visibility. */
	readonly visible: (entry: MemoryEntry) => boolean;
	readonly readEntry: ((id: string) => Promise<MemoryEntry | null>) | null;
}

const memory = (engine: FeatureEngine | null): engine is FeatureEngine => engine?.runs("memory") === true;

const asRecallHit = (hit: DerivedMemoryHit): RecallHit => ({
	id: hit.id,
	text: hit.text,
	...(hit.document_id === undefined ? {} : { document_id: hit.document_id }),
	metadata: hit.entry_id === undefined ? {} : { entry_id: hit.entry_id },
	tags: hit.tags,
});

/** The keep test a fan-out applies before a bank's cap, or undefined while the memory data plane is off. */
export async function recallKeep(engine: FeatureEngine | null): Promise<((bank: string, hit: RecallHit) => boolean) | undefined> {
	if (!memory(engine)) return undefined;
	try {
		const filter = await recallFilter(engine.serverContext());
		return (bank, hit) => filter.keep(bank, hit);
	} catch {
		return (_bank, hit) => typeof hit.metadata["entry_id"] !== "string";
	}
}

/** Drops what no recall may serve. When the tombstones cannot be read, hits that name an entry are withheld. */
async function inForceOnly(engine: FeatureEngine, hits: DerivedMemoryHit[]): Promise<{ hits: DerivedMemoryHit[]; unread: boolean }> {
	if (engine.serverContext().deps.substrate.index == null) return { hits, unread: false };
	try {
		const filter = await recallFilter(engine.serverContext());
		const kept = hits.filter((hit) => filter.keep(hit.bank, asRecallHit(hit)));
		const current = await filter.current(kept.map((hit) => ({ hit, ...(hit.entry_id === undefined ? {} : { entryId: hit.entry_id }), ...(hit.summary_id === undefined ? {} : { summaryId: hit.summary_id }) })));
		return { hits: current.map((item) => item.hit), unread: false };
	} catch {
		return { hits: hits.filter((hit) => hit.entry_id === undefined && hit.summary_id === undefined), unread: true };
	}
}

/** CF-MEMORY-19: a linked collector copy is replaced by the governed entry it duplicates. */
async function collapse(engine: FeatureEngine, context: RecallPassContext, hits: DerivedMemoryHit[]): Promise<DerivedMemoryHit[]> {
	const links = await allRecords<{ collectedEntryId: string; entryId: string | null }>(engine.serverContext(), "CF-MEMORY-19", { state: "LINKED" });
	if (links.length === 0) return hits;
	const governed = new Map(links.map((record) => [record.data.collectedEntryId, record.data.entryId]));
	const present = new Set(hits.map((hit) => hit.entry_id));
	const out: DerivedMemoryHit[] = [];
	for (const hit of hits) {
		const target = hit.entry_id === undefined ? undefined : governed.get(hit.entry_id);
		if (target === undefined || target === null) {
			out.push(hit);
			continue;
		}
		if (present.has(target)) continue;
		const entry = await context.readEntry?.(target);
		if (entry === undefined || entry === null || entry.superseded_by !== undefined || !context.visible(entry)) out.push(hit);
		else {
			present.add(target);
			out.push({ ...hit, entry_id: target, text: redactValue(entry.text) });
		}
	}
	return out;
}

const claimOf = (hit: DerivedMemoryHit): { scope: string; kind: MemoryKind; subject: string } | null =>
	hit.scope !== undefined && hit.subject !== undefined && hit.kind !== undefined && (MEMORY_KINDS as readonly string[]).includes(hit.kind)
		? { scope: hit.scope, kind: hit.kind as MemoryKind, subject: hit.subject }
		: null;

/** CF-MEMORY-16 and 18: corroboration standing and the contested mark. */
async function mark(engine: FeatureEngine, hits: DerivedMemoryHit[]): Promise<DerivedMemoryHit[]> {
	const features = engine.features();
	const context = engine.serverContext();
	const [counted, cases, unresolved] = await Promise.all([
		features.list("CF-MEMORY-16", { limit: 1 }),
		allRecords<{ claimKey: string }>(context, "CF-MEMORY-18", { state: ["OPEN", "ASSIGNED", "ESCALATED"] }),
		contestedClaims(context),
	]);
	const contested = new Set([...unresolved, ...cases.map((record) => record.data.claimKey)]);
	const standings = new Map<string, Promise<DerivedMemoryHit["standing"] | null>>();
	return Promise.all(
		hits.map(async (hit) => {
			const claim = claimOf(hit);
			if (claim === null) return hit;
			const key = claimKeyOf(claim);
			let standing: DerivedMemoryHit["standing"] | null = null;
			if (counted.length > 0) {
				let asked = standings.get(key);
				if (asked === undefined) {
					asked = engine.serverQuery("CF-MEMORY-16", "recall", claim).then((answer) => (answer.ok ? (answer.result as DerivedMemoryHit["standing"]) : null));
					standings.set(key, asked);
				}
				standing = await asked;
			}
			return { ...hit, ...(standing === null || standing === undefined ? {} : { standing }), ...(contested.has(key) ? { contested: true as const } : {}) };
		}),
	);
}

const topicOf = (subject: string): string => subject.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
const authorOf = (bank: string): string | null => {
	const surface = bank.replace(/^sub-/, "");
	return (SURFACES as readonly string[]).includes(surface) ? surface : null;
};

/** CF-MEMORY-15: hits of a surface verified on their topic rise, within the cap; none is dropped. */
async function rank(engine: FeatureEngine, hits: DerivedMemoryHit[]): Promise<DerivedMemoryHit[]> {
	if ((await engine.features().list("CF-MEMORY-15", { limit: 1 })).length === 0) return hits;
	const topics = new Map<string, { id: string; surface: string; score: number }[]>();
	hits.forEach((hit, at) => {
		const topic = hit.subject === undefined ? "" : topicOf(hit.subject);
		const surface = authorOf(hit.bank);
		if (topic === "" || surface === null || hit.score === undefined) return;
		const group = topics.get(topic) ?? [];
		group.push({ id: String(at), surface, score: hit.score });
		topics.set(topic, group);
	});
	const scores = new Map<number, number>();
	for (const [topic, group] of topics) {
		const answer = await engine.serverQuery("CF-MEMORY-15", "rank", { topic, hits: group.slice(0, 100) });
		if (answer.ok) for (const ranked of answer.result as { id: string; score: number; factor: number }[]) if (ranked.factor !== 1) scores.set(Number(ranked.id), ranked.score);
	}
	if (scores.size === 0) return hits;
	return hits.map((hit, at) => (scores.has(at) ? { ...hit, score: scores.get(at) ?? 0 } : hit)).sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
}

/** CF-MEMORY-25: entries of a rebuilding bank, from the index. */
async function fromIndex(engine: FeatureEngine, context: RecallPassContext, hits: DerivedMemoryHit[]): Promise<{ hits: DerivedMemoryHit[]; banks: string[] }> {
	const rebuilding = await engine.features().list<{ bank: string }>("CF-MEMORY-25", { state: "REBUILDING", limit: 3 });
	if (rebuilding.length === 0 || context.readEntry === null || context.query === "") return { hits, banks: [] };
	const present = new Set(hits.map((hit) => hit.entry_id));
	const out = [...hits];
	const banks: string[] = [];
	for (const { data } of rebuilding) {
		const answer = await engine.serverQuery("CF-MEMORY-25", "recall", { bank: data.bank, query: context.query.slice(0, 500) });
		if (!answer.ok) continue;
		banks.push(data.bank);
		for (const id of (answer.result as { entryIds: string[] }).entryIds) {
			if (present.has(id)) continue;
			const entry = await context.readEntry(id);
			if (entry === null || entry.superseded_by !== undefined || !context.visible(entry)) continue;
			present.add(id);
			out.push({ bank: `index:${data.bank}`, id, entry_id: id, text: redactValue(entry.text), derived: true, scope: entry.scope, kind: entry.kind, ...(entry.subject === undefined ? {} : { subject: entry.subject }), tags: [] });
		}
	}
	return { hits: out, banks };
}

async function advisory(step: () => Promise<DerivedMemoryHit[]>, before: DerivedMemoryHit[]): Promise<DerivedMemoryHit[]> {
	try {
		return await step();
	} catch {
		return before;
	}
}

export async function applyRecallFeatures(context: RecallPassContext, reply: RecallReply): Promise<RecallReply> {
	const { engine } = context;
	if (!memory(engine)) return reply;
	const filtered = await inForceOnly(engine, reply.results);
	let hits = filtered.hits;
	const notes: string[] = filtered.unread ? ["retraction records unreadable, hits that name an entry were withheld"] : [];
	try {
		const rebuilt = await fromIndex(engine, context, hits);
		hits = rebuilt.hits;
		if (rebuilt.banks.length > 0) notes.push(`rebuilding ${rebuilt.banks.join(", ")}: answered from the index`);
	} catch {
		// The banks' own answers stand.
	}
	hits = await advisory(() => collapse(engine, context, hits), hits);
	hits = await advisory(() => mark(engine, hits), hits);
	hits = await advisory(() => rank(engine, hits), hits);
	if (notes.length === 0) return { ...reply, results: hits };
	return { ...reply, results: hits, degraded: reply.degraded || filtered.unread, reason: [reply.reason, ...notes].filter((note) => note !== undefined).join("; ").slice(0, 400) };
}

export type EdgeShadow = (edge: Pick<MemoryBankEdge, "from_bank" | "to_bank" | "kind">) => boolean;

/**
 * CF-MEMORY-27: which edges may only be counted, not read, or null when every edge may be. Only the edges no clean audit
 * has passed are shadowed; an audit that cannot be asked shadows them all.
 */
export async function edgesShadowed(engine: FeatureEngine | null): Promise<EdgeShadow | null> {
	if (!memory(engine)) return null;
	const answer = await engine.serverQuery("CF-MEMORY-27", "topology", {});
	if (!answer.ok) return () => true;
	const { edgeMode, shadowed } = answer.result as { edgeMode: string; shadowed: readonly string[] };
	if (edgeMode === "enforce") return null;
	const held = new Set(shadowed);
	return (edge) => held.has(edgeKey(edge));
}
