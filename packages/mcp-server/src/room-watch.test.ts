/** The watch bridge (HC-23) over a fake stream and a fake notice: reconnect with backoff, restart without repeats, and nothing lost when a notice fails. */
import { describe, expect, test } from "bun:test";
import { ROOM_WATCH_THREADS_MAX, type RoomWatchPorts, RoomWatcher, type WatchedThread, type WatchSink } from "./room-watch.ts";

const THREAD: WatchedThread = { graphId: "ut-abc123-0123abcd", threadId: "th-1", to: "muse" };

interface Stream {
	sink: WatchSink;
	/** Delta closes the stream. */
	end(): void;
}

/** The persisted record outlives a watcher, as the ledger outlives a restart. */
function store() {
	return { threads: [] as WatchedThread[], marks: new Map<string, Array<string | null>>() };
}

function harness(record = store()) {
	const streams: Stream[] = [];
	const notices: string[] = [];
	const delays: number[] = [];
	const faults = { notice: false };
	const ports: RoomWatchPorts = {
		watch: (_thread, sink, signal) => {
			const { promise, resolve } = Promise.withResolvers<void>();
			// A stream dropped before it started ends at once, as the Delta runner does.
			if (signal.aborted) resolve();
			else signal.addEventListener("abort", () => resolve(), { once: true });
			streams.push({ sink, end: resolve });
			return promise;
		},
		threads: async () => [...record.threads],
		remember: async (thread) => {
			record.threads.push(thread);
			return true;
		},
		seen: async (threadId) => {
			const marks = record.marks.get(threadId) ?? [];
			return { baselined: marks.includes(null), ids: marks.filter((id): id is string => id !== null) };
		},
		mark: async (thread, id) => {
			record.marks.set(thread.threadId, [...(record.marks.get(thread.threadId) ?? []), id]);
			return true;
		},
		notice: async (thread, from) => {
			if (faults.notice) return false;
			notices.push(`${from}>${thread.to}`);
			return true;
		},
		delay: async (ms) => {
			delays.push(ms);
		},
		log: () => undefined,
	};
	return { watcher: new RoomWatcher(ports), record, streams, notices, delays, faults };
}

/** Lets every queued step of the watcher run: the fakes settle without timers. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

function replay(stream: Stream | undefined, ...ids: string[]): void {
	if (stream === undefined) throw new Error("no stream is held");
	for (const id of ids) stream.sink.message({ id, from: "omp" });
	stream.sink.live();
}

describe("the room watch bridge", () => {
	test("a first watch notices none of the history, and each later message once", async () => {
		const h = harness();
		h.watcher.follow(THREAD);
		await settle();
		replay(h.streams[0], "old");
		await settle();
		expect(h.notices).toEqual([]);
		h.streams[0]?.sink.message({ id: "new", from: "omp" });
		await settle();
		expect(h.notices).toEqual(["omp>muse"]);
		await h.watcher.stop();
	});

	test("after a restart only what arrived while it was down is noticed", async () => {
		const first = harness();
		first.watcher.follow(THREAD);
		await settle();
		replay(first.streams[0]);
		await settle();
		first.streams[0]?.sink.message({ id: "a", from: "omp" });
		await settle();
		await first.watcher.stop();

		const second = harness(first.record);
		await second.watcher.resume();
		await settle();
		replay(second.streams[0], "a", "b", "c");
		await settle();
		expect(second.notices).toEqual(["omp>muse"]);
		await second.watcher.stop();

		const third = harness(first.record);
		await third.watcher.resume();
		await settle();
		replay(third.streams[0], "a", "b", "c");
		await settle();
		expect(third.notices).toEqual([]);
		await third.watcher.stop();
	});

	test("an ended stream is reconnected with a doubling delay, and the replay is not noticed again", async () => {
		const h = harness();
		h.watcher.follow(THREAD);
		await settle();
		replay(h.streams[0]);
		await settle();
		h.streams[0]?.sink.message({ id: "a", from: "omp" });
		await settle();
		h.streams[0]?.end();
		await settle();
		h.streams[1]?.end();
		await settle();
		h.streams[2]?.end();
		await settle();
		expect(h.delays).toEqual([1_000, 2_000, 4_000]);
		replay(h.streams[3], "a");
		await settle();
		expect(h.notices).toEqual(["omp>muse"]);
		await h.watcher.stop();
	});

	test("a notice that fails reconnects, and the replay delivers it", async () => {
		const h = harness();
		h.watcher.follow(THREAD);
		await settle();
		replay(h.streams[0]);
		await settle();
		h.faults.notice = true;
		h.streams[0]?.sink.message({ id: "a", from: "omp" });
		await settle();
		expect(h.streams).toHaveLength(2);
		h.faults.notice = false;
		replay(h.streams[1], "a");
		await settle();
		expect(h.notices).toEqual(["omp>muse"]);
		await h.watcher.stop();
	});

	test("the held threads are bounded", async () => {
		const h = harness();
		for (let n = 0; n <= ROOM_WATCH_THREADS_MAX; n += 1) h.watcher.follow({ ...THREAD, threadId: `th-${n}` });
		h.watcher.follow({ ...THREAD, threadId: "th-1" });
		await settle();
		expect(h.streams.length).toBeLessThanOrEqual(ROOM_WATCH_THREADS_MAX + 1);
		await h.watcher.stop();
	});
});
