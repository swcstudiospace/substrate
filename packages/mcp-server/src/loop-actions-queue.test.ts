/**
 * `loop-actions-queue`: the Muse Code Actions work-order queue over
 * the in-memory driver (Muse Code Actions programme, design §7).
 *
 * Proved here: an order opens with the design's (§7.3) shape and a
 * generated `wo-` id, and is reported as an `actions.work_order.opened`
 * record carrying the full order for the drainer's client-side fold;
 * validation refusals are typed and name the field; a caller id that
 * already names an order is refused — ids are unique per order and the
 * queue has no dedup; redaction-shaped task text is refused
 * `redaction_refused` naming the firing rule, never the value; the
 * first claim wins — a second claim inside the stale window is refused
 * `not_open` naming the claimant, across claimants and for the same
 * claimant alike; a claim past the stale window reclaims, and the
 * record names the previous claimant; only the standing claimant can
 * close an order (`not_claimant`), a close lands once, and terminal
 * orders refuse both claims and closes; the queue read lists open
 * first, then claimed, then terminal, FIFO inside a state, with counts
 * that always describe the whole queue.
 */
import { describe, expect, test } from "bun:test";
import {
	ACTIONS_CLAIM_STALE_MS,
	ACTIONS_WORK_ORDER_CLAIMED_ACTION,
	ACTIONS_WORK_ORDER_COMPLETED_ACTION,
	ACTIONS_WORK_ORDER_FAILED_ACTION,
	ACTIONS_WORK_ORDER_OPENED_ACTION,
	ActionsQueue,
	ActionsQueueError,
	InMemoryActionsQueueDriver,
	type ActionsQueueRecord,
	type ActionsWorkOrderInput,
} from "./loop-actions-queue.ts";

