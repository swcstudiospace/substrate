import { describe, expect, test } from "bun:test";
import { testHarness } from "../../../engine/testing.ts";
import { conflictModules } from "./conflicts.ts";
import { documentIdOf } from "./shared.ts";
import { entry, muse, NOW, omp, operator, codex, World } from "./testkit.ts";

const claim = { scope: "global", kind: "fact", subject: "db.port" };

/** The index and the nexus disagree about the port; Hindsight holds nothing. */
function setup() {
	const world = new World();
	world.entries.push(entry({ id: "old", text: "db.port is 5432", subject: claim.subject }));
	world.nexus.set("sub-shared", [{ concept: "db.port", text: "db.port is 6432", score: 1, actor: "muse", provenance: "as1" }]);
	let now = Date.parse(NOW);
	const harness = testHarness(conflictModules(world.ports), { substrate: world.substrate(), now: () => new Date(now), config: { governedForget: true } });
	const pass = () => harness.query(omp, "CF-MEMORY-17", "pass", claim);
	const caseKey = async () => (await harness.features.list("CF-MEMORY-18"))[0]?.key ?? "";
	return { world, harness, pass, caseKey, advance: (ms: number) => (now += ms) };
}

describe("CF-MEMORY-17", () => {
	test("Given Anda and Hindsight disagreeing on a port, when the pass runs, then one case cites both refs", async () => {
		const { world, harness, pass } = setup();
		const [old] = world.entries;
		if (old) world.document("sub-omp", documentIdOf(old), old.text);
		await pass();
		const [found] = await harness.features.list<{ claims: Array<{ system: string; ref: string }> }>("CF-MEMORY-17");
		expect(found?.state).toBe("CONFIRMED");
		expect(found?.data.claims.map((stored) => stored.ref)).toEqual(expect.arrayContaining([expect.stringContaining("sub-omp/"), "sub-shared#as1"]));
		expect(await harness.features.list("CF-MEMORY-18")).toHaveLength(1);
	});

	test("Given claude-mem unreachable, when the pass runs, then the report says it was not checked", async () => {
		const { pass } = setup();
		expect(await pass()).toMatchObject({ result: { unchecked: expect.arrayContaining(["claude-mem"]) } });
	});

	test("Given a supersede landing between reads, when confirmed, then no case is opened", async () => {
		const world = new World();
		const old = entry({ id: "old", text: "db.port is 5432", subject: claim.subject });
		world.entries.push(old);
		world.nexus.set("sub-shared", [{ concept: "db.port", text: "db.port is 6432", score: 1, actor: null, provenance: "as1" }]);
		let reads = 0;
		const substrate = world.substrate();
		const search = substrate.index?.searchMemoryPage.bind(substrate.index);
		if (substrate.index && search) {
			substrate.index.searchMemoryPage = async (query) => {
				if (++reads === 2) old.superseded_by = "newer";
				return search(query);
			};
		}
		const harness = testHarness(conflictModules(world.ports), { substrate });
		await harness.query(omp, "CF-MEMORY-17", "pass", claim);
		expect((await harness.features.list("CF-MEMORY-17"))[0]?.state).toBe("CLEAR");
		expect(await harness.features.list("CF-MEMORY-18")).toHaveLength(0);
	});
});

describe("CF-MEMORY-18", () => {
	test("Given a supersede ruling, when applied, then only the winner is recalled", async () => {
		const { world, harness, pass, caseKey } = setup();
		await pass();
		const key = await caseKey();
		const taken = await harness.act(operator, "CF-MEMORY-18", key, "take");
		const version = taken.ok ? taken.record.version : 0;
		await harness.act(operator, "CF-MEMORY-18", key, "rule", { ruling: "supersede", winnerRef: "sub-shared#as1", version });
		expect(world.entries[0]?.superseded_by).toStartWith("forgotten:");
		expect((await harness.features.list("CF-MEMORY-17"))[0]?.state).toBe("RESOLVED");
	});

	test("a reviewer that is not an operator cannot forget another surface's memory by ruling supersede", async () => {
		const { world, harness, pass, caseKey } = setup();
		await pass();
		const key = await caseKey();
		const taken = await harness.act(codex, "CF-MEMORY-18", key, "take");
		const version = taken.ok ? taken.record.version : 0;
		expect(await harness.act(codex, "CF-MEMORY-18", key, "rule", { ruling: "supersede", winnerRef: "sub-shared#as1", version })).toMatchObject({ ok: false, code: "dataplane.refused" });
		expect(world.entries[0]?.superseded_by).toBeUndefined();
	});

	test("a supersede whose losing write fails stays contested and is retried", async () => {
		const { world } = setup();
		const forget = world.substrate().memoryForget;
		let down = true;
		const substrate = world.substrate({
			memoryForget: async (request, caller) => {
				if (down || forget === undefined) throw new Error("index down");
				return forget(request, caller);
			},
		});
		const flaky = testHarness(conflictModules(world.ports), { substrate, config: { governedForget: true } });
		await flaky.query(omp, "CF-MEMORY-17", "pass", claim);
		const key = (await flaky.features.list("CF-MEMORY-18"))[0]?.key ?? "";
		const taken = await flaky.act(operator, "CF-MEMORY-18", key, "take");
		await flaky.act(operator, "CF-MEMORY-18", key, "rule", { ruling: "supersede", winnerRef: "sub-shared#as1", version: taken.ok ? taken.record.version : 0 });
		expect(await flaky.query(omp, "CF-MEMORY-18", "contested", claim)).toMatchObject({ result: { contested: true } });
		down = false;
		await flaky.sweep();
		expect(world.entries[0]?.superseded_by).toStartWith("forgotten:");
		expect(await flaky.query(omp, "CF-MEMORY-18", "contested", claim)).toMatchObject({ result: { contested: false } });
	});

	test("an entry whose words omit the subject is still read for the claim", async () => {
		const { world, harness, pass } = setup();
		const [old] = world.entries;
		if (old) old.text = "it listens on 5432";
		await pass();
		expect(await harness.features.list("CF-MEMORY-18")).toHaveLength(1);
	});

	test("Given two reviewers ruling at once, when committed, then one loses on case version", async () => {
		const { harness, pass, caseKey } = setup();
		await pass();
		const key = await caseKey();
		const taken = await harness.act(codex, "CF-MEMORY-18", key, "take");
		const version = taken.ok ? taken.record.version : 0;
		const rulings = await Promise.all([
			harness.act(codex, "CF-MEMORY-18", key, "rule", { ruling: "coexist", version }),
			harness.act(codex, "CF-MEMORY-18", key, "rule", { ruling: "keep", version }),
		]);
		expect(rulings.filter((outcome) => outcome.ok)).toHaveLength(1);
		expect(await harness.act(muse, "CF-MEMORY-18", key, "take")).toMatchObject({ ok: false });
	});

	test("Given no reviewer, when the deadline passes, then an operator is paged", async () => {
		const { world, harness, pass, advance } = setup();
		await pass();
		advance(25 * 3_600_000);
		await harness.sweep();
		const questions = await world.htil.listQuestions();
		expect(questions).toMatchObject([{ severity: "critical", status: "open" }]);
		expect(await harness.act(operator, "CF-MEMORY-18", "none", "take")).toMatchObject({ ok: false });
	});
});
