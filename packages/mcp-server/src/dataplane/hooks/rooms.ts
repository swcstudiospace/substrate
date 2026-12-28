/**
 * The data plane's hooks on Delta rooms and huddles (CF-THREADS-01 to 13, 20 and 23). `room_post` goes through the
 * CF-THREADS-02 outbox and `huddle_say` through the CF-THREADS-07 turn order; both send through the service's own plain
 * calls, whose replies are captured here so the caller is told what really happened.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { DELTA_ROOM_MESSAGE_MAX, type DeltaRunner } from "../../delta-rooms.ts";
import { within } from "../../fabric/gather.ts";
import { HUDDLE_TEXT_MAX } from "../../huddle.ts";
import type { RoomWatchPorts } from "../../room-watch.ts";
import { isGuestSurface, type Surface } from "../../types.ts";
import type { FeatureEngine } from "../engine/engine.ts";
import { type Actor, type FeatureRecord, walkRecords } from "../engine/types.ts";
import { ORDERED, type OrderedData } from "../features/threads/early/huddle-order.ts";
import { OUTBOX, type OutboxData } from "../features/threads/early/outbox.ts";
import { threadsRunner } from "../features/threads/early/runner.ts";
import { durableWatchPorts, leasedWatchPorts } from "../features/threads/early/watch-ports.ts";
import { FORGET, WITHHELD } from "../features/threads/late/forget.ts";
import { RETENTION } from "../features/threads/late/retention.ts";
import { WAKE } from "../features/threads/late/wake.ts";

export interface RoomReply {
	status: number;
	body: Record<string, unknown>;
}

interface Slot {
	/** The end of the outbox text whose reply is wanted; null for a huddle turn. */
	readonly marker: string | null;
	reply: RoomReply | null;
}

const capture = new AsyncLocalStorage<Slot>();

/** Called by the service's plain `room_post` with what it answered. */
export function noteRoomPost(text: unknown, reply: RoomReply): RoomReply {
	const slot = capture.getStore();
	if (slot !== undefined && slot.marker !== null && typeof text === "string" && text.endsWith(slot.marker)) slot.reply = reply;
	return reply;
}

/** Called by the service's plain `huddle_say` with what it answered. */
export function noteHuddleSay(reply: RoomReply): RoomReply {
	const slot = capture.getStore();
	if (slot !== undefined && slot.marker === null) slot.reply = reply;
	return reply;
}

const threads = (engine: FeatureEngine | null): engine is FeatureEngine => engine?.runs("threads") === true;
const actorOf = (surface: Surface): Actor => ({ surface, isOperator: false, isServer: false });

let lastSequence = 0;
/** Strictly increasing within the process; microsecond-spaced so two processes rarely collide. */
function nextSequence(): number {
	lastSequence = Math.max(Date.now() * 1000, lastSequence + 1);
	return lastSequence;
}

/** Room posts under the outbox. `direct` is the plain send, used when the outbox cannot take the message. */
export async function orderedRoomPost(engine: FeatureEngine | null, surface: Surface, input: { graph_id: string; to: string | null; text: string }, direct: () => Promise<RoomReply>): Promise<RoomReply> {
	if (!threads(engine) || isGuestSurface(surface) || input.text.trim().length > DELTA_ROOM_MESSAGE_MAX - 60) return direct();
	const actor = actorOf(surface);
	for (let attempt = 0; attempt < 3; attempt++) {
		const sequence = nextSequence();
		const slot: Slot = { marker: `[post ${surface}#${sequence}]`, reply: null };
		const made = await capture.run(slot, () => engine.create(actor, OUTBOX, { graph_id: input.graph_id, ...(input.to === null ? {} : { to: input.to }), text: input.text, sequence }));
		if (!made.ok) {
			if (made.code === "dataplane.unavailable" || made.code === "dataplane.disabled" || made.code === "dataplane.invalid-input") return direct();
			return { status: made.code === "dataplane.refused" ? 409 : 403, body: { ok: false, error: "delta-rooms-outbox", problem: made.error } };
		}
		if (made.replayed) continue;
		const current = await engine.get(actor, OUTBOX, made.record.key);
		const record = (current.ok ? current.record : made.record) as FeatureRecord<OutboxData>;
		if (record.state === "delivered") return slot.reply ?? { status: 200, body: { ok: true, graph_id: input.graph_id, message_id: record.data.message_id } };
		if (slot.reply !== null && slot.reply.status >= 400 && slot.reply.status < 500 && slot.reply.status !== 429) return slot.reply;
		if (record.state === "dead") return { status: 502, body: { ok: false, error: "delta-rooms-failed", reason: record.data.lastError } };
		return { status: 202, body: { ok: true, queued: true, graph_id: input.graph_id, outbox_id: record.key, problem: "not delivered yet; it is retried in order, do not post it again" } };
	}
	return direct();
}

