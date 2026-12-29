/** CF-RECALL-01: what a recall served is recorded, and only an item of that set, judged by its caller, moves anything. */
import { z } from "zod";
import { RECALL_INTENTS, RECALL_SOURCE_NAMES, type RecallIntent, type RecallSourceName } from "../../../brief-recall-intent.ts";
import { RECALL_FEEDBACK_OUTCOMES } from "../../../recall-feedback.ts";
import type { RecallServedSet } from "../../catalogue/recall.ts";
import { action, creation, feature, walkRecords, WALK_MAX, type FeatureApi, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { announce, digest, msSince, SURFACE_SCHEMA } from "./shared.ts";

export const SERVED = "CF-RECALL-01";
export const VERDICT_WINDOW_MS = 86_400_000;

export interface ServedVerdict {
	readonly outcome: (typeof RECALL_FEEDBACK_OUTCOMES)[number];
	readonly source: RecallSourceName | null;
	readonly verdictBy: string;
	readonly at: string;
}

export interface ServedData extends RecallServedSet {
	readonly intent: RecallIntent;
	readonly query: string;
	readonly scope: string;
	readonly verdicts: Readonly<Record<string, ServedVerdict>>;
}

const INTENT = z.enum(RECALL_INTENTS);
const OUTCOME = z.enum(RECALL_FEEDBACK_OUTCOMES);
const SOURCE = z.enum(RECALL_SOURCE_NAMES);

const CREATE = z.object({
	recallId: z.string().min(1).max(128),
	caller: SURFACE_SCHEMA,
	query: z.string().max(2000),
	intent: INTENT,
	scope: z.string().max(256).default(""),
	repo: z.string().max(200).optional(),
	items: z
		.array(
			z.object({
				key: z.string().min(1).max(256),
				entryId: z.string().min(1).max(256).optional(),
				contentDigest: z.string().max(128),
				ranks: z.record(z.string().max(32), z.number().int().min(1)),
			}),
		)
		.max(200),
});

/** The bandit source a verdict on this item trains: the one that ranked it highest. */
function sourceOf(ranks: Readonly<Record<string, number>>): ServedVerdict["source"] {
	let best: ServedVerdict["source"] = null;
	let rank = Number.POSITIVE_INFINITY;
	for (const source of RECALL_SOURCE_NAMES) {
		const at = ranks[source];
		if (at !== undefined && at < rank) {
			best = source;
			rank = at;
		}
	}
	return best;
}

/**
 * Hands one accepted verdict to the feedback writer, keyed by the memory entry it names so kind utility counts it.
 * Idempotent: the store keeps one verdict per recall and item. False means try again.
 */
async function applyVerdict(context: ServerContext, data: ServedData, itemKey: string): Promise<boolean> {
	const verdict = data.verdicts[itemKey];
	const item = data.items.find((candidate) => candidate.key === itemKey);
	const source = verdict?.source;
	if (verdict === undefined || item === undefined || source === undefined || source === null) return true;
	return context.lock(`recall-weights:${data.intent}`, async () => {
		const reply = await context.deps.substrate.recordRecallFeedback({
			recallId: data.recallId,
			itemKey: item.entryId ?? item.key,
			source,
			intent: data.intent,
			outcome: verdict.outcome,
			writer: data.caller,
			atMs: Date.parse(verdict.at),
		});
		return reply.ok || reply.reason !== "store-unavailable";
	});
}

const PAGE = 500;

/**
 * Served sets in `state` that changed at or after `since`, newest first, at most {@link WALK_MAX}. A set never changes
 * before it is served, so none served since `since` is left out.
 */
export async function* servedSets(context: Pick<ServerContext, "features">, state: readonly string[], since: string): AsyncGenerator<FeatureRecord<ServedData>> {
	let after: FeatureRecord<ServedData> | undefined;
	for (let pages = 0; pages < WALK_MAX / PAGE; pages += 1) {
		const page: FeatureRecord<ServedData>[] = await context.features.list<ServedData>(SERVED, { state, order: "newest", limit: PAGE, ...(after === undefined ? {} : { after }) });
		for (const record of page) {
			if (record.updatedAt < since) return;
			yield record;
		}
		if (page.length < PAGE) return;
		after = page.at(-1);
	}
}

/** Whether `caller` already gave this item this verdict: a door answers the repeat as not stored again, not as refused. */
export async function repeatedVerdict(api: FeatureApi, recallId: string, itemKey: string, outcome: ServedVerdict["outcome"], caller: string): Promise<boolean> {
	const record = await api.get<ServedData>(SERVED, recallId);
	return record?.data.caller === caller && record.data.verdicts[itemKey]?.outcome === outcome;
}

/** Records a served set for the server; false means the recall must be served marked unjudgeable. */
export async function recordServedSet(api: FeatureApi, input: z.input<typeof CREATE>): Promise<boolean> {
	return (await api.create(SERVED, input)).ok;
}

export const servedModule = feature<ServedData>({
	id: SERVED,
	read: (actor, record) => actor.isOperator || actor.surface === record.data.caller,
	create: creation({
		role: "server",
		input: CREATE,
		key: (input) => input.recallId,
		repo: (input) => input.repo,
		data: ({ input, deps }) => ({
			recallId: input.recallId,
			caller: input.caller,
			query: input.query,
			queryDigest: digest(input.query.replace(/\s+/g, " ").trim().toLowerCase()),
			intent: input.intent,
			scope: input.scope,
			items: input.items.map((item) => ({ key: item.key, contentDigest: item.contentDigest, ranks: item.ranks, ...(item.entryId === undefined ? {} : { entryId: item.entryId }) })),
			servedAt: deps.now().toISOString(),
			verdicts: {},
		}),
		event: "recall.served.recorded",
	}),
	actions: {
		judge: action({
			from: ["issued", "judged"],
			to: "judged",
			role: "surface",
			input: z.object({ itemKey: z.string().min(1).max(256), outcome: OUTCOME, source: SOURCE.optional() }),
			lock: ({ record }) => `recall-served:${record.key}`,
			guard: async (context) => {
				const { record, input, actor } = context;
				const item = record.data.items.find((candidate) => candidate.key === input.itemKey);
				let reason: string | null = null;
				if (actor.surface !== record.data.caller) reason = "only the surface the recall was served to may judge it";
				else if (item === undefined) reason = "the recall never served that item";
				else if (record.data.verdicts[input.itemKey] !== undefined) reason = "that item already has its verdict";
				else if (msSince(context, record.data.servedAt) > VERDICT_WINDOW_MS) reason = "the verdict window has passed";
				if (reason !== null) await announce(context, "recall.verdict.refused", `verdict refused: ${reason}`, { recallId: record.key, itemKey: input.itemKey, surface: actor.surface });
				return reason;
			},
			data: ({ record, input, actor, deps }) => {
				const ranks = record.data.items.find((candidate) => candidate.key === input.itemKey)?.ranks ?? {};
				// The reply never says which leg ranked an item, so a source that did not is the caller's guess.
				const source = input.source !== undefined && ranks[input.source] !== undefined ? input.source : sourceOf(ranks);
				return {
					...record.data,
					verdicts: {
						...record.data.verdicts,
						[input.itemKey]: { outcome: input.outcome, source, verdictBy: actor.surface, at: deps.now().toISOString() },
					},
				};
			},
			effect: async (context) => {
				await applyVerdict(context, context.moved.data, context.input.itemKey);
			},
			event: "recall.verdict.accepted",
		}),
		seal: action({
			from: ["issued", "judged"],
			to: "sealed",
			role: "server",
			input: z.object({}),
			guard: async (context) => {
				const { record } = context;
				if (msSince(context, record.data.servedAt) <= VERDICT_WINDOW_MS) return "the verdict window is still open";
				// The last chance to deliver a verdict whose effect failed.
				for (const itemKey of Object.keys(record.data.verdicts)) {
					if (!(await applyVerdict(context, record.data, itemKey))) return "a verdict is not yet stored; sealing waits";
				}
				return null;
			},
		}),
	},
	sweep: {
		everySeconds: 600,
		run: async (context) => {
			// Oldest first: the ones past their window, and sealing keeps the unsealed few.
			for await (const record of walkRecords<ServedData>(context, SERVED, { state: ["issued", "judged"] })) {
				if (msSince(context, record.data.servedAt) > VERDICT_WINDOW_MS) await context.features.act(SERVED, record.key, "seal");
			}
		},
	},
});
