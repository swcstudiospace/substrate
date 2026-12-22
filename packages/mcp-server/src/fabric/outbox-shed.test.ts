/**
 * Outbox-depth SLO with breaker-aware shedding (v1.19 phase 129, XFD-07), integrated with the real outbox over the
 * in-memory store: derived rows are deferred (never dropped) while authoritative rows publish.
 */
import { describe, expect, test } from "bun:test";
import { FabricOutbox, type FabricTx, MemoryFabricStore, type PendingRow } from "../fabric-outbox.ts";
import { OUTBOX_DEPTH_RESUME_ROWS, OUTBOX_DEPTH_SLO_ROWS, OutboxShedError, OutboxShedGate } from "./outbox-shed.ts";

describe("OutboxShedGate", () => {
	test("under the SLO with a closed breaker everything publishes", () => {
		const gate = new OutboxShedGate();
		gate.observe({ depth: 10, breaker: "closed" });
		expect(gate.admits("fabric.alert.anomaly")).toBe(true);
		expect(gate.gauge()).toMatchObject({ depth: 10, shedding: false, cause: null, thresholdRows: OUTBOX_DEPTH_SLO_ROWS });
	});

	test("past the SLO derived subjects are shed and authoritative ones pass, with hysteresis on the way down", () => {
		const gate = new OutboxShedGate({ thresholdRows: 100, resumeRows: 50 });
		gate.observe({ depth: 100, authoritativeDepth: 100 });
		expect(gate.admits("fabric.alert.anomaly")).toBe(false);
		expect(gate.admits("fabric.lease.claim")).toBe(true);
		expect(gate.admits("fabric.ledger.event.note")).toBe(true);
		gate.observe({ depth: 70, authoritativeDepth: 70 });
		expect(gate.gauge().cause).toBe("depth");
		gate.observe({ depth: 50, authoritativeDepth: 50 });
		expect(gate.gauge().shedding).toBe(false);
	});

	test("the total-depth fallback resumes above resumeRows and on a stagnant total, without resurrecting a stale split (F-1, F-4)", () => {
		const gate = new OutboxShedGate({ thresholdRows: 100, resumeRows: 50 });
		gate.observe({ depth: 100, authoritativeDepth: 0 });
		expect(gate.gauge().authoritativeDepth).toBe(0);
		// Depth-only reading: triggers on total and clears the stored split in gauge().
		gate.observe({ depth: 100 });
		expect(gate.gauge()).toMatchObject({ shedding: true, authoritativeDepth: null });
		// Derived-only total between resumeRows and the threshold resumes despite shed rows staying in the total.
		gate.observe({ depth: 80, authoritativeDepth: null });
		expect(gate.gauge().shedding).toBe(false);
		// A total stuck at/above the threshold with no progress resumes and latches instead of deadlocking.
		gate.observe({ depth: 120 });
		expect(gate.gauge().shedding).toBe(true);
		gate.observe({ depth: 120 });
		expect(gate.gauge().shedding).toBe(false);
		gate.observe({ depth: 120 });
		expect(gate.gauge().shedding).toBe(false);
	});

	test("a split reading in the hysteresis band does not disarm the fallback stagnation resume (F-3)", () => {
		const gate = new OutboxShedGate({ thresholdRows: 100, resumeRows: 50 });
		gate.observe({ depth: 100 });
		expect(gate.gauge().shedding).toBe(true);
		gate.observe({ depth: 100, authoritativeDepth: 70 });
		expect(gate.gauge().shedding).toBe(true);
		gate.observe({ depth: 100 });
		expect(gate.gauge().shedding).toBe(false);
		gate.observe({ depth: 100 });
		expect(gate.gauge().shedding).toBe(false);
	});

	test("a split-triggered episode resumes on stagnant fallback readings once split readings are unavailable (F-3)", () => {
		const gate = new OutboxShedGate({ thresholdRows: 100, resumeRows: 50 });
		gate.observe({ depth: 100, authoritativeDepth: 100 });
		expect(gate.gauge().shedding).toBe(true);
		gate.observe({ depth: 100 });
		expect(gate.gauge().shedding).toBe(true);
		gate.observe({ depth: 100 });
		expect(gate.gauge().shedding).toBe(false);
		gate.observe({ depth: 100 });
		expect(gate.gauge().shedding).toBe(false);
	});

	test("an open or half-open breaker sheds derived subjects even with a small backlog", () => {
		const gate = new OutboxShedGate();
		gate.observe({ depth: 1, breaker: "open" });
		expect(gate.gauge()).toMatchObject({ shedding: true, cause: "breaker" });
		expect(gate.admits("fabric.learn.prefetch")).toBe(false);
		gate.observe({ depth: 1, breaker: "half-open" });
		expect(gate.admits("fabric.learn.prefetch")).toBe(false);
	});

	test("resume is based on the authoritative backlog, so shed derived rows alone never hold the gate shut", () => {
		const gate = new OutboxShedGate({ thresholdRows: 100, resumeRows: 50 });
		gate.observe({ depth: 100, authoritativeDepth: 100 });
		expect(gate.gauge().shedding).toBe(true);
		// Total stays above the resume level on shed derived rows alone, but the authoritative backlog drained.
		gate.observe({ depth: 3_000, authoritativeDepth: 10 });
		expect(gate.gauge()).toMatchObject({ shedding: false, authoritativeDepth: 10 });
		// Re-observing the same still-deep total must not flap shedding back on: the trigger uses the same
		// authoritative metric as the resume, so derived pending alone cannot re-trip it.
		gate.observe({ depth: 3_000, authoritativeDepth: 10 });
		expect(gate.gauge().shedding).toBe(false);
		gate.observe({ depth: 3_000, authoritativeDepth: 10 });
		expect(gate.gauge().shedding).toBe(false);
	});

	test("an unreadable depth keeps the last decision instead of guessing an empty backlog", () => {
		const gate = new OutboxShedGate({ thresholdRows: 10, resumeRows: 5 });
		gate.observe({ depth: 20 });
		gate.observe({ depth: null });
		expect(gate.gauge()).toMatchObject({ depth: 20, shedding: true });
	});

	test("a depth-only or null-depth reading keeps the last breaker decision", () => {
		const gate = new OutboxShedGate();
		gate.observe({ depth: 1, breaker: "open" });
		gate.observe({ depth: 1 });
		expect(gate.gauge()).toMatchObject({ shedding: true, cause: "breaker" });
		gate.observe({ depth: null });
		expect(gate.gauge()).toMatchObject({ shedding: true, cause: "breaker" });
		gate.observe({ depth: 1, breaker: "closed" });
		expect(gate.gauge().shedding).toBe(false);
	});

	test("an unregistered subject is never shed", () => {
		const gate = new OutboxShedGate({ thresholdRows: 1, resumeRows: 0 });
		gate.observe({ depth: 5 });
		expect(gate.admits("fabric.unknown.thing")).toBe(true);
	});

	test("a reading that omits authoritativeDepth does not resume on a stale stored split (F-18)", () => {
		const gate = new OutboxShedGate({ thresholdRows: 100, resumeRows: 50 });
		gate.observe({ depth: 100, authoritativeDepth: 0 });
		gate.observe({ depth: 100, authoritativeDepth: 100 });
		expect(gate.gauge().shedding).toBe(true);
		// Total still high, split omitted: resume must use total depth, not the stale authoritativeDepth=0.
		gate.observe({ depth: 100 });
		expect(gate.gauge().shedding).toBe(true);
		// An explicit null split (split unreadable) likewise clears the stored split.
		gate.observe({ depth: 40, authoritativeDepth: null });
		expect(gate.gauge().authoritativeDepth).toBeNull();
		expect(gate.gauge().shedding).toBe(false);
	});

	test("bad thresholds are refused", () => {
		expect(() => new OutboxShedGate({ thresholdRows: 0 })).toThrow(RangeError);
		expect(() => new OutboxShedGate({ thresholdRows: 2.5 })).toThrow(RangeError);
		expect(() => new OutboxShedGate({ thresholdRows: 10, resumeRows: 1.5 })).toThrow(RangeError);
		expect(() => new OutboxShedGate({ thresholdRows: 10, resumeRows: 11 })).toThrow(RangeError);
		expect(OUTBOX_DEPTH_RESUME_ROWS).toBeLessThan(OUTBOX_DEPTH_SLO_ROWS);
	});
});

