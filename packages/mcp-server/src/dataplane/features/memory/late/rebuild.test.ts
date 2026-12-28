import { describe, expect, test } from "bun:test";
import { testHarness } from "../../../engine/testing.ts";
import { rebuildModule } from "./rebuild.ts";
import { treeDocumentId } from "./shared.ts";
import { entry, operator, World } from "./testkit.ts";

const BANK = "sub-topic-ct2-facts";
const KEY = "facts|r1";

async function setup() {
	const world = new World();
	world.entries.push(entry({ id: "a", text: "one" }), entry({ id: "b", text: "two" }));
	const harness = testHarness([rebuildModule(world.ports)], { substrate: world.substrate() });
	await harness.create(operator, "CF-MEMORY-25", { bank: "facts", rebuildId: "r1" });
	const confirm = () => harness.act(operator, "CF-MEMORY-25", KEY, "confirm");
	const documents = () => world.hindsight.banks.get(BANK)?.memories.map((memory) => memory.document_id) ?? [];
	const record = () => harness.features.get<{ missingEntryIds: string[] }>("CF-MEMORY-25", KEY);
	return { world, harness, confirm, documents, record };
}

describe("CF-MEMORY-25", () => {
	test("Given a wiped leaf bank, when rebuilt, then recall returns the same entry ids", async () => {
		const { harness, confirm } = await setup();
		await confirm();
		expect(await harness.query(operator, "CF-MEMORY-25", "recall", { bank: "facts", query: "one" })).toMatchObject({ result: { from: "bank", entryIds: ["a", "b"] } });
	});

	test("Given a write arriving during rebuild, when it finishes, then the write is present once", async () => {
		const { world, confirm, documents, record } = await setup();
		const late = entry({ id: "c", text: "three" });
		world.entries.push(late);
		// The write path already delivered it under the same document id.
		world.document(BANK, treeDocumentId(late), "three");
		await confirm();
		expect(documents().filter((id) => id === treeDocumentId(late))).toHaveLength(1);
		expect((await record())?.state).toBe("VERIFIED");
	});

	test("a private entry is neither rebuilt into a shared bank nor counted as missing", async () => {
		const { world, confirm, documents, record } = await setup();
		const personal = entry({ id: "p", text: "mine", scope: "person:someone" });
		world.entries.push(personal);
		await confirm();
		expect(documents()).not.toContain(treeDocumentId(personal));
		expect((await record())?.state).toBe("VERIFIED");
	});

	test("Given an entry whose body expired, when rebuilt, then the report names it as missing", async () => {
		const { world, confirm, record } = await setup();
		world.entries.push(entry({ id: "x", text: "old", expired: true }));
		await confirm();
		expect(await record()).toMatchObject({ state: "SHORT", data: { missingEntryIds: ["x"] } });
	});
});
