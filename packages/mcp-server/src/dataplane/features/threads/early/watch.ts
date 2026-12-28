/** CF-THREADS-04 and 05: the durable set of watched threads, and the lease that gives each one a single watching instance. */
import { z } from "zod";
import { ROOM_WATCH_BACKOFF_MAX_MS, ROOM_WATCH_BACKOFF_MIN_MS, ROOM_WATCH_THREADS_MAX } from "../../../../room-watch.ts";
import type { DurableWatch, WatcherLease } from "../../../catalogue/threads.ts";
import { action, creation, feature, type FeatureApi, query, type ServerContext, walkRecords } from "../../../engine/types.ts";
import { graphClosed } from "./bindings.ts";
import { idSchema, surfaceSchema } from "./shared.ts";

export const WATCHES = "CF-THREADS-04";
export const LEASES = "CF-THREADS-05";
export const LEASE_TTL_MS = 60_000;
export const LIVE_WATCH_STATES = ["armed", "polling", "backing-off"] as const;

export type WatchData = Omit<DurableWatch, "state"> & {
	baselined: boolean;
	attempt: number;
	nextPollAt: string;
	lastActiveAt: string;
	retiredReason: "graph-closed" | "evicted" | null;
};

/** `at` only tells one move from a repeat of it. */
const stepSchema = z.object({ at: z.number().int() });
type Step = z.infer<typeof stepSchema>;
const successSchema = stepSchema.extend({ cursor_item_id: idSchema.optional(), baselined: z.boolean().optional() });
const retireSchema = z.object({ reason: z.enum(["graph-closed", "evicted"]) });

async function evictOverflow(features: FeatureApi, newest: string): Promise<void> {
	const live = await features.list<WatchData>(WATCHES, { state: LIVE_WATCH_STATES, limit: 500 });
	const idle = live.filter((record) => record.state === "armed" && record.key !== newest).sort((a, b) => a.data.lastActiveAt.localeCompare(b.data.lastActiveAt));
	for (const record of idle.slice(0, Math.max(0, live.length - ROOM_WATCH_THREADS_MAX))) await features.act(WATCHES, record.key, "retire", { reason: "evicted" });
}

export const watchModule = feature<WatchData>({
	id: WATCHES,
	create: creation({
		role: "server",
		input: z.object({ graph_id: idSchema, thread_id: idSchema, to: surfaceSchema.nullable() }),
		key: (input) => input.thread_id,
		guard: ({ deps }) => (deps.config.deltaRooms.operators.length > 0 ? null : "watching is armed only when operators are configured"),
		data: ({ input, deps }): WatchData => {
			const now = deps.now().toISOString();
			return { graphId: input.graph_id, threadId: input.thread_id, to: input.to, cursorItemId: null, backoffMs: 0, baselined: false, attempt: 0, nextPollAt: now, lastActiveAt: now, retiredReason: null };
		},
		effect: ({ features, record }) => evictOverflow(features, record.key),
	}),
	actions: {
		poll: action<WatchData, Step>({
			from: ["armed"],
			to: "polling",
			role: "server",
			input: stepSchema,
			guard: ({ record, deps }) => (deps.now().getTime() >= Date.parse(record.data.nextPollAt) ? null : "the poll is not due"),
		}),
		succeed: action<WatchData, z.infer<typeof successSchema>>({
			from: ["polling"],
			to: "armed",
			role: "server",
			input: successSchema,
			data: ({ record, input, deps }) => {
				const cursor = input.cursor_item_id ?? record.data.cursorItemId;
				return {
					...record.data,
					cursorItemId: cursor,
					baselined: record.data.baselined || input.baselined === true,
					attempt: 0,
					backoffMs: 0,
					lastActiveAt: cursor === record.data.cursorItemId ? record.data.lastActiveAt : deps.now().toISOString(),
				};
			},
		}),
		fail: action<WatchData, Step>({
			from: ["polling"],
			to: "backing-off",
			role: "server",
			input: stepSchema,
			data: ({ record, deps }) => {
				const backoffMs = Math.min(ROOM_WATCH_BACKOFF_MAX_MS, ROOM_WATCH_BACKOFF_MIN_MS * 2 ** record.data.attempt);
				return { ...record.data, backoffMs, attempt: record.data.attempt + 1, nextPollAt: new Date(deps.now().getTime() + backoffMs).toISOString() };
			},
		}),
		resume: action<WatchData, Step>({
			from: ["backing-off"],
			to: "polling",
			role: "server",
			input: stepSchema,
			guard: ({ record, deps }) => (deps.now().getTime() >= Date.parse(record.data.nextPollAt) ? null : "the backoff has not elapsed"),
		}),
		retire: action<WatchData, z.infer<typeof retireSchema>>({
			from: ["armed"],
			to: "retired",
			role: "server",
			input: retireSchema,
			guard: async (context) => {
				if (context.input.reason === "graph-closed") return (await graphClosed(context, context.record.data.graphId)) ? null : "the graph is not closed";
				const live = await context.features.list(WATCHES, { state: LIVE_WATCH_STATES, limit: 500 });
				return live.length > ROOM_WATCH_THREADS_MAX ? null : "the watch set is not full";
			},
			data: ({ record, input }) => ({ ...record.data, retiredReason: input.reason }),
		}),
	},
	queries: {
		stats: query({
			role: "operator",
			input: z.object({}),
			run: async (context) => {
				let evicted = 0;
				for await (const record of walkRecords<WatchData>(context, WATCHES, { state: "retired" })) if (record.data.retiredReason === "evicted") evicted += 1;
				const live = await context.features.list(WATCHES, { state: LIVE_WATCH_STATES, limit: 500 });
				return { watching: live.length, evicted };
			},
		}),
	},
	sweep: {
		everySeconds: 60,
		run: async (context) => {
			for await (const record of walkRecords<WatchData>(context, WATCHES, { state: "armed" })) {
				if (await graphClosed(context, record.data.graphId)) await context.features.act(WATCHES, record.key, "retire", { reason: "graph-closed" });
			}
		},
	},
	observedEvents: ["room.watch", "room.watched"],
});

