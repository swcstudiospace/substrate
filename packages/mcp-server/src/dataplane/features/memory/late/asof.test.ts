import { describe, expect, test } from "bun:test";
import { testHarness } from "../../../engine/testing.ts";
import { asofModule } from "./asof.ts";
import { entry, omp, World } from "./testkit.ts";

const receipt = (entryId: string, at: string) => ({ bank: "sub-omp", dedupe_key: entryId, event_hash: "0".repeat(64), anchor_period: null, recorded_at: at, entry_id: entryId, entry_hash: null });

async function ask(asOf: string, prepare: (world: World) => void = () => {}) {
	const world = new World();
	world.entries.push(entry({ id: "old", text: "port is 1", superseded_by: "new" }), entry({ id: "new", text: "port is 2", supersedes: "old", created: "2026-12-19T00:00:00.000Z" }));
	world.receipts.push(receipt("old", "2026-12-01T00:00:00.000Z"), receipt("new", "2026-12-19T00:00:00.000Z"));
	prepare(world);
	const harness = testHarness([asofModule(world.ports)], { substrate: world.substrate() });
	const made = await harness.create(omp, "CF-MEMORY-26", { bank: "sub-omp", asOf });
	const key = made.ok ? made.record.key : "";
	await harness.act(omp, "CF-MEMORY-26", key, "answer", { query: "port" });
	return harness.features.get<{ items: Array<{ entryId: string; label: string }> }>("CF-MEMORY-26", key);
}

describe("CF-MEMORY-26", () => {
	test("Given a fact superseded yesterday, when asked as of last week, then the old version is returned and labelled", async () => {
		expect(await ask("2026-12-13T00:00:00.000Z")).toMatchObject({ state: "ANSWERED", data: { items: [{ entryId: "old", label: "superseded-since" }] } });
	});

	test("Given content since forgotten, when asked as of before, then it is not returned", async () => {
		const answer = await ask("2026-12-13T00:00:00.000Z", (world) => {
			const old = world.entries[0];
			if (old) old.superseded_by = `forgotten:fg_${"0".repeat(26)}`;
		});
		expect(answer?.data.items).toEqual([]);
	});

	test("Given an instant before the ledger of deliveries, when asked, then it is UNAVAILABLE", async () => {
		expect((await ask("2026-11-01T00:00:00.000Z"))?.state).toBe("UNAVAILABLE");
	});
});
