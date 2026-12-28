import { describe, expect, test } from "bun:test";
import { testHarness } from "../../../engine/testing.ts";
import { replayModule } from "./replay.ts";
import { entry, operator, World } from "./testkit.ts";

const SOURCE = "sub-omp";
const KEY = `${SOURCE}|g1`;

async function setup(readers: string[]) {
	const world = new World();
	world.bank(SOURCE, readers);
	world.entries.push(entry({ id: "a", text: "one" }), entry({ id: "b", text: "two" }), entry({ id: "gone", text: "secret", superseded_by: `forgotten:fg_${"0".repeat(26)}` }));
	const harness = testHarness([replayModule(world.ports)], { substrate: world.substrate() });
	await harness.create(operator, "CF-MEMORY-24", { sourceBank: SOURCE, targetLeaf: "facts", generation: "g1" });
	const documents = () => world.hindsight.banks.get("sub-topic-ct2-facts")?.memories.map((memory) => memory.document_id) ?? [];
	const start = () => harness.act(operator, "CF-MEMORY-24", KEY, "start");
	const state = async () => (await harness.features.get("CF-MEMORY-24", KEY))?.state;
	return { world, harness, documents, start, state };
}

describe("CF-MEMORY-24", () => {
	test("Given a paused replay, when resumed, then no document is duplicated", async () => {
		const { world, harness, documents, start, state } = await setup(["*"]);
		for (const id of ["c", "d", "e", "f", "g"]) world.entries.push(entry({ id, text: id }));
		world.hindsight.failRetainWith = 500;
		await start();
		expect(await state()).toBe("PAUSED");
		world.hindsight.failRetainWith = null;
		await harness.act(operator, "CF-MEMORY-24", KEY, "resume");
		expect(await state()).toBe("VERIFIED");
		expect(new Set(documents()).size).toBe(documents().length);
		expect(documents()).toHaveLength(7);
	});

	test("Given a forgotten legacy entry, when replayed, then it is skipped", async () => {
		const { documents, start } = await setup(["*"]);
		await start();
		expect(documents()).toEqual(["ct2_a", "ct2_b"]);
	});

	test("Given a source private to one surface, when routed to a shared leaf, then it is refused", async () => {
		const { documents, start } = await setup(["omp"]);
		expect(await start()).toMatchObject({ ok: false, code: "dataplane.refused" });
		expect(documents()).toEqual([]);
	});
});
