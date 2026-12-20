/**
 * Durable consumer checkpoints (Substrate "Guaranteeing the telling" G7): each registered consumer's position in the ledger is a recorded fact, not a habit.
 *
 * A consumer that has taken everything up to a cursor says so (`consumer_checkpoint`); after death, resuming is a lookup (`consumer_resume`) that hands back the cursor to
 * pass to `events_query` as `after`. The position only moves forward on the consumer's own word. Going back (a replay) is a governed act: an operator resets it with a
 * reason, and the reset is a note too. Both kinds of note sit on the consumer's own chain (`consumer-checkpoint:<surface>:<name>`), attributed, chained and kept with the
 * ledger, so who moved a position and why is one bounded read.
 *
 * Pure: the cursor parse and ordering, the chain name and the fold of checkpoint and reset notes into the current position test without a service.
 */
import { redact } from "./redact.ts";

export const CONSUMER_CHECKPOINT_ACTION = "consumer.checkpoint";
export const CONSUMER_RESET_ACTION = "consumer.reset";
export const CHECKPOINT_READ_LIMIT = 200;
export const RESET_REASON_MIN = 8;
export const RESET_REASON_MAX = 240;

export function checkpointSession(surface: string, name: string): string {
	return `consumer-checkpoint:${surface}:${name}`;
}

export interface Cursor {
	ts: string;
	id: string;
}

const ID_RE = /^[A-Za-z0-9_-]{1,200}$/;

/** `<iso ts>|<event id>`, as `events_query` writes `next_cursor`. A timestamp that does not round-trip through the ISO form is refused. */
export function parseCursor(value: unknown): Cursor | null {
	if (typeof value !== "string") return null;
	const at = value.lastIndexOf("|");
	if (at <= 0) return null;
	const ts = value.slice(0, at);
	const id = value.slice(at + 1);
	const parsed = new Date(ts);
	if (Number.isNaN(parsed.getTime()) || parsed.toISOString() !== ts || !ID_RE.test(id)) return null;
	return { ts, id };
}

/** Negative when `a` is before `b` in (ts, id) order, 0 when equal, positive after. */
export function compareCursor(a: Cursor, b: Cursor): number {
	if (a.ts !== b.ts) return a.ts < b.ts ? -1 : 1;
	return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function formatCursor(cursor: Cursor): string {
	return `${cursor.ts}|${cursor.id}`;
}

export interface PositionRow {
	surface: string;
	ts: string;
	payload: Record<string, unknown>;
}

export interface Position {
	/** The cursor to pass as `after`, or null to read from the start. */
	cursor: string | null;
	kind: "checkpoint" | "reset" | "none";
	at: string | null;
	checkpoints: number;
	resets: number;
	reset?: { by: string; reason: string };
}

/**
 * The consumer's current position. `rows` must be oldest first in chain order. A checkpoint counts only when its writer is the consumer's own surface (a note another
 * surface put on this chain is ignored); a reset counts when it names this consumer and carries a reason. The last counted note wins, and a reset to `null` is the start.
 */
export function foldPosition(rows: readonly PositionRow[], consumerSurface: string, name: string): Position {
	const position: Position = { cursor: null, kind: "none", at: null, checkpoints: 0, resets: 0 };
	for (const row of rows) {
		const { action } = row.payload;
		if (action === CONSUMER_CHECKPOINT_ACTION) {
			const cursor = parseCursor(row.payload.cursor);
			if (row.surface !== consumerSurface || row.payload.name !== name || cursor === null) continue;
			position.cursor = formatCursor(cursor);
			position.kind = "checkpoint";
			position.at = row.ts;
			position.checkpoints += 1;
			delete position.reset;
		} else if (action === CONSUMER_RESET_ACTION) {
			const { to_cursor, reason, consumer_surface } = row.payload;
			const cursor = to_cursor === null ? null : parseCursor(to_cursor);
			if (row.payload.name !== name || consumer_surface !== consumerSurface || typeof reason !== "string" || reason.length === 0 || (to_cursor !== null && cursor === null)) continue;
			position.cursor = cursor === null ? null : formatCursor(cursor);
			position.kind = "reset";
			position.at = row.ts;
			position.resets += 1;
			position.reset = { by: row.surface, reason };
		}
	}
	return position;
}

export type CheckpointDecision = { ok: true; deduplicated: boolean } | { ok: false; error: "checkpoint-regression"; problem: string };

/** Whether a consumer may move to `next` from `current`: forward or equal. A step back is a replay, and replays are an operator's reset. */
export function decideCheckpoint(current: string | null, next: Cursor): CheckpointDecision {
	if (current === null) return { ok: true, deduplicated: false };
	const held = parseCursor(current);
	if (held === null) return { ok: true, deduplicated: false };
	const order = compareCursor(next, held);
	if (order === 0) return { ok: true, deduplicated: true };
	if (order < 0) return { ok: false, error: "checkpoint-regression", problem: "a checkpoint does not move backwards; replaying is an operator's governed reset" };
	return { ok: true, deduplicated: false };
}

export function cleanReason(reason: unknown): string | null {
	if (typeof reason !== "string" || reason.trim().length < RESET_REASON_MIN) return null;
	return redact(reason.trim()).slice(0, RESET_REASON_MAX);
}
