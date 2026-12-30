/** Wraps the room watcher's ports so its set, cursors and leases are durable records. */
import type { RoomWatchPorts, WatchedThread } from "../../../../room-watch.ts";
import type { ServerContext } from "../../../engine/types.ts";
import { claimLease, LEASE_TTL_MS, LIVE_WATCH_STATES, renewLease, WATCHES, type WatchData } from "./watch.ts";

export function durableWatchPorts(context: ServerContext, base: RoomWatchPorts): RoomWatchPorts {
	const { features, deps } = context;
	const at = (): number => deps.now().getTime();

	/** Moves an armed or backing-off watch to polling; false when it cannot be polled now. */
	const polling = async (threadId: string): Promise<boolean> => {
		const record = await features.get<WatchData>(WATCHES, threadId);
		if (record === null || record.state === "retired") return false;
		if (record.state === "polling") return true;
		return (await features.act(WATCHES, threadId, record.state === "armed" ? "poll" : "resume", { at: at() })).ok;
	};
	const succeed = async (threadId: string, progress: { cursor_item_id?: string; baselined?: boolean }): Promise<boolean> =>
		(await features.act(WATCHES, threadId, "succeed", { at: at(), ...progress })).ok;
	/** One thread's moves in order: the replay's end and the first mark arrive together. */
	const lanes = new Map<string, Promise<unknown>>();
	const inOrder = <T>(threadId: string, work: () => Promise<T>): Promise<T> => {
		const result = (lanes.get(threadId) ?? Promise.resolve()).then(work);
		lanes.set(
			threadId,
			result.catch(() => undefined),
		);
		return result;
	};

	return {
		...base,
		threads: async () => {
			try {
				const records = await features.list<WatchData>(WATCHES, { state: LIVE_WATCH_STATES, limit: 500 });
				return records.sort((a, b) => b.data.lastActiveAt.localeCompare(a.data.lastActiveAt)).map(({ data }) => ({ graphId: data.graphId, threadId: data.threadId, to: data.to }));
			} catch {
				return null;
			}
		},
		remember: async (thread) => (await features.create(WATCHES, { graph_id: thread.graphId, thread_id: thread.threadId, to: thread.to })).ok,
		seen: async (threadId) => {
			try {
				const data = (await features.get<WatchData>(WATCHES, threadId))?.data;
				return { baselined: data?.baselined ?? false, ids: typeof data?.cursorItemId === "string" ? [data.cursorItemId] : [] };
			} catch {
				return null;
			}
		},
		mark: (thread, messageId) =>
			inOrder(thread.threadId, async () => {
				const record = await features.get<WatchData>(WATCHES, thread.threadId);
				// A retired watch is no longer restored; the running watcher may still deal with its thread.
				if (record === null || record.state === "retired") return true;
				if (!(await polling(thread.threadId))) return false;
				return succeed(thread.threadId, messageId === null ? { baselined: true } : { cursor_item_id: messageId });
			}),
		watch: async (thread, sink, signal) => {
			await inOrder(thread.threadId, () => polling(thread.threadId));
			let read: Promise<unknown> = Promise.resolve();
			try {
				await base.watch(
					thread,
					{
						message: (message) => sink.message(message),
						live: () => {
							read = inOrder(thread.threadId, async () => (await polling(thread.threadId)) && succeed(thread.threadId, {}));
							sink.live();
						},
					},
					signal,
				);
				await read;
			} catch (cause) {
				await read;
				if (!signal.aborted) {
					await inOrder(thread.threadId, async () => {
						if (await polling(thread.threadId)) await features.act(WATCHES, thread.threadId, "fail", { at: at() });
					});
				}
				throw cause;
			}
		},
	};
}

/** Only the instance holding a thread's lease watches it, and one whose epoch went stale queues no notice. */
export function leasedWatchPorts(context: ServerContext, holder: string, base: RoomWatchPorts, renewMs = LEASE_TTL_MS / 3): RoomWatchPorts {
	const epochs = new Map<string, number>();
	const holds = async (thread: WatchedThread): Promise<boolean> => {
		const epoch = epochs.get(thread.threadId);
		return epoch !== undefined && (await renewLease(context, thread.threadId, holder, epoch).catch(() => false));
	};
	return {
		...base,
		watch: async (thread, sink, signal) => {
			const epoch = await claimLease(context, thread.threadId, holder).catch(() => null);
			// Not ours: nothing is read; the watcher asks again after its backoff.
			if (epoch === null) return;
			epochs.set(thread.threadId, epoch);
			const lost = new AbortController();
			let expiresAt = context.deps.now().getTime() + LEASE_TTL_MS;
			const timer = setInterval(() => {
				void renewLease(context, thread.threadId, holder, epoch).then(
					(renewed) => {
						if (renewed) expiresAt = context.deps.now().getTime() + LEASE_TTL_MS;
						else lost.abort();
					},
					() => {
						if (context.deps.now().getTime() >= expiresAt) lost.abort();
					},
				);
			}, renewMs);
			try {
				await base.watch(thread, sink, AbortSignal.any([signal, lost.signal]));
			} finally {
				clearInterval(timer);
			}
		},
		mark: async (thread, messageId) => (await holds(thread)) && base.mark(thread, messageId),
		notice: async (thread, from) => (await holds(thread)) && base.notice(thread, from),
	};
}
