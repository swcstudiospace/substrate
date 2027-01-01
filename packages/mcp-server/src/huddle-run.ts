/**
 * Running a huddle (v1.20 HC-31 to HC-33) over ports: the task's huddle notes, delivery through the task's room, and memory. The service supplies the
 * ports and has already decided that the caller may use the room.
 *
 * One move per task at a time (HC-32): a second turn waits for the first to be noted and delivered, so turns never overtake each other. A move is
 * noted before anything is sent, so a failure can only waste a turn, never add one. The order is kept inside one process, which is what runs a ledger.
 */
import { randomBytes } from "node:crypto";
import {
	foldHuddle,
	HUDDLE_CLOSED_ACTION,
	HUDDLE_HELD_ACTION,
	HUDDLE_OPENED_ACTION,
	HUDDLE_TURN_ACTION,
	HUDDLE_WAKE_ACTION,
	type Huddle,
	type HuddleNote,
	huddleAsOf,
	huddleDue,
} from "./huddle.ts";
import type { SurfaceWake, WakeReceipt } from "./room-wake.ts";
import { isGuestSurface } from "./types.ts";

export interface HuddleReply {
	status: number;
	body: Record<string, unknown>;
}

export interface HuddlePorts {
	/** The task's huddle notes, or null when the ledger cannot say. */
	notes(graphId: string): Promise<HuddleNote[] | null>;
	/** Appends one note and answers its event id, or null when it was not stored. */
	note(graphId: string, summary: string, payload: Record<string, unknown>): Promise<string | null>;
	/** Sends `words` through the room as `from`, to one inbox or to the room, noticing only `wake`. `huddleId`, when given, makes the notice a huddle notice that names the call that answers it; `huddle === "closed"` (the closing summary) instead gets a closed-huddle notice naming no call, since a landed huddle takes no turn. */
	post(graphId: string, from: string, to: string | null, words: string, wake: readonly string[], huddleId?: string, huddle?: "closed"): Promise<HuddleReply & { receipt?: WakeReceipt }>;
	/** The room's thread id, or null when Delta cannot say. */
	thread(graphId: string, surface: string): Promise<string | null>;
	/** Keeps the summary as task memory and answers what became of it. */
	remember(graphId: string, surface: string, huddleId: string, summary: string, sourceEvent: string): Promise<string>;
}

const refuse = (status: number, error: string, problem: string, more: Record<string, unknown> = {}): HuddleReply => ({ status, body: { ok: false, error, problem, ...more } });
const unreadable = () => refuse(503, "huddle-unreadable", "the ledger could not say what the task's huddle is, so nothing was changed");
const unrecorded = () => refuse(503, "huddle-unrecorded", "the ledger did not store the move, so it was not made");
/** Whether `surface` is one of ours acting on a huddle a guest opened, which it may end or replace whoever was asked. */
const overGuest = (huddle: Huddle, surface: string) => isGuestSurface(huddle.opened_by) && !isGuestSurface(surface);

export class HuddleRunner {
	private readonly lanes = new Map<string, Promise<unknown>>();

	constructor(
		private readonly ports: HuddlePorts,
		private readonly now: () => number = Date.now,
		private readonly newId: () => string = () => `hd-${randomBytes(8).toString("hex")}`,
	) {}

	private lane<T>(graphId: string, work: () => Promise<T>): Promise<T> {
		const result = (this.lanes.get(graphId) ?? Promise.resolve()).then(work);
		const settled = result.then(
			() => undefined,
			() => undefined,
		);
		this.lanes.set(graphId, settled);
		void settled.then(() => {
			if (this.lanes.get(graphId) === settled) this.lanes.delete(graphId);
		});
		return result;
	}

	private async current(graphId: string): Promise<{ huddle: Huddle | null } | null> {
		const notes = await this.ports.notes(graphId);
		return notes === null ? null : { huddle: foldHuddle(notes) };
	}

	/** The named huddle for `surface`, or why it cannot be moved. */
	private async mine(graphId: string, huddleId: string, surface: string, closing = false): Promise<{ huddle: Huddle } | HuddleReply> {
		const read = await this.current(graphId);
		if (read === null) return unreadable();
		const { huddle } = read;
		if (huddle === null || huddle.huddle_id !== huddleId) return refuse(404, "huddle-unknown", "that is not the task's current huddle");
		if (!huddle.participants.includes(surface) && !(closing && overGuest(huddle, surface))) return refuse(403, "huddle-not-participant", "this surface is not in the huddle");
		// Whoever closed it may close it again: that sends the summary once more, which is how a send that was missed or cut short is made good.
		if (huddle.state === "landed" && !(closing && huddle.closed_by === surface)) return refuse(409, "huddle-closed", "the huddle is closed");
		return { huddle };
	}

