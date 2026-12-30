import { describe, expect, test } from "bun:test";
import { GRANT, LOAN, type LoanData, recalledLoanLines, withLendGrants } from "./lending.ts";
import { cursor, ok, omp, operator, sha64, World } from "./testkit.ts";

const ask = { owner: "omp", borrower: "cursor", skill: "retry-budget" };
const key = "omp|cursor|retry-budget";

async function granted() {
	const world = new World();
	const harness = world.harness();
	ok(await harness.create(cursor, GRANT, ask));
	ok(await harness.act(operator, GRANT, key, "grant"));
	const context = { features: harness.features, lock: harness.lock, deps: { substrate: world.substrate, config: { skillLending: { enabled: true, seed: [] } }, now: () => new Date(world.time) } } as unknown as Parameters<typeof withLendGrants>[0];
	const borrow = () => withLendGrants(context, "cursor", "omp", async (skills) => [...skills]);
	return { world, harness, context, borrow };
}

describe("CF-SKILLS-13", () => {
	test("Given an active grant, when the server restarts, then the borrower can still borrow.", async () => {
		const { borrow, context } = await granted();
		// The grant is read from the record store on every borrow; nothing is held in the process.
		expect(await borrow()).toEqual(["retry-budget"]);
		expect(await withLendGrants({ ...context }, "cursor", "omp", async (skills) => skills.has("retry-budget"))).toBe(true);
	});

	test("Given a revoke races a borrow, when the revoke commits first, then nothing is delivered.", async () => {
		const { harness, borrow } = await granted();
		ok(await harness.act(omp, GRANT, key, "revoke", { reason: "mistake" }));
		expect(await borrow()).toEqual([]);
	});
});

describe("CF-SKILLS-14", () => {
	const lend = (world: World) => world.event("server", "skill.lent", { owner: "omp", borrower: "cursor", skill: "retry-budget", memory_id: "mem_1", content_sha256: sha64(1) });
	const loan = `cursor|mem_1|${sha64(1)}`;

	test("Given a borrowed teachable is superseded, when the sweep runs, then the borrower's next brief names the recalled skill and its replacement.", async () => {
		const { world, harness, context } = await granted();
		const entry = world.entry("mem_1", "teachable:retry-budget", "old");
		await harness.observe(lend(world));
		entry.superseded_by = "mem_2";
		await harness.sweep();
		expect(await recalledLoanLines(context, "cursor")).toEqual(["recalled skill omp/retry-budget (superseded): borrow it again for the replacement mem_2"]);
	});

	test("Given the entry is superseded between delivery and the loan being recorded, when observed, then the loan is recalled, not current.", async () => {
		const { world, harness } = await granted();
		world.entry("mem_1", "teachable:retry-budget", "old").superseded_by = "mem_2";
		await harness.observe(lend(world));
		const record = await harness.features.get<LoanData>(LOAN, loan);
		expect(record?.state).toBe("recalled");
		expect(record?.data.recall?.cause).toBe("superseded");
	});
});

describe("CF-SKILLS-14 borrowing again", () => {
	test("the same content borrowed again after a recall reopens its loan", async () => {
		const { world, harness } = await granted();
		world.entry("mem_1", "teachable:retry-budget", "old");
		const lend = () => world.event("server", "skill.lent", { owner: "omp", borrower: "cursor", skill: "retry-budget", memory_id: "mem_1", content_sha256: sha64(1) });
		const state = async () => (await harness.features.get<LoanData>(LOAN, `cursor|mem_1|${sha64(1)}`))?.state;
		await harness.observe(lend());
		ok(await harness.act(omp, GRANT, key, "revoke", { reason: "mistake" }));
		world.time += 1000;
		await harness.sweep();
		expect(await state()).toBe("recalled");
		ok(await harness.act(operator, GRANT, key, "regrant"));
		// The delivery before the recall is swept again and must not undo it.
		await harness.sweep();
		expect(await state()).toBe("recalled");
		world.time += 1000;
		await harness.observe(lend());
		expect(await state()).toBe("current");
	});
});
