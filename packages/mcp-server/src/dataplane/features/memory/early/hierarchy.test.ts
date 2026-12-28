import { describe, expect, test } from "bun:test";
import { OPERATOR, world } from "./testkit.ts";

const FEATURE = "CF-MEMORY-01";

async function applied() {
	const w = world();
	const harness = w.build();
	const created = await harness.create(OPERATOR, FEATURE, { generation: "ct2" });
	if (!created.ok) throw new Error(created.error);
	await harness.act(OPERATOR, FEATURE, created.record.key, "apply");
	return { w, harness, key: created.record.key };
}

describe(FEATURE, () => {
	test("Given a manifest of 27 banks, when it is applied twice, then the second apply creates nothing", async () => {
		const { w, harness, key } = await applied();
		expect((await harness.features.get(FEATURE, key))?.state).toBe("LIVE");
		expect(w.fake.banks.size).toBe(27);
		const edges = w.index.edges.length;
		const writes = () => w.fake.requests.filter((request) => request.method === "PUT").length;
		const before = writes();
		const again = await harness.create(OPERATOR, FEATURE, { generation: "ct2" });
		expect(again).toMatchObject({ ok: true, replayed: true });
		await harness.act(OPERATOR, FEATURE, key, "apply");
		expect(writes()).toBe(before);
		expect(w.index.edges).toHaveLength(edges);
	});

	test("Given one edge deleted by hand, when reconcile runs, then the generation reports DRIFTED and names the edge", async () => {
		const { w, harness, key } = await applied();
		const [removed] = w.index.edges.splice(0, 1);
		const reconciled = await harness.act(OPERATOR, FEATURE, key, "reconcile");
		expect(reconciled).toMatchObject({ ok: true, record: { state: "DRIFTED" } });
		if (reconciled.ok) expect(JSON.stringify(reconciled.record.data)).toContain(`missing edge ${removed?.from_bank} -> ${removed?.to_bank}`);
		await harness.sweep();
		expect((await harness.features.get(FEATURE, key))?.state).toBe("LIVE");
	});

	test("Given two operators applying different manifests at once, when both commit, then one is refused on manifest hash", async () => {
		const w = world();
		const harness = w.build();
		const small = { generation: "ct3", nodes: [{ key: "continuum", level: "top", parent: null }], edges: [] };
		const wide = { generation: "ct3", nodes: [...small.nodes, { key: "area-x", level: "area", parent: "continuum" }] };
		const first = await harness.create(OPERATOR, FEATURE, small);
		const second = await harness.create(OPERATOR, FEATURE, wide);
		if (!first.ok || !second.ok) throw new Error("create refused");
		const results = await Promise.all([first, second].map((made) => harness.act(OPERATOR, FEATURE, made.record.key, "apply")));
		const refused = results.filter((result) => !result.ok);
		expect(refused).toHaveLength(1);
		expect(JSON.stringify(refused[0])).toContain("manifest hash");
	});
});
