import { describe, expect, test } from "bun:test";
import {
	CONSOLIDATION_ALERT_SUBJECT,
	createConsolidationWatch,
	type BankConsolidationState,
	type ConsolidationWatchDeps,
} from "./consolidation-watch.ts";

type Enqueued = { dedupeKey: string; subject: string; payload: unknown };

function state(partial: Partial<BankConsolidationState>): BankConsolidationState {
	return { bank: "sub-test", failedUnits: 0, failedOperations: 0, failedOperationIds: [], pendingUnits: 0, ...partial };
}

function harness(states: BankConsolidationState[] | (() => BankConsolidationState[])) {
	const calls: string[] = [];
	const enqueued: Enqueued[] = [];
	let now = 1_000_000_000;
	const current = typeof states === "function" ? states : () => states;
	const deps: ConsolidationWatchDeps = {
		enabled: true,
		listBanks: async () => current().map((s) => s.bank),
		readBank: async (bank) => {
			const found = current().find((s) => s.bank === bank);
			if (found === undefined) throw new Error(`no state for ${bank}`);
			return found;
		},
		recover: async (bank) => {
			calls.push(`recover:${bank}`);
		},
		consolidate: async (bank) => {
			calls.push(`consolidate:${bank}`);
		},
		retryOperation: async (bank, operationId) => {
			calls.push(`retry:${bank}:${operationId}`);
		},
		enqueue: async (message) => {
			enqueued.push(message as Enqueued);
			return true;
		},
		nowMs: () => now,
		log: () => undefined,
	};
	return {
		deps,
		calls,
		enqueued,
		advance(ms: number) {
			now += ms;
		},
	};
}

const MIN = 60 * 1000;