	/** Notes that a huddle reached a limit. The huddle reads as held either way, so a note the ledger refuses is left for the next move. */
	private async hold(huddle: Huddle, reason: "deadline" | "turn-limit"): Promise<void> {
		await this.ports.note(huddle.graph_id, `huddle ${huddle.huddle_id}: held, ${reason}`, { action: HUDDLE_HELD_ACTION, huddle_id: huddle.huddle_id, reason }).catch(() => null);
	}

	/**
	 * Notes a delivered post's wake receipt and answers what the caller's reply says of it: nothing for a guest, who is never told of our sessions.
	 * The post is made by now, so a note the ledger refuses changes nothing else.
	 */
	private async receipt(graphId: string, surface: string, huddleId: string, turn: number, receipt: WakeReceipt | undefined): Promise<{ noticed?: number; surfaces?: SurfaceWake[] }> {
		if (receipt === undefined) return {};
		// The note names the count `noticed`: on a huddle, `woken` is a turn taken, and a receipt can only prove a notice was queued.
		// A guest surface has no line in a receipt: never store or return one, whatever the port handed back.
		const surfaces = receipt.surfaces.filter((line) => !isGuestSurface(line.surface));
		// Addressed to nobody (a sole guest's turn, or only guest surfaces): no receipt to store or answer, so `wakes` stays clean.
		if (surfaces.length === 0) return {};
		await this.ports.note(graphId, `huddle ${huddleId}: wake at turn ${turn}`, { action: HUDDLE_WAKE_ACTION, huddle_id: huddleId, turn, at: new Date(this.now()).toISOString(), ...(receipt.woken === undefined ? {} : { noticed: receipt.woken }), surfaces }).catch(() => null);
		return isGuestSurface(surface) ? {} : { ...(receipt.woken === undefined ? {} : { noticed: receipt.woken }), surfaces };
	}

	open(input: { graphId: string; surface: string; question: string; participants: readonly string[]; minutes: number; turns: number }): Promise<HuddleReply> {
		const { graphId, surface, question, participants, minutes, turns } = input;
		return this.lane(graphId, async () => {
			const read = await this.current(graphId);
			if (read === null) return unreadable();
			const before = read.huddle;
			// A new huddle replaces the old one, which could then never be closed: a guest does not replace one of ours before its summary is kept.
			if (before !== null && before.state !== "landed" && isGuestSurface(surface) && !isGuestSurface(before.opened_by)) return refuse(409, "huddle-open", `the task's huddle is ${before.opened_by}'s and not closed yet`, { huddle_id: before.huddle_id });
			if (before !== null && before.state === "active") {
				const due = huddleDue(before, this.now());
				// One of ours takes the slot from a guest's running huddle.
				if (due !== null) await this.hold(before, due);
				else if (!overGuest(before, surface)) return refuse(409, "huddle-open", "the task already has an open huddle", { huddle_id: before.huddle_id });
			}
			const id = this.newId();
			const openedAt = this.now();
			const deadline = new Date(openedAt + minutes * 60_000).toISOString();
			const everyone = [...new Set([surface, ...participants])];
			// Noted so a status poll can read the room without asking Delta to create it. Empty threads are all this makes: nothing is sent yet.
			const room = await this.ports.thread(graphId, surface).catch(() => null);
			const event = await this.ports.note(graphId, `huddle ${id}: opened by ${surface}`, {
				...(room === null ? {} : { room_thread: room }),
				action: HUDDLE_OPENED_ACTION,
				huddle_id: id,
				graph_id: graphId,
				opened_by: surface,
				participants: everyone,
				opened_at: new Date(openedAt).toISOString(),
				deadline_at: deadline,
				max_turns: turns,
			});
			if (event === null) return unrecorded();
			const others = everyone.filter((name) => name !== surface);
			const words = `Huddle ${id} opened by ${surface} with ${others.join(", ")}, until ${deadline}, at most ${turns} turns. Speak with huddle_say (graph_id ${graphId}, huddle_id ${id}).\n\n${question}`;
			const sent = await this.ports.post(graphId, surface, null, words, others, id);
			// A new huddle has woken nobody: the count grows only when an addressed surface takes a turn.
			const woken = isGuestSurface(surface) ? {} : { woken: 0, turned_by: [] as string[] };
			return { status: 200, body: { ok: true, huddle_id: id, graph_id: graphId, participants: everyone, deadline_at: deadline, max_turns: turns, delivered: sent.status === 200, ...(sent.status === 200 ? { ...woken, ...(await this.receipt(graphId, surface, id, 0, sent.receipt)) } : { ...woken, reason: sent.body["reason"] ?? sent.body["error"] }) } };
		});
	}

