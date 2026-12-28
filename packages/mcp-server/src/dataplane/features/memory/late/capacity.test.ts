import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { testHarness } from "../../../engine/testing.ts";
import { action, creation, feature } from "../../../engine/types.ts";
import { capacityModule } from "./capacity.ts";
import { treeDocumentId } from "./shared.ts";
import { entry, omp, operator, World } from "./testkit.ts";

const BANK = "sub-topic-ct2-tools";

/** Stands in for CF-MEMORY-14: a record that stays FRESH over the given members. */
const summaries = feature<{ areaBank: string; documentId: string; memberEntryIds: string[] }>({
	id: "CF-MEMORY-14",
	create: creation({ role: "operator", state: "FRESH", input: z.object({ memberEntryIds: z.array(z.string()) }), key: () => "s1", data: ({ input }) => ({ areaBank: BANK, documentId: "summary", memberEntryIds: input.memberEntryIds }) }),
	actions: { stale: action({ from: ["FRESH"], to: "STALE", role: "server", input: z.unknown() }) },
});

async function setup(softLimit: number) {
	const world = new World();
	const decision = entry({ id: "d", text: "decide", kind: "decision" });
	world.entries.push(decision);
	world.document(BANK, "ct2_r1", "receipt one");
	world.document(BANK, "ct2_r2", "receipt two");
	world.document(BANK, treeDocumentId(decision), "decide");
	const harness = testHarness([capacityModule(world.ports), summaries], { substrate: world.substrate() });
	await harness.create(operator, "CF-MEMORY-14", { memberEntryIds: ["r1", "r2", "d"] });
	await harness.create(operator, "CF-MEMORY-21", { bank: BANK, runId: "run", softLimit });
	const ids = () => world.hindsight.banks.get(BANK)?.memories.map((memory) => memory.document_id) ?? [];
	const compact = () => harness.act(operator, "CF-MEMORY-21", `${BANK}|run`, "compact");
	const state = async () => (await harness.features.get("CF-MEMORY-21", `${BANK}|run`))?.state;
	return { world, harness, decision, ids, compact, state };
}

describe("CF-MEMORY-21", () => {
	test("Given a tools bank over limit, when compaction runs, then summarised receipts are removed and the index is untouched", async () => {
		const { world, compact, ids, state } = await setup(2);
		await compact();
		expect(ids()).not.toContain("ct2_r1");
		expect(world.entries).toHaveLength(1);
		expect(await state()).toBe("NORMAL");
	});

	test("Given a decision entry, when compaction runs, then it is never removed", async () => {
		const { compact, ids, decision } = await setup(2);
		await compact();
		expect(ids()).toEqual([treeDocumentId(decision)]);
	});

	test("Given ingest faster than compaction, when saturated, then drops are counted", async () => {
		const { world, harness, compact, state } = await setup(1);
		world.document(BANK, "ct2_new1", "fresh receipt");
		await compact();
		expect(await state()).toBe("SATURATED");
		await harness.query(omp, "CF-MEMORY-21", "admit", { bank: BANK, kind: "tool.call" });
		expect(await harness.query(omp, "CF-MEMORY-21", "admit", { bank: BANK, kind: "tool.call" })).toMatchObject({ result: { deliver: false, shed: 2 } });
		expect(await harness.query(omp, "CF-MEMORY-21", "admit", { bank: BANK, kind: "decision" })).toMatchObject({ result: { deliver: true } });
	});
});
