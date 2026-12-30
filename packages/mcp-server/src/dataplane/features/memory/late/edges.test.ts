import { describe, expect, test } from "bun:test";
import { testHarness } from "../../../engine/testing.ts";
import { edgeModule } from "./edges.ts";
import { muse, omp, operator, World } from "./testkit.ts";

const FROM = "sub-omp";
const TO = "sub-topic-private";

function setup() {
	const world = new World();
	world.bank(TO, ["omp"]);
	world.document(TO, "doc-9", "the private note");
	const harness = testHarness([edgeModule(world.ports)], { substrate: world.substrate() });
	const propose = (actor: typeof omp, proposalId: string) => harness.create(actor, "CF-MEMORY-22", { proposalId, from: FROM, to: TO, kind: "informs", weight: 0.9, queries: ["note"] });
	return { world, harness, propose };
}

describe("CF-MEMORY-22", () => {
	test("Given a new edge, when previewed, then added hits and readers are listed", async () => {
		const { harness, propose } = setup();
		await propose(omp, "p1");
		expect(await harness.act(omp, "CF-MEMORY-22", "p1", "preview")).toMatchObject({ record: { data: { preview: { history: "replayed", addedHits: ["doc-9"], addedReaders: ["omp"] } } } });
	});

	test("Given an edge widening a private bank, when proposed by a non-owner, then it is refused", async () => {
		const { world, harness, propose } = setup();
		await propose(muse, "p2");
		expect((await harness.features.get("CF-MEMORY-22", "p2"))?.state).toBe("REJECTED");
		expect(world.edges).toEqual([]);
	});

	test("Given the neighbour cap exceeded, when approved, then the displaced edge is named", async () => {
		const { world, harness, propose } = setup();
		for (const [index, weight] of [1, 1, 1, 0.1].entries()) world.edge(FROM, `sub-topic-n${index}`, weight);
		await propose(omp, "p3");
		await harness.act(omp, "CF-MEMORY-22", "p3", "preview");
		expect(await harness.act(operator, "CF-MEMORY-22", "p3", "approve")).toMatchObject({ record: { state: "APPLIED", data: { displaced: "sub-topic-n3" } } });
	});
});
