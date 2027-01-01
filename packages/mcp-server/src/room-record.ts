/**
 * The record of what a room delivered (v1.20 HC-10 to HC-12): one `room.message` ledger note for each message a read took from a thread, once, keyed
 * by Delta's item id.
 *
 * The note says who sent what where, and when. It holds nothing of the words, not even their length or a digest, which would let a reader guess a
 * short message. They stay in the Delta thread, behind `room_read` and the task's memory scope, so a ledger reader learns nothing the scope hides.
 *
 * The ledger is the port: the recorder asks it what a thread already has and hands it what is new.
 */
import type { RoomMessage } from "./delta-rooms.ts";

export const ROOM_MESSAGE_ACTION = "room.message";
/** Every action a room writes. All are reserved: a reader trusts them by their action alone. */
export const ROOM_POST_ACTION = "room.post";
export const ROOM_POST_FAILED_ACTION = "room.post_failed";
export const ROOM_WAKE_ACTION = "room.wake";
/** A thread the watch bridge holds (HC-23), and a message of one it has dealt with. */
export const ROOM_WATCH_ACTION = "room.watch";
export const ROOM_WATCHED_ACTION = "room.watched";
/** The ledger session that lists the watched threads. */
export const ROOM_WATCH_SESSION = "room-watch";
/** The longest `room_read` waits for the record. A record that outlives it finishes on its own. */
export const ROOM_RECORD_BUDGET_MS = 2000;
/** Threads whose recorded ids are remembered; the least recently read goes first. */
export const ROOM_RECORD_THREADS_MAX = 500;
/**
 * Notes read back from a thread's chain: far more than one read returns (50 from agents and 50 typed by people). Only after a restart, and only for
 * a message followed by more than this many notes, could it be noted twice.
 */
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
}

export function roomDelivery(graphId: string, threadId: string, to: string, message: RoomMessage): RoomDelivery {
	return { action: ROOM_MESSAGE_ACTION, graph_id: graphId, thread_id: threadId, message_id: message.id, from: message.from, to, sent_at: message.sent_at };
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
	 * the ledger cannot say what it holds, nothing is written: the next read tries again, and a duplicate is never risked. Once `cutoff` aborts, the
	 * caller has stopped waiting and nothing more is appended.
	 */
	record(graphId: string, threadId: string, to: string, messages: readonly RoomMessage[], cutoff?: AbortSignal): Promise<void> {
		if (messages.length === 0) return Promise.resolve();
		const result = (this.lanes.get(threadId) ?? Promise.resolve()).then(() => this.write(graphId, threadId, to, messages, cutoff));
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

	private async write(graphId: string, threadId: string, to: string, messages: readonly RoomMessage[], cutoff?: AbortSignal): Promise<void> {
		if (cutoff?.aborted) return;
		const session = roomRecordSession(threadId);
		let ids: ReadonlySet<string> = this.known.get(threadId) ?? new Set<string>();
		if (messages.some((message) => !ids.has(message.id))) {
			// Ask whenever something looks new: another process, or this one before a restart, may have noted it.
			const stored = await this.ledger.recorded(session);
			if (stored === null) return;
			ids = new Set([...ids, ...stored]);
		}
		// Only this read's ids are kept; a later read that reaches further back asks the ledger again.
		const noted = new Set<string>();
		for (const message of messages) {
			if (!ids.has(message.id)) {
				if (cutoff?.aborted) break;
				if (!(await this.ledger.append(session, roomDelivery(graphId, threadId, to, message)))) continue;
			}
			noted.add(message.id);
		}
		this.known.delete(threadId);
		this.known.set(threadId, noted);
		while (this.known.size > ROOM_RECORD_THREADS_MAX) {
			const oldest = this.known.keys().next().value;
			if (oldest === undefined) break;
			this.known.delete(oldest);
		}
	}
}
