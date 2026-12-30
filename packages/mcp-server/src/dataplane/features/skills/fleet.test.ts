import { describe, expect, test } from "bun:test";
import { OBSERVED_ACTION, RECEIPT_ACTION, ROLLOUT, ROLLOUT_DEADLINE_MS, type RolloutData, WITHDRAWAL, type WithdrawalData } from "./fleet.ts";
import { ok, operator, row, sha, World } from "./testkit.ts";

const LIBRARY = "swcstudiospace/agent-skills";
const ROOTS = ["claude", "cursor", "codex", "omp", "grok", "hermes"];
const RETIRED_AT = "2026-01-01T00:00:00.000Z";

async function ordered() {
	const world = new World();
	world.rows.push(row({ name: "bad", pr_number: 2, state: "retired", decided_at: RETIRED_AT }));
	const harness = world.harness();
	await harness.sweep();
	const key = `${LIBRARY}|bad|${RETIRED_AT}`;
	ok(await harness.act(operator, WITHDRAWAL, key, "order", { roots: ROOTS.map((root) => ({ host: "h1", root })) }));
	const report = async (actions: readonly string[]) => {
		const receipts = ROOTS.map((root, i) => ({ root, action: actions[i] ?? "unlinked", at: RETIRED_AT }));
		await harness.observe(world.event("substrate", RECEIPT_ACTION, { key, host: "h1", receipts }));
	};
	return { world, harness, key, report };
}

describe("CF-SKILLS-10", () => {
	test("Given a retired skill linked into six roots, when the order is applied, then its own links are removed and receipts name each root.", async () => {
		const { harness, key, report } = await ordered();
		await report([]);
		const record = await harness.features.get<WithdrawalData>(WITHDRAWAL, key);
		expect(record?.state).toBe("complete");
		expect(record?.data.receipts.map((r) => r.root).sort()).toEqual([...ROOTS].sort());
	});

	test("Given a root holds a foreign link or real directory of that name, when applied, then it is left in place and reported kept.", async () => {
		const { harness, key, report } = await ordered();
		await report(["kept_foreign"]);
		const record = await harness.features.get<WithdrawalData>(WITHDRAWAL, key);
		expect(record?.state).toBe("partial");
		expect(record?.data.receipts.find((r) => r.root === "claude")?.action).toBe("kept_foreign");
	});

	test("a client's forged receipt does not complete a withdrawal", async () => {
		const { world, harness, key } = await ordered();
		await harness.observe(world.event("omp", RECEIPT_ACTION, { key, host: "h1", receipts: ROOTS.map((root) => ({ root, action: "unlinked", at: RETIRED_AT })) }));
		expect((await harness.features.get(WITHDRAWAL, key))?.state).toBe("ordered");
	});
});

describe("CF-SKILLS-10 re-approval", () => {
	test("a completed withdrawal stops standing once the name is approved again", async () => {
		const { world, harness, key, report } = await ordered();
		await report([]);
		world.rows.push(row({ name: "bad", pr_number: 3, state: "approved", decided_at: "2026-01-02T00:00:00.000Z" }));
		world.time += 1000;
		await harness.sweep();
		expect((await harness.features.get(WITHDRAWAL, key))?.state).toBe("cancelled");
		expect(await harness.query(operator, WITHDRAWAL, "orders")).toEqual({ ok: true, result: [] });
	});
});

describe("CF-SKILLS-11", () => {
	const merged = async () => {
		const world = new World();
		world.rows.push(row({ name: "deploy", pr_number: 8, state: "approved", merge_sha: sha(30), decided_at: RETIRED_AT }));
		const report = (roots: Record<string, "linked" | "diverged">) =>
			world.event("substrate", OBSERVED_ACTION, {
				host: "h1",
				library_sha: sha(30),
				roots: Object.entries(roots).map(([root, state]) => ({ root, [state]: ["deploy"] })),
			});
		const harness = world.harness();
		await harness.sweep();
		return { world, harness, report, key: `${LIBRARY}|deploy|${sha(30)}` };
	};

	test("Given a merged skill, when every active root links it, then the rollout is converged.", async () => {
		const { harness, report, key } = await merged();
		await harness.observe(report({ claude: "linked", cursor: "linked" }));
		expect((await harness.features.get(ROLLOUT, key))?.state).toBe("converged");
	});

	test("Given one root keeps a differing real directory, when the deadline passes, then the rollout is lagging and names that host and root.", async () => {
		const { world, harness, report, key } = await merged();
		await harness.observe(report({ claude: "linked", cursor: "diverged" }));
		world.time += ROLLOUT_DEADLINE_MS + 1;
		await harness.sweep();
		const record = await harness.features.get<RolloutData>(ROLLOUT, key);
		expect(record?.state).toBe("lagging");
		expect(record?.data.missing).toEqual(["h1:cursor"]);
	});
});
