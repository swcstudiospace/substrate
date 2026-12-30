import { describe, expect, test } from "bun:test";
import { FakeGate, PlaneArgumentError, PlaneBreaker, PlaneConfigError, PlaneCore, bounded, parsePlaneMode, parsePlaneUrl } from "./plane-kit.ts";

describe("parsePlaneMode", () => {
	test("unset and blank are off", () => {
		expect(parsePlaneMode("SUBSTRATE_X", undefined)).toBe("off");
		expect(parsePlaneMode("SUBSTRATE_X", "  ")).toBe("off");
	});
	test("is case and space insensitive", () => {
		expect(parsePlaneMode("SUBSTRATE_X", " Shadow ")).toBe("shadow");
	});
	test("anything else throws naming the flag", () => {
		expect(() => parsePlaneMode("SUBSTRATE_X", "on")).toThrow(PlaneConfigError);
		expect(() => parsePlaneMode("SUBSTRATE_X", "on")).toThrow("SUBSTRATE_X");
	});
});

describe("parsePlaneUrl", () => {
	test("accepts https and loopback http", () => {
		expect(parsePlaneUrl("F", "https://qdrant.example:6333/")).toBe("https://qdrant.example:6333");
		expect(parsePlaneUrl("F", "http://127.0.0.1:6333")).toBe("http://127.0.0.1:6333");
		expect(parsePlaneUrl("F", "http://localhost:8123")).toBe("http://localhost:8123");
		expect(parsePlaneUrl("F", "http://[::1]:8123")).toBe("http://[::1]:8123");
	});
	test("refuses plaintext to a non-loopback host and junk", () => {
		expect(() => parsePlaneUrl("F", "http://qdrant.example:6333")).toThrow(PlaneConfigError);
		expect(() => parsePlaneUrl("F", "http://127.0.0.1.evil.com:6333")).toThrow(PlaneConfigError);
		expect(() => parsePlaneUrl("F", "not a url")).toThrow(PlaneConfigError);
		expect(() => parsePlaneUrl("F", undefined)).toThrow(PlaneConfigError);
	});
});

describe("bounded", () => {
	test("settles a hang as a timeout and a rejection as an error", async () => {
		expect(await bounded(() => new Promise<never>(() => {}), 10)).toEqual({ ok: false, reason: "timeout" });
		expect(await bounded(() => Promise.reject(new Error("x")), 10)).toEqual({ ok: false, reason: "error" });
		expect(await bounded(async () => 7, 10)).toEqual({ ok: true, value: 7 });
	});
});

describe("bounded signal", () => {
	test("aborts the work's signal at the deadline and leaves a settled call's signal alone", async () => {
		let hung: AbortSignal | undefined;
		await bounded((signal) => {
			hung = signal;
			return new Promise<never>(() => {});
		}, 10);
		expect(hung?.aborted).toBe(true);
		let done: AbortSignal | undefined;
		await bounded(async (signal) => {
			done = signal;
		}, 10);
		await Bun.sleep(25);
		expect(done?.aborted).toBe(false);
	});
});

describe("PlaneBreaker", () => {
	test("opens after the threshold, then lets exactly one probe through after openMs", () => {
		let t = 0;
		const b = new PlaneBreaker({ failureThreshold: 2, openMs: 100 }, () => t);
		b.onFailure();
		expect(b.state()).toBe("closed");
		b.onFailure();
		expect(b.state()).toBe("open");
		expect(b.allow()).toBe(false);
		t = 100;
		expect(b.state()).toBe("half-open");
		expect(b.allow()).toBe(true);
		expect(b.allow()).toBe(false);
		b.onSuccess();
		expect(b.state()).toBe("closed");
	});
});

describe("PlaneCore", () => {
	class Demo extends PlaneCore {
		constructor(mode: "off" | "shadow", port: FakeGate, breaker?: { failureThreshold: number; openMs: number }, now?: () => number) {
			super({ name: "demo", mode, probePort: () => port.gate(), closePort: async () => {}, deadlineMs: 20, breaker, now });
		}
		go(gate: FakeGate) {
			return this.run(async () => {
				await gate.gate();
				return 1;
			});
		}
	}

	test("off never touches the port and counts skips", async () => {
		const g = new FakeGate();
		const p = new Demo("off", g);
		expect(await p.go(g)).toEqual({ ok: false, outcome: "skipped", reason: "off" });
		expect(await p.probe()).toEqual({ ok: false, outcome: "skipped", reason: "off" });
		expect(g.calls).toBe(0);
		expect(p.snapshot()).toMatchObject({ mode: "off", probe: null, lastCall: null, skipped: 2 });
	});

	test("a hang is a timeout, a fault is an error, neither rejects", async () => {
		const g = new FakeGate();
		const p = new Demo("shadow", g);
		g.hangNext();
		expect(await p.go(g)).toEqual({ ok: false, outcome: "failed", reason: "timeout" });
		g.failNext();
		expect(await p.go(g)).toEqual({ ok: false, outcome: "failed", reason: "error" });
		expect(await p.go(g)).toEqual({ ok: true, value: 1 });
	});

	test("breaker opens after the threshold and the port is then not called", async () => {
		let t = 0;
		const g = new FakeGate();
		const p = new Demo("shadow", g, { failureThreshold: 2, openMs: 100 }, () => t);
		g.failNext(2);
		await p.go(g);
		await p.go(g);
		const before = g.calls;
		expect(await p.go(g)).toEqual({ ok: false, outcome: "failed", reason: "breaker-open" });
		expect(g.calls).toBe(before);
		t = 100;
		expect(await p.go(g)).toEqual({ ok: true, value: 1 });
		expect(p.snapshot().breaker).toBe("closed");
	});

	test("work past the cap is refused without reaching the port or the breaker, until a running call settles", async () => {
		class Capped extends PlaneCore {
			call(work: () => Promise<void>) {
				return this.run(work);
			}
		}
		const p = new Capped({ name: "capped", mode: "shadow", probePort: async () => {}, closePort: async () => {}, deadlineMs: 10, maxInFlight: 1, breaker: { failureThreshold: 2 } });
		const held = Promise.withResolvers<void>();
		// Times out for the caller, but the work ignores its signal and keeps its slot.
		expect(await p.call(() => held.promise)).toEqual({ ok: false, outcome: "failed", reason: "timeout" });
		let reached = 0;
		const next = async () => {
			reached += 1;
		};
		for (let i = 0; i < 3; i++) expect(await p.call(next)).toEqual({ ok: false, outcome: "failed", reason: "overloaded" });
		expect(reached).toBe(0);
		expect(p.snapshot().breaker).toBe("closed");
		held.resolve();
		await Bun.sleep(0);
		expect(await p.call(next)).toEqual({ ok: true, value: undefined });
	});

	test("probe outcome is recorded and a bad deadline throws", async () => {
		const g = new FakeGate();
		const p = new Demo("shadow", g);
		expect(await p.probe()).toEqual({ ok: true, outcome: "probed" });
		expect(p.snapshot().probe).toBe("ok");
		g.failNext();
		await p.probe();
		expect(p.snapshot().probe).toBe("failed");
		expect(() => new (class extends PlaneCore {})({ name: "x", mode: "off", probePort: async () => {}, closePort: async () => {}, deadlineMs: 0 })).toThrow(PlaneArgumentError);
	});
});
