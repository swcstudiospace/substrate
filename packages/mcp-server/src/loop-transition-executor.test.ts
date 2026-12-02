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
import { createTransitionExecutor } from "./loop-transition-executor.ts";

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
