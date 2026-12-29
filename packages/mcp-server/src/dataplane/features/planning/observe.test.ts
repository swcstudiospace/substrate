import { describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scanPlanning } from "../../../../../cli/src/session/planning-report.ts";
import { emptyPosition, type PositionResult } from "../../../planning/position.ts";
import { positionJournal, recordPosition, type PositionData } from "./position.ts";
import { remoteCheckouts } from "./remote.ts";
import { agent, world } from "./testkit.ts";

const REMOTE = "CF-PLANNING-03";
const laptop = agent("claude-code");

async function register() {
	const w = world([remoteCheckouts]);
	await w.h.create(laptop, REMOTE, { kind: "register", checkoutKey: "lap", repo: "o/r", branch: "main", hostId: "h1" });
	const report = (scanSeq: number, documents: { path: string; sha256: string }[], truncated = false) =>
		w.h.create(laptop, REMOTE, { kind: "report", checkoutKey: "lap", repo: "o/r", scanSeq, touched: [], documents, truncated });
	return { w, report };
}

const doc = (name: string, c: string) => ({ path: `.planning/${name}.md`, sha256: c.repeat(64) });

describe(REMOTE, () => {
	test("Given a laptop checkout runs the CLI hook, when a plan file changes, then another session sees a planning.changed event for that repository.", async () => {
		const root = await mkdtemp(join(tmpdir(), "planning-"));
		try {
			await mkdir(join(root, ".planning/phases/52-core"), { recursive: true });
			const plan = join(root, ".planning/phases/52-core/52-01-PLAN.md");
			await writeFile(plan, "one");
			const before = await scanPlanning(root, { checkoutKey: "lap", repo: "o/r", scanSeq: 1 });
			await writeFile(plan, "two");
			const after = await scanPlanning(root, { checkoutKey: "lap", repo: "o/r", scanSeq: 2, previous: before.documents });
			expect(after.touched).toEqual([{ phase: "52", plan: "01" }]);
			const { w, report } = await register();
			await report(1, [...before.documents]);
			await report(2, [...after.documents]);
			const seen = await w.h.features.get(REMOTE, "lap");
			expect(seen?.state).toBe("reporting");
			const changed = w.ledger.filter((event) => event.payload["kind"] === "planning.changed" && event.repo === "o/r").at(-1);
			expect(changed?.payload["changed"]).toMatchObject([{ path: ".planning/phases/52-core/52-01-PLAN.md" }]);
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});

	test("Given two reports arrive out of order, when the lower scan sequence lands second, then it is ignored.", async () => {
		const { w, report } = await register();
		await report(5, [doc("ROADMAP", "a")]);
		expect((await report(4, [doc("ROADMAP", "b")])).ok).toBe(false);
		expect((await w.h.features.list(REMOTE, { keyPrefix: "report|" })).length).toBe(1);
	});

	test("Given a truncated report, when it is applied, then no removal is claimed.", async () => {
		const { report } = await register();
		await report(1, [doc("ROADMAP", "a"), doc("STATE", "b")]);
		const next = await report(2, [doc("ROADMAP", "a")], true);
		expect(next.ok && next.record.data).toMatchObject({ removed: [], documents: [doc("ROADMAP", "a"), doc("STATE", "b")] });
	});
});

const JOURNAL = "CF-PLANNING-04";

const at = (phase: string, done: number): PositionResult => ({ ok: true, errors: [], position: { ...emptyPosition(), milestone: "v1", phase: { name: null, number: phase, slug: null }, progress: { phases_done: done, phases_total: 60 } } });

function journal() {
	const w = world([positionJournal]);
	const context = { deps: { substrate: w.substrate, now: w.now }, features: w.h.features, lock: w.h.lock } as unknown as Parameters<typeof recordPosition>[0];
	const entries = () => w.h.features.list<PositionData>(JOURNAL, { keyPrefix: "co|", order: "oldest" });
	const scan = (result: PositionResult) => {
		w.advance(1);
		return recordPosition(context, "co", result, false);
	};
	return { w, entries, scan };
}

describe(JOURNAL, () => {
	test("Given STATE.md moves from phase 58 to 59, when the observer scans, then one new entry is stored and the previous one is superseded.", async () => {
		const { entries, scan } = journal();
		await scan(at("58", 57));
		await scan(at("59", 58));
		await scan(at("59", 58));
		expect((await entries()).map((entry) => [entry.data.phase, entry.state]).sort()).toEqual([["58", "superseded"], ["59", "current"]]);
	});

	test("Given a branch switch returns STATE.md to phase 57, when scanned, then a regression is flagged once.", async () => {
		const { entries, scan } = journal();
		await scan(at("59", 58));
		await scan(at("57", 56));
		await scan(at("57", 56));
		expect((await entries()).filter((entry) => entry.state === "regressed").map((entry) => entry.data.phase)).toEqual(["57"]);
	});

	test("Given a half written STATE.md, when scanned, then no entry and no regression is recorded.", async () => {
		const { entries, scan } = journal();
		await scan(at("59", 58));
		await scan({ ok: false, errors: [{ code: "malformed-frontmatter", detail: "cut", where: "STATE.md" }], position: emptyPosition() });
		expect((await entries()).map((entry) => entry.state)).toEqual(["current"]);
	});
});