	say(input: { graphId: string; surface: string; huddleId: string; words: string }): Promise<HuddleReply> {
		const { graphId, surface, huddleId, words } = input;
		return this.lane(graphId, async () => {
			const found = await this.mine(graphId, huddleId, surface);
			if (!("huddle" in found)) return found;
			const { huddle } = found;
			const due = huddleDue(huddle, this.now());
			if (due !== null) await this.hold(huddle, due);
			const reason = due ?? (huddle.state === "held" ? huddle.held_reason : null);
			if (reason !== null) return refuse(409, "huddle-held", `the huddle is held (${reason}): close it with huddle_close`, { reason });
			const turn = huddle.turns + 1;
			if ((await this.ports.note(graphId, `huddle ${huddleId}: turn ${turn} by ${surface}`, { action: HUDDLE_TURN_ACTION, huddle_id: huddleId, turn, by: surface })) === null) return unrecorded();
			const sent = await this.ports.post(graphId, surface, null, `Huddle ${huddleId}, turn ${turn} of ${huddle.max_turns}:\n\n${words}`, huddle.participants.filter((name) => name !== surface), huddleId);
			// Mirror foldHuddle exactly, so this reply and the next status agree: only a non-opener, non-guest participant counts.
			const turnedBy = [...huddle.turned_by];
			if (surface !== huddle.opened_by && !isGuestSurface(surface) && huddle.participants.includes(surface) && !turnedBy.includes(surface)) turnedBy.push(surface);
			const woken = isGuestSurface(surface) ? {} : { woken: turnedBy.length, turned_by: turnedBy };
			// The post's own wake fields never ride along: on failure they would leak a guest caller a count, and a non-guest one a stale count.
			const { woken: _sentWoken, turned_by: _sentTurnedBy, noticed: _sentNoticed, surfaces: _sentSurfaces, ...failure } = sent.body;
			if (sent.status !== 200) return { status: sent.status, body: { ...failure, turn, turns_left: huddle.max_turns - turn, ...woken } };
			return { status: 200, body: { ok: true, huddle_id: huddleId, turn, turns_left: huddle.max_turns - turn, ...woken, ...(await this.receipt(graphId, surface, huddleId, turn, sent.receipt)) } };
		});
	}

	close(input: { graphId: string; surface: string; huddleId: string; summary: string }): Promise<HuddleReply> {
		const { graphId, surface, huddleId, summary } = input;
		return this.lane(graphId, async () => {
			const found = await this.mine(graphId, huddleId, surface, true);
			if (!("huddle" in found)) return found;
			const huddle = huddleAsOf(found.huddle, this.now());
			// Closing decides what task memory keeps, and a guest's close keeps nothing: it never closes a huddle one of ours opened.
			if (isGuestSurface(surface) && !isGuestSurface(huddle.opened_by)) return refuse(403, "huddle-not-opener", `a guest may not close a huddle ${huddle.opened_by} opened`);
			// While it runs, ending it is the opener's call (or ours, of a guest's); once held, any participant may, so an absent opener strands nothing.
			if (huddle.state === "active" && huddle.opened_by !== surface && !overGuest(huddle, surface)) return refuse(403, "huddle-not-opener", `only ${huddle.opened_by} may close the huddle while it is open`);
			let event = huddle.closed_event;
			if (event === null) {
				const due = huddleDue(found.huddle, this.now());
				if (due !== null) await this.hold(found.huddle, due);
				event = await this.ports.note(graphId, `huddle ${huddleId}: closed by ${surface}`, { action: HUDDLE_CLOSED_ACTION, huddle_id: huddleId, closed_by: surface, closed_at: new Date(this.now()).toISOString() });
				if (event === null) return unrecorded();
			}
			const thread = await this.ports.thread(graphId, surface).catch(() => null);
			const why = huddle.held_reason === null ? "" : ` after it was held (${huddle.held_reason})`;
			const words = `Huddle ${huddleId} closed by ${surface}${why}.${thread === null ? "" : ` The exchange is in Delta thread ${thread}.`}\n\nSummary, in ${surface}'s own words:\n${summary}`;
			const missed: string[] = [];
			for (const name of huddle.participants.filter((participant) => participant !== surface)) {
				const sent = await this.ports.post(graphId, surface, name, words, [name], huddleId, "closed");
				if (sent.status !== 200) missed.push(name);
			}
			const memory = await this.ports.remember(graphId, surface, huddleId, words, event).catch(() => "failed");
			return { status: 200, body: { ok: true, huddle_id: huddleId, state: "landed", thread_id: thread, missed, memory } };
		});
	}

	async status(graphId: string, surface: string): Promise<HuddleReply> {
		const read = await this.current(graphId);
		if (read === null) return unreadable();
		if (read.huddle === null) return { status: 200, body: { ok: true, graph_id: graphId, huddle: null } };
		const huddle = huddleAsOf(read.huddle, this.now());
		const { woken: _, wakes: __, turned_by: ___, ...unwaked } = huddle;
		return { status: 200, body: { ok: true, graph_id: graphId, huddle: isGuestSurface(surface) ? unwaked : huddle } };
	}
}