const T0 = Date.parse("2026-12-08T00:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const SHA = "9b612eb9daa290d9a26528893e27483de56f8099";

const ORDER: ActionsWorkOrderInput = {
	engine: "wonder",
	repo: "swcstudiospace/OmpOS",
	ref: { kind: "pull_request", number: 71 },
	head_sha: SHA,
	task: "Drive PR #71 to a genuine 5/5: the Spark loop converge-stopped on the workflow-file push limit.",
	trigger: { kind: "workflow_files", evidence: { run_id: "47848968819" } },
	requester: "system",
};

function makeQueue(records: ActionsQueueRecord[] = []) {
	let nowMs = T0;
	const queue = new ActionsQueue(new InMemoryActionsQueueDriver(), {
		now: () => new Date(nowMs),
		emit: (record) => {
			records.push(record);
		},
	});
	return {
		queue,
		records,
		setNow: (ms: number) => {
			nowMs = ms;
		},
	};
}

async function catchQueue(run: () => Promise<unknown>): Promise<ActionsQueueError> {
	try {
		await run();
	} catch (error) {
		if (error instanceof ActionsQueueError) return error;
		throw error;
	}
	throw new Error("expected an ActionsQueueError");
}

describe("opening orders", () => {
	test("an order opens open, with a generated wo- id, and is reported with the full order", async () => {
		const { queue, records } = makeQueue();
		const { order } = await queue.open(ORDER);
		expect(order.order_id).toMatch(/^wo-20261208-[0-9a-f]{8}$/);
		expect(order.status).toBe("open");
		expect(order.engine).toBe("wonder");
		expect(order.repo).toBe("swcstudiospace/OmpOS");
		expect(order.ref_kind).toBe("pull_request");
		expect(order.ref_number).toBe(71);
		expect(order.head_sha).toBe(SHA);
		expect(order.trigger_kind).toBe("workflow_files");
		expect(order.claimed_by).toBeNull();
		expect(order.result).toBeNull();

		expect(records).toHaveLength(1);
		const record = records[0];
		expect(record?.action).toBe(ACTIONS_WORK_ORDER_OPENED_ACTION);
		expect(record?.kind).toBe("note");
		expect(record?.payload["task"]).toBe(ORDER.task);
		expect(record?.payload["head_sha"]).toBe(SHA);
		expect(record?.payload["requester"]).toBe("system");
		expect(record?.payload["ref"]).toEqual({ kind: "pull_request", number: 71 });
		expect(record?.payload["trigger"]).toEqual({ kind: "workflow_files", evidence: { run_id: "47848968819" } });
	});

	test("engine defaults to auto and an issue order may omit head_sha", async () => {
		const { queue } = makeQueue();
		const { order } = await queue.open({
			repo: "swcstudiospace/substrate",
			ref: { kind: "issue", number: 12 },
			task: "Fix the thing.",
			trigger: { kind: "summons" },
			requester: "oveshen",
		});
		expect(order.engine).toBe("auto");
		expect(order.head_sha).toBeNull();
		expect(order.trigger_evidence).toEqual({});
	});

	test("validation refusals are typed and name the field", async () => {
		const { queue } = makeQueue();
		expect((await catchQueue(() => queue.open({ ...ORDER, repo: "no-slash" }))).rule).toBe("bad_request");
		expect((await catchQueue(() => queue.open({ ...ORDER, task: "  " }))).rule).toBe("bad_request");
		expect((await catchQueue(() => queue.open({ ...ORDER, engine: "opus" as never }))).rule).toBe("bad_request");
		expect((await catchQueue(() => queue.open({ ...ORDER, ref: { kind: "branch" as never, number: 1 } }))).rule).toBe("bad_request");
		expect((await catchQueue(() => queue.open({ ...ORDER, ref: { kind: "issue", number: 0 } }))).rule).toBe("bad_request");
		expect((await catchQueue(() => queue.open({ ...ORDER, head_sha: "abc123" }))).rule).toBe("bad_request");
		expect((await catchQueue(() => queue.open({ ...ORDER, trigger: { kind: "vibes" as never } }))).rule).toBe("bad_request");
		expect((await catchQueue(() => queue.open({ ...ORDER, opened_at: "not a date" }))).rule).toBe("bad_request");
	});

	test("a caller id that already names an order is refused — ids are unique per order", async () => {
		const { queue } = makeQueue();
		const first = await queue.open({ ...ORDER, order_id: "wo-manual-1" });
		expect(first.order.order_id).toBe("wo-manual-1");
		const error = await catchQueue(() => queue.open({ ...ORDER, order_id: "wo-manual-1", task: "A different job." }));
		expect(error.rule).toBe("bad_request");
		expect(error.message).toContain("wo-manual-1");
	});

	test("redaction-shaped task text is refused typed with the rule name, never the value", async () => {
		const { queue } = makeQueue();
		const error = await catchQueue(() => queue.open({ ...ORDER, task: "use the password: hunter2value to log in" }));
		expect(error.rule).toBe("redaction_refused");
		expect(error.message).toContain("password");
		expect(error.message).not.toContain("hunter2value");
	});
});

describe("claims — first claim wins", () => {
	test("a claim lands, is reported, and a second claim inside the stale window is refused naming the claimant", async () => {
		const { queue, records, setNow } = makeQueue();
		const { order } = await queue.open(ORDER);
		const claimed = await queue.claim({ order_id: order.order_id, claimed_by: "session-a" });
		expect(claimed.order.status).toBe("claimed");
		expect(claimed.order.claimed_by).toBe("session-a");
		expect(claimed.reclaimed).toBe(false);
		expect(records.at(-1)?.action).toBe(ACTIONS_WORK_ORDER_CLAIMED_ACTION);
		expect(records.at(-1)?.payload["claimed_by"]).toBe("session-a");

		setNow(T0 + HOUR);
		const other = await catchQueue(() => queue.claim({ order_id: order.order_id, claimed_by: "session-b" }));
		expect(other.rule).toBe("not_open");
		expect(other.message).toContain("session-a");
		const same = await catchQueue(() => queue.claim({ order_id: order.order_id, claimed_by: "session-a" }));
		expect(same.rule).toBe("not_open");
	});

	test("a claim past the stale window reclaims and the record names the previous claimant", async () => {
		const { queue, records, setNow } = makeQueue();
		const { order } = await queue.open(ORDER);
		await queue.claim({ order_id: order.order_id, claimed_by: "session-a" });
		setNow(T0 + ACTIONS_CLAIM_STALE_MS + 1);
		const reclaimed = await queue.claim({ order_id: order.order_id, claimed_by: "session-b" });
		expect(reclaimed.reclaimed).toBe(true);
		expect(reclaimed.previous_claimed_by).toBe("session-a");
		expect(reclaimed.order.claimed_by).toBe("session-b");
		expect(records.at(-1)?.payload["reclaimed"]).toBe(true);
		expect(records.at(-1)?.payload["previous_claimed_by"]).toBe("session-a");
	});

	test("claiming a missing order is not_found; claiming a terminal order is not_open", async () => {
		const { queue } = makeQueue();
		expect((await catchQueue(() => queue.claim({ order_id: "wo-nope", claimed_by: "s" }))).rule).toBe("not_found");
		const { order } = await queue.open(ORDER);
		await queue.claim({ order_id: order.order_id, claimed_by: "session-a" });
		await queue.complete({ order_id: order.order_id, actor: "session-a", result: { summary: "done", urls: [] } });
		expect((await catchQueue(() => queue.claim({ order_id: order.order_id, claimed_by: "session-b" }))).rule).toBe("not_open");
	});
});

describe("closing orders", () => {
	test("a non-array result.urls is refused as bad_request, never iterated into characters", async () => {
		const { queue } = makeQueue();
		const { order } = await queue.open(ORDER);
		await queue.claim({ order_id: order.order_id, claimed_by: "session-a" });
		const asString = await catchQueue(() =>
			queue.complete({ order_id: order.order_id, actor: "session-a", result: { summary: "x", urls: "https://example.com" as unknown as string[] } }),
		);
		expect(asString.rule).toBe("bad_request");
		const asNumbers = await catchQueue(() =>
			queue.complete({ order_id: order.order_id, actor: "session-a", result: { summary: "x", urls: [42] as unknown as string[] } }),
		);
		expect(asNumbers.rule).toBe("bad_request");
		const read = await queue.get(order.order_id);
		expect(read?.status).toBe("claimed");
	});

	test("only the standing claimant can close, the close lands once, and the result is stored and reported", async () => {
		const { queue, records } = makeQueue();
		const { order } = await queue.open(ORDER);
		await queue.claim({ order_id: order.order_id, claimed_by: "session-a" });

		const stranger = await catchQueue(() =>
			queue.complete({ order_id: order.order_id, actor: "session-b", result: { summary: "not mine", urls: [] } }),
		);
		expect(stranger.rule).toBe("not_claimant");

		const { order: done } = await queue.complete({
			order_id: order.order_id,
			actor: "session-a",
			result: { summary: "Merged at 5/5.", urls: ["https://github.com/swcstudiospace/OmpOS/pull/71"], verdict: "5/5" },
		});
		expect(done.status).toBe("done");
		expect(done.result?.summary).toBe("Merged at 5/5.");
		expect(done.result?.verdict).toBe("5/5");
		expect(done.closed_at).not.toBeNull();
		expect(records.at(-1)?.action).toBe(ACTIONS_WORK_ORDER_COMPLETED_ACTION);
		expect(records.at(-1)?.payload["result"]).toEqual({
			summary: "Merged at 5/5.",
			urls: ["https://github.com/swcstudiospace/OmpOS/pull/71"],
			verdict: "5/5",
		});

		const again = await catchQueue(() => queue.complete({ order_id: order.order_id, actor: "session-a", result: { summary: "twice", urls: [] } }));
		expect(again.rule).toBe("not_open");
	});

	test("a fail closes as failed with the diagnosis as the result", async () => {
		const { queue, records } = makeQueue();
		const { order } = await queue.open(ORDER);
		await queue.claim({ order_id: order.order_id, claimed_by: "session-a" });
		const { order: failed } = await queue.fail({
			order_id: order.order_id,
			actor: "session-a",
			result: { summary: "Reviewer findings do not converge; human decision needed.", urls: [] },
		});
		expect(failed.status).toBe("failed");
		expect(records.at(-1)?.action).toBe(ACTIONS_WORK_ORDER_FAILED_ACTION);
	});

	test("closing an unclaimed order is refused not_open", async () => {
		const { queue } = makeQueue();
		const { order } = await queue.open(ORDER);
		const error = await catchQueue(() => queue.complete({ order_id: order.order_id, actor: "session-a", result: { summary: "early", urls: [] } }));
		expect(error.rule).toBe("not_open");
	});
});

describe("the queue read", () => {
	test("open first, then claimed, then terminal, FIFO inside a state, counts over the whole queue", async () => {
		const { queue, setNow } = makeQueue();
		const a = (await queue.open({ ...ORDER, order_id: "wo-a" })).order;
		setNow(T0 + 1000);
		const b = (await queue.open({ ...ORDER, order_id: "wo-b", repo: "swcstudiospace/swarm" })).order;
		setNow(T0 + 2000);
		const c = (await queue.open({ ...ORDER, order_id: "wo-c" })).order;
		await queue.claim({ order_id: b.order_id, claimed_by: "session-a" });
		await queue.claim({ order_id: c.order_id, claimed_by: "session-a" });
		await queue.complete({ order_id: c.order_id, actor: "session-a", result: { summary: "done", urls: [] } });

		const model = await queue.queue();
		expect(model.counts).toEqual({ open: 1, claimed: 1, done: 1, failed: 0, total: 3 });
		expect(model.orders.map((order) => order.order_id)).toEqual([a.order_id, b.order_id, c.order_id]);

		const filtered = await queue.queue({ status: "open" });
		expect(filtered.orders.map((order) => order.order_id)).toEqual([a.order_id]);
		expect(filtered.counts.total).toBe(3);
		const byRepo = await queue.queue({ repo: "swcstudiospace/swarm" });
		expect(byRepo.orders.map((order) => order.order_id)).toEqual([b.order_id]);

		expect((await queue.get(a.order_id))?.status).toBe("open");
		expect(await queue.get("wo-nope")).toBeNull();
	});
});

describe("every stored text is redaction-scanned, and a failed emit never fails a landed write", () => {
	test("redaction-shaped requester and claimant texts are refused typed", async () => {
		const { queue } = makeQueue();
		const badRequester = await catchQueue(() => queue.open({ ...ORDER, requester: "the password: hunter2value" }));
		expect(badRequester.rule).toBe("redaction_refused");
		const { order } = await queue.open(ORDER);
		const badClaimant = await catchQueue(() => queue.claim({ order_id: order.order_id, claimed_by: "the password: hunter2value" }));
		expect(badClaimant.rule).toBe("redaction_refused");
		const badActor = await catchQueue(async () => {
			await queue.claim({ order_id: order.order_id, claimed_by: "session-a" });
			await queue.complete({ order_id: order.order_id, actor: "the password: hunter2value", result: { summary: "done", urls: [] } });
		});
		expect(badActor.rule).toBe("redaction_refused");
	});

	test("an emitter that throws leaves the write landed and surfaces emit_error on the result", async () => {
		const queue = new ActionsQueue(new InMemoryActionsQueueDriver(), {
			emit: () => {
				throw new Error("greptime down");
			},
		});
		const opened = await queue.open(ORDER);
		expect(opened.emit_error).toContain("greptime down");
		expect((await queue.get(opened.order.order_id))?.status).toBe("open");
		const claimed = await queue.claim({ order_id: opened.order.order_id, claimed_by: "session-a" });
		expect(claimed.emit_error).toContain("greptime down");
		const closed = await queue.complete({ order_id: opened.order.order_id, actor: "session-a", result: { summary: "done", urls: [] } });
		expect(closed.emit_error).toContain("greptime down");
		expect((await queue.get(opened.order.order_id))?.status).toBe("done");
	});
});
