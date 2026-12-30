import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import { FabricOutbox, MemoryFabricStore } from "./fabric-outbox.ts";
import {
	backlogOf,
	CONSUMER_LAG_SWEEP_INTERVAL_MS,
	ConsumerLagSweep,
	createConsumerLagMonitor,
	jetStreamConsumerReader,
	laggingConsumers,
	type ConsumerListing,
	type ConsumerSnapshot,
} from "./jetstream-lag.ts";
import type { TimerApi } from "./metrics-history.ts";
import { Substrate } from "./service.ts";

type Enqueued = { dedupeKey: string; subject: string; payload: unknown };

function snap(partial: Partial<ConsumerSnapshot>): ConsumerSnapshot {
	return { stream: "S", consumer: "c", pending: 0, ackPending: 0, ...partial };
}

describe("backlogOf", () => {
	test("sums pending and delivered-unacked", () => {
		expect(backlogOf(snap({ pending: 3, ackPending: 4 }))).toBe(7);
	});
});

describe("laggingConsumers", () => {
	test("keeps only consumers at or over the threshold, worst first", () => {
		const rows = laggingConsumers([snap({ consumer: "a", pending: 10 }), snap({ consumer: "b", pending: 900 }), snap({ consumer: "c", pending: 500 })], 500);
		expect(rows.map((row) => row.consumer)).toEqual(["b", "c"]);
		expect(rows[0]?.backlog).toBe(900);
	});
});

describe("createConsumerLagMonitor", () => {
	test("off: reads nothing, enqueues nothing", async () => {
		let reads = 0;
		const monitor = createConsumerLagMonitor({
			enabled: false,
			readConsumers: async () => {
				reads += 1;
				return [];
			},
			enqueue: async () => true,
		});
		expect(await monitor.check()).toEqual({ state: "off" });
		expect(reads).toBe(0);
	});

	test("alerts once per consumer per cooldown window, with counts only in the alert and the names in the local log", async () => {
		const sent: Enqueued[] = [];
		const lines: string[] = [];
		let now = 1_700_000_000_000;
		const monitor = createConsumerLagMonitor({
			enabled: true,
			readConsumers: async () => [snap({ stream: "KANBANOS_BRIDGE", consumer: "dead-proof", pending: 700, ackPending: 84 })],
			enqueue: async (message: Enqueued) => {
				sent.push(message);
				return true;
			},
			nowMs: () => now,
			log: (line) => lines.push(line),
		});
		const first = await monitor.check();
		expect(first).toEqual({ state: "checked", consumers: 1, lagging: 1, alerted: 1, failed: 0 });
		expect(sent).toHaveLength(1);
		expect(sent[0]?.subject).toBe("fabric.alert.consumer.lag");
		expect(sent[0]?.payload).toEqual({ backlog: 784, pending: 700, unacked: 84, threshold: 500, at: new Date(now).toISOString() });
		// The dedupe key travels with the message, so it must not carry the names either.
		expect(sent[0]?.dedupeKey).not.toContain("KANBANOS_BRIDGE");
		expect(sent[0]?.dedupeKey).not.toContain("dead-proof");
		expect(lines).toEqual(["[consumer-lag] alert enqueued for KANBANOS_BRIDGE:dead-proof: backlog 784 (threshold 500)"]);
		// Same window: no second alert.
		const second = await monitor.check();
		expect(second.state === "checked" ? second.alerted : -1).toBe(0);
		expect(sent).toHaveLength(1);
		// Next window: it alerts again while the consumer still lags.
		now += 6 * 60 * 60 * 1000 + 1;
		const third = await monitor.check();
		expect(third.state === "checked" ? third.alerted : -1).toBe(1);
		expect(sent).toHaveLength(2);
		expect(sent[1]?.dedupeKey).not.toBe(sent[0]?.dedupeKey);
	});

	test("a consumer under the threshold never alerts", async () => {
		const monitor = createConsumerLagMonitor({
			enabled: true,
			readConsumers: async () => [snap({ pending: 499 })],
			enqueue: async () => {
				throw new Error("must not be called");
			},
		});
		expect(await monitor.check()).toEqual({ state: "checked", consumers: 1, lagging: 0, alerted: 0, failed: 0 });
	});

	test("no outbox wired: the pass still counts the lagging, alerting none", async () => {
		const monitor = createConsumerLagMonitor({
			enabled: true,
			readConsumers: async () => [snap({ pending: 10_000 })],
			enqueue: null,
		});
		expect(await monitor.check()).toEqual({ state: "checked", consumers: 1, lagging: 1, alerted: 0, failed: 0 });
	});

	test("a failed enqueue is counted and logged, and the next pass retries it", async () => {
		const lines: string[] = [];
		let broken = true;
		const monitor = createConsumerLagMonitor({
			enabled: true,
			readConsumers: async () => [snap({ consumer: "stuck", pending: 900 })],
			enqueue: async () => {
				if (broken) throw new Error("outbox down");
				return true;
			},
			log: (line) => lines.push(line),
		});
		expect(await monitor.check()).toEqual({ state: "checked", consumers: 1, lagging: 1, alerted: 0, failed: 1 });
		expect(lines).toHaveLength(1);
		expect(lines[0]).toContain("S:stuck");
		expect(lines[0]).toContain("outbox down");
		broken = false;
		expect(await monitor.check()).toEqual({ state: "checked", consumers: 1, lagging: 1, alerted: 1, failed: 0 });
	});

	test("consumers whose names join to the same string alert independently", async () => {
		const sent: Enqueued[] = [];
		const monitor = createConsumerLagMonitor({
			enabled: true,
			readConsumers: async () => [snap({ stream: "A", consumer: "b:c", pending: 900 }), snap({ stream: "A:b", consumer: "c", pending: 800 })],
			enqueue: async (message: Enqueued) => {
				sent.push(message);
				return true;
			},
		});
		expect(await monitor.check()).toEqual({ state: "checked", consumers: 2, lagging: 2, alerted: 2, failed: 0 });
		expect(new Set(sent.map((message) => message.dedupeKey)).size).toBe(2);
	});

	test("a consumer that flaps across the threshold alerts once per cooldown window", async () => {
		const sent: Enqueued[] = [];
		let pending = 900;
		let now = 1_700_000_000_000;
		const monitor = createConsumerLagMonitor({
			enabled: true,
			readConsumers: async () => [snap({ consumer: "flappy", pending })],
			enqueue: async (message: Enqueued) => {
				sent.push(message);
				return true;
			},
			cooldownMs: 60_000,
			nowMs: () => now,
		});
		expect(await monitor.check()).toMatchObject({ alerted: 1 });
		pending = 10;
		expect(await monitor.check()).toMatchObject({ lagging: 0, alerted: 0 });
		pending = 900;
		expect(await monitor.check()).toMatchObject({ lagging: 1, alerted: 0 });
		now += 60_000;
		expect(await monitor.check()).toMatchObject({ lagging: 1, alerted: 1 });
		expect(sent).toHaveLength(2);
	});
});

