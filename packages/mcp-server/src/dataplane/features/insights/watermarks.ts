/** CF-INSIGHTS-10: where each subscription's digest has been delivered to. A batch counts once its session is seen again. */
import { z } from "zod";
import type { Surface } from "../../../types.ts";
import type { DigestBatch, DigestWatermark, DurableDigestSubscription } from "../../catalogue/insights.ts";
import { action, type ActionContext, creation, feature, type FeatureModule, type FeatureRecord, type ServerContext, walkRecords } from "../../engine/types.ts";
import { type DigestEntry, type InsightsPorts, LIVE_PORTS } from "./ports.ts";
import { iso, MINUTE, NONE, nowMs, selfOrOperator, SurfaceName } from "./shared.ts";
import { activeSubscriptions, holdsGrant, SUBSCRIPTION, type SubscriptionData } from "./subscriptions.ts";

export const WATERMARK = "CF-INSIGHTS-10";
export const BATCH_SIZE = 8;
export const BACKLOG_MAX = 100;
const READ_MAX = 1000;
export const ACK_WINDOW_MS = 15 * MINUTE;

interface Batch extends DigestBatch {
	readonly offeredAt: string;
	readonly throughAt: string;
	readonly throughId: string;
}
export interface WatermarkData {
	readonly surface: string;
	readonly subscriptionKey: string;
	readonly mark: DigestWatermark;
	readonly batch: Batch | null;
}

/** Unseen entries past the watermark, oldest first; null when they cannot be read. Grants are applied by the port. */
async function unseen(context: ServerContext, ports: InsightsPorts, data: WatermarkData, after = { at: data.mark.deliveredThrough, id: data.mark.lastEntryId }): Promise<readonly DigestEntry[] | null> {
	const subscription = await context.features.get<SubscriptionData>(SUBSCRIPTION, data.subscriptionKey);
	const surface = SurfaceName.parse(data.surface);
	if (subscription === null || subscription.state !== "active" || !holdsGrant(context, surface, subscription.data.scope)) return null;
	const { scope, kinds, subjectPrefix } = subscription.data;
	try {
		return await ports.digestEntries(context.deps, surface, { scope, kinds, subjectPrefix }, after, READ_MAX);
	} catch {
		return null;
	}
}

/** Whether the offered batch's session has recorded anything since the offer. */
async function acknowledged(context: ServerContext, batch: Batch): Promise<boolean> {
	const [latest] = await context.deps.ledger({ session_id: batch.sessionId, since: batch.offeredAt, limit: 1 });
	return latest !== undefined && latest.ts > batch.offeredAt;
}

const offerInput = z.strictObject({ sessionId: z.string().min(1).max(200) });

export function watermarkModule(ports: InsightsPorts): FeatureModule {
	const lock = ({ record }: ActionContext<WatermarkData, unknown>): string => `insights.watermark:${record.key}`;
	const own = (context: ActionContext<WatermarkData, unknown>): string | null => (selfOrOperator(context.actor, context.record.data.surface) ? null : "a surface advances only its own watermark");
	const count = async (context: ActionContext<WatermarkData, unknown>): Promise<number> => (await unseen(context, ports, context.record.data))?.length ?? 0;
	const offering = (from: string, fits: (total: number) => boolean) =>
		action<WatermarkData, z.infer<typeof offerInput>>({
			from: [from],
			to: "offered",
			role: "surface",
			input: offerInput,
			lock,
			guard: async (context) => own(context) ?? (fits(await count(context)) ? null : "there is no batch of that size to offer"),
			data: async (context) => {
				const entries = (await unseen(context, ports, context.record.data)) ?? [];
				// Beyond the backlog the oldest are dropped, and the batch says how many.
				const overflow = Math.max(0, entries.length - BACKLOG_MAX);
				const offered = entries.slice(overflow, overflow + BATCH_SIZE);
				const last = offered.at(-1);
				if (last === undefined) throw new Error("the entries can no longer be read");
				const batch: Batch = { surface: context.record.data.surface, sessionId: context.input.sessionId, entryIds: offered.map((entry) => entry.id), overflow, offeredAt: iso(nowMs(context)), throughAt: last.createdAt, throughId: last.id };
				return { ...context.record.data, mark: { ...context.record.data.mark, pending: entries.length - overflow }, batch };
			},
		});
	const acking = (to: "current" | "pending", remaining: boolean) =>
		action<WatermarkData, unknown>({
			from: ["offered"],
			to,
			role: "server",
			input: NONE,
			lock,
			guard: async (context) => {
				const { batch } = context.record.data;
				if (batch === null || !(await acknowledged(context, batch))) return "the session has recorded nothing since the offer";
				const rest = await unseen(context, ports, context.record.data, { at: batch.throughAt, id: batch.throughId });
				if (rest === null) return "the entries cannot be read";
				return rest.length > 0 === remaining ? null : remaining ? "nothing remains beyond the batch" : "entries remain beyond the batch";
			},
			data: async (context) => {
				const { batch, mark } = context.record.data;
				if (batch === null) return context.record.data;
				const rest = (await unseen(context, ports, context.record.data, { at: batch.throughAt, id: batch.throughId })) ?? [];
				return { ...context.record.data, mark: { ...mark, deliveredThrough: batch.throughAt, lastEntryId: batch.throughId, pending: rest.length }, batch: null };
			},
			event: "insights.watermark.advanced",
		});
	return feature<WatermarkData>({
		id: WATERMARK,
		read: (actor, record) => selfOrOperator(actor, record.data.surface),
		create: creation<WatermarkData, { subscriptionKey: string }>({
			role: "surface",
			input: z.strictObject({ subscriptionKey: z.string().min(1).max(200) }),
			key: (input) => input.subscriptionKey,
			guard: async ({ input, actor, features }) => {
				const subscription = await features.get<SubscriptionData>(SUBSCRIPTION, input.subscriptionKey);
				return subscription !== null && selfOrOperator(actor, subscription.data.surface) ? null : "no subscription of this surface has that key";
			},
			data: async ({ input, features }) => {
				const subscription = await features.get<SubscriptionData>(SUBSCRIPTION, input.subscriptionKey);
				if (subscription === null) throw new Error("the subscription is gone");
				const { surface, scope, since } = subscription.data;
				return { surface, subscriptionKey: input.subscriptionKey, mark: { surface, scope, deliveredThrough: since, lastEntryId: "", pending: 0 }, batch: null };
			},
		}),
		actions: {
			notice: action<WatermarkData, unknown>({
				from: ["current"],
				to: "pending",
				role: "server",
				input: NONE,
				lock,
				guard: async (context) => ((await count(context)) > 0 ? null : "nothing is newer than the watermark"),
				data: async (context) => ({ ...context.record.data, mark: { ...context.record.data.mark, pending: await count(context) } }),
			}),
			overflow: action<WatermarkData, unknown>({
				from: ["pending"],
				to: "overflowed",
				role: "server",
				input: NONE,
				lock,
				guard: async (context) => ((await count(context)) > BACKLOG_MAX ? null : "the backlog holds every unseen entry"),
				event: "insights.watermark.overflowed",
			}),
			offer: offering("pending", (total) => total > 0 && total <= BACKLOG_MAX),
			serve: offering("overflowed", (total) => total > 0),
			ack: acking("current", false),
			advance: acking("pending", true),
			expire: action<WatermarkData, unknown>({
				from: ["offered"],
				to: "pending",
				role: "server",
				input: NONE,
				lock,
				guard: async (context) => {
					const { batch } = context.record.data;
					if (batch === null || nowMs(context) - Date.parse(batch.offeredAt) < ACK_WINDOW_MS) return "the acknowledgement window is still open";
					return (await acknowledged(context, batch)) ? "the session was seen after the offer" : null;
				},
				data: ({ record }) => ({ ...record.data, batch: null }),
			}),
		},
		sweep: {
			everySeconds: 120,
			run: async (context) => {
				for await (const record of walkRecords<WatermarkData>(context, WATERMARK, { state: ["current", "offered"] })) await settle(context, record.key, record.state);
			},
		},
	});
}

