import { describe, expect, test } from "bun:test";
import { CURSOR, list, OPERATOR, REPO, world, type World } from "./corpus.testkit.ts";
import { gateIngest, afterIngest } from "./hooks.ts";
import { PROOF, REGRESSION, regressionRootModules, repositoryRoots, ROOT, type ProofData, type RegressionData, type RootData } from "./regression-root.ts";
import type { Substrate } from "../../../service.ts";
import type { ServerContext } from "../../engine/types.ts";
import { corpusRoot } from "../../../corpus/root.ts";
import type { CorpusDocument } from "@substrate/corpus";

function serverContext(w: World): ServerContext {
	const host = w.corpus.host();
	return {
		features: w.h.features,
		lock: w.h.lock,
		deps: { substrate: { corpusHost: () => host } as unknown as ServerContext["deps"]["substrate"], config: {} as ServerContext["deps"]["config"], sql: null, ledger: async () => [], now: () => new Date() },
	};
}

const document = (w: World, path: string, text: string): CorpusDocument => {
	const row = w.corpus.put("scratch.md", text);
	w.corpus.drop("scratch.md");
	return { repo: REPO, path, kind: "doc", tier: 1, sha256: row.sha256, bytes: text.length, source: "fs", body: text };
};

/** B is served and A was replaced by it. */
async function moved(w: World): Promise<CorpusDocument> {
	const older = document(w, "docs/a.md", "A");
	const before = w.corpus.put("docs/a.md", "A");
	const newer = document(w, "docs/a.md", "B");
	w.corpus.put("docs/a.md", "B");
	await afterIngest(serverContext(w), [newer], { results: [{ repo: REPO, path: "docs/a.md", status: "ingested" }] }, new Map([[`${REPO}:docs/a.md`, before]]));
	return older;
}

describe("CF-CORPUS-13 version regressions", () => {
	test("Given a path moved from A to B, when a second host offers A, then B stays served and a hold is opened.", async () => {
		const w = world(regressionRootModules);
		const older = await moved(w);
		const gate = await gateIngest(serverContext(w), { documents: [older], tombstones: [] }, "cursor");
		expect(gate.documents).toEqual([]);
		expect(gate.refused).toEqual([{ repo: REPO, path: "docs/a.md", reason: "version-regression" }]);
		expect((await list<RegressionData>(w.h, REGRESSION)).map((entry) => entry.state)).toEqual(["held"]);
	});

	test("Given an accepted revert, when the next sync sends it, then it is written once and not held again.", async () => {
		const w = world(regressionRootModules);
		const older = await moved(w);
		await gateIngest(serverContext(w), { documents: [older], tombstones: [] }, CURSOR.surface);
		const [hold] = await list<RegressionData>(w.h, REGRESSION);
		await w.h.act(OPERATOR, REGRESSION, hold?.key ?? "", "accept");
		expect((await gateIngest(serverContext(w), { documents: [older], tombstones: [] }, "cursor")).documents).toEqual([older]);
		w.corpus.put("docs/a.md", "A");
		expect((await gateIngest(serverContext(w), { documents: [older], tombstones: [] }, "cursor")).documents).toEqual([older]);
		expect(await list(w.h, REGRESSION)).toHaveLength(1);
	});
});

test("an accepted revert is spent once written, and the same replacement is held again", async () => {
	const w = world(regressionRootModules);
	const older = await moved(w);
	await gateIngest(serverContext(w), { documents: [older], tombstones: [] }, "cursor");
	const [hold] = await list<RegressionData>(w.h, REGRESSION);
	await w.h.act(OPERATOR, REGRESSION, hold?.key ?? "", "accept");
	const gate = await gateIngest(serverContext(w), { documents: [older], tombstones: [] }, "cursor");
	const newer = w.corpus.row("docs/a.md");
	w.corpus.put("docs/a.md", "A");
	await afterIngest(serverContext(w), [older], { results: [{ repo: REPO, path: "docs/a.md", status: "ingested" }] }, gate.before);
	expect((await list<RegressionData>(w.h, REGRESSION)).map((entry) => entry.state)).toEqual(["lapsed"]);
	if (newer !== undefined) w.corpus.store.seed(newer);
	expect((await gateIngest(serverContext(w), { documents: [older], tombstones: [] }, "cursor")).documents).toEqual([]);
});

