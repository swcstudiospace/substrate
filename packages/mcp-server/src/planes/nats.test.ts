/**
 * The NATS JetStream plane (v1.17 MF1). Unit tests run against an in-memory port: no socket, no broker, deterministic.
 * The live test runs only when SUBSTRATE_TEST_NATS_URL names a JetStream broker:
 *   SUBSTRATE_TEST_NATS_URL=nats://127.0.0.1:4222 bun test planes/nats
 */
import { describe, expect, test, spyOn } from "bun:test";
import { AckPolicy, jetstreamManager } from "@nats-io/jetstream";
import { connect, type NatsConnection } from "@nats-io/transport-node";
import { gatherOutboxRow } from "../fabric/gather.ts";
import { natsRow, natsState, outboxRow } from "../fabric/status.ts";
import { FabricOutbox, MemoryFabricStore } from "../fabric-outbox.ts";
import { defined } from "../test-support.ts";
import {
	FABRIC_STREAM,
	FabricRelay,
	NatsArgumentError,
	NatsConfigError,
	NatsConnectError,
	NatsPlane,
	NatsSubjectError,
	type NatsDelivery,
	type NatsPort,
	connectNatsPort,
	natsConnectOptions,
	natsPublisher,
	parseNatsMode,
	startNatsPlane,
} from "./nats.ts";

type Behavior = "ok" | "error" | "hang";

/** An in-memory port that counts every attempt and can fail or hang on demand. */
class FakePort implements NatsPort {
	attempts = 0;
	published: { subject: string; payload: string; msgId: string }[] = [];
	deliveries: NatsDelivery[] = [];
	behavior: Behavior = "ok";

	async publish(message: { subject: string; payload: string; msgId: string }): Promise<void> {
		this.attempts += 1;
		await this.gate();
		this.published.push(message);
	}

	async pull(): Promise<NatsDelivery[]> {
		this.attempts += 1;
		await this.gate();
		return this.deliveries;
	}

	async lastOnSubject(subject: string): Promise<string | null> {
		this.attempts += 1;
		await this.gate();
		return this.published.findLast((message) => message.subject === subject)?.payload ?? null;
	}

	async probe(): Promise<void> {
		this.attempts += 1;
		await this.gate();
	}

	async close(): Promise<void> {}

	private async gate(): Promise<void> {
		if (this.behavior === "error") throw new Error("broker refused the connection");
		if (this.behavior === "hang") await Promise.withResolvers<void>().promise;
	}
}

const AT = "2026-12-15T00:00:00.000Z";

describe("the mode gate and the no-throw contract", () => {
	test("(a) mode off: zero connection attempts on the port; publish returns a skipped result and does not throw", async () => {
		const port = new FakePort();
		const plane = new NatsPlane({ mode: "off", port });
		const published = await plane.publish("fabric.graph.lease", { holder: "A01" }, { dedupeKey: "lease-1" });
		expect(published).toEqual({ ok: false, outcome: "skipped", reason: "off" });
		expect(await plane.probe()).toEqual({ ok: false, outcome: "skipped", reason: "off" });
		expect(await plane.pull("ingest", 10, 500)).toEqual({ ok: false, outcome: "skipped", reason: "off" });
		expect(port.attempts).toBe(0);
	});

	test("(b) mode enforce with the port erroring: publish resolves ok:false with a reason and never throws", async () => {
		const port = new FakePort();
		port.behavior = "error";
		const plane = new NatsPlane({ mode: "enforce", port, deadlineMs: 200 });
		const result = await plane.publish("fabric.memory.receipt", { n: 1 }, { dedupeKey: "receipt-1" });
		expect(result).toEqual({ ok: false, outcome: "failed", reason: "error" });
		expect(port.attempts).toBe(1);
	});

	test("(b) mode enforce with the port hanging: publish resolves before its deadline with ok:false and reason timeout", async () => {
		const port = new FakePort();
		port.behavior = "hang";
		const plane = new NatsPlane({ mode: "enforce", port, deadlineMs: 50 });
		const startedAt = Date.now();
		const result = await plane.publish("fabric.recall.feedback", { n: 2 }, { dedupeKey: "feedback-2" });
		expect(result).toEqual({ ok: false, outcome: "failed", reason: "timeout" });
		expect(Date.now() - startedAt).toBeLessThan(1_000);
	});
});

