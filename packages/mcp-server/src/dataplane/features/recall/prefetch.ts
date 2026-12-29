/** CF-RECALL-06 and 07: predicted follow-ups are warmed, and a brief with no live recall falls back to the warm snapshot. */
import { z } from "zod";
import { RECALL_INTENTS } from "../../../brief-recall-intent.ts";
import type { Surface } from "../../../types.ts";
import type { RecallFallbackServe, RecallFollowUpPrediction, RecallWarmFallback, RecallWarmResult } from "../../catalogue/recall.ts";
import { action, creation, feature, walkRecords, type ServerContext } from "../../engine/types.ts";
import { digest, msSince, ports, recallVisibility, SURFACE_SCHEMA } from "./shared.ts";

export const WARM = "CF-RECALL-06";
export const FALLBACK = "CF-RECALL-07";
export const WARM_BUDGET_MS = 60_000;
export const WARM_TTL_MS = 300_000;
export const HIT_RATE_FLOOR = 0.2;
export const HIT_RATE_MIN_SAMPLES = 10;
export interface WarmData extends RecallFollowUpPrediction {
	readonly caller: z.infer<typeof SURFACE_SCHEMA>;
	readonly epoch: number;
	readonly predictedAt: string;
	readonly warm?: RecallWarmResult;
}

const normalize = (query: string): string => query.replace(/\s+/g, " ").trim().toLowerCase();
// The recall cache is keyed by repository too, so a warmed answer for one is none for another.
const warmKey = (caller: string, intent: string, query: string, repo: string | undefined, epoch: number): string => `${caller}|${intent}|${digest(normalize(query), repo ?? "")}|${epoch}`;

async function epochOf(context: ServerContext): Promise<number | null> {
	const read = ports(context).memoryEpoch;
	return read === undefined ? null : read.call(context.deps.substrate).catch(() => null);
}

/** Consumed over every warmed entry of a lane that has ended. Null below the sample floor. */
async function laneHitRate(context: ServerContext, lane: string): Promise<number | null> {
	let ended = 0;
	let consumed = 0;
	for await (const record of walkRecords<WarmData>(context, WARM, { state: ["consumed", "expired"] })) {
		if (record.data.lane !== lane || record.data.warm === undefined) continue;
		ended += 1;
		if (record.state === "consumed") consumed += 1;
	}
	return ended < HIT_RATE_MIN_SAMPLES ? null : consumed / ended;
}

/** A recall by `caller` that hit the warmed cache key at the same epoch consumes the warmed entry. */
export async function consumeWarm(context: ServerContext, search: { caller: string; intent: string; query: string; repo?: string | undefined }): Promise<boolean> {
	const epoch = await epochOf(context);
	if (epoch === null) return false;
	const reply = await context.features.act(WARM, warmKey(search.caller, search.intent, search.query, search.repo, epoch), "consume", { caller: search.caller, epoch });
	return reply.ok && !reply.replayed;
}