describe("shedding through the real outbox drain", () => {
	test("derived rows stay pending with the shed recorded; authoritative rows publish; the backlog clears once depth recovers", async () => {
		const store = new MemoryFabricStore();
		const outbox = new FabricOutbox(store, { clock: () => 1 });
		await outbox.transaction(async (tx) => {
			await outbox.enqueue(tx, { dedupeKey: "a1", subject: "fabric.lease.claim", payload: { n: 1 } });
			await outbox.enqueue(tx, { dedupeKey: "d1", subject: "fabric.alert.anomaly", payload: { n: 2 } });
			await outbox.enqueue(tx, { dedupeKey: "a2", subject: "fabric.ledger.event.note", payload: { n: 3 } });
			await outbox.enqueue(tx, { dedupeKey: "d2", subject: "fabric.learn.prefetch", payload: { n: 4 } });
		});
		// Four rows trip the threshold of 3; after the first drain two remain, which is the resume level, so shedding stops.
		const gate = new OutboxShedGate({ thresholdRows: 3, resumeRows: 2 });
		const published: string[] = [];
		const publish = gate.wrap(async (_subject, _payload, msgId) => {
			published.push(msgId);
		});

		gate.observe({ depth: (await outbox.lag()).pending });
		const first = await outbox.drainOnce({ publish, deadlineMs: 1_000 });
		// Wrapped sheds count under `shed`, not `failed` (never attempted), like claim-time sheds.
		expect(first).toMatchObject({ claimed: 4, published: 2, failed: 0, shed: 2 });
		expect(published).toEqual(["a1", "a2"]);
		expect((await outbox.lag()).pending).toBe(2);
		const shedRows = store.outboxRows().filter((row) => row.publishedAt === null);
		expect(shedRows.map((row) => row.lastError)).toEqual([new OutboxShedError().message, new OutboxShedError().message]);

		gate.observe({ depth: (await outbox.lag()).pending });
		const second = await outbox.drainOnce({ publish, deadlineMs: 1_000 });
		expect(second).toMatchObject({ published: 2, failed: 0 });
		expect(published).toEqual(["a1", "a2", "d1", "d2"]);
		expect(gate.gauge()).toMatchObject({ shed: 2, passed: 4, shedding: false });
	});
});