describe("the in-flight cap", () => {
	test("a publish past the cap fails fast, sends nothing and leaves the breaker closed", async () => {
		const port = new FakePort();
		port.behavior = "hang";
		const plane = new NatsPlane({ mode: "enforce", port, deadlineMs: 20, maxInFlight: 1, breaker: { failureThreshold: 2 } });
		await plane.publish("fabric.graph.lease", {}, { dedupeKey: "a" });
		for (let i = 0; i < 3; i++) {
			expect(await plane.publish("fabric.graph.lease", {}, { dedupeKey: "b" })).toEqual({ ok: false, outcome: "failed", reason: "overloaded" });
		}
		expect(port.attempts).toBe(1);
		expect(plane.snapshot().breaker).toBe("closed");
	});
});

describe("the pull bound", () => {
	test("a fetch that lands just past its expiry still returns its messages (the local bound carries grace)", async () => {
		const slowPort: NatsPort = {
			publish: async () => {},
			pull: async () => {
				await new Promise((resolve) => setTimeout(resolve, 120));
				return [{ subject: "fabric.memory.write", payload: "{}", ack: async () => {} }];
			},
			lastOnSubject: async () => null,
			probe: async () => {},
			close: async () => {},
		};
		const plane = new NatsPlane({ mode: "enforce", port: slowPort });
		const pulled = await plane.pull("reader", 10, 50);
		expect(pulled.ok).toBe(true);
		if (!pulled.ok || pulled.outcome !== "pulled") throw new Error("pull did not return messages");
		expect(pulled.messages.map((message) => message.payload)).toEqual(["{}"]);
	});
});

describe("lastOnSubject", () => {
	test("is observed under its own op label, not pull", async () => {
		const ops: string[] = [];
		const plane = new NatsPlane({ mode: "enforce", port: new FakePort(), observe: (sample) => ops.push(sample.op) });
		expect(await plane.lastOnSubject("fabric.a.b")).toEqual({ ok: true, value: null });
		expect(ops).toEqual(["last"]);
	});
});

describe("dedupe and subject validation", () => {
	test("(c) the Nats-Msg-Id header equals the dedupeKey passed in", async () => {
		const port = new FakePort();
		const plane = new NatsPlane({ mode: "enforce", port });
		const result = await plane.publish("fabric.memory.receipt", { a: 1 }, { dedupeKey: "receipt-7f3" });
		expect(result).toEqual({ ok: true, outcome: "published" });
		expect(port.published).toEqual([{ subject: "fabric.memory.receipt", payload: '{"a":1}', msgId: "receipt-7f3" }]);
	});

	test("(d) a subject outside fabric.* is rejected with a typed error, and the port is never called", async () => {
		const port = new FakePort();
		const plane = new NatsPlane({ mode: "enforce", port });
		for (const subject of ["orders.created", "fabric", "fabric.", "fabric..lease", "fabric.>", "fabric.a.*", "xfabric.a"]) {
			await expect(plane.publish(subject, {}, { dedupeKey: "k" })).rejects.toBeInstanceOf(NatsSubjectError);
		}
		expect(port.attempts).toBe(0);
	});

	test("an empty dedupe key and a pull batch outside 1..1000 are typed argument errors", async () => {
		const plane = new NatsPlane({ mode: "enforce", port: new FakePort() });
		await expect(plane.publish("fabric.a.b", {}, { dedupeKey: "" })).rejects.toBeInstanceOf(NatsArgumentError);
		await expect(plane.pull("ingest", 0, 100)).rejects.toBeInstanceOf(NatsArgumentError);
		await expect(plane.pull("ingest", 1001, 100)).rejects.toBeInstanceOf(NatsArgumentError);
	});
});

