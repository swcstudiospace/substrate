/**
 * One publish, per-plane verdicts (v1.19 phase 129, XFD-09): the composePublish fan-out extended to two live-shaped fakes,
 * a NATS plane over a fake port and a Redpanda-shaped publisher, driven through the real outbox relay.
 */
import { describe, expect, test } from "bun:test";
import { FabricOutbox, MemoryFabricStore } from "../fabric-outbox.ts";
import { NatsPlane, type NatsPort, natsPublisher } from "../planes/nats.ts";
import { FanOutPublisher } from "./fanout.ts";

class FakeNatsPort implements NatsPort {
	readonly stored: string[] = [];
	fail = false;

	async publish(message: { subject: string; payload: string; msgId: string }): Promise<void> {
		if (this.fail) throw new Error("broker down");
		this.stored.push(message.msgId);
	}
	async pull(): Promise<never[]> {
		return [];
	}
	async lastOnSubject(): Promise<null> {
		return null;
	}
	async probe(): Promise<void> {}
	async close(): Promise<void> {}
}

/** A Redpanda-shaped publisher: an HTTP proxy that can refuse every Nth record. */
function fakeRedpanda(failEvery = 0) {
	const records: { topic: string; key: string }[] = [];
	let calls = 0;
	return {
		records,
		publish: async (subject: string, _payload: unknown, msgId: string): Promise<void> => {
			calls += 1;
			if (failEvery > 0 && calls % failEvery === 0) throw new Error("proxy 503");
			records.push({ topic: subject.replaceAll(".", "_"), key: msgId });
		},
	};
}

async function seed(outbox: FabricOutbox, n: number): Promise<void> {
	await outbox.transaction(async (tx) => {
		for (let i = 1; i <= n; i++) await outbox.enqueue(tx, { dedupeKey: `k${i}`, subject: "fabric.lease.claim", payload: { i, body: "PAYLOAD-NEVER-COMPARED" } });
	});
}

