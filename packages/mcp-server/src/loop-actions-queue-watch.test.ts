/**
 * The wake-signal contract (Muse Code Actions programme, design §7):
 * what the watcher writes is what a session's hook reads, so the render
 * is pinned exactly — the open orders' ids in queue order, the counts,
 * the timestamp — and the write is atomic (a temp file renamed over the
 * target, never a torn read, no temp litter). The LISTEN/NOTIFY half is
 * proven against a real Postgres in `loop-actions-queue.pg.test.ts`.
 */
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ActionsQueue, InMemoryActionsQueueDriver } from "./loop-actions-queue.ts";
import { refreshWakeSignal, renderWakeSignal, writeWakeSignal, type ActionsWakeSignal } from "./loop-actions-queue-watch.ts";
import { defined } from "./test-support.ts";

const NOW = new Date("2026-12-08T03:36:00.000Z");
const SHA = "9b612eb9daa290d9a26528893e27483de56f8099";

function tempSignalPath(): string {
	return join(mkdtempSync(join(tmpdir(), "actions-watch-unit-")), "wake.json");
}

function readSignal(path: string): ActionsWakeSignal {
	return JSON.parse(readFileSync(path, "utf8")) as ActionsWakeSignal;
}

describe("the wake signal", () => {
	test("render keeps only open orders' ids, in queue order, with the whole queue's counts", async () => {
		const queue = new ActionsQueue(new InMemoryActionsQueueDriver());
		const open = (suffix: string) =>
			queue.open({
				order_id: `wo-20261208-${suffix}`,
				engine: "auto",
				repo: "swcstudiospace/substrate",
				ref: { kind: "issue", number: 7 },
				head_sha: SHA,
				task: `Task ${suffix}.`,
				trigger: { kind: "summons", evidence: { by: "ove" } },
				requester: "ove",
			});
		await open("aaaa0001");
		const { order: second } = await open("bbbb0002");
		await open("cccc0003");
		await queue.claim({ order_id: second.order_id, claimed_by: "session-a" });
		const signal = renderWakeSignal(await queue.queue({}), NOW);
		expect(signal).toEqual({
			updated_at: "2026-12-08T03:36:00.000Z",
			open: 2,
			claimed: 1,
			done: 0,
			failed: 0,
			open_order_ids: ["wo-20261208-aaaa0001", "wo-20261208-cccc0003"],
		});
	});

	test("the write is atomic: the target parses whole and no temp file is left behind", async () => {
		const path = tempSignalPath();
		const signal: ActionsWakeSignal = { updated_at: NOW.toISOString(), open: 1, claimed: 0, done: 0, failed: 0, open_order_ids: ["wo-20261208-aaaa0001"] };
		await writeWakeSignal(path, signal);
		expect(readSignal(path)).toEqual(signal);
		const siblings = readdirSync(join(path, ".."));
		expect(siblings).toEqual(["wake.json"]);
	});

	test("a refresh re-reads the queue: opening then claiming moves the order out of the wake set", async () => {
		const path = tempSignalPath();
		const queue = new ActionsQueue(new InMemoryActionsQueueDriver());
		const { order } = await queue.open({
			order_id: "wo-20261208-dddd0004",
			engine: "wonder",
			repo: "swcstudiospace/OmpOS",
			ref: { kind: "pull_request", number: 71 },
			head_sha: SHA,
			task: "Drive PR #71 to a genuine 5/5.",
			trigger: { kind: "workflow_files", evidence: { run_id: "47848968819" } },
			requester: "system",
		});
		const first = await refreshWakeSignal(queue, path, NOW);
		expect(first.open_order_ids).toEqual([order.order_id]);
		expect(readSignal(path).open).toBe(1);
		await queue.claim({ order_id: order.order_id, claimed_by: "session-a" });
		const second = await refreshWakeSignal(queue, path, NOW);
		expect(second.open_order_ids).toEqual([]);
		expect(second.claimed).toBe(1);
		expect(defined(readSignal(path).open_order_ids, "signal ids")).toEqual([]);
	});
});
