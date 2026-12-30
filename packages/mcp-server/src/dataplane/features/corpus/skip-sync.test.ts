import { describe, expect, test } from "bun:test";
import { event, list, OPERATOR, read, REPO, START, world, type World } from "./corpus.testkit.ts";
import { afterIngest, gateIngest, notePlan } from "./hooks.ts";
import { SKIP, skipSyncModules, SYNC, type SkipData, type SyncData } from "./skip-sync.ts";
import { deleteModules } from "./deletes.ts";
import type { ServerContext } from "../../engine/types.ts";

const modules = [...skipSyncModules, ...deleteModules];
const OTHER = "acme/other";

function serverContext(w: World): ServerContext {
	const host = w.corpus.host();
	return {
		features: w.h.features,
		lock: w.h.lock,
		deps: { substrate: { corpusHost: () => host } as unknown as ServerContext["deps"]["substrate"], config: { repoScope: { enforced: false } } as ServerContext["deps"]["config"], sql: null, ledger: async () => [], now: () => new Date() },
	};
}

const skipped = (w: World) => notePlan(serverContext(w), { entries: [], skipped: [{ repo: REPO, path: "docs/a.md", reason: "too-large" }], tombstones: [{ repo: REPO, path: "docs/a.md" }], covered: [REPO] }, "omp");

describe("CF-CORPUS-09 skipped files", () => {
	test("Given an indexed file grows past the size cap, when the watcher syncs, then its row stays active and searchable and one held record names the reason.", async () => {
		const w = world(modules);
		const row = w.corpus.put("docs/a.md", "small");
		expect((await skipped(w)).has(`${REPO}:docs/a.md`)).toBe(true);
		await skipped(w);
		const gate = await gateIngest(serverContext(w), { documents: [], tombstones: [{ repo: REPO, path: "docs/a.md" }] }, "omp");
		expect(gate.tombstones).toEqual([]);
		expect(w.corpus.row("docs/a.md")?.state).toBe("active");
		expect(w.corpus.present.has(row.documentId ?? "")).toBe(true);
		expect((await list<SkipData>(w.h, SKIP)).map((entry) => [entry.state, entry.data.reason])).toEqual([["held", "too-large"]]);
	});

	test("Given the file is fixed while an operator rules removal, when both apply, then the new version stays active and the record is resolved.", async () => {
		const w = world(modules);
		w.corpus.put("docs/a.md", "small");
		await skipped(w);
		const [held] = await list<SkipData>(w.h, SKIP);
		const fixed = w.corpus.put("docs/a.md", "fixed");
		expect((await w.h.act(OPERATOR, SKIP, held?.key ?? "", "remove")).ok).toBe(false);
		await w.h.sweep();
		expect(w.corpus.row("docs/a.md")).toMatchObject({ state: "active", sha256: fixed.sha256 });
		expect((await read(w.h, SKIP, held?.key ?? "")).state).toBe("resolved");
	});
});

describe("CF-CORPUS-09 removal after a skip", () => {
	const gone = { repo: REPO, path: "docs/a.md" };

	test("a plan never removes a held path; an ingest removes it only when it carries the skip list", async () => {
		const w = world(modules);
		const row = w.corpus.put("docs/a.md", "small");
		await skipped(w);
		await notePlan(serverContext(w), { entries: [], tombstones: [gone], covered: [REPO] }, "omp");
		await notePlan(serverContext(w), { entries: [], skipped: [], tombstones: [gone], covered: [REPO] }, "omp");
		expect(w.corpus.row("docs/a.md")?.state).toBe("active");
		expect((await gateIngest(serverContext(w), { documents: [], tombstones: [gone] }, "omp")).tombstones).toEqual([]);
		const gate = await gateIngest(serverContext(w), { documents: [], tombstones: [gone], skipped: [] }, "omp");
		expect(gate.tombstones).toEqual([gone]);
		w.corpus.drop("docs/a.md");
		await afterIngest(serverContext(w), [], { results: [{ ...gone, status: "tombstoned" }] }, gate.before);
		const [record] = await list<SkipData>(w.h, SKIP);
		expect([record?.state, record?.data.contentSha256]).toEqual(["removed", row.sha256]);
	});

	test("an operator removes a kept path that was later deleted", async () => {
		const w = world(modules);
		w.corpus.put("docs/a.md", "small");
		await skipped(w);
		const [held] = await list<SkipData>(w.h, SKIP);
		await w.h.act(OPERATOR, SKIP, held?.key ?? "", "keep");
		expect((await w.h.act(OPERATOR, SKIP, held?.key ?? "", "remove")).ok).toBe(true);
		expect(w.corpus.row("docs/a.md")?.state).toBe("tombstoned");
	});
});

test("a newer sync report updates a fresh repository", async () => {
	const w = world(modules);
	await deliver(w, START, "e1", [{ repo: REPO, mirror: "fetched", refreshed: true }]);
	w.advance(60_000);
	await deliver(w, START + 60_000, "e2", [{ repo: REPO, mirror: "fetched", refreshed: true }]);
	const [record] = await list<SyncData>(w.h, SYNC);
	expect(record?.data.lastSyncAt).toBe(new Date(START + 60_000).toISOString());
});

const syncEvent = (id: string, at: number, repositories: { repo: string; mirror: string; refreshed: boolean }[]) =>
	event(id, at, { action: "docs.sync", host: "host-a", outcome: "ok", repositories, substrate_writer: "omp" });

async function deliver(w: World, at: number, id: string, repositories: { repo: string; mirror: string; refreshed: boolean }[]): Promise<void> {
	const stored = syncEvent(id, at, repositories);
	w.ledger.push(stored);
	await w.h.observe(stored);
}

const states = async (w: World) => Object.fromEntries((await list<SyncData>(w.h, SYNC)).map((entry) => [entry.data.repo, entry.state]));

describe("CF-CORPUS-11 freshness", () => {
	const both = [
		{ repo: REPO, mirror: "fetched", refreshed: true },
		{ repo: OTHER, mirror: "fetched", refreshed: true },
	];

	test("Given one repository stops syncing while others stay active, when its target passes, then only it is reported silent.", async () => {
		const w = world(modules);
		await deliver(w, START, "e1", both);
		w.advance(2 * 86_400_000);
		await deliver(w, START + 2 * 86_400_000, "e2", [{ repo: OTHER, mirror: "fetched", refreshed: true }]);
		await w.h.sweep();
		expect(await states(w)).toEqual({ [REPO]: "silent", [OTHER]: "fresh" });
	});

	test("Given an all-repositories sweep skips one repository as oversized, when observed, then that repository is not refreshed by the sweep.", async () => {
		const w = world(modules);
		await deliver(w, START, "e1", both);
		w.advance(2 * 86_400_000);
		await deliver(w, START + 2 * 86_400_000, "e2", [
			{ repo: OTHER, mirror: "fetched", refreshed: true },
			{ repo: REPO, mirror: "fetched", refreshed: false },
		]);
		await w.h.sweep();
		expect((await states(w))[REPO]).toBe("silent");
	});

	test("an unstamped sync note refreshes nothing", async () => {
		const w = world(modules);
		await w.h.observe(event("e3", START, { action: "docs.sync", host: "h", outcome: "ok", repositories: both }));
		expect(await list(w.h, SYNC)).toEqual([]);
	});
});
