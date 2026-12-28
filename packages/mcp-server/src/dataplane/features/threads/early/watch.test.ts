import { describe, expect, test } from "bun:test";
import type { Substrate } from "../../../../service.ts";
import { ROOM_WATCH_THREADS_MAX, type RoomWatchPorts, RoomWatcher, type WatchSink } from "../../../../room-watch.ts";
import { testHarness } from "../../../engine/testing.ts";
import type { FeatureDeps, ServerContext } from "../../../engine/types.ts";
import { GRAPH, operator, testClock, testConfig } from "./fixtures.ts";
import { durableWatchPorts, leasedWatchPorts } from "./watch-ports.ts";
import { claimLease, leaseModule, renewLease, watchModule } from "./watch.ts";

function setup() {
	const clock = testClock();
	const config = testConfig({ SUBSTRATE_DELTA_OPERATORS: "user-1" });
	const substrate = { getGraph: (async () => null) as unknown as Substrate["getGraph"] } satisfies Partial<Substrate>;
	const harness = testHarness([watchModule, leaseModule], { now: clock.now, config, substrate });
	const context: ServerContext = { deps: { config, now: clock.now, substrate } as unknown as FeatureDeps, features: harness.features, lock: harness.lock };
	return { clock, harness, context };
}

/** A thread whose history is replayed on each watch, which stays open until aborted. */
function stream(history: string[]) {
	const notices: string[] = [];
	const sinks: WatchSink[] = [];
	const ports: RoomWatchPorts = {
		watch: (_thread, sink, signal) => {
			sinks.push(sink);
			for (const id of history) sink.message({ id, from: "codex" });
			sink.live();
			return new Promise((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
		},
		threads: async () => [],
		remember: async () => true,
		seen: async () => null,
		mark: async () => true,
		notice: async (_thread, from) => {
			notices.push(from);
			return true;
		},
		delay: (_ms, signal) => new Promise((resolve) => signal.addEventListener("abort", () => resolve(), { once: true })),
		log: () => undefined,
	};
	return { ports, notices, sinks };
}

async function until(ready: () => Promise<boolean>): Promise<void> {
	for (let turn = 0; turn < 500; turn += 1) {
		if (await ready()) return;
		await Bun.sleep(1);
	}
	throw new Error("condition never held");
}

describe("CF-THREADS-04", () => {
	test("Given an armed watch, when the server restarts, then only items after the stored cursor raise a notice.", async () => {
		const { harness, context } = setup();
		const cursor = async () => (await harness.features.get<{ cursorItemId: string | null }>("CF-THREADS-04", "th-1"))?.data.cursorItemId;
		const history = ["m-1", "m-2"];
		const first = stream(history);
		const watcher = new RoomWatcher(durableWatchPorts(context, first.ports));
		watcher.follow({ graphId: GRAPH, threadId: "th-1", to: null });
		await until(async () => (await harness.features.get<{ baselined: boolean }>("CF-THREADS-04", "th-1"))?.data.baselined === true);
		await watcher.stop();
		expect(first.notices).toEqual([]);

		history.push("m-3");
		const second = stream(history);
		const restarted = new RoomWatcher(durableWatchPorts(context, second.ports));
		await restarted.resume();
		await until(async () => (await cursor()) === "m-3");
		await restarted.stop();
		expect(second.notices).toEqual(["codex"]);
	});

	test("Given the set is full, when a new room arms, then the least recently active watch is retired and counted.", async () => {
		const { clock, harness } = setup();
		for (let index = 0; index <= ROOM_WATCH_THREADS_MAX; index += 1) {
			clock.advance(1_000);
			await harness.features.create("CF-THREADS-04", { graph_id: GRAPH, thread_id: `th-${index}`, to: null });
		}
		expect((await harness.features.get("CF-THREADS-04", "th-0"))?.state).toBe("retired");
		const stats = await harness.query(operator, "CF-THREADS-04", "stats", {});
		expect(stats.ok && stats.result).toEqual({ watching: ROOM_WATCH_THREADS_MAX, evicted: 1 });
	});
});

describe("CF-THREADS-05", () => {
	test("Given two instances, when both claim one thread, then exactly one polls it.", async () => {
		const { context } = setup();
		const polled: string[] = [];
		const stop = new AbortController();
		const watching = ["a", "b"].map((holder) => {
			const base = stream([]).ports;
			const ports = leasedWatchPorts(context, holder, {
				...base,
				watch: (thread, sink, signal) => {
					polled.push(holder);
					return base.watch(thread, sink, signal);
				},
			});
			return ports.watch({ graphId: GRAPH, threadId: "th-1", to: null }, { message: () => undefined, live: () => undefined }, stop.signal);
		});
		await until(async () => polled.length > 0);
		await Bun.sleep(5);
		stop.abort();
		await Promise.all(watching);
		expect(polled).toHaveLength(1);
	});

	test("a renewal with the same holder and epoch extends the lease every time", async () => {
		const { clock, harness, context } = setup();
		expect(await claimLease(context, "th-1", "a")).toBe(1);
		for (let turn = 0; turn < 3; turn += 1) {
			clock.advance(40_000);
			expect(await renewLease(context, "th-1", "a", 1)).toBe(true);
		}
		const lease = await harness.features.get<{ expiresAt: string }>("CF-THREADS-05", "th-1");
		expect(Date.parse(lease?.data.expiresAt ?? "")).toBe(clock.now().getTime() + 60_000);
		expect(lease?.version).toBe(5);
	});

	test("a holder whose own lease lapsed takes it back under a new epoch", async () => {
		const { clock, context } = setup();
		expect(await claimLease(context, "th-1", "a")).toBe(1);
		clock.advance(61_000);
		expect(await claimLease(context, "th-1", "a")).toBe(2);
		expect(await renewLease(context, "th-1", "a", 1)).toBe(false);
	});

	test("Given a paused holder returns after takeover, then its stale epoch is refused and it emits no notice.", async () => {
		const { clock, context } = setup();
		const base = stream([]);
		const thread = { graphId: GRAPH, threadId: "th-1", to: null };
		const paused = leasedWatchPorts(context, "a", base.ports);
		const stop = new AbortController();
		const watching = paused.watch(thread, { message: () => undefined, live: () => undefined }, stop.signal);
		await until(async () => base.sinks.length === 1);
		clock.advance(61_000);
		expect(await claimLease(context, "th-1", "b")).toBe(2);
		expect(await renewLease(context, "th-1", "a", 1)).toBe(false);
		expect(await paused.notice(thread, "codex")).toBe(false);
		expect(base.notices).toEqual([]);
		stop.abort();
		await watching;
	});
});