export type LeaseData = WatcherLease;

const claimSchema = z.object({ holder: idSchema, epoch: z.number().int().min(1) });
type Claim = z.infer<typeof claimSchema>;

const expiry = ({ deps }: ServerContext): string => new Date(deps.now().getTime() + LEASE_TTL_MS).toISOString();
const lapsed = (context: ServerContext, data: LeaseData): boolean => context.deps.now().getTime() >= Date.parse(data.expiresAt);

/** The epoch under which `holder` now owns the thread's watch, or null when another instance does. */
export async function claimLease(context: ServerContext, threadId: string, holder: string): Promise<number | null> {
	const { features } = context;
	await features.create(LEASES, { thread_id: threadId });
	let record = await features.get<LeaseData>(LEASES, threadId);
	if (record === null) return null;
	if (record.state === "held") {
		if (!lapsed(context, record.data)) return record.data.holder === holder ? record.data.epoch : null;
		await features.act(LEASES, threadId, "expire", { epoch: record.data.epoch });
		record = await features.get<LeaseData>(LEASES, threadId);
		if (record === null) return null;
	}
	const epoch = record.data.epoch + 1;
	const moved = await features.act(LEASES, threadId, record.state === "free" ? "claim" : "takeover", { holder, epoch });
	return moved.ok ? epoch : null;
}

/** False when the holder's epoch is no longer the current, unexpired one. */
export async function renewLease(context: ServerContext, threadId: string, holder: string, epoch: number): Promise<boolean> {
	const renewed = await context.features.act(LEASES, threadId, "renew", { holder, epoch });
	if (renewed.ok) return true;
	if (renewed.code !== "dataplane.conflict") return false;
	// Another renewal by this holder may have moved the record first.
	const record = await context.features.get<LeaseData>(LEASES, threadId);
	return record?.state === "held" && record.data.holder === holder && record.data.epoch === epoch && !lapsed(context, record.data);
}

export const leaseModule = feature<LeaseData>({
	id: LEASES,
	create: creation({
		role: "server",
		input: z.object({ thread_id: idSchema }),
		key: (input) => input.thread_id,
		data: ({ input, deps }): LeaseData => ({ threadId: input.thread_id, holder: "", epoch: 0, expiresAt: deps.now().toISOString() }),
	}),
	actions: {
		claim: action<LeaseData, Claim>({
			from: ["free"],
			to: "held",
			role: "server",
			input: claimSchema,
			guard: ({ record, input }) => (input.epoch === record.data.epoch + 1 ? null : "stale epoch"),
			data: (context) => ({ ...context.record.data, holder: context.input.holder, epoch: context.input.epoch, expiresAt: expiry(context) }),
			event: "room.watch.leased",
		}),
		renew: action<LeaseData, Claim>({
			from: ["held"],
			to: "held",
			// Each call is a renewal of its own, though its input never changes.
			repeat: "move",
			role: "server",
			input: claimSchema,
			guard: (context) => {
				const { data } = context.record;
				if (context.input.holder !== data.holder || context.input.epoch !== data.epoch) return "stale epoch";
				return lapsed(context, data) ? "the lease has expired" : null;
			},
			data: (context) => ({ ...context.record.data, expiresAt: expiry(context) }),
		}),
		expire: action<LeaseData, { epoch: number }>({
			from: ["held"],
			to: "expired",
			role: "server",
			input: z.object({ epoch: z.number().int() }),
			guard: (context) => (context.input.epoch === context.record.data.epoch && lapsed(context, context.record.data) ? null : "the lease has not expired"),
		}),
		takeover: action<LeaseData, Claim>({
			from: ["expired"],
			to: "held",
			role: "server",
			input: claimSchema,
			// The former holder may take it back: its old epoch is dead either way.
			guard: ({ record, input }) => (input.epoch === record.data.epoch + 1 ? null : "stale epoch"),
			data: (context) => ({ ...context.record.data, holder: context.input.holder, epoch: context.input.epoch, expiresAt: expiry(context) }),
			event: "room.watch.leased",
		}),
	},
	sweep: {
		everySeconds: 30,
		run: async (context) => {
			for await (const record of walkRecords<LeaseData>(context, LEASES, { state: "held" })) {
				if (lapsed(context, record.data)) await context.features.act(LEASES, record.key, "expire", { epoch: record.data.epoch });
			}
		},
	},
});