export const warmModule = feature<WarmData>({
	id: WARM,
	read: (actor, record) => actor.surface === record.data.caller,
	create: creation({
		role: "server",
		input: z.object({
			caller: SURFACE_SCHEMA,
			lane: z.string().min(1).max(64),
			intent: z.enum(RECALL_INTENTS),
			query: z.string().min(1).max(200),
			observedTransitions: z.number().int().min(1),
			epoch: z.number().int().min(0),
			repo: z.string().max(200).optional(),
		}),
		key: (input) => warmKey(input.caller, input.intent, input.query, input.repo, input.epoch),
		repo: (input) => input.repo,
		data: ({ input, deps }) => ({
			caller: input.caller,
			lane: input.lane,
			intent: input.intent,
			query: input.query,
			queryDigest: digest(normalize(input.query)),
			observedTransitions: input.observedTransitions,
			epoch: input.epoch,
			predictedAt: deps.now().toISOString(),
		}),
		effect: async ({ record, features }) => {
			await features.act(WARM, record.key, "warm");
		},
	}),
	actions: {
		warm: action({
			from: ["predicted"],
			to: "warmed",
			role: "server",
			input: z.object({}),
			// The search runs under the predicting caller's own grants and fills that caller's cache entry.
			guard: async (context) => {
				const { data, repo } = context.record;
				const rate = await laneHitRate(context, data.lane);
				if (rate !== null && rate < HIT_RATE_FLOOR) return "warming for this lane is stopped: its hit rate is below the floor";
				if ((await epochOf(context)) !== data.epoch) return "the cache is down or a memory write moved the epoch";
				const warm = ports(context).warmRecall;
				if (warm === undefined) return "no warm-up leg is wired";
				const reply = await warm.call(context.deps.substrate, data.query, data.caller, repo);
				return reply.degraded ? "a recall plane is degraded; a partial answer is not cached" : null;
			},
			data: ({ record, deps }) => ({ ...record.data, warm: { cacheKey: record.key, epoch: record.data.epoch, warmedAt: deps.now().toISOString() } }),
			event: "recall.prefetch.warmed",
		}),
		consume: action({
			from: ["warmed"],
			to: "consumed",
			role: "server",
			input: z.object({ caller: SURFACE_SCHEMA, epoch: z.number().int().min(0) }),
			guard: async (context) => {
				const { data } = context.record;
				if (context.input.caller !== data.caller) return "the entry was warmed for another caller";
				if (context.input.epoch !== data.epoch || (await epochOf(context)) !== data.epoch) return "the epoch moved";
				return data.warm === undefined || msSince(context, data.warm.warmedAt) > WARM_TTL_MS ? "the cache entry lapsed" : null;
			},
			data: ({ record, deps }) => ({ ...record.data, ...(record.data.warm === undefined ? {} : { warm: { ...record.data.warm, consumedAt: deps.now().toISOString() } }) }),
			event: "recall.prefetch.consumed",
		}),
		expire: action({
			from: ["predicted", "warmed"],
			to: "expired",
			role: "server",
			input: z.object({}),
			guard: async (context) => {
				const { data } = context.record;
				const epoch = await epochOf(context);
				if (epoch !== null && epoch !== data.epoch) return null;
				if (data.warm !== undefined) return msSince(context, data.warm.warmedAt) > WARM_TTL_MS ? null : "the cache entry is live";
				if (msSince(context, data.predictedAt) > WARM_BUDGET_MS) return null;
				const rate = await laneHitRate(context, data.lane);
				return rate !== null && rate < HIT_RATE_FLOOR ? null : "the warm budget has not passed";
			},
			event: "recall.prefetch.expired",
		}),
	},
	sweep: {
		everySeconds: 60,
		run: async (context) => {
			for await (const record of walkRecords<WarmData>(context, WARM, { state: ["predicted", "warmed"] })) {
				const expired = await context.features.act(WARM, record.key, "expire");
				if (!expired.ok && record.state === "predicted") await context.features.act(WARM, record.key, "warm");
			}
		},
	},
});

export interface FallbackLine {
	readonly text: string;
	readonly entryId?: string;
}

export interface FallbackData extends RecallWarmFallback {
	readonly surface: Surface;
	readonly lines: readonly FallbackLine[];
	readonly serve?: RecallFallbackServe;
}

const LINES = z.array(z.object({ text: z.string().min(1).max(480), entryId: z.string().min(1).max(256).optional() })).min(1).max(3);
const SERVE = z.object({ surface: SURFACE_SCHEMA, repo: z.string().max(200), briefId: z.string().min(1).max(128), liveOutcome: z.enum(["cold", "dropped_by_cap", "error"]) });

const ttlMs = (context: ServerContext): number => context.deps.config.briefRecall.ttlS * 1000;

/** Why these lines may not be served, or null. A line that cannot be checked against its source entry is not served. */
async function forgottenRefusal(context: ServerContext, lines: readonly FallbackLine[], reader: { surface: Surface; repo: string }): Promise<string | null> {
	const index = context.deps.substrate.index;
	const ids = lines.flatMap((line) => (line.entryId === undefined ? [] : [line.entryId]));
	if (index === null || ids.length !== lines.length) return "the forgotten check cannot run";
	try {
		const markers = await index.memoryMarkers(ids);
		if (!ids.every((id) => markers.get(id) === null)) return "a line's source entry is forgotten or superseded";
		const visible = await recallVisibility(context, reader);
		for (const id of ids) {
			const entry = await index.readEntry(id);
			if (entry === null || !visible(entry)) return "a line's source entry is held, retracted or out of the reader's scope";
		}
		return null;
	} catch {
		return "the forgotten check cannot run";
	}
}

