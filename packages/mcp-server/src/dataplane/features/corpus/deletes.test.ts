import { describe, expect, test } from "bun:test";
import { list, OMP, OPERATOR, read, record, REPO, world } from "./corpus.testkit.ts";
import { DEBT, deleteModules, HOLD, oweDelete, type DebtData, type HoldData } from "./deletes.ts";
import { gateIngest, notePlan } from "./hooks.ts";
import { skipSyncModules } from "./skip-sync.ts";
import type { ServerContext, TestHarness } from "../../engine/types.ts";

const modules = [...deleteModules, ...skipSyncModules];

function serverContext(w: ReturnType<typeof world>): ServerContext {
	const host = w.corpus.host();
	return {
		features: w.h.features,
		lock: (w.h as TestHarness).lock,
		deps: { substrate: { corpusHost: () => host } as unknown as ServerContext["deps"]["substrate"], config: { repoScope: { enforced: false } } as ServerContext["deps"]["config"], sql: null, ledger: async () => [], now: () => new Date() },
	};
}

const owe = (w: ReturnType<typeof world>, documentId: string) => w.h.features.create<DebtData>(DEBT, { documentId, origin: "superseded", dataset: "corpus" });

describe("CF-CORPUS-03 delete debts", () => {
	test("Given a changed document whose old plane copy cannot be deleted, when the plane recovers, then a sweep deletes it and the lookup confirms absence.", async () => {
		const w = world(modules);
		w.corpus.present.add("old-doc");
		w.corpus.planeDown = true;
		const debt = record(await owe(w, "old-doc"));
		await w.h.sweep();
		expect((await read<DebtData>(w.h, DEBT, debt.key)).data.attempts).toBe(0);
		w.corpus.planeDown = false;
		await w.h.sweep();
		expect(w.corpus.present.has("old-doc")).toBe(false);
		expect((await read(w.h, DEBT, debt.key)).state).toBe("cleared");
	});

	test("Given an ingest re-adds identical text before the retry, when the sweep runs, then the shared document id is kept and the debt is cleared.", async () => {
		const w = world(modules);
		const debt = record(await owe(w, "shared-doc"));
		w.corpus.put("docs/a.md", "same text", { documentId: "shared-doc" });
		await w.h.sweep();
		expect(w.corpus.present.has("shared-doc")).toBe(true);
		expect((await read(w.h, DEBT, debt.key)).state).toBe("cleared");
	});
});

test("a cleared debt that is owed again is retried", async () => {
	const w = world(modules);
	const row = w.corpus.put("docs/a.md", "text", { documentId: "doc-x" });
	await oweDelete(serverContext(w), { documentId: "doc-x", origin: "tombstone", dataset: "corpus" });
	await w.h.sweep();
	const [cleared] = await list<DebtData>(w.h, DEBT);
	expect(cleared?.state).toBe("cleared");
	w.corpus.drop(row.path);
	await oweDelete(serverContext(w), { documentId: "doc-x", origin: "tombstone", dataset: "corpus" });
	await w.h.sweep();
	expect(w.corpus.present.has("doc-x")).toBe(false);
});

test("a debt, whose id names a repository and a path, is read by operators only", async () => {
	const w = world(modules);
	const debt = record(await owe(w, "corpus:acme/secret:docs/a.md"));
	const rule = deleteModules.find((module) => module.id === DEBT)?.read;
	expect(typeof rule === "function" && [rule(OMP, debt), rule(OPERATOR, debt)]).toEqual([false, true]);
});

describe("CF-CORPUS-12 bulk removal hold", () => {
	const seed = (w: ReturnType<typeof world>) => [...Array(8).keys()].map((i) => w.corpus.put(`docs/${i}.md`, `text ${i}`));

	test("a discarded removal holds only the content it was ruled on", async () => {
		const w = world(modules);
		const tombstones = seed(w).map(({ repo, path }) => ({ repo, path }));
		await gateIngest(serverContext(w), { documents: [], tombstones }, "omp");
		const [hold] = await list<HoldData>(w.h, HOLD);
		await w.h.act(OPERATOR, HOLD, hold?.key ?? "", "discard");
		w.corpus.put("docs/0.md", "rewritten");
		const gate = await gateIngest(serverContext(w), { documents: [], tombstones: tombstones.slice(0, 2) }, "omp");
		expect(gate.tombstones).toEqual(tombstones.slice(0, 1));
	});

	test("the same removal asked after its hold lapsed waits for a new ruling", async () => {
		const w = world(modules);
		const tombstones = seed(w).map(({ repo, path }) => ({ repo, path }));
		await gateIngest(serverContext(w), { documents: [], tombstones }, "omp");
		await notePlan(serverContext(w), { entries: tombstones, skipped: [], tombstones: [], covered: [REPO] }, "omp");
		await gateIngest(serverContext(w), { documents: [], tombstones }, "omp");
		expect((await list<HoldData>(w.h, HOLD)).map((hold) => hold.state)).toEqual(["held"]);
	});

	test("Given a checkout on a branch with no docs, when the watcher syncs, then its rows stay active and searchable and one hold is opened.", async () => {
		const w = world(modules);
		const rows = seed(w);
		const tombstones = rows.map(({ repo, path }) => ({ repo, path }));
		const withheld = await notePlan(serverContext(w), { entries: [], skipped: [], tombstones, covered: [REPO] }, "omp");
		expect(withheld.size).toBe(8);
		const gate = await gateIngest(serverContext(w), { documents: [], tombstones }, "omp");
		expect(gate.tombstones).toEqual([]);
		await w.h.sweep();
		expect(rows.every((row) => w.corpus.row(row.path)?.state === "active" && w.corpus.present.has(row.documentId ?? ""))).toBe(true);
		expect(await list(w.h, HOLD)).toHaveLength(1);
	});

	test("Given the files return before approval, when an operator then approves, then nothing is removed.", async () => {
		const w = world(modules);
		const rows = seed(w);
		const tombstones = rows.map(({ repo, path }) => ({ repo, path }));
		await notePlan(serverContext(w), { entries: [], skipped: [], tombstones, covered: [REPO] }, "omp");
		await notePlan(serverContext(w), { entries: tombstones, skipped: [], tombstones: [], covered: [REPO] }, "omp");
		const [hold] = await list<HoldData>(w.h, HOLD);
		expect((await w.h.act(OPERATOR, HOLD, hold?.key ?? "", "approve")).ok).toBe(false);
		expect(rows.every((row) => w.corpus.row(row.path)?.state === "active")).toBe(true);
	});

	test("an operator approval removes the held rows and a surface cannot approve", async () => {
		const w = world(modules);
		const rows = seed(w);
		await gateIngest(serverContext(w), { documents: [], tombstones: rows.map(({ repo, path }) => ({ repo, path })) }, "omp");
		const [hold] = await list<HoldData>(w.h, HOLD);
		expect((await w.h.act(OMP, HOLD, hold?.key ?? "", "approve")).ok).toBe(false);
		await w.h.act(OPERATOR, HOLD, hold?.key ?? "", "approve");
		expect((await read(w.h, HOLD, hold?.key ?? "")).state).toBe("applied");
		expect(rows.every((row) => w.corpus.row(row.path)?.state === "tombstoned")).toBe(true);
	});
});
