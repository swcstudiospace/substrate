/**
 * `loop-transition-executor`: idempotent transition executor.
 *
 * Proved here: a second `execute` with the same key returns the first
 * result without re-running `fn`; different keys each run their own `fn`;
 * a throwing `fn` propagates its throw and caches nothing, so a retry
 * under the same key re-runs; and the store is bounded by `maxKeys`
 * (default 1024) with oldest-first FIFO eviction.
 */
import { describe, expect, test } from "bun:test";
import { createFencedTransitionExecutor, createTransitionExecutor } from "./loop-transition-executor.ts";
import { laneLeaseFence, laneRollbackRefusal, type LaneLeaseFenceDecision } from "./loop-admission.ts";
import type { LeaseSnapshot } from "./lease.ts";

describe("createTransitionExecutor", () => {
	test("double-invoke same key runs fn once and returns the same result", () => {
		const executor = createTransitionExecutor();
		let calls = 0;

		const first = executor.execute("graph/node/attempt-1", () => {
			calls += 1;
			return { state: "plan" };
		});
		const second = executor.execute("graph/node/attempt-1", () => {
			calls += 1;
			return { state: "execute" };
		});

		expect(calls).toBe(1);
		expect(second).toBe(first);
	});

	test("different keys each run their own fn", () => {
		const executor = createTransitionExecutor();
		const calls: string[] = [];

		const a = executor.execute("graph/node/attempt-1", () => {
			calls.push("attempt-1");
			return "first";
		});
		const b = executor.execute("graph/node/attempt-2", () => {
			calls.push("attempt-2");
			return "second";
		});

		expect(calls).toEqual(["attempt-1", "attempt-2"]);
		expect([a, b]).toEqual(["first", "second"]);
	});

	test("a throwing fn propagates and caches nothing, so the retry re-runs", () => {
		const executor = createTransitionExecutor();
		let calls = 0;
		const boom = new Error("transition failed");

		expect(() =>
			executor.execute("graph/node/attempt-1", () => {
				calls += 1;
				throw boom;
			}),
		).toThrow(boom);
		const retry = executor.execute("graph/node/attempt-1", () => {
			calls += 1;
			return "landed";
		});

		expect(calls).toBe(2);
		expect(retry).toBe("landed");
	});

	test("an undefined result is still cached", () => {
		const executor = createTransitionExecutor();
		let calls = 0;

		const first = executor.execute("graph/node/attempt-1", () => {
			calls += 1;
			return undefined;
		});
		const second = executor.execute("graph/node/attempt-1", () => {
			calls += 1;
			return "other";
		});

		expect(calls).toBe(1);
		expect(first).toBeUndefined();
		expect(second).toBeUndefined();
	});

	test("FIFO eviction keeps the newest keys once maxKeys is passed", () => {
		const executor = createTransitionExecutor({ maxKeys: 2 });
		let calls = 0;
		const run = (key: string) =>
			executor.execute(key, () => {
				calls += 1;
				return `ran:${key}`;
			});

		expect(run("graph/a/1")).toBe("ran:graph/a/1");
		expect(run("graph/b/1")).toBe("ran:graph/b/1");
		// Inserting a third key evicts the oldest ("graph/a/1").
		expect(run("graph/c/1")).toBe("ran:graph/c/1");

		const kept = run("graph/b/1");
		const evicted = run("graph/a/1");

		expect(kept).toBe("ran:graph/b/1");
		expect(evicted).toBe("ran:graph/a/1");
		// All five calls ran except the replay of the kept key.
		expect(calls).toBe(4);
	});

	test("a replay does not refresh FIFO eviction order", () => {
		const executor = createTransitionExecutor({ maxKeys: 2 });
		let calls = 0;
		const run = (key: string) =>
			executor.execute(key, () => {
				calls += 1;
				return key;
			});

		run("graph/a/1");
		run("graph/b/1");
		// Replaying the oldest key does not move it to the back.
		run("graph/a/1");
		expect(calls).toBe(2);
		// The next insert still evicts "graph/a/1" first.
		run("graph/c/1");
		// "graph/a/1" re-runs after eviction, and re-inserting it evicts
		// "graph/b/1" in turn, so both replays below re-run.
		const oldest = run("graph/a/1");
		const newest = run("graph/b/1");

		expect(oldest).toBe("graph/a/1");
		expect(newest).toBe("graph/b/1");
		expect(calls).toBe(5);
	});

	test("executors are independent", () => {
		const one = createTransitionExecutor();
		const two = createTransitionExecutor();
		let calls = 0;
		const run = () => {
			calls += 1;
			return calls;
		};

		expect(one.execute("graph/node/attempt-1", run)).toBe(1);
		expect(two.execute("graph/node/attempt-1", run)).toBe(2);
	});
});