type FakeConsumer = { name: string; num_pending: number; num_ack_pending: number };

/** A listing over fixed streams; an Error in a stream's list throws at that point, so a stream can fail partway through. */
function fakeListing(streams: Record<string, Array<FakeConsumer | Error>>): { listing: ConsumerListing; closed: () => number } {
	let closes = 0;
	const listing: ConsumerListing = {
		async *streamNames() {
			yield* Object.keys(streams);
		},
		async *consumers(stream) {
			for (const entry of streams[stream] ?? []) {
				if (entry instanceof Error) throw entry;
				yield entry;
			}
		},
		close: async () => {
			closes += 1;
		},
	};
	return { listing, closed: () => closes };
}

describe("jetStreamConsumerReader", () => {
	test("NATS off: dials nothing and reads an empty census", async () => {
		let opens = 0;
		const read = jetStreamConsumerReader(null, {
			open: async () => {
				opens += 1;
				throw new Error("must not dial");
			},
		});
		expect(await read()).toEqual([]);
		expect(opens).toBe(0);
	});

	test("a stream that fails partway through is logged and skipped whole; the others are still read; the connection closes", async () => {
		const lines: string[] = [];
		const { listing, closed } = fakeListing({
			A: [{ name: "a1", num_pending: 5, num_ack_pending: 2 }],
			BROKEN: [{ name: "b1", num_pending: 900, num_ack_pending: 0 }, new Error("consumer list timed out")],
			C: [{ name: "c1", num_pending: 600, num_ack_pending: 0 }],
		});
		const read = jetStreamConsumerReader("nats://127.0.0.1:4222", { open: async () => listing, log: (line) => lines.push(line) });
		expect(await read()).toEqual([
			{ stream: "A", consumer: "a1", pending: 5, ackPending: 2 },
			{ stream: "C", consumer: "c1", pending: 600, ackPending: 0 },
		]);
		expect(lines).toHaveLength(1);
		expect(lines[0]).toContain("BROKEN");
		expect(lines[0]).toContain("consumer list timed out");
		expect(closed()).toBe(1);
	});

	test("a failed dial rejects the pass", async () => {
		const read = jetStreamConsumerReader("nats://127.0.0.1:4222", {
			open: async () => {
				throw new Error("CONNECTION_REFUSED");
			},
		});
		await expect(read()).rejects.toThrow("CONNECTION_REFUSED");
	});

	test("a failed stream listing rejects the pass and still closes the connection", async () => {
		const { listing, closed } = fakeListing({});
		listing.streamNames = async function* () {
			yield* [];
			throw new Error("stream list timed out");
		};
		const read = jetStreamConsumerReader("nats://127.0.0.1:4222", { open: async () => listing });
		await expect(read()).rejects.toThrow("stream list timed out");
		expect(closed()).toBe(1);
	});

	test("a consumer list that never settles is cut off at the deadline: its stream is skipped, the others are read", async () => {
		const lines: string[] = [];
		const { listing, closed } = fakeListing({ HUNG: [], C: [{ name: "c1", num_pending: 600, num_ack_pending: 0 }] });
		const consumers = listing.consumers;
		listing.consumers = (stream) => (stream === "HUNG" ? { [Symbol.asyncIterator]: () => ({ next: () => new Promise<never>(() => undefined) }) } : consumers(stream));
		const read = jetStreamConsumerReader("nats://127.0.0.1:4222", { open: async () => listing, log: (line) => lines.push(line), listTimeoutMs: 20 });
		expect(await read()).toEqual([{ stream: "C", consumer: "c1", pending: 600, ackPending: 0 }]);
		expect(lines).toEqual(["[consumer-lag] stream HUNG skipped: consumers not listed: consumer list exceeded its 20ms deadline"]);
		expect(closed()).toBe(1);
	});

	test("a stream list that never settles rejects the pass at the deadline and still closes the connection", async () => {
		const { listing, closed } = fakeListing({});
		listing.streamNames = () => ({ [Symbol.asyncIterator]: () => ({ next: () => new Promise<never>(() => undefined) }) });
		const read = jetStreamConsumerReader("nats://127.0.0.1:4222", { open: async () => listing, listTimeoutMs: 20 });
		await expect(read()).rejects.toThrow("stream list exceeded its 20ms deadline");
		expect(closed()).toBe(1);
	});
});