describe("createConsolidationWatch", () => {
	test("off: reads nothing and reports off", async () => {
		const h = harness([state({ failedUnits: 5 })]);
		h.deps.enabled = false;
		const watch = createConsolidationWatch(h.deps);
		expect(await watch.check()).toEqual({ state: "off" });
		expect(h.calls).toEqual([]);
	});

	test("a clean bank is left alone; a large pending backlog gets one consolidate trigger", async () => {
		const h = harness([state({ pendingUnits: 3 }), state({ bank: "sub-busy", pendingUnits: 25 })]);
		const watch = createConsolidationWatch(h.deps);
		const outcome = await watch.check();
		expect(outcome).toMatchObject({ state: "checked", failing: 0, recovered: 0, alerted: 0 });
		expect(h.calls).toEqual(["consolidate:sub-busy"]);
	});

	test("an induced failure retries on policy: failed operations re-queued, failed units recovered and re-run", async () => {
		const h = harness([state({ failedUnits: 4, failedOperations: 2, failedOperationIds: ["op-1", "op-2"] })]);
		const watch = createConsolidationWatch(h.deps);
		const outcome = await watch.check();
		expect(outcome).toMatchObject({ state: "checked", failing: 1, recovered: 1, alerted: 0 });
		expect(h.calls).toEqual(["retry:sub-test:op-1", "retry:sub-test:op-2", "recover:sub-test", "consolidate:sub-test"]);
	});

	test("backoff: a second round does not run until the backoff has elapsed, and it doubles", async () => {
		const h = harness([state({ failedUnits: 1 })]);
		const watch = createConsolidationWatch(h.deps);
		await watch.check();
		expect(h.calls.filter((c) => c.startsWith("recover"))).toHaveLength(1);
		await watch.check();
		expect(h.calls.filter((c) => c.startsWith("recover"))).toHaveLength(1);
		h.advance(10 * MIN + 1);
		await watch.check();
		expect(h.calls.filter((c) => c.startsWith("recover"))).toHaveLength(2);
		h.advance(10 * MIN + 1);
		await watch.check();
		expect(h.calls.filter((c) => c.startsWith("recover"))).toHaveLength(2);
		h.advance(10 * MIN + 1);
		await watch.check();
		expect(h.calls.filter((c) => c.startsWith("recover"))).toHaveLength(3);
	});

	test("terminal failure alarms once per episode, counts only, after the last round", async () => {
		const h = harness([state({ failedUnits: 7, failedOperations: 1, failedOperationIds: ["op-9"] })]);
		const watch = createConsolidationWatch(h.deps);
		await watch.check();
		h.advance(10 * MIN + 1);
		await watch.check();
		h.advance(20 * MIN + 1);
		const third = await watch.check();
		expect(third).toMatchObject({ recovered: 1, alerted: 0 });
		expect(h.enqueued).toHaveLength(0);
		h.advance(40 * MIN + 1);
		const terminal = await watch.check();
		expect(terminal).toMatchObject({ state: "checked", failing: 1, recovered: 0, alerted: 1 });
		expect(h.enqueued).toHaveLength(1);
		const alert = h.enqueued[0] as Enqueued;
		expect(alert.subject).toBe(CONSOLIDATION_ALERT_SUBJECT);
		expect(alert.subject).toBe("fabric.alert.consolidation.failed");
		expect(alert.payload).toMatchObject({ failed_units: 7, failed_operations: 1, attempts: 3 });
		expect(JSON.stringify(alert.payload)).not.toContain("sub-test");
		expect(alert.dedupeKey).not.toContain("sub-test");
		h.advance(80 * MIN + 1);
		const again = await watch.check();
		expect(again).toMatchObject({ alerted: 0 });
		expect(h.enqueued).toHaveLength(1);
	});

	test("a bank that recovers closes the episode: a later failure gets a fresh budget and can alarm again", async () => {
		let failing = true;
		const h = harness(() => [state({ failedUnits: failing ? 2 : 0 })]);
		const watch = createConsolidationWatch(h.deps);
		await watch.check();
		failing = false;
		h.advance(10 * MIN + 1);
		const clean = await watch.check();
		expect(clean).toMatchObject({ failing: 0 });
		failing = true;
		await watch.check();
		expect(h.calls.filter((c) => c.startsWith("recover"))).toHaveLength(2);
		h.advance(10 * MIN + 1);
		await watch.check();
		h.advance(20 * MIN + 1);
		await watch.check();
		h.advance(40 * MIN + 1);
		const terminal = await watch.check();
		expect(terminal).toMatchObject({ alerted: 1 });
		expect(h.enqueued).toHaveLength(1);
	});

	test("a failing recovery action is counted and retried next pass, never thrown", async () => {
		const h = harness([state({ failedUnits: 1 })]);
		h.deps.recover = async () => {
			throw new Error("hindsight unavailable");
		};
		const watch = createConsolidationWatch(h.deps);
		const outcome = await watch.check();
		expect(outcome).toMatchObject({ state: "checked", failing: 1, recovered: 0, failed: 1 });
	});

	test("a recovery that keeps failing consumes the attempt budget and reaches the terminal alert", async () => {
		const h = harness([state({ failedUnits: 3 })]);
		let recoverCalls = 0;
		h.deps.recover = async () => {
			recoverCalls += 1;
			throw new Error("hindsight unavailable");
		};
		const watch = createConsolidationWatch(h.deps);
		await watch.check();
		h.advance(10 * MIN + 1);
		await watch.check();
		h.advance(20 * MIN + 1);
		const third = await watch.check();
		expect(third).toMatchObject({ recovered: 0, failed: 1, alerted: 0 });
		expect(recoverCalls).toBe(3);
		h.advance(40 * MIN + 1);
		const terminal = await watch.check();
		expect(terminal).toMatchObject({ failing: 1, recovered: 0, alerted: 1 });
		expect(recoverCalls).toBe(3);
		expect(h.enqueued).toHaveLength(1);
		expect((h.enqueued[0] as Enqueued).payload).toMatchObject({ failed_units: 3, attempts: 3 });
	});

	test("one unreadable bank is counted and does not stop the other banks from being checked", async () => {
		const h = harness([state({ bank: "sub-down" }), state({ bank: "sub-broken", failedUnits: 2 })]);
		const readBank = h.deps.readBank;
		h.deps.readBank = async (bank) => {
			if (bank === "sub-down") throw new Error("stats unavailable");
			return readBank(bank);
		};
		const watch = createConsolidationWatch(h.deps);
		const outcome = await watch.check();
		expect(outcome).toMatchObject({ state: "checked", banks: 2, failing: 1, recovered: 1, failed: 1 });
		expect(h.calls).toEqual(["recover:sub-broken", "consolidate:sub-broken"]);
	});
});
