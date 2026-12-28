/**
 * A huddle (v1.20 HC-30 to HC-33): a bounded conversation in a task's Delta room, with a question, named surfaces, a deadline and a turn limit, that
 * ends in a summary. It is a Graph Phase Continuum node (ADR 0028): `active` while it runs, `held` once its deadline or turn limit is reached,
 * `landed` when it is closed. The kernel phase machine decides which moves are legal, whatever `SUBSTRATE_GPC` is set to. It never restarts itself.
 *
 * Its history is its own ledger notes, one chain per Graph ID, not `loop.transition` events: a huddle is not a phase of the task's work and must not
 * show up in the task's loop views. The notes hold no words; the words are room posts.
 *
 * One huddle per task at a time, so the newest notes always hold the whole of the current one.
 *
 * Pure: reading, writing and delivering are the service's.
 */
import { createPhaseNode } from "@continuum/kernel";
import { envFlag } from "./env-flag.ts";
import type { SurfaceWake, WakeReceipt } from "./room-wake.ts";
import { isGuestSurface } from "./types.ts";

export type HuddleMode = "off" | "on";

/** `SUBSTRATE_HUDDLE`: off unless `1`, `true`, `yes` or `on` (case- and space-insensitive). */
export function parseHuddleMode(raw: string | undefined): HuddleMode {
	return envFlag(raw) ? "on" : "off";
}

export const HUDDLE_OPENED_ACTION = "huddle.opened";
export const HUDDLE_TURN_ACTION = "huddle.turn";
export const HUDDLE_HELD_ACTION = "huddle.held";
export const HUDDLE_CLOSED_ACTION = "huddle.closed";
/** Whom a delivered question (turn 0) or turn woke, and why not the others. */
export const HUDDLE_WAKE_ACTION = "huddle.wake";
/** The most wake receipts a huddle answers, newest first. */
export const HUDDLE_WAKES_MAX = 20;

export const HUDDLE_MINUTES_DEFAULT = 30;
export const HUDDLE_MINUTES_MAX = 240;
/** A guest's huddle takes a task's only slot on a graph of ours, so it may hold it for less. */
export const HUDDLE_GUEST_MINUTES_MAX = 30;
export const HUDDLE_TURNS_DEFAULT = 12;
export const HUDDLE_TURNS_MAX = 40;
/** The most of a question, turn or summary: a room message less the line the service puts above it. */
export const HUDDLE_TEXT_MAX = 3600;
/** Notes read back from a task's chain: several times what one huddle can write. */
export const HUDDLE_RECORDS_MAX = 200;

/** The ledger session that holds one task's huddle notes. */
export function huddleSession(graphId: string): string {
	return `huddle:${graphId}`;
}

export type HeldReason = "deadline" | "turn-limit";

/** One post's wake receipt as the fold answers it: `noticed` is the receipt's count of sessions holding a notice (the receipt's own `woken`, renamed here so a huddle's `woken` means only a turn taken). */
export type HuddleWake = Omit<WakeReceipt, "woken"> & { turn: number; at: string; noticed?: number };

export interface Huddle {
	huddle_id: string;
	graph_id: string;
	opened_by: string;
	/** Every surface that may speak, the opener included. */
	participants: string[];
	opened_at: string;
	deadline_at: string;
	max_turns: number;
	/** The Delta thread of the task's room as it was when the huddle opened; null when Delta could not say. */
	room_thread: string | null;
	turns: number;
	state: "active" | "held" | "landed";
	/** Why it is or was held; null when it never was. */
	held_reason: HeldReason | null;
	closed_by: string | null;
	/** The id of the note that closed it, the source its summary is kept under; null while open. */
	closed_event: string | null;
	/** How many addressed surfaces have actually woken: taken a turn in this huddle. Delivery and a queued notice never count. A guest participant's turn counts toward `turns` but never here: a guest has no sessions to wake and is never named in `turned_by`, so no reply leaks that a guest took part by turning. */
	woken: number;
	/** The surfaces counted in `woken`, in the order they first took a turn. The opener and every guest surface are never among them. */
	turned_by: string[];
	/** The newest {@link HUDDLE_WAKES_MAX} wake receipts, newest first. */
	wakes: HuddleWake[];
}

/** A ledger note as the fold reads it. */
export interface HuddleNote {
	id: string;
	payload?: Record<string, unknown> | undefined;
}

const text = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);

function opened(payload: Record<string, unknown>): Omit<Huddle, "turns" | "state" | "held_reason" | "closed_by" | "closed_event" | "woken" | "turned_by" | "wakes"> | null {
	const id = text(payload["huddle_id"]);
	const graph = text(payload["graph_id"]);
	const by = text(payload["opened_by"]);
	const at = text(payload["opened_at"]);
	const deadline = text(payload["deadline_at"]);
	const participants = payload["participants"];
	const max = payload["max_turns"];
	if (id === null || graph === null || by === null || at === null || deadline === null || Number.isNaN(Date.parse(at)) || Number.isNaN(Date.parse(deadline))) return null;
	if (!Array.isArray(participants) || typeof max !== "number" || !Number.isInteger(max) || max < 1 || max > HUDDLE_TURNS_MAX) return null;
	const names = participants.filter((name): name is string => typeof name === "string");
	if (!names.includes(by)) return null;
	return { huddle_id: id, graph_id: graph, opened_by: by, participants: names, opened_at: at, deadline_at: deadline, max_turns: max, room_thread: text(payload["room_thread"]) };
}

