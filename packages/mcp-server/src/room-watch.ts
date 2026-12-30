/**
 * The watch bridge (v1.20 HC-23): a held `delta thread watch` on the room threads the service has used, so that a message which did not arrive
 * through `room_post` (typed by a person, or sent from a thread directly) still notices its recipients, for agents that do not run inside Delta.
 * A new message leads to the room notice, which carries the Graph ID and none of the words.
 *
 * What was noticed is kept by the port (the ledger), so a restart neither repeats a notice nor loses the messages sent while the service was down:
 * the replayed history is new from the last message already noted. A thread watched for the first time is a baseline, noticing nothing. A notice
 * goes out before its message is noted, so a crash between the two repeats it rather than loses it.
 */

/** The most threads held at once, one Delta CLI process each; the least recently used is dropped. */
export const ROOM_WATCH_THREADS_MAX = 32;
export const ROOM_WATCH_BACKOFF_MIN_MS = 1_000;
export const ROOM_WATCH_BACKOFF_MAX_MS = 60_000;

export interface WatchedThread {
	graphId: string;
	threadId: string;
	/** The surface whose inbox the thread is, or null for the room. */
	to: string | null;
}

export interface WatchedMessage {
	id: string;
	/** The sender the notice names. */
	from: string;
}

export interface WatchSink {
	message(message: WatchedMessage): void;
	/** The history is replayed; what follows is new. */
	live(): void;
}

export interface RoomWatchPorts {
	/** Holds the thread's stream until it ends or `signal` aborts. */
	watch(thread: WatchedThread, sink: WatchSink, signal: AbortSignal): Promise<void>;
	/** The threads watched before, newest first; null when that cannot be read. */
	threads(): Promise<WatchedThread[] | null>;
	remember(thread: WatchedThread): Promise<boolean>;
	/** The message ids already dealt with, and whether the thread has had its baseline; null when that cannot be read. */
	seen(threadId: string): Promise<{ baselined: boolean; ids: readonly string[] } | null>;
	/** Notes one message as dealt with; a null id notes that the baseline is complete. */
	mark(thread: WatchedThread, messageId: string | null): Promise<boolean>;
	/** Queues the room notice; false when it is not known to have been done, so it is tried again. */
	notice(thread: WatchedThread, from: string): Promise<boolean>;
	delay(ms: number, signal: AbortSignal): Promise<void>;
	log(line: string): void;
}

export class RoomWatcher {
	private readonly held = new Map<string, AbortController>();
	private readonly running = new Set<Promise<void>>();
	private readonly stopping = new AbortController();

	constructor(private readonly ports: RoomWatchPorts) {}

	/** Watch a thread from now on, and after a restart. */
	follow(thread: WatchedThread): void {
		this.hold(thread, false);
	}

	/** Watch again what was watched before the restart, waiting for the record to be readable. */
	async resume(): Promise<void> {
		const signal = this.stopping.signal;
		for (let attempt = 0; !signal.aborted; attempt += 1) {
			const threads = await this.ports.threads().catch(() => null);
			if (threads !== null) {
				// Oldest first, so the newest are the last to be dropped; a thread already held by a newer call stays as it is.
				for (const thread of threads.slice(0, ROOM_WATCH_THREADS_MAX).reverse()) if (!this.held.has(thread.threadId)) this.hold(thread, true);
				return;
			}
			this.ports.log("the watched threads cannot be read yet");
			await this.ports.delay(backoff(attempt), signal);
		}
	}

	/** Ends every watch and waits for the work in hand. */
	async stop(): Promise<void> {
		this.stopping.abort();
		for (const controller of this.held.values()) controller.abort();
		this.held.clear();
		await Promise.all(this.running);
	}