/** A huddle turn taken against the durable epoch. With the store down the turn is refused and nothing is sent. */
export async function orderedHuddleSay(engine: FeatureEngine | null, surface: Surface, input: { graph_id: string; huddle_id: string; text: string }, direct: () => Promise<RoomReply>): Promise<RoomReply> {
	const words = input.text.trim();
	if (!threads(engine) || isGuestSurface(surface) || words === "" || words.length > HUDDLE_TEXT_MAX) return direct();
	const actor = actorOf(surface);
	const down: RoomReply = { status: 503, body: { ok: false, error: "huddle-unavailable", problem: "the turn order cannot be read; nothing was sent" } };
	for (let attempt = 0; attempt < 3; attempt++) {
		let found = await engine.get(actor, ORDERED, input.huddle_id);
		if (!found.ok && found.code === "dataplane.not-found") {
			const made = await engine.create(actor, ORDERED, { graph_id: input.graph_id, huddle_id: input.huddle_id });
			if (!made.ok) return made.code === "dataplane.unavailable" ? down : direct();
			found = made;
		}
		if (!found.ok) return found.code === "dataplane.unavailable" ? down : direct();
		const record = found.record as FeatureRecord<OrderedData>;
		const slot: Slot = { marker: null, reply: null };
		const said = await capture.run(slot, () => engine.features().act(ORDERED, record.key, "say", { epoch: record.data.epoch, text: words, by: surface }));
		if (said.ok) {
			if (slot.reply !== null) return slot.reply;
			return said.replayed ? { status: 200, body: { ok: true, replayed: true } } : { status: 502, body: { ok: false, error: "huddle-unsent", problem: "the turn was not sent" } };
		}
		if (said.code === "dataplane.conflict" || said.error.startsWith("stale-epoch")) continue;
		if (said.code === "dataplane.unavailable") return down;
		return { status: said.code === "dataplane.forbidden" ? 403 : 409, body: { ok: false, error: "huddle-turn", problem: said.error } };
	}
	return { status: 409, body: { ok: false, error: "huddle-turn", problem: "the huddle kept moving; try again" } };
}

/** The Delta runner the rooms client is built over. */
export function roomsRunner(engine: FeatureEngine | null, run: DeltaRunner): DeltaRunner {
	return threads(engine) ? threadsRunner(run, engine.serverContext()) : run;
}

/** The room watcher's ports with durable watches, cursors and leases. */
export function watcherPorts(engine: FeatureEngine | null, instance: string, ports: RoomWatchPorts): RoomWatchPorts {
	if (!threads(engine)) return ports;
	const context = engine.serverContext();
	return leasedWatchPorts(context, instance, durableWatchPorts(context, ports));
}

/** The refusal for a post into a sealed or expired room, or null. A store that cannot be read refuses nothing. */
export async function sealedRefusal(engine: FeatureEngine | null, graphId: string): Promise<RoomReply | null> {
	if (!threads(engine)) return null;
	try {
		const records = await engine.features().list<{ closedAt: string }>(RETENTION, { keyPrefix: `${graphId}|`, limit: 50 });
		const latest = records.reduce<FeatureRecord<{ closedAt: string }> | undefined>((best, record) => (best === undefined || record.data.closedAt > best.data.closedAt ? record : best), undefined);
		return latest?.state === "sealed" || latest?.state === "expired" ? { status: 409, body: { ok: false, error: "room-sealed", problem: "this task's room is closed" } } : null;
	} catch {
		return null;
	}
}