describe("the breaker", () => {
	test("after the threshold, calls are refused without touching the port", async () => {
		const port = new FakePort();
		port.behavior = "error";
		const plane = new NatsPlane({ mode: "enforce", port, deadlineMs: 200, breaker: { failureThreshold: 2, openMs: 60_000 } });
		await plane.publish("fabric.a.b", {}, { dedupeKey: "k1" });
		await plane.publish("fabric.a.b", {}, { dedupeKey: "k2" });
		const refused = await plane.publish("fabric.a.b", {}, { dedupeKey: "k3" });
		expect(refused).toEqual({ ok: false, outcome: "failed", reason: "breaker-open" });
		expect(port.attempts).toBe(2);
		expect(plane.snapshot().breaker).toBe("open");
	});
});

describe("(e) the nats status row", () => {
	test("status row is unknown when the plane is off", async () => {
		const plane = new NatsPlane({ mode: "off", port: new FakePort() });
		await plane.probe();
		expect(natsRow(plane.snapshot(), AT)).toMatchObject({ resource: "nats", state: "unknown", mode: "off" });
	});

	test("status row is unknown until a probe succeeds, and only ok after one", async () => {
		const port = new FakePort();
		const plane = new NatsPlane({ mode: "enforce", port });
		await plane.publish("fabric.a.b", {}, { dedupeKey: "k" });
		expect(natsState(plane.snapshot())).toBe("unknown");
		expect(await plane.probe()).toEqual({ ok: true, outcome: "probed" });
		expect(natsRow(plane.snapshot(), AT)).toMatchObject({ state: "ok", source: "nats.probe", checkedAt: AT });
	});

	test("status row is degraded while the breaker is open", async () => {
		const port = new FakePort();
		port.behavior = "error";
		const plane = new NatsPlane({ mode: "enforce", port, deadlineMs: 200, breaker: { failureThreshold: 1, openMs: 60_000 } });
		await plane.probe();
		expect(natsRow(plane.snapshot(), AT).state).toBe("degraded");
	});

	test("status row is unavailable after a failed probe while the breaker is still closed", async () => {
		const port = new FakePort();
		port.behavior = "error";
		const plane = new NatsPlane({ mode: "enforce", port, deadlineMs: 200 });
		await plane.probe();
		expect(natsRow(plane.snapshot(), AT).state).toBe("unavailable");
	});
});

const LIVE_URL = process.env.SUBSTRATE_TEST_NATS_URL?.trim();
if (LIVE_URL === undefined || LIVE_URL === "") {
	console.log("skip: SUBSTRATE_TEST_NATS_URL is unset; the live NATS JetStream test is not run");
}

(LIVE_URL ? describe : describe.skip)("live NATS JetStream broker", () => {
	test("probe, publish a deduplicated message and pull it from a durable consumer on FABRIC", async () => {
		const url = defined(LIVE_URL, "SUBSTRATE_TEST_NATS_URL");
		const stream = process.env.SUBSTRATE_TEST_NATS_STREAM ?? FABRIC_STREAM;
		const admin = await connect(natsConnectOptions(url));
		const jsm = await jetstreamManager(admin);
		const marker = `ut${Date.now().toString(36)}`;
		// The port first: connecting it is what creates the FABRIC stream on a broker that has never
		// carried one, and the consumer add below needs the stream to already exist.
		const port = await connectNatsPort({ servers: url, deadlineMs: 5_000, streamMaxBytes: Number(process.env.SUBSTRATE_TEST_NATS_STREAM_MAX_BYTES ?? "") || undefined, stream });
		try {
			await jsm.consumers.add(stream, {
				durable_name: marker,
				ack_policy: AckPolicy.Explicit,
				filter_subject: `fabric.ut.${marker}`,
			});
			const plane = new NatsPlane({ mode: "enforce", port, deadlineMs: 2_000 });
			expect(await plane.probe()).toEqual({ ok: true, outcome: "probed" });
			const subject = `fabric.ut.${marker}`;
			expect(await plane.publish(subject, { n: 1 }, { dedupeKey: `${marker}-1` })).toEqual({ ok: true, outcome: "published" });
			expect(await plane.publish(subject, { n: 1 }, { dedupeKey: `${marker}-1` })).toEqual({ ok: true, outcome: "published" });
			const pulled = await plane.pull(marker, 10, 2_000);
			expect(pulled.ok).toBe(true);
			if (!pulled.ok || pulled.outcome !== "pulled") throw new Error("pull did not return messages");
			expect(pulled.messages.map((message) => message.payload)).toEqual(['{"n":1}']);
			for (const message of pulled.messages) await message.ack();
			// Reads the configured stream, so a shared stream (SUBSTRATE_TEST_NATS_STREAM) answers too.
			expect(await plane.lastOnSubject(subject)).toEqual({ ok: true, value: '{"n":1}' });
		} finally {
			await jsm.consumers.delete(stream, marker).catch(() => undefined);
			await port.close();
			await admin.close();
		}
	});
});

