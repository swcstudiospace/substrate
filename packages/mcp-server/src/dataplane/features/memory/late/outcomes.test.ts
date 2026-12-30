import { describe, expect, test } from "bun:test";
import { testHarness } from "../../../engine/testing.ts";
import { outcomeModule } from "./outcomes.ts";
import { event, NOW, omp, World } from "./testkit.ts";

const served = { recallId: "r1", documentId: "doc-7", sessionId: "s1", path: ["sub-omp", "sub-topic-ct2-facts"] };
const citation = event({ id: "e1", kind: "note", summary: "applied doc-7", ts: "2027-01-01T00:00:00.000Z" });

async function setup(ledger = [citation]) {
	const harness = testHarness([outcomeModule], { ledger, substrate: new World().substrate(), now: () => new Date(NOW) });
	await harness.create(omp, "CF-MEMORY-23", served);
	const paths = () => harness.query(omp, "CF-MEMORY-23", "paths", {});
	return { harness, paths };
}

describe("CF-MEMORY-23", () => {
	test("Given a cited hit, when attributed, then its path gains one use", async () => {
		const { harness, paths } = await setup();
		await harness.observe(citation);
		expect(await paths()).toMatchObject({ result: { uses: { "sub-omp -> sub-topic-ct2-facts": 1 } } });
	});

	test("Given a replayed citation event, when processed, then it counts once", async () => {
		const { harness, paths } = await setup();
		await harness.observe(citation);
		await harness.observe(citation);
		expect(await paths()).toMatchObject({ result: { uses: { "sub-omp -> sub-topic-ct2-facts": 1 } } });
	});

	test("Given no feedback channel, when weights are reviewed, then they are unchanged", async () => {
		const { harness, paths } = await setup([]);
		await harness.sweep();
		expect(await paths()).toMatchObject({ result: { uses: {} } });
	});
});
