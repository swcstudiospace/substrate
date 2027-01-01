import { describe, expect, test } from "bun:test";
import { creation } from "../../../engine/types.ts";
import { createEarlyMemoryModules } from "./index.ts";
import type { WalkData } from "./recall.ts";
import { OMP, OPERATOR, OTHER, tree, world } from "./testkit.ts";

const WALK = "CF-MEMORY-04";
const PATHS = "CF-MEMORY-05";
const memory = (id: string, text: string) => ({ id, text, document_id: id, tags: [], metadata: { source_event: `evt_${id}` } });

function chain(readers: { area?: string[] } = {}) {
	const w = world();
	const [leaf, area, top] = [tree("facts"), tree("area-knowledge"), tree("continuum")];
	for (const [bank, name] of [[leaf, "leaf fact"], [area, "area fact"], [top, "top fact"]] as const) {
		w.fake.seed(bank, [memory(name, name)]);
		w.index.register(bank);
	}
	if (readers.area) w.index.register(area, readers.area);
	w.index.edge(leaf, area, 1);
	w.index.edge(area, top, 0.5);
	return { w, leaf, area, top };
}

async function walk(harness: ReturnType<ReturnType<typeof world>["build"]>, leaf: string, recallId = "r1") {
	await harness.create(OMP, WALK, { recallId, query: "fact", startBanks: [leaf], maxHops: 2 });
	await harness.act(OMP, WALK, recallId, "start");
	const record = await harness.features.get<WalkData>(WALK, recallId);
	if (record === null) throw new Error("no walk");
	return record;
}

describe(WALK, () => {
	test("Given a leaf query and two permitted hops, when recall walks, then a top-bank fact is returned", async () => {
		const { w, leaf } = chain();
		const record = await walk(w.build(), leaf);
		expect(record.state).toBe("SERVED");
		expect(record.data.hits.map((hit) => hit.text)).toContain("top fact");
	});

	test("Given a cycle of operator edges, when recall walks, then each bank is read once", async () => {
		const { w, leaf, top } = chain();
		w.index.edge(top, leaf);
		await walk(w.build(), leaf);
		const read = w.fake.requests.filter((request) => request.path.endsWith("/memories/recall")).map((request) => request.path);
		expect(read).toHaveLength(3);
		expect(new Set(read).size).toBe(3);
	});

	test("another surface that repeats a recall id is not handed the first caller's hits", async () => {
		const { w, leaf } = chain();
		const harness = w.build();
		await walk(harness, leaf);
		expect(await harness.create(OTHER, WALK, { recallId: "r1", query: "fact", startBanks: [leaf] })).toMatchObject({ ok: false, code: "dataplane.conflict" });
	});

	test("Given a middle bank the caller may not read, when recall walks, then nothing behind it is reached through it", async () => {
		const { w, leaf } = chain({ area: ["claude-code"] });
		const record = await walk(w.build(), leaf);
		expect(record.data.hits.map((hit) => hit.text)).toEqual(["leaf fact"]);
	});
});

describe(PATHS, () => {
	test("Given a hit from an area bank, when explain is called, then the edge chain and weights are listed", async () => {
		const { w, leaf, area } = chain();
		const harness = w.build();
		await walk(harness, leaf);
		const explained = await harness.act(OMP, PATHS, "r1", "explain");
		expect(explained).toMatchObject({ ok: true, record: { state: "EXPLAINED" } });
		if (explained.ok) expect(explained.record.data).toMatchObject({ paths: expect.arrayContaining([{ bank: area, documentId: "area fact", edges: [{ from: leaf, to: area, weight: 1 }] }]) });
	});

	test("Given path steps with a self-edge and a two-bank cycle, when the path is captured, then each chain ends", async () => {
		const { w, leaf, area, top } = chain();
		const step = (fromBank: string, toBank: string) => ({ fromBank, toBank, weight: 1, outcome: "read" });
		const created = await w.build().features.create(PATHS, {
			recallId: "r1",
			caller: OMP.surface,
			steps: [step(top, top), step(area, leaf), step(leaf, area)],
			hits: [
				{ bank: top, documentId: "self" },
				{ bank: area, documentId: "cycle" },
			],
		});
		expect(created).toMatchObject({
			ok: true,
			record: {
				data: {
					paths: [
						{ documentId: "self", edges: [] },
						{ documentId: "cycle", edges: [{ from: leaf, to: area, weight: 1 }] },
					],
				},
			},
		});
	});

	test("Given another surface recall id, when explain is called, then it is refused", async () => {
		const { w, leaf } = chain();
		const harness = w.build();
		await walk(harness, leaf);
		expect((await harness.act(OTHER, PATHS, "r1", "explain")).ok).toBe(false);
	});

	test("Given the store down, when recall runs, then hits are served and the drop counter increases", async () => {
		const { w, leaf } = chain();
		const modules = createEarlyMemoryModules(w.earlyOptions).map((module) =>
			module.id === PATHS
				? {
						...module,
						create: creation<unknown, unknown>({
							...module.create,
							data: () => {
								throw new Error("store down");
							},
						}),
					}
				: module,
		);
		const harness = w.build(modules);
		const record = await walk(harness, leaf);
		expect(record.state).toBe("SERVED");
		expect(record.data.hits).toHaveLength(3);
		expect(await harness.query(OPERATOR, PATHS, "dropped")).toEqual({ ok: true, result: { dropped: 1 } });
	});
});