describe("parseNatsMode", () => {
	test("unset or blank is off, the three modes parse case- and space-insensitively, anything else refuses", () => {
		expect(parseNatsMode(undefined)).toBe("off");
		expect(parseNatsMode("  ")).toBe("off");
		expect(parseNatsMode(" Shadow ")).toBe("shadow");
		expect(parseNatsMode("ENFORCE")).toBe("enforce");
		expect(() => parseNatsMode("on")).toThrow(NatsConfigError);
	});
});

describe("the composition path and the late connect", () => {
	test("(a) SUBSTRATE_NATS off: the composition path never dials, and no plane is built", async () => {
		let dials = 0;
		const dial = async (): Promise<NatsConnection> => {
			dials += 1;
			throw new Error("must not dial");
		};
		expect(await startNatsPlane({ mode: "off", servers: "nats://127.0.0.1:4222", dial })).toBeNull();
		expect(dials).toBe(0);
	});

	test("(a) a mode that is not off with no server wired is a configuration error, and dials nothing", async () => {
		let dials = 0;
		const dial = async (): Promise<NatsConnection> => {
			dials += 1;
			throw new Error("must not dial");
		};
		await expect(startNatsPlane({ mode: "shadow", servers: null, dial })).rejects.toBeInstanceOf(NatsConfigError);
		expect(dials).toBe(0);
	});

	test("(c) a non-positive streamMaxBytes refuses before any dial", async () => {
		let dials = 0;
		const dial = async (): Promise<NatsConnection> => {
			dials += 1;
			throw new Error("must not dial");
		};
		await expect(connectNatsPort({ servers: "nats://127.0.0.1:4222", streamMaxBytes: 0, dial })).rejects.toBeInstanceOf(NatsArgumentError);
		expect(dials).toBe(0);
	});

	test("(d) a blank stream name refuses before any dial", async () => {
		let dials = 0;
		const dial = async (): Promise<NatsConnection> => {
			dials += 1;
			throw new Error("must not dial");
		};
		await expect(connectNatsPort({ servers: "nats://127.0.0.1:4222", stream: "  ", dial })).rejects.toBeInstanceOf(NatsArgumentError);
		expect(dials).toBe(0);
	});

	test("(b) a connect that completes after its deadline is closed, and the caller gets a connect failure", async () => {
		const { promise: landing, resolve: land } = Promise.withResolvers<NatsConnection>();
		const { promise: closed, resolve: markClosed } = Promise.withResolvers<void>();
		const dial = (): Promise<NatsConnection> => landing;
		await expect(connectNatsPort({ servers: "nats://127.0.0.1:4222", deadlineMs: 20, dial })).rejects.toBeInstanceOf(NatsConnectError);
		land({ close: async () => markClosed() } as unknown as NatsConnection);
		await closed;
	});
});

