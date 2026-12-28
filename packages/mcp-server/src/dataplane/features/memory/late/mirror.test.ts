import { describe, expect, test } from "bun:test";
import { testHarness } from "../../../engine/testing.ts";
import { MIRROR_LAG_LIMIT_MS, mirrorModule } from "./mirror.ts";
import { documentIdOf, treeDocumentId } from "./shared.ts";
import { entry, NOW, omp, World } from "./testkit.ts";

function setup() {
	const world = new World();
	const old = entry({ id: "a", text: "port 1", superseded_by: "b" });
	const next = entry({ id: "b", text: "port 2", supersedes: "a" });
	world.entries.push(old, next);
	world.document("sub-omp", documentIdOf(old), "port 1");
	world.document("sub-topic-ct2-facts", treeDocumentId(old), "port 1");
	let now = Date.parse(NOW);
	const harness = testHarness([mirrorModule(world.ports)], { substrate: world.substrate(), now: () => new Date(now) });
	const mirror = (oldId: string, newId: string, system: "hindsight" | "anda") => harness.create(omp, "CF-MEMORY-20", { oldId, newId, system });
	const texts = () => [...world.hindsight.banks.values()].flatMap((bank) => bank.memories.map((memory) => memory.text));
	return { world, harness, mirror, texts, advance: (ms: number) => (now += ms) };
}

describe("CF-MEMORY-20", () => {
	test("Given a supersede, when mirrored, then neither system serves the old version", async () => {
		const { world, harness, mirror, texts } = setup();
		world.nexus.set("sub-shared", [{ concept: "port", text: "port 1", score: 1, actor: null, provenance: "as1" }]);
		await mirror("a", "b", "hindsight");
		await mirror("a", "b", "anda");
		expect(texts()).not.toContain("port 1");
		expect(world.nexus.get("sub-shared")).toEqual([]);
		expect((await harness.features.list("CF-MEMORY-20")).map((record) => record.state)).toEqual(["MIRRORED", "MIRRORED"]);
	});

	test("Given a chain A to B to C delivered out of order, when applied, then only C is in force", async () => {
		const { world, mirror, texts } = setup();
		const b = world.entries[1];
		if (b) b.superseded_by = "c";
		world.entries.push(entry({ id: "c", text: "port 3", supersedes: "b" }));
		world.document("sub-omp", "b", "port 2");
		await mirror("b", "c", "hindsight");
		await mirror("a", "b", "hindsight");
		expect(texts().filter((text) => text !== "port 3")).toEqual([]);
	});

	test("Given Anda down, when superseding, then the write succeeds and parity reports DIVERGED later", async () => {
		const { world, harness, mirror, advance } = setup();
		world.nexusDown = true;
		expect(await mirror("a", "b", "anda")).toMatchObject({ ok: true });
		expect((await harness.features.list("CF-MEMORY-20"))[0]?.state).toBe("PENDING");
		advance(MIRROR_LAG_LIMIT_MS + 1);
		await harness.sweep();
		expect((await harness.features.list("CF-MEMORY-20")).find((record) => record.key.endsWith("anda"))?.state).toBe("DIVERGED");
	});
});