/** The injected timer seam: records each registration, unref and clear, and runs no timer. */
function recordingTimers(): { timers: TimerApi; registered: number[]; unrefs: () => number; cleared: unknown[] } {
	const registered: number[] = [];
	const cleared: unknown[] = [];
	let unrefs = 0;
	const timers: TimerApi = {
		setInterval: (_handler, ms) => {
			registered.push(ms);
			return {
				unref: () => {
					unrefs += 1;
				},
			};
		},
		clearInterval: (handle) => {
			cleared.push(handle);
		},
	};
	return { timers, registered, unrefs: () => unrefs, cleared };
}

describe("ConsumerLagSweep", () => {
	test("start registers one unref'd interval and is idempotent; stop clears it", async () => {
		const { timers, registered, unrefs, cleared } = recordingTimers();
		const sweep = new ConsumerLagSweep({ check: async () => undefined, timers });
		expect(sweep.start()).toBe(true);
		expect(sweep.start()).toBe(true);
		expect(registered).toEqual([CONSUMER_LAG_SWEEP_INTERVAL_MS]);
		expect(unrefs()).toBe(1);
		await sweep.stop();
		await sweep.stop();
		expect(cleared).toHaveLength(1);
	});

	test("stop resolves only after the pass in flight has finished", async () => {
		const gate = Promise.withResolvers<void>();
		let finished = false;
		const sweep = new ConsumerLagSweep({
			check: async () => {
				await gate.promise;
				finished = true;
			},
			timers: recordingTimers().timers,
		});
		sweep.start();
		void sweep.tick();
		let settled = false;
		const stopped = sweep.stop().then(() => {
			settled = true;
		});
		for (let i = 0; i < 5; i += 1) await Promise.resolve();
		expect(settled).toBe(false);
		gate.resolve();
		await stopped;
		expect(finished).toBe(true);
	});

	test("tick is single-flight: an overlapping tick joins the running pass", async () => {
		let checks = 0;
		let release: () => void = () => undefined;
		const sweep = new ConsumerLagSweep({
			check: () => {
				checks += 1;
				return new Promise<void>((resolve) => {
					release = resolve;
				});
			},
		});
		const first = sweep.tick();
		const second = sweep.tick();
		expect(second).toBe(first);
		while (checks === 0) await Promise.resolve();
		release();
		await first;
		expect(checks).toBe(1);
	});

	test("a failed pass never rejects and writes one line", async () => {
		const lines: string[] = [];
		const sweep = new ConsumerLagSweep({
			check: async () => {
				throw new Error("nats unreachable");
			},
			log: (line) => lines.push(line),
		});
		await sweep.tick();
		expect(lines).toEqual(["[consumer-lag] pass failed: nats unreachable"]);
	});
});