describe("the outbox relay", () => {
	test("(d) the relay publishes each row through NatsPlane.publish under its dedupe key, then marks it published", async () => {
		const store = new MemoryFabricStore();
		const outbox = new FabricOutbox(store);
		await outbox.transaction((tx) => outbox.enqueue(tx, { dedupeKey: "lease-9", subject: "fabric.graph.lease", payload: { holder: "A01" } }));
		const port = new FakePort();
		const relay = new FabricRelay({ outbox, publish: natsPublisher(new NatsPlane({ mode: "enforce", port })), intervalMs: 1_000, deadlineMs: 500 });
		expect(await relay.tick()).toEqual({ claimed: 1, published: 1, failed: 0, shed: 0, deferred: 0 });
		expect(port.published).toEqual([{ subject: "fabric.graph.lease", payload: '{"holder":"A01"}', msgId: "lease-9" }]);
		expect(store.outboxRows()[0]?.publishedAt).not.toBeNull();
	});

	test("(d) a publish that the plane reports as failed leaves the row pending, with its attempt and last_error recorded", async () => {
		const store = new MemoryFabricStore();
		const outbox = new FabricOutbox(store);
		await outbox.transaction((tx) => outbox.enqueue(tx, { dedupeKey: "lease-10", subject: "fabric.graph.lease", payload: {} }));
		const port = new FakePort();
		port.behavior = "error";
		const publish = natsPublisher(new NatsPlane({ mode: "enforce", port, deadlineMs: 200 }));
		expect(await outbox.drainOnce({ publish, deadlineMs: 500 })).toEqual({ claimed: 1, published: 0, failed: 1, shed: 0, deferred: 0 });
		expect(store.outboxRows()[0]).toMatchObject({ publishedAt: null, attempts: 1, lastError: "NATS publish failed: error" });
	});

	test("(f) drained is false before any pass, true after a clean pass, and false after a pass with a failed publish", async () => {
		const store = new MemoryFabricStore();
		const outbox = new FabricOutbox(store);
		await outbox.transaction((tx) => outbox.enqueue(tx, { dedupeKey: "lease-11", subject: "fabric.graph.lease", payload: {} }));
		const port = new FakePort();
		const relay = new FabricRelay({ outbox, publish: natsPublisher(new NatsPlane({ mode: "enforce", port, deadlineMs: 200 })), intervalMs: 1_000, deadlineMs: 500 });
		expect(relay.drained).toBe(false);
		await relay.tick();
		expect(relay.drained).toBe(true);
		port.behavior = "error";
		await outbox.transaction((tx) => outbox.enqueue(tx, { dedupeKey: "lease-12", subject: "fabric.graph.lease", payload: {} }));
		await relay.tick();
		expect(relay.drained).toBe(false);
	});

	test("(f) drained is false after a drain that rejects, so a failed pass never reads as drained", async () => {
		const store = new MemoryFabricStore();
		const outbox = new FabricOutbox(store);
		const relay = new FabricRelay({ outbox, publish: async () => undefined, intervalMs: 1_000, deadlineMs: 500, onError: () => undefined });
		outbox.drainOnce = async () => {
			throw new Error("mark failed");
		};
		expect(await relay.tick()).toBeNull();
		expect(relay.drained).toBe(false);
	});

	test("a relay with no onError writes a rejected drain to stderr", async () => {
		const outbox = new FabricOutbox(new MemoryFabricStore());
		const relay = new FabricRelay({ outbox, publish: async () => undefined, intervalMs: 1_000, deadlineMs: 500 });
		outbox.drainOnce = async () => {
			throw new Error("mark failed");
		};
		const write = spyOn(process.stderr, "write").mockImplementation(() => true);
		try {
			await relay.tick();
			expect(write.mock.calls.map((call) => String(call[0])).join("")).toContain("fabric relay drain failed: mark failed");
		} finally {
			write.mockRestore();
		}
	});

	test("a relay whose publish always fails (NATS unreachable at boot) keeps draining: rows stay pending with attempts recorded, drained stays false", async () => {
		const store = new MemoryFabricStore();
		const outbox = new FabricOutbox(store);
		await outbox.transaction((tx) => outbox.enqueue(tx, { dedupeKey: "lease-13", subject: "fabric.graph.lease", payload: {} }));
		const relay = new FabricRelay({
			outbox,
			publish: async (): Promise<void> => { throw new Error("NATS publish failed: nats-unavailable"); },
			intervalMs: 1_000,
			deadlineMs: 500,
			onError: () => undefined,
		});
		expect(await relay.tick()).toEqual({ claimed: 1, published: 0, failed: 1, shed: 0, deferred: 0 });
		expect(relay.drained).toBe(false);
		expect(store.outboxRows()[0]).toMatchObject({ publishedAt: null, attempts: 1, lastError: "NATS publish failed: nats-unavailable" });
		expect(await relay.tick()).toEqual({ claimed: 1, published: 0, failed: 1, shed: 0, deferred: 0 });
		expect(store.outboxRows()[0]).toMatchObject({ attempts: 2 });
	});
});