/** The last tombstoned message ids read per engine; they stay withheld while the store cannot be read. */
const tombstoned = new WeakMap<FeatureEngine, ReadonlySet<string>>();

export async function withholdForgotten<M extends { message_id: string; text: string }>(engine: FeatureEngine | null, messages: readonly M[]): Promise<M[]> {
	if (!threads(engine) || messages.length === 0) return [...messages];
	let gone = tombstoned.get(engine) ?? new Set<string>();
	try {
		const features = engine.features();
		const found = await Promise.all(messages.map(async (message) => ((await features.list(FORGET, { keyPrefix: `${message.message_id}|`, limit: 1 })).length > 0 ? message.message_id : null)));
		gone = new Set(found.filter((id) => id !== null));
		tombstoned.set(engine, new Set([...(tombstoned.get(engine) ?? []), ...gone]));
	} catch {
		// The cached tombstones stand.
	}
	return messages.map((message) => (gone.has(message.message_id) ? { ...message, text: WITHHELD } : message));
}

/** Whether a post may wake its recipients. Unreadable means yes: the steering queue's rate limits still apply. */
export async function mayWake(engine: FeatureEngine | null, graphId: string): Promise<boolean> {
	if (!threads(engine)) return true;
	const read = await within(() => engine.serverQuery(WAKE, "may_wake", { graph_id: graphId }), 500);
	return !(read.ok && read.value.ok && (read.value.result as { wake?: boolean }).wake === false);
}

export interface ThreadLayerReceipt {
	not_reached: readonly string[];
	complete: boolean;
	notice: string;
}

/** Adds the thread layer to a governed-forget receipt: never complete while a tombstone of this forget is not redacted. */
export async function withThreadLayer<R extends ThreadLayerReceipt>(engine: FeatureEngine | null, forgetId: string, receipt: R): Promise<Omit<R, keyof ThreadLayerReceipt> & ThreadLayerReceipt> {
	if (!threads(engine)) return receipt;
	let open: boolean;
	try {
		const mine: FeatureRecord[] = [];
		for await (const record of walkRecords<{ forgetId: string }>(engine.serverContext(), FORGET)) if (record.data.forgetId === forgetId) mine.push(record);
		if (mine.length > 0 && mine.every((record) => record.state === "redacted")) return receipt;
		open = mine.length > 0;
	} catch {
		open = true;
	}
	return {
		...receipt,
		not_reached: [...receipt.not_reached, "delta threads"],
		complete: receipt.complete && !open,
		...(open ? { notice: `${receipt.notice} Thread messages are withheld here but not confirmed removed from Delta.` } : {}),
	};
}

/** CF-THREADS-16 and 17: the handoffs offered to a surface and the asks open on it, for its session start. */
export async function threadBriefs(engine: FeatureEngine | null, surface: Surface): Promise<{ handoffs: unknown[]; asks: unknown[] } | null> {
	if (!threads(engine) || isGuestSurface(surface)) return null;
	const actor = actorOf(surface);
	const [handoffs, asks] = await Promise.all([engine.query(actor, "CF-THREADS-16", "brief"), engine.query(actor, "CF-THREADS-17", "brief")]);
	const list = (answer: typeof handoffs, field: "handoffs" | "asks"): unknown[] => {
		const found = answer.ok ? (answer.result as Partial<Record<"handoffs" | "asks", unknown[]>>)[field] : undefined;
		return found?.slice(0, 5) ?? [];
	};
	const result = { handoffs: list(handoffs, "handoffs"), asks: list(asks, "asks") };
	return result.handoffs.length === 0 && result.asks.length === 0 ? null : result;
}