describe("FanOutPublisher", () => {
	test("both planes on: one publish, a verdict per plane, and a shadow comparison by counts", async () => {
		const port = new FakeNatsPort();
		const nats = new NatsPlane({ mode: "enforce", port });
		const redpanda = fakeRedpanda(3);
		const errors: string[] = [];
		const fan = new FanOutPublisher(
			[
				{ name: "nats", mode: "enforce", publish: natsPublisher(nats) },
				{ name: "redpanda", mode: "shadow", publish: redpanda.publish },
			],
			{ onSecondaryError: (plane) => errors.push(plane) },
		);
		const store = new MemoryFabricStore();
		const outbox = new FabricOutbox(store);
		await seed(outbox, 6);
		expect(await outbox.drainOnce({ publish: fan.publish, deadlineMs: 1_000 })).toMatchObject({ published: 6, failed: 0 });
		expect(fan.snapshot()).toEqual({ nats: { published: 6, failed: 0, skipped: 0 }, redpanda: { published: 4, failed: 2, skipped: 0 } });
		expect(fan.compare()).toEqual([{ plane: "redpanda", mode: "shadow", primary: 6, secondary: 4, delta: -2 }]);
		expect(errors).toEqual(["redpanda", "redpanda"]);
		expect(JSON.stringify(fan.compare())).not.toContain("PAYLOAD");
		expect(port.stored).toHaveLength(6);
	});

	test("an enforce secondary failure keeps the row pending; the primary's dedupe absorbs the retry", async () => {
		const port = new FakeNatsPort();
		const redpanda = fakeRedpanda(2);
		const fan = new FanOutPublisher([
			{ name: "nats", mode: "enforce", publish: natsPublisher(new NatsPlane({ mode: "enforce", port })) },
			{ name: "redpanda", mode: "enforce", publish: redpanda.publish },
		]);
		const outbox = new FabricOutbox(new MemoryFabricStore());
		await seed(outbox, 2);
		expect(await outbox.drainOnce({ publish: fan.publish, deadlineMs: 1_000 })).toMatchObject({ published: 1, failed: 1 });
		// The enforce failure threw the whole publish: the primary is not counted published for the retried row yet.
		expect(fan.verdictsFor("nats").published).toBe(1);
		expect((await outbox.lag()).pending).toBe(1);
		await outbox.drainOnce({ publish: fan.publish, deadlineMs: 1_000 });
		expect((await outbox.lag()).pending).toBe(0);
		// The retried row reached NATS twice under the same key: JetStream's Nats-Msg-Id drops the repeat.
		expect(port.stored).toEqual(["k1", "k2", "k2"]);
		// Distinct messages, not attempts: the retried row counts once per plane.
		expect(fan.compare()).toEqual([{ plane: "redpanda", mode: "enforce", primary: 2, secondary: 2, delta: 0 }]);
	});

	test("a primary failure throws and no secondary is called", async () => {
		const port = new FakeNatsPort();
		port.fail = true;
		const redpanda = fakeRedpanda();
		const fan = new FanOutPublisher([
			{ name: "nats", mode: "enforce", publish: natsPublisher(new NatsPlane({ mode: "enforce", port })) },
			{ name: "redpanda", mode: "shadow", publish: redpanda.publish },
		]);
		await expect(fan.publish("fabric.lease.claim", {}, "k")).rejects.toThrow();
		expect(redpanda.records).toHaveLength(0);
		expect(fan.verdictsFor("nats").failed).toBe(1);
	});

	test("an off secondary is skipped and left out of the comparison", async () => {
		const fan = new FanOutPublisher([
			{ name: "nats", mode: "shadow", publish: async () => {} },
			{ name: "redpanda", mode: "off", publish: async () => { throw new Error("must not be called"); } },
		]);
		await fan.publish("fabric.lease.claim", {}, "k");
		expect(fan.verdictsFor("redpanda")).toEqual({ published: 0, failed: 0, skipped: 1 });
		expect(fan.compare()).toEqual([]);
	});

	test("dedupe ids are bounded: the window evicts oldest while counts stay cumulative (F-1)", async () => {
		const fan = new FanOutPublisher(
			[
				{ name: "nats", mode: "enforce", publish: async () => {} },
				{ name: "redpanda", mode: "shadow", publish: async () => {} },
			],
			{ maxTrackedMessages: 2 },
		);
		for (const id of ["k1", "k2", "k3", "k4", "k5"]) await fan.publish("fabric.lease.claim", {}, id);
		expect(fan.trackedMsgIds).toBe(4);
		expect(fan.compare()).toEqual([{ plane: "redpanda", mode: "shadow", primary: 5, secondary: 5, delta: 0 }]);
		// A retry still inside the window counts once.
		await fan.publish("fabric.lease.claim", {}, "k5");
		expect(fan.compare()).toEqual([{ plane: "redpanda", mode: "shadow", primary: 5, secondary: 5, delta: 0 }]);
		fan.resetComparison();
		expect(fan.compare()).toEqual([{ plane: "redpanda", mode: "shadow", primary: 0, secondary: 0, delta: 0 }]);
		expect(() => new FanOutPublisher([{ name: "a", mode: "shadow", publish: async () => {} }], { maxTrackedMessages: 0 })).toThrow(RangeError);
	});

	test("a one-sided id survives paired eviction: its retry does not recount the primary (F-2)", async () => {
		let failOnce = true;
		const fan = new FanOutPublisher(
			[
				{ name: "nats", mode: "enforce", publish: async () => {} },
				{
					name: "redpanda",
					mode: "enforce",
					publish: async (_s: string, _p: unknown, msgId: string) => {
						if (msgId === "k1" && failOnce) {
							failOnce = false;
							throw new Error("503");
						}
					},
				},
			],
			{ maxTrackedMessages: 2 },
		);
		await expect(fan.publish("fabric.lease.claim", {}, "k1")).rejects.toThrow();
		await fan.publish("fabric.lease.claim", {}, "k2");
		await fan.publish("fabric.lease.claim", {}, "k3");
		await fan.publish("fabric.lease.claim", {}, "k1");
		expect(fan.compare()).toEqual([{ plane: "redpanda", mode: "enforce", primary: 3, secondary: 3, delta: 0 }]);
	});

	test("a secondary-only overflow does not evict a primary-only id when no paired id exists (F-1)", async () => {
		let failK1Once = true;
		const fan = new FanOutPublisher(
			[
				{
					name: "nats",
					mode: "shadow",
					publish: async (_s: string, _p: unknown, msgId: string) => {
						if (["k2", "k3", "k4"].includes(msgId)) throw new Error("nats-down");
					},
				},
				{
					name: "redpanda",
					mode: "enforce",
					publish: async (_s: string, _p: unknown, msgId: string) => {
						if (msgId === "k1" && failK1Once) {
							failK1Once = false;
							throw new Error("503");
						}
					},
				},
			],
			{ maxTrackedMessages: 2 },
		);
		// k1 is primary-only (enforce failed, still pending); k2-k4 are secondary-only (shadow primary failed).
		await expect(fan.publish("fabric.lease.claim", {}, "k1")).rejects.toThrow();
		await fan.publish("fabric.lease.claim", {}, "k2");
		await fan.publish("fabric.lease.claim", {}, "k3");
		await fan.publish("fabric.lease.claim", {}, "k4");
		// The secondary overflow evicts its oldest (k2), not the within-bound primary-only k1.
		expect(fan.trackedMsgIds).toBe(3);
		await fan.publish("fabric.lease.claim", {}, "k1");
		expect(fan.compare()).toEqual([{ plane: "redpanda", mode: "enforce", primary: 1, secondary: 4, delta: 3 }]);
	});

	test("a failed shadow primary is not counted as accepted in compare (F-2)", async () => {
		const fan = new FanOutPublisher([
			{ name: "nats", mode: "shadow", publish: async () => { throw new Error("nats-unavailable"); } },
			{ name: "redpanda", mode: "shadow", publish: async () => {} },
		]);
		// A shadow secondary's success alone does not resolve the publish: no primary or enforce
		// secondary accepted it, so it throws and the row stays pending.
		await expect(fan.publish("fabric.lease.claim", {}, "k")).rejects.toThrow("nats-unavailable");
		expect(fan.compare()).toEqual([{ plane: "redpanda", mode: "shadow", primary: 0, secondary: 1, delta: 1 }]);
		expect(fan.verdictsFor("nats")).toEqual({ published: 0, failed: 1, skipped: 0 });
	});

	test("a publish no primary or enforce secondary accepted throws (F-1)", async () => {
		const fail = async () => { throw new Error("down"); };
		// Single shadow primary (the sole sink, e.g. Redpanda behind an off NATS).
		await expect(new FanOutPublisher([{ name: "redpanda", mode: "shadow", publish: fail }]).publish("fabric.lease.claim", {}, "k")).rejects.toThrow("down");
		// Shadow primary failed and every shadow secondary failed too.
		const allShadow = new FanOutPublisher([
			{ name: "nats", mode: "shadow", publish: fail },
			{ name: "redpanda", mode: "shadow", publish: fail },
		]);
		await expect(allShadow.publish("fabric.lease.claim", {}, "k")).rejects.toThrow("down");
		// An enforce secondary accepting it resolves the publish despite the failed shadow primary.
		const enforceAccepts = new FanOutPublisher([
			{ name: "nats", mode: "shadow", publish: fail },
			{ name: "redpanda", mode: "enforce", publish: async () => {} },
		]);
		await enforceAccepts.publish("fabric.lease.claim", {}, "k");
	});

	test("an enforce secondary failure still attempts later secondaries before throwing (F-5)", async () => {
		const reached: string[] = [];
		const fan = new FanOutPublisher([
			{ name: "nats", mode: "shadow", publish: async () => { throw new Error("nats-down"); } },
			{ name: "s1", mode: "shadow", publish: async () => { reached.push("s1"); } },
			{ name: "s2", mode: "enforce", publish: async () => { reached.push("s2"); throw new Error("s2-down"); } },
			{ name: "s3", mode: "shadow", publish: async () => { reached.push("s3"); } },
		]);
		await expect(fan.publish("fabric.lease.claim", {}, "k")).rejects.toThrow("s2-down");
		expect(reached).toEqual(["s1", "s2", "s3"]);
		expect(fan.snapshot()).toEqual({
			nats: { published: 0, failed: 1, skipped: 0 },
			s1: { published: 1, failed: 0, skipped: 0 },
			s2: { published: 0, failed: 1, skipped: 0 },
			s3: { published: 1, failed: 0, skipped: 0 },
		});
		expect(fan.compare()).toEqual([
			{ plane: "s1", mode: "shadow", primary: 0, secondary: 1, delta: 1 },
			{ plane: "s2", mode: "enforce", primary: 0, secondary: 0, delta: 0 },
			{ plane: "s3", mode: "shadow", primary: 0, secondary: 1, delta: 1 },
		]);
	});

	test("construction is refused for no planes, duplicate names or an off primary", () => {
		expect(() => new FanOutPublisher([])).toThrow(TypeError);
		expect(() => new FanOutPublisher([{ name: "a", mode: "shadow", publish: async () => {} }, { name: "a", mode: "shadow", publish: async () => {} }])).toThrow(TypeError);
		expect(() => new FanOutPublisher([{ name: "a", mode: "off", publish: async () => {} }])).toThrow(TypeError);
	});
});
