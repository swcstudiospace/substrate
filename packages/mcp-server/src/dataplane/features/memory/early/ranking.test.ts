import { describe, expect, test } from "bun:test";
import { OMP, OPERATOR, tree, world } from "./testkit.ts";

const BUDGET = "CF-MEMORY-06";
const FUSION = "CF-MEMORY-07";

interface Allocation {
	kept: Array<{ level: string; text: string }>;
	shares: { leaf: number; area: number; top: number };
	cut: string[];
	usedTokens: number;
}

const hit = (level: "leaf" | "area" | "top", score: number, chars = 80) => ({ level, score, text: `${level} ${score} `.padEnd(chars, "x") });

async function allocate(budget: number, hits: ReturnType<typeof hit>[], floors?: Record<"leaf" | "area" | "top", number>) {
	const harness = world().build();
	await harness.create(OPERATOR, BUDGET, { surface: "omp", version: 1, ...(floors ? { floors } : {}) });
	await harness.act(OMP, BUDGET, "omp:1", "allocate", { recallId: "r1", budget, hits });
	const record = await harness.features.get<{ last: Allocation }>(BUDGET, "omp:1");
	if (record === null) throw new Error("no policy");
	expect(record.state).toBe("UNALLOCATED");
	expect(record.data.last.usedTokens).toBeLessThanOrEqual(budget);
	return record.data.last;
}

describe(BUDGET, () => {
	test("Given forty top hits and one leaf hit, when the brief is assembled, then the leaf hit is present", async () => {
		const top = Array.from({ length: 40 }, (_, at) => hit("top", 100 + at));
		const answer = await allocate(600, [...top, hit("leaf", 1)]);
		expect(answer.kept.filter((kept) => kept.level === "leaf")).toHaveLength(1);
	});

	test("Given an empty leaf level, when rebalanced, then its share goes to area and top", async () => {
		const many = (level: "area" | "top") => Array.from({ length: 40 }, (_, at) => hit(level, at));
		const answer = await allocate(1000, [...many("area"), ...many("top")]);
		expect(answer.usedTokens).toBeGreaterThan(900);
	});

	test("a policy with no level to underfill still assembles and takes the next recall", async () => {
		const harness = world().build();
		const none = { leaf: 0, area: 0, top: 0 };
		await harness.create(OPERATOR, BUDGET, { surface: "omp", version: 1, shares: none, floors: none });
		for (const recallId of ["r1", "r2"]) {
			await harness.act(OMP, BUDGET, "omp:1", "allocate", { recallId, budget: 100, hits: [hit("leaf", 1)] });
			expect((await harness.features.get(BUDGET, "omp:1"))?.state).toBe("UNALLOCATED");
		}
	});

	test("Given a budget smaller than all floors, when assembled, then leaf wins and the cut is reported", async () => {
		const floors = { leaf: 200, area: 100, top: 100 };
		const answer = await allocate(150, [hit("leaf", 1, 560), hit("area", 9), hit("top", 9)], floors);
		expect(answer.kept.map((kept) => kept.level)).toEqual(["leaf"]);
		expect(answer.cut).toEqual(["leaf", "area", "top"]);
	});
});

interface Fused {
	fused: Array<{ banks: string[]; text: string }>;
	served: Array<{ banks: string[]; text: string }>;
}

function banks() {
	const w = world();
	const names = [tree("facts"), tree("tools"), tree("continuum")];
	for (const name of names) w.index.register(name);
	const seed = (id: string, text: string, holding = names) => {
		w.entry(id, text);
		return holding.map((bank) => {
			w.fake.seed(bank, [...(w.fake.banks.get(bank)?.memories ?? []), { id, text, document_id: `doc_${id}`, tags: [], metadata: {} }]);
			return { bank, text, score: 1, documentId: `doc_${id}`, sourceEvent: `evt_${id}`, entryId: id };
		});
	};
	return { w, names, seed };
}

async function fuse(harness: ReturnType<ReturnType<typeof world>["build"]>, hits: unknown[], between = () => {}) {
	await harness.create(OMP, FUSION, { recallId: "r1", hits });
	between();
	await harness.act(OMP, FUSION, "r1", "fuse");
	await harness.act(OMP, FUSION, "r1", "serve");
	const record = await harness.features.get<Fused>(FUSION, "r1");
	expect(record?.state).toBe("SERVED");
	return record?.data.served ?? [];
}

describe(FUSION, () => {
	test("Given one event retained to three banks, when recalled, then one hit lists three banks", async () => {
		const { w, names, seed } = banks();
		const served = await fuse(w.build(), seed("m1", "the same fact"));
		expect(served).toHaveLength(1);
		expect(served[0]?.banks).toEqual(names);
	});

	test("Given two different events with identical text, when recalled, then both remain", async () => {
		const { w, names, seed } = banks();
		const served = await fuse(w.build(), [...seed("m1", "identical", [names[0] ?? ""]), ...seed("m2", "identical", [names[1] ?? ""])]);
		expect(served).toHaveLength(2);
	});

	test("Given one of the copies forgotten mid-recall, when fused, then the forgotten copy does not revive it", async () => {
		const { w, seed } = banks();
		const served = await fuse(w.build(), seed("m1", "a secret"), () => {
			const entry = w.index.entries.get("m1");
			if (entry) w.index.entries.set("m1", { ...entry, superseded_by: "forgotten:fg_00000000000000000000000000" });
		});
		expect(served).toEqual([]);
	});
});
