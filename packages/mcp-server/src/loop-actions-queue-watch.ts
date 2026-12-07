/**
 * The work-order queue's wake path (Muse Code Actions programme,
 * design §7): event-driven draining, never polling.
 *
 * The Postgres driver NOTIFYs {@link ACTIONS_QUEUE_NOTIFY_CHANNEL} after
 * every landed lifecycle write (`loop-actions-queue.ts`). This watcher
 * LISTENs on that channel and, on every hint, re-reads the queue and
 * rewrites a small wake-signal file — atomically, temp file then rename,
 * so a reader never sees a torn write. The signal is the cheap condition
 * a Muse session's hook tests: when it names open orders, a session
 * wakes, claims first-claim-wins, drains, and exits. The session itself
 * polls nothing; the only listener in the system is this one Postgres
 * connection, and NOTIFY delivers on commit — the wake is push, at
 * millisecond scale on the index's host, not a schedule.
 *
 * The NOTIFY is a hint, never the record: the watcher always re-reads
 * the table (the truth) rather than trusting the payload, and it
 * refreshes once at startup, so orders opened while the watcher was
 * down are signalled as soon as it returns. A failed refresh is logged
 * and retried on the next hint; it never kills the watcher.
 *
 * Run it with `actions-queue-watch-run.ts`. The signal file's location
 * is the deployer's choice (flag `--signal` / env
 * `ACTIONS_QUEUE_WAKE_FILE`); its content is the contract:
 *
 *   { "updated_at": iso, "open": n, "claimed": n, "done": n,
 *     "failed": n, "open_order_ids": [ids in queue order] }
 */
import { rename, writeFile } from "node:fs/promises";
import type { SQL } from "bun";
import { ACTIONS_QUEUE_NOTIFY_CHANNEL, type ActionsQueue, type ActionsQueueModel } from "./loop-actions-queue.ts";

/** The wake signal's content: the queue's counts plus the open orders' ids, in queue order. */
export interface ActionsWakeSignal {
	updated_at: string;
	open: number;
	claimed: number;
	done: number;
	failed: number;
	open_order_ids: string[];
}

/** Render the signal for a queue model at `now`. Pure: the same model renders the same signal. */
export function renderWakeSignal(model: ActionsQueueModel, now: Date): ActionsWakeSignal {
	return {
		updated_at: now.toISOString(),
		open: model.counts.open,
		claimed: model.counts.claimed,
		done: model.counts.done,
		failed: model.counts.failed,
		open_order_ids: model.orders.filter((order) => order.status === "open").map((order) => order.order_id),
	};
}

/** Write the signal atomically: a temp file in the same directory, then a rename over the target. */
export async function writeWakeSignal(signalPath: string, signal: ActionsWakeSignal): Promise<void> {
	const tempPath = `${signalPath}.tmp-${process.pid}`;
	await writeFile(tempPath, `${JSON.stringify(signal, null, 2)}\n`, "utf8");
	await rename(tempPath, signalPath);
}

/** Re-read the queue and rewrite the signal. Returns the signal written. */
export async function refreshWakeSignal(queue: ActionsQueue, signalPath: string, now: Date = new Date()): Promise<ActionsWakeSignal> {
	const signal = renderWakeSignal(await queue.queue({}), now);
	await writeWakeSignal(signalPath, signal);
	return signal;
}

/** Options for {@link watchActionsQueue}. */
export interface ActionsQueueWatchOptions {
	/** The queue facade to re-read on every hint (read-only use: no emitter needed). */
	queue: ActionsQueue;
	/** A dedicated connection for LISTEN; the watch owns it and closes it on `close()`. */
	listenSql: SQL;
	/** Where the wake-signal file lives. */
	signalPath: string;
	/** Operator log sink; defaults to stderr lines. */
	log?: (line: string) => void;
	/** Clock for signal timestamps; defaults to the wall clock. */
	now?: () => Date;
}

/** A running watch. `close()` ends the LISTEN connection; the signal file is left as last written. */
export interface ActionsQueueWatch {
	close(): Promise<void>;
}

/**
 * Start the watch: one refresh immediately (orders opened while the watcher was down are
 * signalled at once), then a refresh per NOTIFY hint, coalesced — a burst of hints during
 * one refresh schedules exactly one more refresh, never a queue of them.
 */
export async function watchActionsQueue(options: ActionsQueueWatchOptions): Promise<ActionsQueueWatch> {
	const log = options.log ?? ((line: string) => process.stderr.write(`actions-queue-watch: ${line}\n`));
	const now = options.now ?? (() => new Date());
	let refreshing = false;
	let pending = false;
	const refresh = async (): Promise<void> => {
		if (refreshing) {
			pending = true;
			return;
		}
		refreshing = true;
		try {
			do {
				pending = false;
				try {
					const signal = await refreshWakeSignal(options.queue, options.signalPath, now());
					log(`signal: open=${signal.open} claimed=${signal.claimed} done=${signal.done} failed=${signal.failed}`);
				} catch (error) {
					log(`refresh failed (will retry on the next hint): ${error instanceof Error ? error.message : String(error)}`);
				}
			} while (pending);
		} finally {
			refreshing = false;
		}
	};
	await options.listenSql.listen(ACTIONS_QUEUE_NOTIFY_CHANNEL, (payload: string) => {
		log(`hint: ${payload}`);
		void refresh();
	});
	await refresh();
	log(`listening on ${ACTIONS_QUEUE_NOTIFY_CHANNEL}, signal at ${options.signalPath}`);
	return {
		async close(): Promise<void> {
			await options.listenSql.close();
		},
	};
}
