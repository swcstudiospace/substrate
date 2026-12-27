import { describe, expect, test } from "bun:test";
import {
	backlogOf,
	createConsumerLagMonitor,
	laggingConsumers,
	type ConsumerSnapshot,
} from "./jetstream-lag.ts";

type Enqueued = { dedupeKey: string; subject: string; payload: unknown };

function snap(partial: Partial<ConsumerSnapshot>): ConsumerSnapshot {
	return { stream: "S", consumer: "c", pending: 0, delivered: 0, ackFloor: 0, ...partial };
}

describe("backlogOf", () => {
	test("sums pending and delivered-unacked", () => {
		expect(backlogOf(snap({ pending: 3, delivered: 10, ackFloor: 6 }))).toBe(7);
	});
	test("never counts a negative unacked", () => {
		expect(backlogOf(snap({ delivered: 4, ackFloor: 9 }))).toBe(0);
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

	test("alerts once per consumer per cooldown window, with the lag in the payload", async () => {
		const sent: Enqueued[] = [];
		let now = 1_700_000_000_000;
		const monitor = createConsumerLagMonitor({
			enabled: true,
			readConsumers: async () => [snap({ stream: "KANBANOS_BRIDGE", consumer: "dead-proof", pending: 784 })],
			enqueue: async (message: Enqueued) => {
				sent.push(message);
				return true;
			},
			nowMs: () => now,
		});
		const first = await monitor.check();
		expect(first).toEqual({ state: "checked", consumers: 1, lagging: 1, alerted: 1 });
		expect(sent).toHaveLength(1);
		expect(sent[0]?.subject).toBe("fabric.alert.consumer-lag");
		expect((sent[0]?.payload as { backlog: number }).backlog).toBe(784);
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
		expect(await monitor.check()).toEqual({ state: "checked", consumers: 1, lagging: 0, alerted: 0 });
	});

	test("no outbox wired: the pass still counts the lagging, alerting none", async () => {
		const monitor = createConsumerLagMonitor({
			enabled: true,
			readConsumers: async () => [snap({ pending: 10_000 })],
			enqueue: null,
		});
		expect(await monitor.check()).toEqual({ state: "checked", consumers: 1, lagging: 1, alerted: 0 });
	});
});
