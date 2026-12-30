/** CF-EVENTS-02: finds ledger events the stream never received and publishes them again under their announcement id. */
import { z } from "zod";
import { announcement } from "../../../event-outbox.ts";
import { FABRIC_STREAM } from "../../../planes/nats.ts";
import { type EventKind, isGuestSurface } from "../../../types.ts";
import type { EventGap, EventWatermark } from "../../catalogue/events.ts";
import { action, type ActionContext, creation, feature, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import type { BrokerSource } from "./broker.ts";
import { digest, messageOf, NONE } from "./util.ts";

export const GAP = "CF-EVENTS-02";
export const RECONCILE_INTERVAL_MS = 60_000;
export const REPAIR_RETRY_BUDGET = 3;
/** Events one pass examines. */
export const PASS_LIMIT = 200;
/** Events younger than this may still be on their way through the outbox. */
const SETTLE_MS = 30_000;
const LOOKBACK_MS = 3_600_000;
const SKEW_MS = 60_000;
/** The server announces nothing with the outbox off, so then no stored event is missing from the stream. */
const OUTBOX_OFF = "the event outbox is off (SUBSTRATE_EVENT_OUTBOX), so nothing is owed to the stream";

interface Missing {
	readonly id: string;
	readonly kind: EventKind;
	readonly ts: string;
}

export interface GapData {
	readonly watermark: EventWatermark;
	/** The ledger cursor after the last verified page. */
	readonly cursor: string | null;
	readonly gap: EventGap | null;
	readonly pending: readonly Missing[];
	readonly brokerEpoch: number;
}

interface Scan {
	readonly missing: Missing[];
	readonly lastAt: string;
	readonly lastId: string;
	readonly cursor: string | null;
}

export function gapModule(broker: BrokerSource): FeatureModule {
	/** Consecutive refused repair passes, per stream. */
	const refusals = new Map<string, number>();
	/** What a guard read, for the data step of the same move, and where a repair leaves the watermark. */
	const scans = new Map<string, Scan>();

	const scan = async (context: ServerContext, data: GapData): Promise<Scan> => {
		if (!context.deps.config.eventOutbox.enabled) throw new Error(OUTBOX_OFF);
		const page = await context.deps.substrate.queryEvents({
			since: data.watermark.lastLedgerAt,
			until: new Date(context.deps.now().getTime() - SETTLE_MS).toISOString(),
			order: "asc",
			limit: PASS_LIMIT,
			...(data.cursor === null ? {} : { after: data.cursor }),
		});
		if (page.error !== undefined) throw new Error(`the ledger could not be read: ${page.error}`);
		const first = page.events[0];
		const last = page.events.at(-1);
		if (first === undefined || last === undefined) return { missing: [], lastAt: data.watermark.lastLedgerAt, lastId: data.watermark.lastPublishedId, cursor: data.cursor };
		const since = new Date(Date.parse(first.ts) - SKEW_MS).toISOString();
		// A guest's event is never announced (the server's own rule), so it is not missing.
		const owed = page.events.filter((event) => !isGuestSurface(event.surface));
		const found = owed.length === 0 ? new Set<string>() : await (await broker(context.deps)).announcedIds(since, new Set(owed.map((event) => event.id)));
		return {
			missing: owed.filter((event) => !found.has(event.id)).map(({ id, kind, ts }) => ({ id, kind, ts })),
			lastAt: last.ts,
			lastId: last.id,
			cursor: page.next_cursor ?? data.cursor,
		};
	};

	const advance = (context: ActionContext<GapData, unknown>, to: Pick<Scan, "lastAt" | "lastId" | "cursor">): GapData => ({
		...context.record.data,
		watermark: { ...context.record.data.watermark, lastLedgerAt: to.lastAt, lastPublishedId: to.lastId, checkedAt: context.deps.now().toISOString() },
		cursor: to.cursor,
		pending: [],
	});

	const publishPending = async (context: ActionContext<GapData, unknown>): Promise<string | null> => {
		if (!context.deps.config.eventOutbox.enabled) return OUTBOX_OFF;
		try {
			const port = await broker(context.deps);
			for (const event of context.record.data.pending) {
				const note = announcement(event);
				await port.publish(note.subject, JSON.stringify(note.payload), note.dedupeKey);
			}
			refusals.delete(context.record.key);
			return null;
		} catch (cause) {
			refusals.set(context.record.key, (refusals.get(context.record.key) ?? 0) + 1);
			return `the broker refused the republish: ${messageOf(cause)}`;
		}
	};

	return feature<GapData>({
		id: GAP,
		create: creation<GapData, { stream: string }>({
			role: "operator",
			input: z.object({ stream: z.string().min(1).max(100).default(FABRIC_STREAM) }),
			key: (input) => input.stream,
			data: ({ input, deps }) => ({
				watermark: { stream: input.stream, lastLedgerAt: new Date(deps.now().getTime() - LOOKBACK_MS).toISOString(), lastPublishedId: "", checkedAt: new Date(0).toISOString() },
				cursor: null,
				gap: null,
				pending: [],
				brokerEpoch: 0,
			}),
		}),
		actions: {
			scan: action<GapData, unknown>({
				from: ["aligned"],
				to: "scanning",
				role: "server",
				input: NONE,
				guard: async (context) => {
					const { watermark, brokerEpoch } = context.record.data;
					if (context.deps.now().getTime() - Date.parse(watermark.checkedAt) >= RECONCILE_INTERVAL_MS) return null;
					try {
						return (await broker(context.deps)).epoch() === brokerEpoch ? "the reconcile interval has not elapsed and the broker has not reconnected" : null;
					} catch {
						return "the reconcile interval has not elapsed";
					}
				},
				data: async (context) => {
					let { brokerEpoch } = context.record.data;
					try {
						brokerEpoch = (await broker(context.deps)).epoch();
					} catch {
						// The scan that follows reports the broker; the epoch only triggers early passes.
					}
					return { ...context.record.data, brokerEpoch };
				},
			}),
			verify: action<GapData, unknown>({
				from: ["scanning"],
				to: "aligned",
				role: "server",
				input: NONE,
				guard: async (context) => {
					try {
						const result = await scan(context, context.record.data);
						if (result.missing.length > 0) return `${result.missing.length} stored events are missing from the stream`;
						scans.set(context.record.key, result);
						return null;
					} catch (cause) {
						return `the scan could not finish: ${messageOf(cause)}`;
					}
				},
				data: (context) => {
					const result = scans.get(context.record.key);
					if (result === undefined) throw new Error("no verified scan for this move");
					return { ...advance(context, result), gap: null };
				},
			}),
			detect: action<GapData, unknown>({
				from: ["scanning"],
				to: "repairing",
				role: "server",
				input: NONE,
				guard: async (context) => {
					try {
						const result = await scan(context, context.record.data);
						if (result.missing.length === 0) return "every stored event is on the stream";
						scans.set(context.record.key, result);
						return null;
					} catch (cause) {
						return `the scan could not finish: ${messageOf(cause)}`;
					}
				},
				data: (context) => {
					const result = scans.get(context.record.key);
					const first = result?.missing[0];
					const last = result?.missing.at(-1);
					if (result === undefined || first === undefined || last === undefined) throw new Error("no scanned gap for this move");
					const missing = result.missing.map((event) => event.id);
					return { ...context.record.data, pending: result.missing, gap: { gapId: `gap-${digest(missing).slice(0, 16)}`, from: first.ts, to: last.ts, missing, republished: 0 } };
				},
				event: "events.gap.detected",
			}),
			repair: action<GapData, unknown>({
				from: ["repairing"],
				to: "aligned",
				role: "server",
				input: NONE,
				// Publishing happens here so that the move is never made for events the broker did not take; the message id makes it safe to repeat.
				guard: publishPending,
				data: (context) => {
					const { data } = context.record;
					const result = scans.get(context.record.key);
					const gap = data.gap === null ? null : { ...data.gap, republished: data.pending.length };
					// After a restart the page is scanned again from the old cursor, which finds it delivered.
					return { ...advance(context, result ?? { lastAt: data.watermark.lastLedgerAt, lastId: data.watermark.lastPublishedId, cursor: data.cursor }), gap };
				},
				event: "events.gap.repaired",
			}),
			give_up: action<GapData, unknown>({
				from: ["repairing"],
				to: "failed",
				role: "server",
				input: NONE,
				guard: ({ record }) => ((refusals.get(record.key) ?? 0) >= REPAIR_RETRY_BUDGET ? null : "the retry budget is not spent"),
			}),
			recover: action<GapData, unknown>({
				from: ["failed"],
				to: "scanning",
				role: "server",
				input: NONE,
				guard: async (context) => {
					try {
						await (await broker(context.deps)).streamState();
						refusals.delete(context.record.key);
						return null;
					} catch (cause) {
						return `the broker has not recovered: ${messageOf(cause)}`;
					}
				},
			}),
		},
		sweep: {
			everySeconds: 15,
			run: async (context) => {
				if (!context.deps.config.eventOutbox.enabled) return;
				const stream = context.deps.config.fabricDataplane.natsStream ?? FABRIC_STREAM;
				const existing = await context.features.get<GapData>(GAP, stream);
				if (existing === null) await context.features.create(GAP, { stream });
				const current = await context.features.get<GapData>(GAP, stream);
				if (current === null) return;
				let { state } = current;
				if (state === "failed" && (await context.features.act(GAP, stream, "recover")).ok) state = "scanning";
				if (state === "aligned" && (await context.features.act(GAP, stream, "scan")).ok) state = "scanning";
				if (state === "scanning") {
					if ((await context.features.act(GAP, stream, "verify")).ok) return;
					if ((await context.features.act(GAP, stream, "detect")).ok) state = "repairing";
				}
				if (state === "repairing" && !(await context.features.act(GAP, stream, "repair")).ok) await context.features.act(GAP, stream, "give_up");
			},
		},
	});
}
