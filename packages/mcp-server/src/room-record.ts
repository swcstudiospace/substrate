/**
 * The record of what a room delivered (v1.20 HC-10 to HC-12): one `room.message` ledger note for each message a read took from a thread, once, keyed
 * by Delta's item id.
 *
 * The note says who sent what where, and when; it does not hold the words. They stay in the Delta thread, behind `room_read` and the task's memory
 * scope, so a ledger reader learns nothing the scope hides. `text_sha256` is the digest of the words as a read returns them, which ties a note to a
 * message without repeating it.
 *
 * The ledger is the port: the recorder asks it what a thread already has and hands it what is new.
 */
import { createHash } from "node:crypto";
import type { RoomMessage } from "./delta-rooms.ts";

export const ROOM_MESSAGE_ACTION = "room.message";
/** Every action a room writes. All are reserved: a reader trusts them by their action alone. */
export const ROOM_POST_ACTION = "room.post";
export const ROOM_POST_FAILED_ACTION = "room.post_failed";
export const ROOM_WAKE_ACTION = "room.wake";
/** The longest `room_read` waits for the record. A record that outlives it finishes on its own. */
export const ROOM_RECORD_BUDGET_MS = 2000;
/** Threads whose recorded ids are remembered; the least recently read goes first. */
export const ROOM_RECORD_THREADS_MAX = 500;
/** Ids remembered per thread, and notes read back from the ledger: far above the 50 newest messages a read can return. */
export const ROOM_RECORD_IDS_MAX = 500;

/** The payload of a `room.message` note. */
export interface RoomDelivery {
	action: typeof ROOM_MESSAGE_ACTION;
	graph_id: string;
	/** The thread it was delivered to. A member opens it with `delta thread show <thread_id>`; a join link is never recorded, because it grants access. */
	thread_id: string;
	message_id: string;
	from: string;
	/** The surface whose inbox holds it, or `room`. */
	to: string;
	sent_at: string | null;
	chars: number;
	text_sha256: string;
}

export function roomDelivery(graphId: string, threadId: string, to: string, message: RoomMessage): RoomDelivery {
	return { action: ROOM_MESSAGE_ACTION, graph_id: graphId, thread_id: threadId, message_id: message.id, from: message.from, to, sent_at: message.sent_at, chars: message.text.length, text_sha256: createHash("sha256").update(message.text).digest("hex") };
}

/** The ledger session that holds one thread's notes, so they verify as their own chain. */
export function roomRecordSession(threadId: string): string {
	return `room-msg:${threadId}`;
}

export interface RoomLedger {
	/** The message ids the thread's chain already holds, or null when the ledger cannot say. */
	recorded(session: string): Promise<string[] | null>;
	/** Appends one note; false when it was not stored. */
	append(session: string, delivery: RoomDelivery): Promise<boolean>;
}

export class RoomRecorder {
	private readonly known = new Map<string, Set<string>>();
	private readonly lanes = new Map<string, Promise<void>>();

	constructor(private readonly ledger: RoomLedger) {}

	/**
	 * Notes each of `messages` the thread's chain does not hold yet. One record per thread at a time, so two reads cannot both note a message. When
	 * the ledger cannot say what it holds, nothing is written: the next read tries again, and a duplicate is never risked.
	 */
	record(graphId: string, threadId: string, to: string, messages: readonly RoomMessage[]): Promise<void> {
		if (messages.length === 0) return Promise.resolve();
		const result = (this.lanes.get(threadId) ?? Promise.resolve()).then(() => this.write(graphId, threadId, to, messages));
		const settled = result.then(
			() => undefined,
			() => undefined,
		);
		this.lanes.set(threadId, settled);
		void settled.then(() => {
			if (this.lanes.get(threadId) === settled) this.lanes.delete(threadId);
		});
		return result;
	}

	private async write(graphId: string, threadId: string, to: string, messages: readonly RoomMessage[]): Promise<void> {
		const session = roomRecordSession(threadId);
		let ids = this.known.get(threadId);
		if (ids === undefined || messages.some((message) => !ids?.has(message.id))) {
			// Ask again whenever something looks new: another process, or this one before a restart, may have noted it.
			const stored = await this.ledger.recorded(session);
			if (stored === null) return;
			ids = new Set([...(ids ?? []), ...stored]);
		}
		for (const message of messages) {
			if (ids.has(message.id)) continue;
			if (await this.ledger.append(session, roomDelivery(graphId, threadId, to, message))) ids.add(message.id);
		}
		this.known.delete(threadId);
		this.known.set(threadId, new Set([...ids].slice(-ROOM_RECORD_IDS_MAX)));
		while (this.known.size > ROOM_RECORD_THREADS_MAX) {
			const oldest = this.known.keys().next().value;
			if (oldest === undefined) break;
			this.known.delete(oldest);
		}
	}
}
