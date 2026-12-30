import { describe, expect, test } from "bun:test";
import type { SubstrateConfig } from "../../../config.ts";
import type { Substrate } from "../../../service.ts";
import type { EventInput } from "../../../types.ts";
import { testHarness } from "../../engine/testing.ts";
import type { ServerContext } from "../../engine/types.ts";
import { claimModule, CLAIM_MODULE, deadlineModule, openBudget, runIdempotent } from "./calls.ts";
import type { CallOutcome, ToolCall } from "./calls.ts";
import { clock, named, recordingSubstrate } from "./testkit.ts";

const CLAIM = "CF-SUBSTRATE-06";
const REQUEST = "CF-SUBSTRATE-07";

function setup(claims = CLAIM_MODULE) {
	const time = clock();
	const h = testHarness([claims, deadlineModule()], { now: time.now });
	const emitted: EventInput[] = [];
	const context: ServerContext = {
		features: h.features,
		lock: h.lock,
		deps: {
			substrate: recordingSubstrate(emitted) as Substrate,
			config: { toolReceipts: false } as SubstrateConfig,
			sql: null,
			ledger: async () => [],
			now: time.now,
		},
	};
	return { h, time, context, emitted };
}

const write: ToolCall = { surface: "omp", tool: "memory_write", callId: "call-1", args: { text: "a" }, mutating: true };

describe(CLAIM, () => {
	test("Given a retried write after a timeout, when replayed, then the first result is returned", async () => {
		const { context, emitted } = setup();
		let writes = 0;
		const execute = async () => {
			writes += 1;
			return { id: writes };
		};
		await runIdempotent(context, write, execute);
		expect(await runIdempotent(context, write, execute)).toEqual({ status: "replayed", result: { id: 1 }, truncated: false });
		expect(writes).toBe(1);
		expect(named(emitted, "substrate.tool.replayed")).toHaveLength(1);
	});

	test("Given two concurrent identical calls, when claimed, then one executes", async () => {
		const { context } = setup();
		let writes = 0;
		const execute = async () => (writes += 1);
		const outcomes = await Promise.all([runIdempotent(context, write, execute), runIdempotent(context, write, execute)]);
		expect(writes).toBe(1);
		expect(outcomes.filter((outcome) => outcome.status === "executed")).toHaveLength(1);
	});

	test("Given the same id with other arguments, when received, then it is refused", async () => {
		const { h, context } = setup();
		await runIdempotent(context, write, async () => "first");
		let ran = false;
		const outcome = await runIdempotent(context, { ...write, args: { text: "b" } }, async () => (ran = true));
		expect(outcome.status).toBe("refused");
		expect(ran).toBe(false);
		expect(named(h.emitted, "substrate.tool.conflict")).toHaveLength(1);
		expect((await h.features.get(CLAIM, "omp|memory_write|call-1"))?.state).toBe("SETTLED");
	});

	test("a call still running past its lease is not run again", async () => {
		const { h, time, context } = setup();
		const started = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		let writes = 0;
		const execute = async () => {
			writes += 1;
			started.resolve();
			await release.promise;
			return writes;
		};
		const first = runIdempotent(context, write, execute);
		await started.promise;
		time.advance(600_000);
		await h.sweep();
		expect(await runIdempotent(context, write, execute)).toEqual({ status: "in_flight" });
		release.resolve();
		await first;
		expect(writes).toBe(1);
	});

	test("the claim of a process that is gone is released once its lease lapses", async () => {
		const { h, time, context } = setup(claimModule({ gone: () => true }));
		await expect(runIdempotent(context, write, () => Promise.reject(new Error("crashed")))).rejects.toThrow("crashed");
		time.advance(61_000);
		await h.sweep();
		expect(await runIdempotent(context, write, async () => "again")).toEqual({ status: "executed", result: "again" });
	});

	test("with the claim store down a mutating call refuses and a read proceeds", async () => {
		const { context } = setup();
		const down: ServerContext = { ...context, features: { ...context.features, create: async () => ({ ok: false, code: "dataplane.unavailable", error: "down" }) } };
		expect((await runIdempotent(down, write, async () => 1)).status).toBe("refused");
		expect((await runIdempotent(down, { ...write, mutating: false }, async () => 1)).status).toBe("executed");
	});
});

describe(REQUEST, () => {
	test("Given a slow plane, when the budget runs out, then later calls are not started", async () => {
		const { time, context } = setup();
		const budget = await openBudget(context, "request-1", 1000);
		await budget.read("index", async () => time.advance(1500));
		let started = false;
		expect(await budget.read("ledger", async () => (started = true))).toEqual({ status: "not_started" });
		expect(started).toBe(false);
	});

	test("Given an expired request, when a write has not begun, then it is not performed", async () => {
		const { h, time, context } = setup();
		const budget = await openBudget(context, "request-2", 100);
		time.advance(200);
		let written = false;
		expect(await budget.write("index", "call-2", async () => (written = true))).toEqual({ status: "not_performed" });
		expect(written).toBe(false);
		await budget.finish();
		expect((await h.features.get(REQUEST, "request-2"))?.state).toBe("EXPIRED");
		expect(named(h.emitted, "substrate.request.expired")).toHaveLength(1);
	});

	test("Given a write already committed, when the deadline passes, then the outcome is reported unknown and replayable", async () => {
		const { context } = setup();
		const budget = await openBudget(context, "request-3", 20);
		const response = Promise.withResolvers<void>();
		const committed: string[] = [];
		const execute = async () => {
			committed.push("row-1");
			await response.promise;
			return "row-1";
		};
		let first: Promise<CallOutcome> | undefined;
		const outcome = await budget.write("index", write.callId, () => (first = runIdempotent(context, write, execute)));
		expect(outcome).toEqual({ status: "unknown", replayable: true, callId: "call-1" });
		response.resolve();
		await first;
		expect(await runIdempotent(context, write, execute)).toMatchObject({ status: "replayed", result: "row-1" });
		expect(committed).toEqual(["row-1"]);
	});
});
