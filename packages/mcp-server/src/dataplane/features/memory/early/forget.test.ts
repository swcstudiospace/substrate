import { describe, expect, test } from "bun:test";
import { OPERATOR, tree, world, type WorldOptions } from "./testkit.ts";

const FORGET = "CF-MEMORY-10";
const PROBE = "CF-MEMORY-11";
const SECRET = "the launch phrase is amber falcon";

interface Job {
	layers: Array<{ layer: string; bank?: string; reached: boolean; detail?: string }>;
}

async function planned(options: WorldOptions = {}) {
	const w = world(options);
	await w.retained("m1", SECRET);
	const harness = w.build();
	const plan = await harness.query(OPERATOR, FORGET, "plan", { entryIds: ["m1"] });
	if (!plan.ok) throw new Error(plan.error);
	const { planDigest } = plan.result as { planDigest: string };
	const create = () => harness.create(OPERATOR, FORGET, { entryIds: ["m1"], planDigest });
	const commit = () => harness.act(OPERATOR, FORGET, planDigest, "commit", { planDigest });
	const job = () => harness.features.get<Job>(FORGET, planDigest);
	const probe = () => harness.features.get<{ leakedBanks: string[] }>(PROBE, `${planDigest}:1`);
	return { w, harness, create, commit, job, probe };
}

describe(FORGET, () => {
	test("Given an entry copied to three banks and a summary, when forgotten, then the receipt lists each as reached", async () => {
		const made = await planned();
		const { w, harness } = made;
		await w.retained("m2", `${SECRET} for the fleet`);
		await w.retained("m3", `${SECRET} for the crew`);
		await harness.create(OPERATOR, "CF-MEMORY-13", { areaBank: tree("area-knowledge"), memberEntryIds: ["m1", "m2", "m3"] });
		await made.create();
		await made.commit();
		const job = await made.job();
		expect(job?.state).toBe("COMPLETE");
		const reached = job?.data.layers.filter((layer) => layer.reached).map((layer) => layer.layer) ?? [];
		for (const layer of ["index", "leaf", "area", "top", "summary"]) expect(reached).toContain(layer);
	});

	test("Given Anda down, when committed, then the job is INCOMPLETE and names Anda", async () => {
		const made = await planned();
		made.w.faults.andaDown = true;
		await made.create();
		await made.commit();
		const job = await made.job();
		expect(job?.state).toBe("INCOMPLETE");
		expect(job?.data.layers.filter((layer) => !layer.reached).map((layer) => layer.detail)).toEqual(["Anda unreachable"]);
	});

	test("Given a selection changed between plan and commit, when committed, then it answers stale-plan", async () => {
		const made = await planned();
		await made.create();
		const entry = made.w.index.entries.get("m1");
		if (entry) made.w.index.entries.set("m1", { ...entry, superseded_by: "m9" });
		const committed = await made.commit();
		expect(committed.ok).toBe(false);
		expect(JSON.stringify(committed)).toContain("stale-plan");
		expect(made.w.banksHolding(SECRET).length).toBeGreaterThan(0);
	});
});

describe(PROBE, () => {
	test("forgetting an entry with no Latin letters leaves unrelated memory in place", async () => {
		const w = world();
		await w.retained("m1", "密码是蓝色猎鹰");
		await w.retained("m2", "the collector listens on port 8080");
		const harness = w.build();
		const plan = await harness.query(OPERATOR, FORGET, "plan", { entryIds: ["m1"] });
		if (!plan.ok) throw new Error(plan.error);
		const { planDigest } = plan.result as { planDigest: string };
		await harness.create(OPERATOR, FORGET, { entryIds: ["m1"], planDigest });
		await harness.act(OPERATOR, FORGET, planDigest, "commit", { planDigest });
		await harness.sweep();
		expect((await harness.features.get(PROBE, `${planDigest}:1`))?.state).toBe("CLEAN");
		expect(w.banksHolding("port 8080").length).toBeGreaterThan(0);
	});

	test("Given a forgotten secret phrase, when probes run, then every bank answers without it", async () => {
		const made = await planned();
		await made.create();
		await made.commit();
		expect((await made.probe())?.state).toBe("CLEAN");
		expect(made.w.banksHolding(SECRET)).toEqual([]);
	});

	test("Given a sibling copy left behind, when probes run, then the job is LEAKED and names the bank", async () => {
		const made = await planned();
		made.w.fake.seed(tree("tools"), [{ id: "sibling", text: SECRET, document_id: "sibling", tags: [], metadata: {} }]);
		await made.create();
		await made.commit();
		const probe = await made.probe();
		expect(probe?.state).toBe("LEAKED");
		expect(probe?.data.leakedBanks).toEqual([tree("tools")]);
		await made.harness.sweep();
		// Not the job's own copy, so it is reported and left for an operator.
		expect((await made.probe())?.state).toBe("LEAKED");
		expect(made.w.banksHolding(SECRET)).toEqual([tree("tools")]);
	});

	test("Given Hindsight reindexing, when a probe times out, then the result is not CLEAN", async () => {
		const made = await planned({
			intercept: (_method, path) => {
				if (path.endsWith("/memories/recall")) throw new DOMException("timed out", "TimeoutError");
				return undefined;
			},
		});
		await made.create();
		await made.commit();
		expect((await made.probe())?.state).toBe("PROBING");
		await made.harness.sweep();
		expect((await made.probe())?.state).toBe("PROBING");
	});
});