describe("consumer lag sweep at the service seam", () => {
	const NOW = Date.UTC(2026, 11, 27, 12);
	const lagging = async () => [snap({ stream: "FABRIC", consumer: "dormant", pending: 1_000 })];

	function memoryOutbox(): { store: MemoryFabricStore; outbox: FabricOutbox } {
		const store = new MemoryFabricStore();
		return { store, outbox: new FabricOutbox(store, { clock: () => NOW }) };
	}

	test("flag off: registers nothing and reads nothing", async () => {
		const { timers, registered } = recordingTimers();
		let reads = 0;
		const substrate = new Substrate(loadConfig({}), { index: null });
		const started = substrate.startConsumerLagSweep({
			timers,
			readConsumers: async () => {
				reads += 1;
				return [];
			},
		});
		expect(started).toBe(false);
		await substrate.runConsumerLagSweep();
		expect(registered).toEqual([]);
		expect(reads).toBe(0);
	});

	test("the service's own outbox receives the alert when none is passed", async () => {
		const { timers, registered, cleared } = recordingTimers();
		const { store, outbox } = memoryOutbox();
		const substrate = new Substrate(loadConfig({ SUBSTRATE_CONSUMER_LAG_ALERT: "on" }), { index: null, fabricOutbox: outbox });
		expect(substrate.startConsumerLagSweep({ timers, nowMs: () => NOW, readConsumers: lagging })).toBe(true);
		expect(registered).toEqual([CONSUMER_LAG_SWEEP_INTERVAL_MS]);
		await substrate.runConsumerLagSweep();
		const rows = store.outboxRows();
		expect(rows).toHaveLength(1);
		expect(rows[0]?.subject).toBe("fabric.alert.consumer.lag");
		await substrate.stopConsumerLagSweep();
		expect(cleared).toHaveLength(1);
	});

	test("an explicit null outbox overrides the service's outbox: nothing is enqueued", async () => {
		const { timers } = recordingTimers();
		const { store, outbox } = memoryOutbox();
		const substrate = new Substrate(loadConfig({ SUBSTRATE_CONSUMER_LAG_ALERT: "on" }), { index: null, fabricOutbox: outbox });
		substrate.startConsumerLagSweep({ timers, nowMs: () => NOW, outbox: null, readConsumers: lagging });
		await substrate.runConsumerLagSweep();
		expect(store.outboxRows()).toEqual([]);
		await substrate.stopConsumerLagSweep();
	});

	test("a second start while a sweep runs throws instead of dropping its options", async () => {
		const { timers, registered } = recordingTimers();
		const substrate = new Substrate(loadConfig({ SUBSTRATE_CONSUMER_LAG_ALERT: "on" }), { index: null });
		expect(substrate.startConsumerLagSweep({ timers, nowMs: () => NOW, outbox: null, readConsumers: lagging })).toBe(true);
		expect(() => substrate.startConsumerLagSweep({ timers, nowMs: () => NOW, outbox: null, readConsumers: lagging })).toThrow("already started");
		expect(registered).toHaveLength(1);
		await substrate.stopConsumerLagSweep();
		expect(substrate.startConsumerLagSweep({ timers, nowMs: () => NOW, outbox: null, readConsumers: lagging })).toBe(true);
		await substrate.stopConsumerLagSweep();
	});
});