describe("the outbox status row", () => {
	const AT = "2026-12-15T00:00:00.000Z";

	test("(e) unknown when the flag is off, with no read taken, and while the relay has not drained", async () => {
		let reads = 0;
		const read = async () => {
			reads += 1;
			return { pending: 3, oldestCreatedAt: "2026-12-14T23:58:30.000Z", relayDrained: true };
		};
		expect((await gatherOutboxRow({ enabled: false, checkedAt: AT, read })).state).toBe("unknown");
		expect(reads).toBe(0);
		expect(outboxRow({ enabled: true, read: null }, AT).state).toBe("unknown");
		expect(outboxRow({ enabled: true, read: { pending: 3, oldestCreatedAt: null, relayDrained: false } }, AT).state).toBe("unknown");
	});

	test("reports lag and the age of the oldest unpublished row once the relay has drained, and unknown when the read fails", async () => {
		const drained = { pending: 3, oldestCreatedAt: "2026-12-14T23:59:30.000Z", relayDrained: true };
		expect(outboxRow({ enabled: true, read: drained }, AT)).toMatchObject({ state: "ok", lag: 3, oldestUnpublishedAgeS: 30 });
		expect(await gatherOutboxRow({ enabled: true, checkedAt: AT, read: async () => drained })).toMatchObject({ state: "ok", lag: 3 });
		expect(
			await gatherOutboxRow({
				enabled: true,
				checkedAt: AT,
				read: async () => {
					throw new Error("connection refused");
				},
			}),
		).toMatchObject({ state: "unknown", lag: null });
	});
});

describe("natsConnectOptions", () => {
	test("a token in userinfo becomes the token option, and the server string carries no credential", () => {
		expect(natsConnectOptions("nats://s3cret@127.0.0.1:4422")).toEqual({ servers: ["nats://127.0.0.1:4422"], token: "s3cret" });
	});

	test("user and password in userinfo become the user and pass options", () => {
		expect(natsConnectOptions("nats://fabric:hunter2@127.0.0.1:4422")).toEqual({ servers: ["nats://127.0.0.1:4422"], user: "fabric", pass: "hunter2" });
	});

	test("no userinfo: the server passes through and no credential option is set", () => {
		expect(natsConnectOptions("nats://127.0.0.1:4222")).toEqual({ servers: ["nats://127.0.0.1:4222"] });
		expect(natsConnectOptions(["127.0.0.1:4222", "127.0.0.1:4223"])).toEqual({ servers: ["127.0.0.1:4222", "127.0.0.1:4223"] });
	});

	test("percent-encoded userinfo is decoded", () => {
		expect(natsConnectOptions("nats://tok%40x@127.0.0.1:4422")).toEqual({ servers: ["nats://127.0.0.1:4422"], token: "tok@x" });
	});

	test("a server string that does not parse passes through untouched", () => {
		expect(natsConnectOptions("not a url")).toEqual({ servers: ["not a url"] });
	});
});