	private hold(thread: WatchedThread, remembered: boolean): void {
		if (this.stopping.signal.aborted) return;
		const known = this.held.get(thread.threadId);
		if (known !== undefined) {
			this.held.delete(thread.threadId);
			this.held.set(thread.threadId, known);
			return;
		}
		const controller = new AbortController();
		this.held.set(thread.threadId, controller);
		for (const [id, oldest] of this.held) {
			if (this.held.size <= ROOM_WATCH_THREADS_MAX) break;
			oldest.abort();
			this.held.delete(id);
			this.ports.log(`no longer watching thread ${id}: more than ${ROOM_WATCH_THREADS_MAX} are in use`);
		}
		const run = this.keep(thread, remembered, controller.signal).finally(() => this.running.delete(run));
		this.running.add(run);
	}

	/** One thread's watch, reconnected with backoff until it is dropped. */
	private async keep(thread: WatchedThread, remembered: boolean, signal: AbortSignal): Promise<void> {
		let registered = remembered;
		let attempt = 0;
		while (!signal.aborted) {
			try {
				registered ||= await this.ports.remember(thread);
				if (!registered) this.ports.log(`thread ${thread.threadId} is not recorded, so a restart would not watch it`);
				await this.connect(thread, signal, () => {
					attempt = 0;
				});
			} catch (cause) {
				if (!signal.aborted) this.ports.log(`watch of thread ${thread.threadId} failed: ${cause instanceof Error ? cause.message : String(cause)}`);
			}
			if (signal.aborted) return;
			await this.ports.delay(backoff(attempt), signal);
			attempt += 1;
		}
	}

	private async connect(thread: WatchedThread, signal: AbortSignal, healthy: () => void): Promise<void> {
		const seen = await this.ports.seen(thread.threadId);
		if (seen === null) throw new Error("the ledger cannot say what was already noticed");
		const known = new Set(seen.ids);
		const cut = new AbortController();
		const backlog: WatchedMessage[] = [];
		let live = false;
		let failed = false;
		let work: Promise<void> = Promise.resolve();
		// In order, one step at a time; after a step that did not finish nothing later is noted, so the reconnect finds it all again.
		const then = (step: () => Promise<boolean>): void => {
			work = work.then(async () => {
				if (failed || signal.aborted) return;
				if (await step().catch(() => false)) healthy();
				else {
					failed = true;
					this.ports.log(`thread ${thread.threadId}: a new message was not dealt with; reconnecting`);
					cut.abort();
				}
			});
		};
		try {
			await this.ports.watch(
				thread,
				{
					message: (message) => {
						if (live) then(() => this.deliver(thread, [message]));
						else backlog.push(message);
					},
					live: () => {
						live = true;
						if (seen.baselined) then(() => this.deliver(thread, unseen(backlog, known)));
						else then(() => this.baseline(thread, backlog));
					},
				},
				AbortSignal.any([signal, cut.signal]),
			);
		} finally {
			await work;
		}
	}

	private async baseline(thread: WatchedThread, messages: readonly WatchedMessage[]): Promise<boolean> {
		for (const message of messages) if (!(await this.ports.mark(thread, message.id))) return false;
		return this.ports.mark(thread, null);
	}

	/** One notice per sender for the batch: an unread notice already says what a second would. */
	private async deliver(thread: WatchedThread, messages: readonly WatchedMessage[]): Promise<boolean> {
		const noticed = new Set<string>();
		for (const message of messages) {
			if (!noticed.has(message.from)) {
				if (!(await this.ports.notice(thread, message.from))) return false;
				noticed.add(message.from);
			}
			if (!(await this.ports.mark(thread, message.id))) return false;
		}
		return true;
	}
}

/** What of a replayed history is new: everything after the last message already noted, so a bounded record never turns old history new. */
function unseen(messages: readonly WatchedMessage[], known: ReadonlySet<string>): WatchedMessage[] {
	return messages.slice(messages.findLastIndex((message) => known.has(message.id)) + 1);
}

function backoff(attempt: number): number {
	return Math.min(ROOM_WATCH_BACKOFF_MAX_MS, ROOM_WATCH_BACKOFF_MIN_MS * 2 ** attempt);
}
