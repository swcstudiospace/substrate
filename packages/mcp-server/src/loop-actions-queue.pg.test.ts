/**
 * The work-order queue's Postgres driver, proven against a real
 * Postgres with the same behaviours the in-memory driver passes
 * (`loop-actions-queue.test.ts`). These skip unless a database is
 * given:
 *
 *     SUBSTRATE_TEST_PG_URL=postgres://… bun test loop-actions-queue.pg
 *
 * The table is the real migration (step 63). Order ids are namespaced
 * to one run by a marker, so a shared database keeps the rows the cases
 * wrote; point the variable at a disposable database.
 */
import { beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SQL } from "bun";
import { IndexStore } from "./index-store.ts";
import {
	ACTIONS_QUEUE_NOTIFY_CHANNEL,
	ACTIONS_WORK_ORDER_OPENED_ACTION,
	ActionsQueueError,
	type ActionsQueue,
} from "./loop-actions-queue.ts";
import { watchActionsQueue } from "./loop-actions-queue-watch.ts";
import { defined } from "./test-support.ts";

const PG_URL = process.env.SUBSTRATE_TEST_PG_URL?.trim();
const MARKER = `ut-actions-${Date.now().toString(36)}`;
const SHA = "9b612eb9daa290d9a26528893e27483de56f8099";

const describeLive = PG_URL ? describe : describe.skip;

describeLive("the work-order queue against a live index", () => {
	let index: IndexStore;
	let queue: ActionsQueue;

	beforeAll(async () => {
		index = new IndexStore(defined(PG_URL, "SUBSTRATE_TEST_PG_URL"));
		await index.migrate();
		queue = index.actionsQueue();
	});

	const openOrder = (suffix: string) =>
		queue.open({
			order_id: `${MARKER}-${suffix}`,
			engine: "wonder",
			repo: "swcstudiospace/OmpOS",
			ref: { kind: "pull_request", number: 71 },
			head_sha: SHA,
			task: "Drive PR #71 to a genuine 5/5.",
			trigger: { kind: "workflow_files", evidence: { run_id: "47848968819" } },
			requester: "system",
		});

	test("an order round-trips through the step-63 table with its jsonb intact", async () => {
		const { order } = await openOrder("roundtrip");
		const read = await queue.get(order.order_id);
		expect(read?.status).toBe("open");
		expect(read?.engine).toBe("wonder");
		expect(read?.head_sha).toBe(SHA);
		expect(read?.trigger_evidence).toEqual({ run_id: "47848968819" });
		expect(read?.opened_at).toBe(order.opened_at);
	});

	test.each(["silent_round", "non_converge"] as const)("the migrated table accepts a %s order", async (kind) => {
		const { order } = await queue.open({
			order_id: `${MARKER}-${kind}`,
			repo: "swcstudiospace/OmpOS",
			ref: { kind: "pull_request", number: 71 },
			task: "Review escalation.",
			trigger: { kind },
			requester: "system",
		});
		expect((await queue.get(order.order_id))?.trigger_kind).toBe(kind);
	});

	test("two drainers racing one order: exactly one claim lands", async () => {
		const { order } = await openOrder("race");
		const other = index.actionsQueue();
		const results = await Promise.allSettled([
			queue.claim({ order_id: order.order_id, claimed_by: "session-a" }),
			other.claim({ order_id: order.order_id, claimed_by: "session-b" }),
		]);
		const landed = results.filter((r) => r.status === "fulfilled");
		const refused = results.filter((r) => r.status === "rejected");
		expect(landed).toHaveLength(1);
		expect(refused).toHaveLength(1);
		const error = (refused[0] as PromiseRejectedResult).reason;
		expect(error).toBeInstanceOf(ActionsQueueError);
		expect((error as ActionsQueueError).rule).toBe("not_open");
		const read = await queue.get(order.order_id);
		expect(read?.status).toBe("claimed");
	});

	test("the standing claimant closes the order and the result round-trips", async () => {
		const { order } = await openOrder("close");
		await queue.claim({ order_id: order.order_id, claimed_by: "session-a" });
		const { order: done } = await queue.complete({
			order_id: order.order_id,
			actor: "session-a",
			result: { summary: "Merged at 5/5.", urls: ["https://github.com/swcstudiospace/OmpOS/pull/71"], verdict: "5/5" },
		});
		expect(done.status).toBe("done");
		const read = await queue.get(order.order_id);
		expect(read?.result).toEqual({ summary: "Merged at 5/5.", urls: ["https://github.com/swcstudiospace/OmpOS/pull/71"], verdict: "5/5" });
		expect(read?.closed_at).not.toBeNull();
	});

	test("opening an order NOTIFYs the wake channel with the order id and action", async () => {
		const listener = new SQL(defined(PG_URL, "SUBSTRATE_TEST_PG_URL"));
		const received: string[] = [];
		await listener.listen(ACTIONS_QUEUE_NOTIFY_CHANNEL, (payload: string) => {
			received.push(payload);
		});
		try {
			const { order } = await openOrder("notify");
			const deadline = Date.now() + 5000;
			let payload: { order_id?: string; action?: string } | undefined;
			while (Date.now() < deadline && payload === undefined) {
				const hit = received.map((raw) => JSON.parse(raw) as { order_id?: string; action?: string }).find((entry) => entry.order_id === order.order_id);
				if (hit !== undefined) payload = hit;
				else await new Promise((resolve) => setTimeout(resolve, 25));
			}
			expect(payload?.action).toBe(ACTIONS_WORK_ORDER_OPENED_ACTION);
		} finally {
			await listener.close();
		}
	});

	test("the watcher rewrites the wake signal when an order opens", async () => {
		const signalPath = join(mkdtempSync(join(tmpdir(), "actions-watch-")), "wake.json");
		const watch = await watchActionsQueue({ queue, listenSql: new SQL(defined(PG_URL, "SUBSTRATE_TEST_PG_URL")), signalPath, log: () => {} });
		try {
			const { order } = await openOrder("watch");
			const deadline = Date.now() + 5000;
			let signal: { open_order_ids?: string[] } | undefined;
			while (Date.now() < deadline) {
				try {
					signal = JSON.parse(readFileSync(signalPath, "utf8")) as { open_order_ids?: string[] };
				} catch {
					signal = undefined;
				}
				if (signal?.open_order_ids?.includes(order.order_id) === true) break;
				await new Promise((resolve) => setTimeout(resolve, 25));
			}
			expect(signal?.open_order_ids).toContain(order.order_id);
		} finally {
			await watch.close();
		}
	});
});