/** The fallback lines a brief whose live recall returned nothing carries, labelled with their age; empty when none may be served. */
export async function composeFallback(context: ServerContext, request: z.input<typeof SERVE>): Promise<string[]> {
	const [record] = await context.features.list<FallbackData>(FALLBACK, { keyPrefix: `${request.surface}|${request.repo}|`, state: ["held", "serving"], limit: 1 });
	if (record === undefined) return [];
	const age = msSince(context, record.data.snapshotAt);
	if (age > ttlMs(context)) return [];
	if (record.state === "held") {
		const served = await context.features.act<FallbackData>(FALLBACK, record.key, "serve", request);
		if (!served.ok) {
			await context.features.act(FALLBACK, record.key, "refuse");
			return [];
		}
	} else if ((await forgottenRefusal(context, record.data.lines, record.data)) !== null) return [];
	return record.data.lines.map((line) => `${line.text} (warm snapshot, ${Math.round(age / 1000)}s old)`);
}

export const fallbackModule = feature<FallbackData>({
	id: FALLBACK,
	read: (actor, record) => actor.surface === record.data.surface,
	create: creation({
		role: "server",
		input: z.object({ surface: SURFACE_SCHEMA, repo: z.string().max(200), bank: z.string().min(1).max(64), snapshotAt: z.iso.datetime(), lines: LINES }),
		key: (input) => `${input.surface}|${input.repo}|${input.snapshotAt}`,
		repo: (input) => input.repo,
		guard: ({ input }) => (input.bank.endsWith(input.surface) ? null : "lines are restricted to the surface's own bank"),
		data: ({ input }) => ({
			surface: input.surface,
			repo: input.repo,
			bank: input.bank,
			snapshotAt: input.snapshotAt,
			lines: input.lines.map((line) => (line.entryId === undefined ? { text: line.text } : { text: line.text, entryId: line.entryId })),
			lineDigests: input.lines.map((line) => digest(line.text)),
		}),
	}),
	actions: {
		serve: action({
			from: ["held"],
			to: "serving",
			role: "server",
			input: SERVE,
			guard: async (context) => {
				const { data } = context.record;
				if (context.input.surface !== data.surface || context.input.repo !== data.repo) return "the snapshot belongs to another surface or repository";
				if (msSince(context, data.snapshotAt) > ttlMs(context)) return "the snapshot is past its TTL";
				return forgottenRefusal(context, data.lines, data);
			},
			data: (context) => ({ ...context.record.data, serve: { briefId: context.input.briefId, liveOutcome: context.input.liveOutcome, ageSeconds: Math.round(msSince(context, context.record.data.snapshotAt) / 1000) } }),
			event: "recall.fallback.served",
		}),
		restore: action({
			from: ["serving"],
			to: "held",
			role: "server",
			input: z.object({}),
		}),
		refuse: action({
			from: ["held"],
			to: "refused",
			role: "server",
			input: z.object({}),
			guard: async (context) => ((await forgottenRefusal(context, context.record.data.lines, context.record.data)) === null ? "the lines pass the forgotten check" : null),
			event: "recall.fallback.refused",
		}),
		renew: action({
			from: ["refused"],
			to: "held",
			role: "server",
			input: z.object({ snapshotAt: z.iso.datetime(), lines: LINES }),
			guard: async (context) => {
				if (context.input.snapshotAt <= context.record.data.snapshotAt) return "the snapshot is not newer";
				return forgottenRefusal(context, context.input.lines as readonly FallbackLine[], context.record.data);
			},
			data: ({ record, input }) => ({ ...record.data, snapshotAt: input.snapshotAt, lines: input.lines as readonly FallbackLine[], lineDigests: input.lines.map((line) => digest(line.text)) }),
		}),
		expire: action({
			from: ["held", "serving"],
			to: "expired",
			role: "server",
			input: z.object({}),
			guard: (context) => (msSince(context, context.record.data.snapshotAt) > 2 * ttlMs(context) ? null : "the snapshot is not twice its TTL old"),
		}),
	},
	sweep: {
		everySeconds: 300,
		run: async (context) => {
			for await (const record of walkRecords<FallbackData>(context, FALLBACK, { state: ["held", "serving"] })) await context.features.act(FALLBACK, record.key, "expire");
		},
	},
});