describe("FabricRelay with the shed gate (XFD-07 wiring)", () => {
	test("the relay reads the backlog, feeds the gate with the breaker state and defers derived rows", async () => {
		const { FabricRelay } = await import("../planes/nats.ts");
		const store = new MemoryFabricStore();
		const outbox = new FabricOutbox(store);
		await outbox.transaction(async (tx) => {
			await outbox.enqueue(tx, { dedupeKey: "a", subject: "fabric.lease.claim", payload: {} });
			await outbox.enqueue(tx, { dedupeKey: "d", subject: "fabric.alert.recall", payload: {} });
		});
		const gate = new OutboxShedGate();
		let breaker: "closed" | "open" = "open";
		const published: string[] = [];
		const relay = new FabricRelay({
			outbox,
			publish: async (_s, _p, msgId) => {
				published.push(msgId);
			},
			intervalMs: 1_000,
			deadlineMs: 1_000,
			shed: { gate, breaker: () => breaker },
		});
		// Claim-time shedding still counts the deferral and records the shed error on the row, as the wrap path does.
		expect(await relay.tick()).toMatchObject({ published: 1, failed: 0, shed: 1 });
		expect(gate.gauge()).toMatchObject({ depth: 2, cause: "breaker", shed: 1, passed: 1 });
		expect(store.outboxRows()).toMatchObject([
			{ dedupeKey: "a", attempts: 0, lastError: null },
			{ dedupeKey: "d", attempts: 0, lastError: new OutboxShedError().message },
		]);
		expect(store.outboxRows()[1]?.publishedAt).toBeNull();
		breaker = "closed";
		expect(await relay.tick()).toMatchObject({ published: 1, failed: 0 });
		expect(published).toEqual(["a", "d"]);
	});

	test("claim-time shedding peeks without claiming shed rows, counts all of them and bounds recording to one batch", async () => {
		class CountingStore extends MemoryFabricStore {
			claims = 0;
			peeks = 0;
			override async claimPending(tx: FabricTx, limit: number, afterId?: number): Promise<PendingRow[]> {
				this.claims++;
				return super.claimPending(tx, limit, afterId);
			}
			override async peekPending(tx: FabricTx, limit: number, afterId?: number): Promise<PendingRow[]> {
				this.peeks++;
				return super.peekPending(tx, limit, afterId);
			}
		}
		const store = new CountingStore();
		const outbox = new FabricOutbox(store, { clock: () => 1 });
		await outbox.transaction(async (tx) => {
			for (let i = 1; i <= 5; i++) {
				await outbox.enqueue(tx, { dedupeKey: `d${i}`, subject: "fabric.alert.anomaly", payload: {} });
			}
			await outbox.enqueue(tx, { dedupeKey: "a1", subject: "fabric.lease.claim", payload: {} });
		});
		const published: string[] = [];
		let shedCounted = 0;
		const report = await outbox.drainOnce({
			publish: async (_s, _p, msgId) => {
				published.push(msgId);
			},
			batch: 2,
			deadlineMs: 1_000,
			admitSubject: (subject) => subject !== "fabric.alert.anomaly",
			onShed: () => {
				shedCounted++;
				return "shed-error";
			},
		});
		expect(published).toEqual(["a1"]);
		expect(store.claims).toBe(0);
		expect(store.peeks).toBeGreaterThan(1);
		expect(shedCounted).toBe(5);
		// shed counts every row shed at claim time (5), even though recording is bounded to `batch` (2 attempts recorded).
		expect(report).toMatchObject({ claimed: 1, published: 1, failed: 0, shed: 5 });
		expect(store.outboxRows().map((row) => row.attempts)).toEqual([0, 0, 0, 0, 0, 0]);
		expect(store.outboxRows()[0]?.lastError).toBe("shed-error");
	});

	test("a count-only shed entry does not stop recording later shed rows", async () => {
		const store = new MemoryFabricStore();
		const outbox = new FabricOutbox(store, { clock: () => 1 });
		await outbox.transaction(async (tx) => {
			for (let i = 1; i <= 3; i++) await outbox.enqueue(tx, { dedupeKey: `d${i}`, subject: "fabric.alert.anomaly", payload: {} });
			await outbox.enqueue(tx, { dedupeKey: "a1", subject: "fabric.lease.claim", payload: {} });
		});
		const report = await outbox.drainOnce({
			publish: async () => {},
			deadlineMs: 1_000,
			admitSubject: (subject) => subject !== "fabric.alert.anomaly",
			onShed: (row) => (row.dedupeKey === "d1" ? undefined : "shed-error"),
		});
		// Count-only shed (d1, undefined error) counts in `shed` too: 3 shed, 2 recorded.
		expect(report).toMatchObject({ published: 1, failed: 0, shed: 3 });
		expect(store.outboxRows().map((row) => row.attempts)).toEqual([0, 0, 0, 0]);
		expect(store.outboxRows()[1]?.lastError).toBe("shed-error");
	});

	test("peek paging re-examines an unexamined row after a locked claim shrinks the batch (F-3)", async () => {
		class LockOnceStore extends MemoryFabricStore {
			locked = new Set([2, 3]);
			override async claimPendingByIds(tx: FabricTx, ids: readonly number[]): Promise<PendingRow[]> {
				const available = ids.filter((id) => {
					if (!this.locked.has(id)) return true;
					this.locked.delete(id);
					return false;
				});
				return super.claimPendingByIds(tx, available);
			}
		}
		const store = new LockOnceStore();
		const outbox = new FabricOutbox(store, { clock: () => 1 });
		await outbox.transaction(async (tx) => {
			for (const key of ["a1", "a2", "a3", "a4"]) await outbox.enqueue(tx, { dedupeKey: key, subject: "fabric.lease.claim", payload: {} });
		});
		const published: string[] = [];
		const report = await outbox.drainOnce({
			publish: async (_s, _p, msgId) => {
				published.push(msgId);
			},
			batch: 2,
			deadlineMs: 1_000,
			admitSubject: () => true,
		});
		expect(published).toEqual(["a1", "a4"]);
		expect(report).toMatchObject({ claimed: 2, published: 2 });
	});

	test("claim-time shedding stops paging at the deadline and publishes nothing past it", async () => {
		let now = 0;
		class ExpiringStore extends MemoryFabricStore {
			peeks = 0;
			override async peekPending(tx: FabricTx, limit: number, afterId?: number): Promise<PendingRow[]> {
				this.peeks++;
				const page = await super.peekPending(tx, limit, afterId);
				now = 10_000;
				return page;
			}
		}
		const store = new ExpiringStore();
		const outbox = new FabricOutbox(store, { clock: () => now });
		await outbox.transaction(async (tx) => {
			await outbox.enqueue(tx, { dedupeKey: "d1", subject: "fabric.alert.anomaly", payload: {} });
			await outbox.enqueue(tx, { dedupeKey: "d2", subject: "fabric.alert.anomaly", payload: {} });
			await outbox.enqueue(tx, { dedupeKey: "d3", subject: "fabric.alert.anomaly", payload: {} });
			await outbox.enqueue(tx, { dedupeKey: "a1", subject: "fabric.lease.claim", payload: {} });
		});
		const published: string[] = [];
		const report = await outbox.drainOnce({
			publish: async (_s, _p, msgId) => {
				published.push(msgId);
			},
			batch: 2,
			deadlineMs: 1_000,
			admitSubject: (subject) => subject !== "fabric.alert.anomaly",
			onShed: () => "shed-error",
		});
		expect(store.peeks).toBe(1);
		expect(published).toEqual([]);
		// The deadline expired during the peek, but the two shed rows scanned in that page are counted in
		// `shed` and must still be recorded (attempts/lastError), up to the batch bound — count and record agree.
		expect(report).toMatchObject({ claimed: 0, published: 0, failed: 0, shed: 2 });
		expect(store.outboxRows().map((row) => row.attempts)).toEqual([0, 0, 0, 0]);
		expect(store.outboxRows().every((row) => row.publishedAt === null)).toBe(true);
	});

	test("a deadline-interrupted shed scan resumes from its last examined row on the next drain (F-2)", async () => {
		let now = 0;
		let expire = true;
		class CursorStore extends MemoryFabricStore {
			peeksAfter: Array<number | undefined> = [];
			override async peekPending(tx: FabricTx, limit: number, afterId?: number): Promise<PendingRow[]> {
				this.peeksAfter.push(afterId);
				const page = await super.peekPending(tx, limit, afterId);
				if (expire) {
					expire = false;
					now = 10_000;
				}
				return page;
			}
		}
		const store = new CursorStore();
		const outbox = new FabricOutbox(store, { clock: () => now });
		await outbox.transaction(async (tx) => {
			for (const key of ["d1", "d2", "d3"]) await outbox.enqueue(tx, { dedupeKey: key, subject: "fabric.alert.anomaly", payload: {} });
			await outbox.enqueue(tx, { dedupeKey: "a1", subject: "fabric.lease.claim", payload: {} });
		});
		const published: string[] = [];
		const drain = () =>
			outbox.drainOnce({
				publish: async (_s, _p, msgId) => {
					published.push(msgId);
				},
				batch: 2,
				deadlineMs: 1_000,
				admitSubject: (subject) => subject !== "fabric.alert.anomaly",
				onShed: () => "shed-error",
			});
		expect(await drain()).toMatchObject({ published: 0, shed: 2 });
		now = 0;
		expect(await drain()).toMatchObject({ published: 1, shed: 1 });
		expect(published).toEqual(["a1"]);
		expect(store.peeksAfter[1]).toBe(2);
	});

	test("a deadline-interrupted peek scan resumes before the first admitted row of the whole scan (F-1)", async () => {
		let now = 0;
		let peeks = 0;
		class ExpiringPageStore extends MemoryFabricStore {
			peeksAfter: Array<number | undefined> = [];
			override async peekPending(tx: FabricTx, limit: number, afterId?: number): Promise<PendingRow[]> {
				this.peeksAfter.push(afterId);
				const page = await super.peekPending(tx, limit, afterId);
				if (++peeks === 2) now = 10_000;
				return page;
			}
		}
		const store = new ExpiringPageStore();
		const outbox = new FabricOutbox(store, { clock: () => now });
		await outbox.transaction(async (tx) => {
			await outbox.enqueue(tx, { dedupeKey: "d1", subject: "fabric.alert.anomaly", payload: {} });
			await outbox.enqueue(tx, { dedupeKey: "a1", subject: "fabric.lease.claim", payload: {} });
			await outbox.enqueue(tx, { dedupeKey: "d2", subject: "fabric.alert.anomaly", payload: {} });
			await outbox.enqueue(tx, { dedupeKey: "a2", subject: "fabric.lease.claim", payload: {} });
		});
		const published: string[] = [];
		const drain = () =>
			outbox.drainOnce({
				publish: async (_s, _p, msgId) => {
					published.push(msgId);
				},
				batch: 2,
				deadlineMs: 1_000,
				admitSubject: (subject) => subject !== "fabric.alert.anomaly",
				onShed: () => "shed-error",
			});
		// Page 1 claims a1, page 2 hits the deadline: a1 is claimed-but-deferred, so the cursor must resume before it.
		expect(await drain()).toMatchObject({ claimed: 1, published: 0, deferred: 1 });
		now = 0;
		expect(await drain()).toMatchObject({ published: 2 });
		expect(published).toEqual(["a1", "a2"]);
		expect(store.peeksAfter[2]).toBe(1);
	});

	test("a deadline-interrupted peek scan does not double-count intermediate shed rows (F-2)", async () => {
		let now = 0;
		let peeks = 0;
		class ExpiringPageStore extends MemoryFabricStore {
			override async peekPending(tx: FabricTx, limit: number, afterId?: number): Promise<PendingRow[]> {
				const page = await super.peekPending(tx, limit, afterId);
				if (++peeks === 2) now = 10_000;
				return page;
			}
		}
		const store = new ExpiringPageStore();
		const outbox = new FabricOutbox(store, { clock: () => now });
		await outbox.transaction(async (tx) => {
			await outbox.enqueue(tx, { dedupeKey: "d1", subject: "fabric.alert.anomaly", payload: {} });
			await outbox.enqueue(tx, { dedupeKey: "a1", subject: "fabric.lease.claim", payload: {} });
			await outbox.enqueue(tx, { dedupeKey: "d2", subject: "fabric.alert.anomaly", payload: {} });
			await outbox.enqueue(tx, { dedupeKey: "a2", subject: "fabric.lease.claim", payload: {} });
		});
		let shedCounted = 0;
		const published: string[] = [];
		const drain = () =>
			outbox.drainOnce({
				publish: async (_s, _p, msgId) => {
					published.push(msgId);
				},
				batch: 2,
				deadlineMs: 1_000,
				admitSubject: (subject) => subject !== "fabric.alert.anomaly",
				onShed: () => {
					shedCounted++;
					return "shed-error";
				},
			});
		expect(await drain()).toMatchObject({ claimed: 1, published: 0, shed: 1 });
		now = 0;
		expect(await drain()).toMatchObject({ published: 2, shed: 1 });
		expect(published).toEqual(["a1", "a2"]);
		expect(shedCounted).toBe(2);
	});

	test("a deadline-interrupted fallback scan does not double-count shed rows after the first admitted row (F-1)", async () => {
		let now = 0;
		let expire = true;
		class FallbackStore extends MemoryFabricStore {
			constructor() {
				super();
				Object.assign(this, { peekPending: undefined, claimPendingByIds: undefined });
			}
			override async claimPending(tx: FabricTx, limit: number, afterId?: number): Promise<PendingRow[]> {
				const page = await super.claimPending(tx, limit, afterId);
				if (expire) {
					expire = false;
					now = 10_000;
				}
				return page;
			}
		}
		const store = new FallbackStore();
		const outbox = new FabricOutbox(store, { clock: () => now });
		await outbox.transaction(async (tx) => {
			await outbox.enqueue(tx, { dedupeKey: "a1", subject: "fabric.lease.claim", payload: {} });
			await outbox.enqueue(tx, { dedupeKey: "d1", subject: "fabric.alert.anomaly", payload: {} });
			await outbox.enqueue(tx, { dedupeKey: "a2", subject: "fabric.lease.claim", payload: {} });
		});
		let shedCounted = 0;
		const published: string[] = [];
		const drain = () =>
			outbox.drainOnce({
				publish: async (_s, _p, msgId) => {
					published.push(msgId);
				},
				batch: 2,
				deadlineMs: 1_000,
				admitSubject: (subject) => subject !== "fabric.alert.anomaly",
				onShed: () => {
					shedCounted++;
					return "shed-error";
				},
			});
		expect(await drain()).toMatchObject({ claimed: 1, published: 0, shed: 0 });
		now = 0;
		expect(await drain()).toMatchObject({ published: 2, shed: 1 });
		expect(published).toEqual(["a1", "a2"]);
		expect(shedCounted).toBe(1);
	});

	test("a backlog read that fails keeps the last decision and the drain still runs", async () => {
		const { FabricRelay } = await import("../planes/nats.ts");
		const outbox = new FabricOutbox(new MemoryFabricStore());
		const failing = Object.assign(Object.create(Object.getPrototypeOf(outbox)), outbox, { lag: async () => Promise.reject(new Error("store down")) });
		const gate = new OutboxShedGate({ thresholdRows: 1, resumeRows: 0 });
		gate.observe({ depth: 3 });
		const relay = new FabricRelay({ outbox: failing, publish: async () => {}, intervalMs: 1_000, deadlineMs: 1_000, shed: { gate } });
		expect(await relay.tick()).toMatchObject({ claimed: 0 });
		expect(gate.gauge()).toMatchObject({ depth: 3, shedding: true });
	});
});
