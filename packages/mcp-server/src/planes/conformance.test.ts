/**
 * The plane conformance suite (v1.18 NF9): one contract, run over every plane client. A plane that joins the estate joins this
 * list; a case a plane cannot pass is a defect in the plane, not an exception in the suite.
 */
import { describe, expect, test } from "bun:test";
import { NatsPlane, type NatsPort } from "./nats.ts";
import { FakeGate, type DataPlane, type PlaneSnapshot } from "./plane-kit.ts";
import { ClickHousePlane, createFakeClickHousePort } from "./clickhouse.ts";
import { QdrantPlane, createFakeQdrantPort } from "./qdrant.ts";
import { RedpandaPlane, createFakeRedpandaPort } from "./redpanda.ts";

interface Rig {
	plane: DataPlane;
	gate: { failNext(n?: number): void; hangNext(): void; readonly calls: number };
	/** One ordinary call the plane makes on its port, used to exercise the deadline and the breaker. */
	call(): Promise<unknown>;
}

interface Opts {
	mode: "off" | "shadow";
	deadlineMs: number;
	breaker: { failureThreshold: number; openMs: number };
	now: () => number;
}

/** A NATS port over the shared gate, so the NATS plane is held to the same hooks as the new planes. */
function natsPort(gate: FakeGate): NatsPort {
	return {
		publish: () => gate.gate(),
		pull: async () => {
			await gate.gate();
			return [];
		},
		lastOnSubject: async () => {
			await gate.gate();
			return null;
		},
		probe: () => gate.gate(),
		close: async () => {},
	};
}

const RIGS: { name: string; make(o: Opts): Rig }[] = [
	{
		name: "qdrant",
		make: (o) => {
			const port = createFakeQdrantPort();
			const plane = new QdrantPlane({ ...o, port });
			return { plane, gate: port, call: () => plane.getCollection("c") };
		},
	},
	{
		name: "redpanda",
		make: (o) => {
			const port = createFakeRedpandaPort();
			const plane = new RedpandaPlane({ ...o, port });
			return { plane, gate: port, call: () => plane.publish("fabric-x", { key: "k", value: "v", dedupeKey: "d" }) };
		},
	},
	{
		name: "clickhouse",
		make: (o) => {
			const port = createFakeClickHousePort();
			const plane = new ClickHousePlane({ ...o, port });
			return { plane, gate: port, call: () => plane.insertRows("substrate_t", [{ a: 1 }]) };
		},
	},
	{
		name: "nats",
		make: (o) => {
			const gate = new FakeGate();
			const nats = new NatsPlane({ mode: o.mode, port: natsPort(gate), deadlineMs: o.deadlineMs, breaker: o.breaker, now: o.now });
			const plane: DataPlane = {
				name: "nats",
				snapshot: (): PlaneSnapshot => {
					const s = nats.snapshot();
					return { mode: s.mode, probe: s.probe, lastCall: s.lastCall, breaker: s.breaker, succeeded: s.published, failed: s.failed, skipped: s.skipped };
				},
				probe: () => nats.probe(),
				close: () => nats.close(),
			};
			return { plane, gate, call: () => nats.publish("fabric.x.y", { a: 1 }, { dedupeKey: "d" }) };
		},
	},
];

const opts = (mode: "off" | "shadow", now: () => number = Date.now): Opts => ({ mode, deadlineMs: 25, breaker: { failureThreshold: 3, openMs: 1000 }, now });

for (const { name, make } of RIGS) {
	describe(`plane contract: ${name}`, () => {
		test("off: the port is never touched, the snapshot is unprobed, probe is skipped", async () => {
			const r = make(opts("off"));
			expect(await r.plane.probe()).toEqual({ ok: false, outcome: "skipped", reason: "off" });
			await r.call();
			expect(r.gate.calls).toBe(0);
			expect(r.plane.snapshot()).toMatchObject({ mode: "off", probe: null, lastCall: null });
		});

		test("a hang settles as a timeout and never rejects", async () => {
			const r = make(opts("shadow"));
			r.gate.hangNext();
			expect(await r.call()).toMatchObject({ ok: false, outcome: "failed", reason: "timeout" });
		});

		test("a transport fault settles as a failure and never rejects", async () => {
			const r = make(opts("shadow"));
			r.gate.failNext();
			expect(await r.call()).toMatchObject({ ok: false, outcome: "failed", reason: "error" });
			expect(r.plane.snapshot().lastCall).toBe("failed");
		});

		test("the breaker opens after the threshold, stops calling the port, and half-opens once", async () => {
			let t = 0;
			const r = make(opts("shadow", () => t));
			r.gate.failNext(3);
			for (let i = 0; i < 3; i++) await r.call();
			expect(r.plane.snapshot().breaker).toBe("open");
			const calls = r.gate.calls;
			expect(await r.call()).toMatchObject({ ok: false, outcome: "failed", reason: "breaker-open" });
			expect(r.gate.calls).toBe(calls);
			t = 1000;
			expect(r.plane.snapshot().breaker).toBe("half-open");
			expect(await r.call()).toMatchObject({ ok: true });
			expect(r.plane.snapshot().breaker).toBe("closed");
		});

		test("a successful probe is recorded; the snapshot carries only counts and enums", async () => {
			const r = make(opts("shadow"));
			expect(await r.plane.probe()).toEqual({ ok: true, outcome: "probed" });
			const snap = r.plane.snapshot();
			expect(snap.probe).toBe("ok");
			expect(Object.keys(snap).sort()).toEqual(["breaker", "failed", "lastCall", "mode", "probe", "skipped", "succeeded"]);
			expect(JSON.stringify(snap)).not.toMatch(/https?:|secret|password|substrate_t|fabric/);
		});
	});
}
