import { describe, expect, test } from "bun:test";
import { testHarness } from "../../engine/testing.ts";
import { backfillModule, runBackfill } from "./backfill.ts";
import { clock, named, OPERATOR } from "./testkit.ts";

const ID = "CF-SUBSTRATE-11";

async function setup() {
	const time = clock();
	const h = testHarness([backfillModule({ latency: async () => 1 })], { now: time.now });
	await h.create(OPERATOR, ID, { job: "embed", cursor: 0, end: 30, batch: 10 });
	return { h, time };
}

describe(ID, () => {
	test("Given a killed runner, when restarted, then it resumes from the cursor", async () => {
		const { h, time } = await setup();
		const done: number[] = [];
		const killed = runBackfill(h.features, "embed", "runner-1", async ({ from }) => {
			if (from === 10) throw new Error("killed");
			done.push(from);
		});
		await expect(killed).rejects.toThrow("killed");
		time.advance(120_000);
		await h.sweep();
		const outcome = await runBackfill(h.features, "embed", "runner-2", async ({ from }) => {
			done.push(from);
		});
		expect(outcome).toBe("done");
		expect(done).toEqual([0, 10, 20]);
		expect(named(h.emitted, "substrate.backfill.progress")).toHaveLength(2);
		expect(named(h.emitted, "substrate.backfill.done")).toHaveLength(1);
	});

	test("Given two runners, when the second starts, then it is refused", async () => {
		const { h } = await setup();
		expect((await h.act(OPERATOR, ID, "embed|0", "acquire", { runner: "runner-1" })).ok).toBe(true);
		let ran = false;
		const outcome = await runBackfill(h.features, "embed", "runner-2", async () => {
			ran = true;
		});
		expect(outcome).toBe("refused");
		expect(ran).toBe(false);
	});

	test("Given a stale runner waking after takeover, when it writes, then the fence rejects it", async () => {
		const { h, time } = await setup();
		await h.act(OPERATOR, ID, "embed|0", "acquire", { runner: "runner-1" });
		time.advance(120_000);
		await h.sweep();
		await h.act(OPERATOR, ID, "embed|0", "acquire", { runner: "runner-2" });
		const stale = await h.act(OPERATOR, ID, "embed|0", "advance", { fence: 1 });
		expect(stale.ok).toBe(false);
		if (!stale.ok) expect(stale.error).toContain("stale fence");
		expect((await h.act(OPERATOR, ID, "embed|0", "advance", { fence: 2 })).ok).toBe(true);
	});
});
