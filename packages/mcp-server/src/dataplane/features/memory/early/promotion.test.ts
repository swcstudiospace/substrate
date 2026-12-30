import { describe, expect, test } from "bun:test";
import { OMP, OPERATOR, OTHER, tree, world, type WorldOptions } from "./testkit.ts";

const PROMOTION = "CF-MEMORY-02";
const RETRACTION = "CF-MEMORY-03";
const LESSON = "Restart the collector after rotating its key";

function seeded(options: WorldOptions = {}) {
	const w = world(options);
	w.entry("m1", LESSON);
	const harness = w.build();
	const promote = () => harness.create(OMP, PROMOTION, { entryId: "m1", toBank: tree("area-knowledge") });
	return { w, harness, promote };
}
const state = async (harness: ReturnType<typeof seeded>["harness"]) => (await harness.features.get(PROMOTION, `m1:${tree("area-knowledge")}`))?.state;

describe(PROMOTION, () => {
	test("Given two surfaces confirming one lesson, when promotion runs, then the area bank holds one document naming the leaf entry", async () => {
		const { w, harness, promote } = seeded();
		w.entry("m2", LESSON, { writer: "claude-code" });
		await promote();
		await harness.sweep();
		expect(await state(harness)).toBe("PROMOTED");
		const held = w.fake.banks.get(tree("area-knowledge"))?.memories ?? [];
		expect(held.map((memory) => memory.metadata["entry_id"])).toEqual(["m1"]);
	});

	test("Given only one surface repeating itself ten times, when promotion runs, then nothing is promoted", async () => {
		const { w, harness, promote } = seeded();
		for (let at = 0; at < 9; at += 1) w.entry(`again${at}`, LESSON);
		await promote();
		await harness.sweep();
		expect(await state(harness)).toBe("OBSERVED");
		expect(w.holds(tree("area-knowledge"), "ct2p_m1")).toBe(false);
	});

	test("only an operator brings back a vetoed promotion", async () => {
		const { w, harness, promote } = seeded({
			intercept: (method, path) => (method === "POST" && path.endsWith("/memories") ? new Response("down", { status: 503 }) : undefined),
		});
		w.entry("m2", LESSON, { writer: "claude-code" });
		await promote();
		const key = `m1:${tree("area-knowledge")}`;
		await harness.act(OPERATOR, PROMOTION, key, "reject", { veto: true });
		expect(await harness.act(OTHER, PROMOTION, key, "renominate")).toMatchObject({ ok: false, code: "dataplane.refused" });
		expect(await harness.act(OPERATOR, PROMOTION, key, "renominate")).toMatchObject({ ok: true, record: { state: "NOMINATED" } });
	});

	test("Given a contradiction filed during promotion, when the retain lands late, then it is retracted", async () => {
		let file = () => {};
		const { w, harness, promote } = seeded({
			intercept: (method, path) => {
				if (method === "POST" && path.endsWith("/memories")) file();
				return undefined;
			},
		});
		w.entry("m2", LESSON, { writer: "claude-code" });
		file = () => {
			w.entry("case", JSON.stringify({ v: 1, status: "open", question: "which", refs: ["memory:m1", "memory:m9"], filed_by: "omp", filed_at: "2026-06-01T00:00:00.000Z" }), { subject: "court:case:ct_0123456789abcdef" });
		};
		await promote();
		expect(await state(harness)).toBe("REJECTED");
		expect(w.banksHolding(LESSON)).toEqual([]);
	});
});

async function promoted(options: WorldOptions = {}) {
	const made = seeded(options);
	made.w.entry("m2", LESSON, { writer: "claude-code" });
	await made.promote();
	const supersede = () => {
		for (const id of ["m1", "m2"]) {
			const entry = made.w.index.entries.get(id);
			if (entry) made.w.index.entries.set(id, { ...entry, superseded_by: "m3" });
		}
	};
	return { ...made, supersede };
}

describe(RETRACTION, () => {
	test("Given a promoted entry, when its source is superseded, then neither parent bank serves the old text", async () => {
		const { w, harness, supersede } = await promoted();
		supersede();
		await harness.sweep();
		expect((await harness.features.get(RETRACTION, "m1:superseded"))?.state).toBe("RETRACTED");
		expect(w.banksHolding(LESSON)).toEqual([]);
	});

	test("Given a parent delete that times out, when recall runs, then the hit is filtered by the tombstone", async () => {
		const { w, harness, supersede } = await promoted({
			intercept: (method) => {
				if (method === "DELETE") throw new DOMException("timed out", "TimeoutError");
				return undefined;
			},
		});
		supersede();
		await harness.sweep();
		expect((await harness.features.get(RETRACTION, "m1:superseded"))?.state).toBe("PARTIAL");
		expect(w.banksHolding(LESSON)).toEqual([tree("area-knowledge")]);
		w.index.register(tree("area-knowledge"));
		await harness.create(OMP, "CF-MEMORY-04", { recallId: "r1", query: "collector", startBanks: [tree("area-knowledge")] });
		await harness.act(OMP, "CF-MEMORY-04", "r1", "start");
		const walked = await harness.features.get<{ hits: unknown[] }>("CF-MEMORY-04", "r1");
		expect(walked?.data.hits).toEqual([]);
	});

	test("Given a promotion racing a forget, when both finish, then no descendant survives", async () => {
		let forget = () => {};
		const { w, harness, promote } = seeded({
			intercept: (method, path) => {
				if (method === "POST" && path.endsWith("/memories")) forget();
				return undefined;
			},
		});
		w.entry("m2", LESSON, { writer: "claude-code" });
		forget = () => {
			const entry = w.index.entries.get("m1");
			if (entry) w.index.entries.set("m1", { ...entry, superseded_by: "forgotten:fg_00000000000000000000000000" });
		};
		await promote();
		await harness.sweep();
		expect(await state(harness)).not.toBe("PROMOTED");
		expect(w.banksHolding(LESSON)).toEqual([]);
	});
});