describe("createFencedTransitionExecutor (S4 lane lease fencing)", () => {
	const now = Date.parse("2026-12-04T00:00:00Z");
	const holder = { surface: "omp" as const, session_id: "sess-lane-1" };
	const leaseId = "lse_0123456789abcdef0123456789abcdef";

	function heldLease(overrides: Partial<LeaseSnapshot> = {}): LeaseSnapshot {
		return {
			lease_id: leaseId,
			surface: "omp",
			session_id: "sess-lane-1",
			claimed_at: new Date(now - 60_000).toISOString(),
			heartbeat_at: new Date(now - 60_000).toISOString(),
			expires_at: new Date(now + 900_000).toISOString(),
			epoch: 1,
			...overrides,
		};
	}

	const fence = (lease: LeaseSnapshot): (() => LaneLeaseFenceDecision) => () =>
		laneLeaseFence({ action: "session_checkpoint", holder, presentedLeaseId: leaseId, lease, now });

	test("in-lease checkpoint lands with the lease id in the ledger note (fenced)", () => {
		const executor = createFencedTransitionExecutor();
		const decision = fence(heldLease())();
		expect(decision.ok).toBe(true);
		if (decision.ok) expect(decision.ledgerNote).toEqual({ lease_id: leaseId });

		let calls = 0;
		const first = executor.executeFenced("graph/node/attempt-1", fence(heldLease()), () => {
			calls += 1;
			return "stored";
		});
		const second = executor.executeFenced("graph/node/attempt-1", fence(heldLease()), () => {
			calls += 1;
			return "stored-again";
		});
		expect(calls).toBe(1);
		expect(first).toEqual({ ok: true, value: "stored" });
		expect(second).toEqual({ ok: true, value: "stored" });
	});

	test("stale-lease checkpoint is refused typed with lease id and reason, and nothing is cached", () => {
		const executor = createFencedTransitionExecutor();
		let calls = 0;
		const refused = executor.executeFenced("graph/node/attempt-1", fence(heldLease({ expires_at: new Date(now - 1_000).toISOString() })), () => {
			calls += 1;
			return "stored";
		});
		expect(calls).toBe(0);
		expect(refused.ok).toBe(false);
		if (!refused.ok) {
			expect(refused.refusal.kind).toBe("stale-lease");
			expect(refused.refusal.lease_id).toBe(leaseId);
			expect(refused.refusal.reason).toBe("expired");
		}

		const retry = executor.executeFenced("graph/node/attempt-1", fence(heldLease()), () => {
			calls += 1;
			return "stored";
		});
		expect(calls).toBe(1);
		expect(retry).toEqual({ ok: true, value: "stored" });
	});

	test("lane rollback attempt is refused at the executor typed, without running fn", () => {
		const executor = createFencedTransitionExecutor();
		let calls = 0;
		const refused = executor.executeFenced(
			"graph/node/attempt-1",
			() => ({ ok: false as const, refusal: laneRollbackRefusal("session_rollback") }),
			() => {
				calls += 1;
				return "stored";
			},
		);
		expect(calls).toBe(0);
		expect(refused.ok).toBe(false);
		if (!refused.ok) {
			expect(refused.refusal.kind).toBe("rollback-controller-only");
			expect(refused.refusal.action).toBe("session_rollback");
			expect(refused.refusal.policy).toContain("controller");
		}
	});
});