function wake(payload: Record<string, unknown>): HuddleWake | null {
	const { turn, at, surfaces } = payload;
	if (typeof turn !== "number" || typeof at !== "string" || !Array.isArray(surfaces)) return null;
	// New receipts name the count `noticed`; the notes phase 141 wrote name it `woken`. Both are sessions noticed, never a turn taken.
	const noticed = typeof payload["noticed"] === "number" ? payload["noticed"] : payload["woken"];
	// A guest surface has no line in a receipt: drop one a note written before that filtering carries, as receipt() now does on write.
	const lines = (surfaces as SurfaceWake[]).filter((line) => line !== null && typeof line === "object" && !isGuestSurface(line.surface));
	return { turn, at, ...(typeof noticed === "number" ? { noticed } : {}), surfaces: lines };
}

/**
 * The task's newest huddle as its notes tell it, or null when there is none. The order the notes are given in does not matter. A note whose move the
 * kernel refuses (a second close, a hold after a close) changes nothing.
 */
export function foldHuddle(notes: readonly HuddleNote[]): Huddle | null {
	let found: ReturnType<typeof opened> = null;
	let openedEvent = "";
	for (const note of notes) {
		if (note.payload?.["action"] !== HUDDLE_OPENED_ACTION) continue;
		const next = opened(note.payload);
		if (next !== null && (found === null || next.opened_at > found.opened_at)) {
			found = next;
			openedEvent = note.id;
		}
	}
	if (found === null) return null;
	const mine = notes.filter((note) => note.payload?.["huddle_id"] === found.huddle_id);
	const of = (action: string) => mine.filter((note) => note.payload?.["action"] === action);
	const held = of(HUDDLE_HELD_ACTION)[0];
	const closed = of(HUDDLE_CLOSED_ACTION)[0];

	const node = createPhaseNode({ nodeId: `${found.graph_id}/${found.huddle_id}`, title: found.huddle_id, owner: found.graph_id });
	node.send({ type: "ACTIVATE", at: found.opened_at });
	const heldReason = held?.payload?.["reason"] === "turn-limit" ? "turn-limit" : held === undefined ? null : "deadline";
	if (heldReason !== null) node.send({ type: "HOLD", at: found.deadline_at, reason: heldReason });
	if (closed !== undefined) {
		const at = text(closed.payload?.["closed_at"]) ?? found.deadline_at;
		// A held huddle is closed by an explicit call, not restarted: the resume and the landing are one move.
		if (node.state() === "held") node.send({ type: "RESUME", at });
		node.send({ type: "LAND", at, evidenceRef: `event:${openedEvent}` });
	}
	const state = node.state();
	// By turn, so a note stored twice is one receipt.
	const byTurn = new Map<number, HuddleWake>();
	for (const note of of(HUDDLE_WAKE_ACTION)) {
		const receipt = note.payload === undefined ? null : wake(note.payload);
		if (receipt !== null) byTurn.set(receipt.turn, receipt);
	}
	const wakes = [...byTurn.values()].sort((a, b) => b.turn - a.turn).slice(0, HUDDLE_WAKES_MAX);
	// Woken is a turn taken by an addressed surface, counted from the turn notes alone: a wake receipt can only say a notice was
	// queued, and a surface with no resident session to consume it was never woken however many notices it holds.
	const turnNotes = of(HUDDLE_TURN_ACTION).sort((a, b) => (typeof a.payload?.["turn"] === "number" ? a.payload["turn"] : 0) - (typeof b.payload?.["turn"] === "number" ? b.payload["turn"] : 0));
	const turnedBy: string[] = [];
	for (const note of turnNotes) {
		const by = text(note.payload?.["by"]);
		if (by !== null && by !== found.opened_by && !isGuestSurface(by) && found.participants.includes(by) && !turnedBy.includes(by)) turnedBy.push(by);
	}
	return {
		...found,
		// By number, so a note stored twice is one turn.
		turns: new Set(turnNotes.map((note) => note.payload?.["turn"])).size,
		state: state === "landed" || state === "held" ? state : "active",
		held_reason: heldReason,
		closed_by: state === "landed" ? text(closed?.payload?.["closed_by"]) : null,
		closed_event: state === "landed" ? (closed?.id ?? null) : null,
		woken: turnedBy.length,
		turned_by: turnedBy,
		wakes,
	};
}

/** Why an active huddle must now be held, or null. */
export function huddleDue(huddle: Huddle, now: number): HeldReason | null {
	if (huddle.state !== "active") return null;
	if (now >= Date.parse(huddle.deadline_at)) return "deadline";
	return huddle.turns >= huddle.max_turns ? "turn-limit" : null;
}

/** The huddle as it stands at `now`: one past its limits reads as held whether or not a note says so yet. */
export function huddleAsOf(huddle: Huddle, now: number): Huddle {
	const due = huddleDue(huddle, now);
	return due === null ? huddle : { ...huddle, state: "held", held_reason: due };
}

/** A count in `[1, max]` from a caller's value, or the default when none was given; null when the value is not one. */
export function huddleCount(value: unknown, fallback: number, max: number): number | null {
	if (value === undefined || value === null) return fallback;
	return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= max ? value : null;
}
