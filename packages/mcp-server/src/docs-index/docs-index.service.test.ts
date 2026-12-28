/**
 * The server on `SUBSTRATE_DOCS_BACKEND=index` (ADR 0029), with no LightRAG configured: the planning refresh puts `.planning/`
 * pages into the index, `docs_search` and `docs_lightrag_query`'s door answer from it, and a restart sends nothing unchanged.
 * The embedding service is a fake behind the real TEI client; the index store is the in-memory adapter.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { docIndexEnabled, loadConfig, resolveDocsBackend } from "../config.ts";
import { normalizeEvent } from "../event.ts";
import { applicableMigrationSteps } from "../index-store.ts";
import { planningSessionId } from "../planning/checkout.ts";
import { nodePlanningFs } from "../planning/fs.ts";
import { memoryPlanningHashStore, type PlanningHashStore } from "../planning-hash-store.ts";
import { Substrate } from "../service.ts";
import { withoutHindsightEnv } from "../test-support.ts";
import { datasetsByOrigin } from "./repo-datasets.ts";
import { fakeVector } from "./fake-embedder.ts";
import { memoryDocIndexStore, type DocIndexStore } from "./store.ts";

let dir = "";

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "doc-index-"));
	mkdirSync(join(dir, ".planning", "phases", "12"), { recursive: true });
	writeFileSync(join(dir, ".planning", "STATE.md"), "# State\n\nThe lease outbox is in progress.\n");
	writeFileSync(join(dir, ".planning", "phases", "12", "12-PLAN.md"), "# Phase 12\n\n## Tasks\n\nReplicate the warehouse nightly.\n");
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

const teiFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
	const url = input instanceof Request ? input.url : String(input);
	if (url.endsWith("/info")) return Response.json({ model_id: "BAAI/bge-small-en-v1.5", max_input_length: 512, max_client_batch_size: 32 });
	if (url.endsWith("/embed")) {
		const { inputs } = JSON.parse(String(init?.body)) as { inputs: string[] };
		return Response.json(inputs.map((text) => Array.from(fakeVector(text))));
	}
	return new Response("ok");
};

function server(docIndex: DocIndexStore, planningHashes: PlanningHashStore, embed = teiFetch, env: Record<string, string> = {}) {
	const substrate = new Substrate(loadConfig({ SUBSTRATE_DOCS_BACKEND: "index", TEI_URL: "http://tei.invalid", SUBSTRATE_PLANNING_ROOTS: dir, ...env }), {
		index: null,
		greptime: null,
		docIndex,
		planningHashes,
		teiFetch: embed,
	});
	spyOn(substrate, "emit").mockImplementation(async (event) => ({ event: normalizeEvent(event, null), stored: true }));
	const refresh = async (): Promise<void> => {
		substrate.startPlanningPoll();
		await substrate.planningRefreshIdle();
		substrate.stopPlanningPoll();
	};
	return { substrate, refresh };
}

describe("the index backend", () => {
	test("is selected by name, and its migration runs only then", () => {
		expect(resolveDocsBackend({ SUBSTRATE_DOCS_BACKEND: "INDEX" })).toEqual({ backend: "index", rejected: null });
		expect(resolveDocsBackend({ SUBSTRATE_DOCS_BACKEND: "ragflow" })).toEqual({ backend: "index", rejected: "ragflow" });
		expect(applicableMigrationSteps({}).some((step) => step.name === "doc_index")).toBe(false);
		expect(applicableMigrationSteps({ "doc-index": true }).some((step) => step.name === "doc_index")).toBe(true);
	});

	test("the database is set up for it only when it is named, never by default", () => {
		expect(docIndexEnabled(loadConfig({}))).toBe(false);
		expect(docIndexEnabled(loadConfig({ TEI_URL: "http://tei.invalid" }))).toBe(false);
		expect(docIndexEnabled(loadConfig({ SUBSTRATE_DOCS_BACKEND: "lightragg", TEI_URL: "http://tei.invalid" }))).toBe(false);
		expect(docIndexEnabled(loadConfig({ SUBSTRATE_DOCS_BACKEND: "index" }))).toBe(true);
	});

	test("the planning refresh fills the index and search answers from it, with no LightRAG", async () => {
		const store = memoryDocIndexStore();
		const hashes = memoryPlanningHashStore();
		const { substrate, refresh } = server(store, hashes);
		await refresh();
		expect((await store.stats()).documents).toBe(2);

		const reply = await substrate.searchDocs({ question: "replicate the warehouse" }, "claude-code");
		expect(reply.backend).toBe("index");
		expect(reply.degraded).toBe(false);
		expect(reply.chunks[0]?.source_url.endsWith("12-PLAN.md")).toBe(true);

		const tool = await substrate.lightragQuery(null, { question: "lease outbox" });
		expect(tool.ok && tool.chunks[0]?.sourceUrl.endsWith("STATE.md")).toBe(true);
	});

	test("healthz.docs follows the last search: unknown, ok, lexical-only, then past the budget", async () => {
		const store = memoryDocIndexStore();
		let embedding = true;
		let stalled = false;
		const flaky: DocIndexStore = { ...store, search: (input) => (stalled ? Promise.withResolvers<never>().promise : store.search(input)) };
		const { substrate } = server(flaky, memoryPlanningHashStore(), async (input, init) => (embedding ? teiFetch(input, init) : new Response("busy", { status: 503 })), { SUBSTRATE_DOCS_SEARCH_BUDGET_MS: "2500" });
		const restore = withoutHindsightEnv();
		try {
			expect((await substrate.health()).docs).toEqual({ backend: "index", state: "unknown", degraded: false });

			await substrate.searchDocs({ question: "first" }, "omp");
			expect((await substrate.health()).docs).toEqual({ backend: "index", state: "ok", degraded: false, served_by: "index", at: expect.any(String) });

			// A search that throws does not leave the previous success standing.
			spyOn(substrate as unknown as { searchDocsUnmeasured(): Promise<never> }, "searchDocsUnmeasured").mockRejectedValueOnce(new Error("boom"));
			await expect(substrate.searchDocs({ question: "thrown" }, "omp")).rejects.toThrow("boom");
			expect((await substrate.health()).docs).toMatchObject({ state: "degraded", degraded: true, served_by: "none", reason: "backend-error" });

			embedding = false;
			const lexical = await substrate.searchDocs({ question: "second" }, "omp");
			expect(lexical).toMatchObject({ backend: "index", degraded: true, reason: expect.stringMatching(/^lexical only: /) });
			expect((await substrate.health()).docs).toMatchObject({ state: "degraded", degraded: true, served_by: "index", reason: "lexical-only" });

			stalled = true;
			const missed = await substrate.searchDocs({ question: "third" }, "omp");
			expect(missed).toMatchObject({ backend: "none", degraded: true, reason: "deadline (2500 ms docs budget)" });
			expect((await substrate.health()).docs).toMatchObject({ state: "degraded", degraded: true, served_by: "none", reason: "timeout" });

			// `off` after a search still carries who last served and why (F-45), and keeps
			// that search's flag (145-01-PLAN §3, F-137): a boolean-only consumer must not
			// read the known-failed timeout above as healthy just because the backend went off.
			spyOn(substrate, "docsBackendReady").mockReturnValue(false);
			expect((await substrate.health()).docs).toMatchObject({ backend: "index", state: "off", degraded: true, served_by: "none", reason: "timeout", at: expect.any(String) });
		} finally {
			restore();
		}
	});

	test("a page the index could not store is sent again at the next refresh", async () => {
		const store = memoryDocIndexStore();
		let down = true;
		const flaky: DocIndexStore = {
			...store,
			put: async (document) => {
				if (down) throw new Error("connection refused");
				return store.put(document);
			},
		};
		const { refresh } = server(flaky, memoryPlanningHashStore());
		await refresh();
		expect((await store.stats()).documents).toBe(0);
		down = false;
		await refresh();
		expect((await store.stats()).documents).toBe(2);
	});

	test("a restart sends no unchanged page again", async () => {
		const store = memoryDocIndexStore();
		const hashes = memoryPlanningHashStore();
		await server(store, hashes).refresh();
		const second = server(store, hashes);
		const ingest = spyOn(second.substrate, "ingestDocs");
		await second.refresh();
		expect(ingest).not.toHaveBeenCalled();
	});

	const mergeTrigger = {
		dataset: "agent-skills",
		commit: "c-merge",
		content_sha256: "sha-merge",
		pages: async () => [{ path: "docs/data-planes.md", source_url: "https://example.com/data-planes", body: "The substrate is the only door to the data planes." }],
	};

	test("a merge-trigger with no LightRAG stores its pages in the index and records the version", async () => {
		const store = memoryDocIndexStore();
		const substrate = new Substrate(loadConfig({ SUBSTRATE_DOCS_BACKEND: "index", TEI_URL: "http://tei.invalid", SUBSTRATE_DOCS_STATE_FILE: join(dir, "docs-state.json") }), {
			index: null,
			greptime: null,
			docIndex: store,
			teiFetch,
		});
		spyOn(substrate, "emit").mockImplementation(async (event) => ({ event: normalizeEvent(event, null), stored: true }));

		const accepted = await substrate.startDocsRefresh(mergeTrigger, "omp", { wait: true });

		expect(accepted).toMatchObject({ status: 200, body: { ok: true } });
		expect((await store.stats()).documents).toBe(1);
		expect(await substrate.latestDocsVersion("agent-skills")).toMatchObject({ commit: "c-merge", content_sha256: "sha-merge", backend: "index" });
	});

	test("a merge-trigger with no database reports the index as not configured", async () => {
		const substrate = new Substrate(loadConfig({ SUBSTRATE_DOCS_BACKEND: "index", SUBSTRATE_DOCS_STATE_FILE: join(dir, "docs-state.json") }), { index: null, greptime: null });
		spyOn(substrate, "emit").mockImplementation(async (event) => ({ event: normalizeEvent(event, null), stored: true }));

		const accepted = await substrate.startDocsRefresh(mergeTrigger, "omp", { wait: true });

		expect(accepted).toMatchObject({ status: 503, body: { ok: false, reason: "doc-index-not-configured" } });
		expect(await substrate.latestDocsVersion("agent-skills")).toBeUndefined();
	});

	test("maps each checkout's origin to its dataset, so recall finds a repository named unlike its directory", async () => {
		for (const args of [["init", "-q"], ["remote", "add", "origin", "https://github.com/Owner/Renamed.git"]]) {
			expect(Bun.spawnSync(["git", "-C", dir, ...args]).exitCode).toBe(0);
		}
		const fs = nodePlanningFs();
		const key = planningSessionId(fs, dir);
		const origins = await datasetsByOrigin([{ root: dir, key }], Promise.resolve({ datasetOf: new Map([[key, "the-directory"]]), datasets: ["the-directory"] }), fs);
		expect(origins.get("owner/renamed")).toEqual(["the-directory"]);
	});
});
