import { describe, expect, test } from "bun:test";
import { testHarness } from "../../../engine/testing.ts";
import { identityModule } from "./identity.ts";
import { entry, omp, World } from "./testkit.ts";

const note = (at: string) => `claude-mem decision from a omp session at ${at} (machine-distilled, unchecked).\nuse postgres for the index`;

function setup(governed: string) {
	const world = new World();
	world.entries.push(entry({ id: "gov", text: governed, source_event: "claude-mem-shared", kind: "decision" }));
	world.entries.push(entry({ id: "cm", text: note("monday"), source_event: "claude-mem:observations:1", kind: "decision" }));
	const harness = testHarness([identityModule], { substrate: world.substrate() });
	const link = (entryId: string, text: string) => harness.create(omp, "CF-MEMORY-19", { scope: "global", text, entryId });
	const collapse = () => harness.query(omp, "CF-MEMORY-19", "collapse", { entryIds: ["gov", "cm"] });
	return { world, harness, link, collapse };
}

describe("CF-MEMORY-19", () => {
	test("Given the same decision from both paths, when reconciled, then recall returns it once", async () => {
		const { link, collapse } = setup("use postgres for the index");
		await link("cm", note("monday"));
		expect(await collapse()).toMatchObject({ result: { entryIds: ["gov"] } });
	});

	test("Given a model-written observation resembling a governed fact, when linked, then the governed text wins", async () => {
		const { world, link, collapse } = setup("Use postgres for the index.");
		await link("cm", note("monday"));
		expect(await collapse()).toMatchObject({ result: { entryIds: ["gov"] } });
		expect(world.entries[0]).toMatchObject({ text: "Use postgres for the index." });
		expect(world.entries[0]?.superseded_by).toBeUndefined();
	});

	test("resemblance alone only proposes a link", async () => {
		const { world, harness, link } = setup("We use postgres for the index store.");
		await link("cm", note("monday"));
		const [record] = await harness.features.list("CF-MEMORY-19");
		// Resemblance alone only proposes: the governed entry is neither replaced nor superseded.
		expect(record?.state).toBe("PROPOSED");
		expect(world.entries[0]).toMatchObject({ text: "We use postgres for the index store." });
		expect(world.entries[0]?.superseded_by).toBeUndefined();
	});

	test("Given a claude-mem database replaced, when recollected, then no duplicate links appear", async () => {
		const { world, harness, link } = setup("use postgres for the index");
		await link("cm", note("monday"));
		world.entries.push(entry({ id: "cm2", text: note("tuesday"), source_event: "claude-mem:observations:1", kind: "decision" }));
		expect(await link("cm2", note("tuesday"))).toMatchObject({ ok: true, replayed: true });
		expect(await harness.features.list("CF-MEMORY-19")).toHaveLength(1);
	});
});
