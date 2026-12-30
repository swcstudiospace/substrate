/** CF-OBSERVABILITY-08: whether a recalled memory was used. References and hashes are stored, never its text. */
import { z } from "zod";
import { RECALL_INTENTS, RECALL_SOURCE_NAMES } from "../../../brief-recall-intent.ts";
import type { SubstrateEvent } from "../../../types.ts";
import type { ObsRecallImpression, ObsRecallOutcome } from "../../catalogue/observability.ts";
import { action, creation, feature, query, walkRecords, writerOf, type ActionContext, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { ID, LEDGER_DOWN, NO_INPUT, foreignSession, readAll, recordKey, sha, text } from "./shared.ts";

const RECALL = "CF-OBSERVABILITY-08";
export const ATTRIBUTION_THRESHOLD = 0.8;
/** Text overlap under this is noise; between it and the threshold it is ambiguous and claims nothing. */
const AMBIGUOUS_FLOOR = 0.2;
const SHINGLE = 4;
const OUTPUT_KINDS = new Set<SubstrateEvent["kind"]>(["tool.call", "file.edit", "shell", "commit", "pr", "note", "handoff"]);

export interface RecallData extends ObsRecallImpression {
	readonly shownAt: string;
	/** Digests of the memory's word runs, to measure overlap without keeping its words. */
	readonly shingles: readonly string[];
	readonly source?: (typeof RECALL_SOURCE_NAMES)[number];
	readonly intent?: (typeof RECALL_INTENTS)[number];
	readonly outcome?: ObsRecallOutcome;
	readonly confidence?: number;
}

const recallCreate = z.object({
	recallId: ID,
	memoryId: ID,
	sessionId: ID,
	rank: z.number().int().min(0).max(1000),
	tokens: z.number().int().min(0).max(1_000_000),
	text: z.string().max(8000).optional(),
	source: z.enum(RECALL_SOURCE_NAMES).optional(),
	intent: z.enum(RECALL_INTENTS).optional(),
});

export function shingles(value: string): string[] {
	const words = value.toLowerCase().match(/[a-z0-9_]+/g) ?? [];
	const out = new Set<string>();
	for (let i = 0; i + SHINGLE <= words.length && out.size < 200; i++) out.add(sha(words.slice(i, i + SHINGLE).join(" ")).slice(0, 16));
	return [...out];
}

const namesId = (value: unknown, id: string): boolean => value === id || (Array.isArray(value) && value.includes(id));

function outputText(event: SubstrateEvent): string {
	return [event.summary, text(event.payload, "output"), text(event.payload, "text"), text(event.payload, "content")].filter(Boolean).join("\n");
}

/** The session owner's later agent output, as the server saw it written; nobody else's content is read. */
async function outputs(context: ServerContext, record: FeatureRecord<RecallData>): Promise<{ events: SubstrateEvent[]; ended: boolean } | null> {
	const all = (await readAll(context.deps, { session_id: record.data.sessionId }))?.events;
	if (all === undefined) return null;
	const own = all.filter((event) => writerOf(event) === record.owner);
	const events = own.filter((event) => event.ts >= record.data.shownAt && event.actor === "agent" && OUTPUT_KINDS.has(event.kind) && event.payload["recall_id"] !== record.data.recallId);
	return { events, ended: all.some((event) => event.kind === "session.end" && (writerOf(event) === record.owner || writerOf(event) === "server")) };
}

export function attribute(data: Pick<RecallData, "recallId" | "memoryId" | "shingles">, events: readonly SubstrateEvent[]): { outcome: ObsRecallOutcome; confidence: number } | null {
	const escaped = data.memoryId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const cited = new RegExp(`(?<![A-Za-z0-9_-])${escaped}(?![A-Za-z0-9_-])`);
	const claim = (signal: ObsRecallOutcome["signal"], event: SubstrateEvent, confidence: number) => ({
		outcome: { recallId: data.recallId, memoryId: data.memoryId, signal, evidenceRef: event.id },
		confidence,
	});
	for (const event of events) {
		if (namesId(event.payload["contradicts"], data.memoryId)) return claim("contradicted", event, 1);
		if (cited.test(outputText(event))) return claim("cited", event, 1);
		if (namesId(event.payload["used_memory_ids"], data.memoryId)) return claim("used", event, 1);
	}
	let best: { event: SubstrateEvent; share: number } | null = null;
	for (const event of events) {
		if (data.shingles.length === 0) break;
		const seen = new Set(shingles(outputText(event)));
		const share = data.shingles.filter((entry) => seen.has(entry)).length / data.shingles.length;
		if (share >= AMBIGUOUS_FLOOR && (best === null || share > best.share)) best = { event, share };
	}
	return best === null ? null : claim("used", best.event, best.share);
}

type Context = ActionContext<RecallData, unknown>;
const confident = (data: RecallData): boolean => (data.confidence ?? 0) >= ATTRIBUTION_THRESHOLD;

async function advance(context: ServerContext, key: string): Promise<void> {
	await context.features.act(RECALL, key, "observe");
	if (!(await context.features.act(RECALL, key, "attribute")).ok) await context.features.act(RECALL, key, "expire");
}

const recallModule = feature<RecallData>({
	id: RECALL,
	create: creation({
		role: "surface",
		input: recallCreate,
		key: (input) => recordKey(input.recallId, input.memoryId),
		guard: ({ deps, actor, input }) => foreignSession(deps, actor, input.sessionId),
		data: ({ deps, input }) => ({
			recallId: input.recallId,
			memoryId: input.memoryId,
			sessionId: input.sessionId,
			rank: input.rank,
			tokens: input.tokens,
			shownAt: deps.now().toISOString(),
			shingles: shingles(input.text ?? ""),
			...(input.source === undefined ? {} : { source: input.source }),
			...(input.intent === undefined ? {} : { intent: input.intent }),
		}),
	}),
	actions: {
		observe: action({
			from: ["shown"],
			to: "observed",
			role: "owner",
			input: NO_INPUT,
			guard: async (context: Context) => {
				const later = await outputs(context, context.record);
				if (later === null) return LEDGER_DOWN;
				return later.events.length > 0 ? null : "there is no later output to compare";
			},
			data: async (context) => {
				const later = await outputs(context, context.record);
				const found = attribute(context.record.data, later?.events ?? []);
				if (found === null) return context.record.data;
				// Under the threshold the score is kept and no signal is claimed.
				return found.confidence >= ATTRIBUTION_THRESHOLD ? { ...context.record.data, ...found } : { ...context.record.data, confidence: found.confidence };
			},
		}),
		attribute: action({
			from: ["observed"],
			to: "attributed",
			role: "owner",
			input: NO_INPUT,
			guard: (context: Context) => (confident(context.record.data) ? null : "no signal passes the confidence threshold"),
			effect: async (context) => {
				const { outcome, source, intent, recallId, memoryId } = context.moved.data;
				// Without the recall's source and intent the ranking has nothing to learn from, so it stays unchanged.
				if (outcome === undefined || source === undefined || intent === undefined) return;
				await context.deps.substrate.recordRecallFeedback({
					recallId,
					itemKey: memoryId,
					source,
					intent,
					outcome: outcome.signal === "contradicted" ? "contradicted" : "used",
					writer: context.record.owner,
					atMs: context.deps.now().getTime(),
				});
			},
		}),
		expire: action({
			from: ["shown", "observed"],
			to: "expired",
			role: "owner",
			input: NO_INPUT,
			guard: async (context: Context) => {
				const later = await outputs(context, context.record);
				if (later === null) return LEDGER_DOWN;
				if (!later.ended) return "the session has not ended";
				if (context.record.state === "shown") return later.events.length === 0 ? null : "later output exists and has not been compared";
				return confident(context.record.data) ? "a signal passes the threshold" : null;
			},
		}),
	},
	queries: {
		usefulness: query({
			role: "surface",
			input: z.object({ sessionId: ID }),
			run: async (context) => {
				const mine: FeatureRecord<RecallData>[] = [];
				for await (const record of walkRecords<RecallData>(context, RECALL)) {
					if (record.data.sessionId === context.input.sessionId && (context.actor.isOperator || record.owner === context.actor.surface)) mine.push(record);
				}
				return { outcomes: mine.flatMap((record) => (record.state === "attributed" && record.data.outcome !== undefined ? [record.data.outcome] : [])), shown: mine.length };
			},
		}),
	},
	observe: {
		wants: (event) => event.kind === "session.end" && event.session_id !== null,
		handle: async (event, context) => {
			for await (const record of walkRecords<RecallData>(context, RECALL, { state: ["shown", "observed"] })) if (record.data.sessionId === event.session_id) await advance(context, record.key);
		},
	},
	sweep: {
		everySeconds: 300,
		run: async (context) => {
			for (const record of await context.features.list<RecallData>(RECALL, { state: ["shown", "observed"], limit: 100 })) {
				const later = await outputs(context, record);
				if (later?.ended) await advance(context, record.key);
			}
		},
	},
	observedEvents: ["recall.feedback"],
});

export const RECALL_MODULES: readonly FeatureModule[] = [recallModule];
