import { describe, expect, test } from "bun:test";
import type { SQL } from "bun";
import { testHarness } from "../../engine/testing.ts";
import { transitionExport } from "./export.ts";
import { agent, clock } from "./testkit.ts";

const ID = "CF-SWARM-03";
const host = agent("omp");

function setup() {
	const state = { up: true };
	/** The history table: one row per (host, store, seq), as its primary key keeps it. */
	const history = new Map<string, unknown[]>();
	const sql = ((parts: TemplateStringsArray, ...values: unknown[]) => {
		if (!state.up) return Promise.reject(new Error("down"));
		const key = values.slice(0, 3).join("/");
		if (parts.join("").includes("insert into swarm_task_transitions") && !history.has(key)) history.set(key, values);
		return Promise.resolve([]);
	}) as unknown as SQL;
	const h = testHarness([transitionExport], { now: clock().now, sql });
	return { h, state, history };
}

const row = (seq: number, over: Record<string, unknown> = {}) => ({
	host: "alpha",
	store: "main",
	taskId: "t1",
	seq,
	from: "pending",
	to: "running",
	event: "CLAIM",
	actor: "worker",
	at: "2027-03-01T09:59:00.000Z",
	...over,
});

describe(ID, () => {
	test("Given the database is down, when tasks move, then transitions commit locally and export later in order.", async () => {
		const { h, state, history } = setup();
		state.up = false;
		await h.create(host, ID, row(1));
		await h.create(host, ID, row(2));
		await h.sweep();
		expect((await h.features.get(ID, "alpha/main/1"))?.state).toBe("pending");
		expect((await h.act(host, ID, "alpha/main/2", "take")).ok).toBe(false);
		state.up = true;
		await h.sweep();
		expect((await h.features.get(ID, "alpha/main/1"))?.state).toBe("exported");
		expect((await h.features.get(ID, "alpha/main/2"))?.state).toBe("exported");
		expect([...history.keys()]).toEqual(["alpha/main/1", "alpha/main/2"]);
	});

	test("Given the drainer crashes after insert and before the cursor moves, when it restarts, then no duplicate row appears.", async () => {
		const { h, history } = setup();
		await h.create(host, ID, row(1));
		await h.act(host, ID, "alpha/main/1", "take");
		const again = await h.create(host, ID, row(1));
		expect(again.ok && again.replayed).toBe(true);
		await h.sweep();
		await h.sweep();
		const rows = await h.features.list(ID);
		expect(rows.map((record) => [record.key, record.state])).toEqual([["alpha/main/1", "exported"]]);
		expect([...history.keys()]).toEqual(["alpha/main/1"]);
	});

	test("a backlog longer than one page drains from its head", async () => {
		const { h, state } = setup();
		state.up = false;
		for (let seq = 1; seq <= 501; seq += 1) await h.create(host, ID, row(seq));
		state.up = true;
		await h.sweep();
		expect((await h.features.get(ID, "alpha/main/1"))?.state).toBe("exported");
		expect((await h.features.get(ID, "alpha/main/501"))?.state).toBe("exported");
	});

	test("an invalid row is dead-lettered and does not block the rows after it", async () => {
		const { h } = setup();
		await h.create(host, ID, row(1, { to: "pending" }));
		await h.create(host, ID, row(2));
		await h.sweep();
		expect((await h.features.get(ID, "alpha/main/1"))?.state).toBe("dead_lettered");
		expect((await h.features.get(ID, "alpha/main/2"))?.state).toBe("exported");
	});

	test("a principal cannot append under another host's name", async () => {
		const { h } = setup();
		await h.create(host, ID, row(1));
		expect((await h.create(agent("codex"), ID, row(2))).ok).toBe(false);
	});
});