async function settle(context: ServerContext, key: string, state: string): Promise<void> {
	if (state === "current") await context.features.act(WATERMARK, key, "notice");
	else if (state === "offered") {
		for (const move of ["ack", "advance", "expire"]) if ((await context.features.act(WATERMARK, key, move)).ok) return;
	}
}

export interface BriefDigestBatch {
	readonly entries: readonly DigestEntry[];
	/** Older unseen entries the backlog no longer holds. */
	readonly dropped: number;
	/** The watermarks could not be read: use the 24 hour window and say it may repeat. */
	readonly fallback: boolean;
}

/** The digest a brief for this session carries: what its surface's subscriptions have not delivered yet. */
export async function digestBatchFor(context: ServerContext, surface: Surface, sessionId: string, ports: InsightsPorts = LIVE_PORTS, until = Number.POSITIVE_INFINITY): Promise<BriefDigestBatch> {
	try {
		const entries: DigestEntry[] = [];
		let dropped = 0;
		for (const { key, subscription } of await activeSubscriptions(context, surface)) {
			const made = await context.features.create<WatermarkData>(WATERMARK, { subscriptionKey: key });
			if (!made.ok) throw new Error(made.error);
			let record: FeatureRecord<WatermarkData> | null = made.record;
			await settle(context, key, record.state);
			record = await context.features.get<WatermarkData>(WATERMARK, key);
			// Past the brief's budget nothing more is offered: a batch the brief cannot carry would be acknowledged unread.
			if (performance.now() >= until) break;
			// A pending watermark over the backlog overflows first.
			if (record?.state === "pending") await context.features.act(WATERMARK, key, "overflow");
			record = await context.features.get<WatermarkData>(WATERMARK, key);
			if (record?.state !== "pending" && record?.state !== "overflowed") continue;
			const offered: Awaited<ReturnType<typeof context.features.act<WatermarkData>>> = await context.features.act<WatermarkData>(WATERMARK, key, record.state === "pending" ? "offer" : "serve", { sessionId });
			const batch = offered.ok ? offered.record.data.batch : null;
			if (batch === null) continue;
			const read = await readBatch(context, ports, surface, subscription, offered.ok ? offered.record.data : null);
			entries.push(...read.filter((entry) => batch.entryIds.includes(entry.id)));
			dropped += batch.overflow;
		}
		return { entries, dropped, fallback: false };
	} catch {
		return { entries: [], dropped: 0, fallback: true };
	}
}

async function readBatch(context: ServerContext, ports: InsightsPorts, surface: Surface, subscription: DurableDigestSubscription, data: WatermarkData | null): Promise<readonly DigestEntry[]> {
	if (data === null) return [];
	const { scope, kinds, subjectPrefix } = subscription;
	const read = await ports.digestEntries(context.deps, surface, { scope, kinds, subjectPrefix }, { at: data.mark.deliveredThrough, id: data.mark.lastEntryId }, READ_MAX);
	if (read === null) throw new Error("the entries cannot be read");
	return read;
}