test("a repository keeps one live proof as the manifest moves", async () => {
	const w = world(regressionRootModules);
	w.corpus.put("docs/a.md", "A");
	await w.h.sweep();
	w.corpus.put("docs/a.md", "B");
	await w.h.sweep();
	const proofs = await list<ProofData>(w.h, PROOF);
	expect(proofs.filter((entry) => entry.state !== "superseded").map((entry) => entry.data.manifestVersion)).toEqual([Math.max(...proofs.map((entry) => entry.data.manifestVersion))]);
	expect(proofs).toHaveLength(2);
});

describe("CF-CORPUS-14 root reconciliation", () => {
	test("Given the server stops before the root timer fires, when it restarts and sweeps, then the current root is recorded once.", async () => {
		const w = world(regressionRootModules);
		w.corpus.put("docs/a.md", "A");
		await w.h.sweep();
		await w.h.sweep();
		const roots = await list<RootData>(w.h, ROOT);
		expect(roots.map((entry) => entry.state)).toEqual(["recorded"]);
		expect(w.h.emitted.filter((entry) => entry.payload?.["action"] === "corpus.root.recorded")).toHaveLength(1);
	});

	test("Given an ingest starts during a repair, when the repair reads the manifest, then no root of a half-written state is recorded.", async () => {
		const w = world(regressionRootModules);
		w.corpus.put("docs/a.md", "A");
		const activeLeaves = w.corpus.store.activeLeaves.bind(w.corpus.store);
		w.corpus.store.activeLeaves = async (limit) => {
			w.corpus.writing = true;
			return activeLeaves(limit);
		};
		await w.h.sweep();
		expect(await list(w.h, ROOT)).toEqual([]);
	});
});

describe("CF-CORPUS-15 repository proofs", () => {
	const anchored = { corpusAnchor: async () => ({ ok: true, status: 200, body: { status: "anchored" } }) } as unknown as Partial<Substrate>;

	test("Given a multi-repository manifest, when a proof is verified online after anchoring, then its repository root resolves to an anchored event.", async () => {
		const w = world(regressionRootModules, { substrate: anchored });
		w.corpus.put("docs/a.md", "A");
		w.corpus.put("docs/b.md", "B", { repo: "acme/other" });
		for (let i = 0; i < 3; i++) await w.h.sweep();
		const answer = await w.h.query(CURSOR, PROOF, "proof", { repo: REPO });
		expect(answer).toMatchObject({ ok: true, result: { status: "anchored" } });
		const [proof] = (await list<ProofData>(w.h, PROOF)).filter((entry) => entry.data.repo === REPO);
		const leaves = (await w.corpus.store.activeLeaves(10)).leaves;
		expect(proof?.data.digest).toBe(repositoryRoots(leaves).digest);
		expect(proof?.data.corpusRoot).toBe(corpusRoot(leaves).root);
		expect(proof?.data.eventId).not.toBeNull();
	});

	test("Given a caller without a grant for another repository, when it receives the path, then no other repository name or document hash is disclosed.", async () => {
		const w = world(regressionRootModules, { substrate: anchored });
		w.corpus.put("docs/a.md", "A");
		const other = w.corpus.put("docs/b.md", "B", { repo: "acme/other" });
		for (let i = 0; i < 3; i++) await w.h.sweep();
		const answer = JSON.stringify(await w.h.query(CURSOR, PROOF, "proof", { repo: REPO }));
		expect(answer).not.toContain("acme/other");
		expect(answer).not.toContain(other.sha256);
	});
});
