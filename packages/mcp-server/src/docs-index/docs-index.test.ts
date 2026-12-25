/**
 * The document index (ADR 0029), offline: chunking, rank fusion, the write and read paths, and `docs_ingest` followed by
 * `docs_search` over the in-memory store. The embedder is a fake: a deterministic bag-of-words vector.
 */
import { describe, expect, test } from "bun:test";
import { CORPUS_DATASET, CORPUS_NAME_PREFIX } from "@substrate/corpus";
import { ingestDocs, type IngestDeps, type IngestRecord } from "../docs-ingest.ts";
import { searchDocs, searchReplyStorable, type SearchDeps } from "../docs-search.ts";
import type { EventInput } from "../types.ts";
import { CHUNK_MAX_CHARS, chunkMarkdown } from "./chunk.ts";
import { fakeEmbedder, fakeVector } from "./fake-embedder.ts";
import { createDocsIndex, docIndexDocumentId, MAX_QUESTION_CHARS, PAGE_WRITE_BUDGET_MS, QUERY_INSTRUCTION, type DocEmbedder, type DocsIndex } from "./index.ts";
import { namedDataset, pageTitle } from "./ingest.ts";
import { recallDatasets } from "./repo-datasets.ts";
import { fuseRanks, hasIterativeScan, memoryDocIndexStore } from "./store.ts";

const URL_A = "file:///repos/agent-substrate/.planning/phases/12/12-PLAN.md";
const URL_B = "file:///repos/agent-substrate/docs/leases.md";

function index(embedder: DocEmbedder = fakeEmbedder()): DocsIndex {
	return createDocsIndex({ store: memoryDocIndexStore(), passages: embedder, queries: embedder });
}

describe("chunkMarkdown", () => {
	test("files each block under its heading trail and keeps a heading with its first block", () => {
		const chunks = chunkMarkdown("# Phase 12\n\nIntro.\n\n## Tasks\n\nWrite the adapter.\n\n## Risks\n\nNone.\n");
		expect(chunks.map((chunk) => chunk.headingPath)).toEqual(["Phase 12", "Phase 12 > Tasks", "Phase 12 > Risks"]);
		expect(chunks[1]?.content).toBe("## Tasks\n\nWrite the adapter.");
	});

	test("reads no heading inside front matter or a code fence", () => {
		const chunks = chunkMarkdown("---\n# a yaml comment\nphase: 12\n---\n\n```sh\n# a shell comment\necho hi\n```\n");
		expect(chunks.every((chunk) => chunk.headingPath === "")).toBe(true);
		expect(chunks.map((chunk) => chunk.content).join("\n")).toContain("# a shell comment");
	});

	test("takes a line of inline code for text, so the headings after it still count", () => {
		const chunks = chunkMarkdown("# One\n\n```code``` is inline.\n\n## Two\n\ntext");
		expect(chunks.map((chunk) => chunk.headingPath)).toEqual(["One", "One > Two"]);
	});

	test("never emits a chunk over the limit, and loses no line", () => {
		const lines = Array.from({ length: 400 }, (_, i) => `- item ${i} about the planning refresh`);
		const chunks = chunkMarkdown(`# Long\n\n${lines.join("\n")}\n\n${"x".repeat(5000)}\n`);
		expect(Math.max(...chunks.map((chunk) => chunk.content.length))).toBeLessThanOrEqual(CHUNK_MAX_CHARS);
		const joined = chunks.map((chunk) => chunk.content).join("\n");
		for (const line of lines) expect(joined).toContain(line);
		expect(joined.replace(/[^x]/g, "").length).toBeGreaterThanOrEqual(5000);
	});

	test("keeps a heading with the sub-section under it rather than making a chunk of headings", () => {
		expect(chunkMarkdown("## Phase\n\n### Tasks\n\nShip it.\n")).toEqual([{ headingPath: "Phase > Tasks", content: "## Phase\n\n### Tasks\n\nShip it." }]);
	});

	test("an empty page has no chunk", () => {
		expect(chunkMarkdown("\n  \n")).toEqual([]);
	});
});

describe("fuseRanks", () => {
	const hit = (documentId: string, content: string) => ({ dataset: "d", documentId, ordinal: 0, title: documentId, sourceUrl: documentId, headingPath: "", commit: null, content });

	test("puts a chunk both rankings hold above one only the first holds, scored 0..1", () => {
		const fused = fuseRanks([[hit("a", "a"), hit("b", "b")], [hit("b", "b")]], 10);
		expect(fused.map((entry) => entry.documentId)).toEqual(["b", "a"]);
		expect(fused.every((entry) => entry.score > 0 && entry.score <= 1)).toBe(true);
	});

	test("asks for an iterative scan only where pgvector has one", () => {
		expect([hasIterativeScan("0.6.0"), hasIterativeScan("0.8.7"), hasIterativeScan("1.0")]).toEqual([false, true, true]);
	});

	test("serves a moved copy of a file once, and shared text of two different files twice", () => {
		const at = (documentId: string, sourceUrl: string) => ({ ...hit(documentId, "same"), sourceUrl });
		expect(fuseRanks([[at("a", "file:///x/one.md"), at("b", "file:///x/two.md")]], 10)).toHaveLength(2);
		expect(fuseRanks([[at("a", "file:///x/one/README.md"), at("b", "file:///x/two/README.md")]], 10)).toHaveLength(2);
		expect(fuseRanks([[at("a", "file:///x/phases/12/12-PLAN.md"), at("b", "file:///x/milestones/v1/12/12-PLAN.md")]], 10)).toHaveLength(1);
	});
});

describe("recallDatasets", () => {
	test("narrows recall to the caller's repository, and gives a repository with no pages nothing", () => {
		expect(recallDatasets(["kanbanos", "b"], "swcstudiospace/kanbanos")).toEqual(["kanbanos"]);
		expect(recallDatasets(["kanbanos", "b"], "someone/kanbanos")).toEqual([]);
		expect(recallDatasets(["a", "b"], "Owner/Renamed", new Map([["owner/renamed", ["a"]]]))).toEqual(["a"]);
		expect(recallDatasets(["a", "b"], "owner/b")).toEqual([]);
		expect(recallDatasets(["a", "b"], undefined)).toEqual(["a", "b"]);
	});
});

describe("page names", () => {
	test("titles a page by its first real heading, not a comment", () => {
		expect(pageTitle("---\n# yaml comment\n---\n\n```sh\n# shell\n```\n\n# Real\n\ntext", "a.md")).toBe("a.md: Real");
		expect(pageTitle("no heading", "a.md")).toBe("a.md");
	});

	test("takes a dataset by name or by its own identity only", () => {
		expect(namedDataset("agent-substrate")).toBe("agent-substrate");
		expect(namedDataset("swcstudiospace/agent-substrate")).toBe("agent-substrate");
		expect(namedDataset("someone/agent-substrate")).toBeNull();
	});
});

describe("createDocsIndex", () => {
	const page = { dataset: "agent-substrate", sourceUrl: URL_A, title: "12-PLAN.md", body: "# Plan\n\nThe lease outbox announces each change.", commit: "abc123", sha256: "s1", version: 1 };

	test("writes a page and finds it by meaning or words, with its own commit and dataset", async () => {
		const docs = index();
		expect(await docs.write(page)).toEqual({ ok: true, documentId: docIndexDocumentId("agent-substrate", URL_A), chunks: 1 });
		const found = await docs.retrieve("lease outbox announcement", ["agent-substrate"]);
		expect(found.ok && found.chunks[0]).toMatchObject({ source_url: URL_A, commit: "abc123", dataset: "agent-substrate", heading_path: "Plan" });
		const other = await docs.retrieve("lease outbox", ["another-repo"]);
		expect(other.ok && other.chunks).toEqual([]);
	});

	test("asks the model with the query instruction, and a passage without it", async () => {
		const embedder = fakeEmbedder();
		const docs = index(embedder);
		await docs.write(page);
		await docs.retrieve("outbox", ["agent-substrate"]);
		expect(embedder.texts[0]?.startsWith(QUERY_INSTRUCTION)).toBe(false);
		expect(embedder.texts.at(-1)).toBe(`${QUERY_INSTRUCTION}outbox`);
	});

	test("serves the lexical ranking when the query cannot be embedded, and says so", async () => {
		const store = memoryDocIndexStore();
		await createDocsIndex({ store, passages: fakeEmbedder(), queries: fakeEmbedder() }).write(page);
		const down: DocEmbedder = { embed: async () => ({ ok: false, reason: "timeout" }) };
		const found = await createDocsIndex({ store, passages: down, queries: down }).retrieve("outbox", ["agent-substrate"]);
		expect(found).toMatchObject({ ok: true, lexicalOnly: "embedding timeout" });
		expect(found.ok && found.chunks.length).toBe(1);
	});

	test("ranks chunks holding every term first, and adds chunks holding any only while the limit is not filled", async () => {
		const docs = index();
		await docs.write({ ...page, sourceUrl: URL_B, title: "leases.md", body: "# Leases\n\nA lease expires." });
		await docs.write(page);
		const down: DocEmbedder = { embed: async () => ({ ok: false, reason: "timeout" }) };
		const lexical = createDocsIndex({ store: docs.store, passages: down, queries: down });
		const ranked = async (limit: number) => {
			const found = await lexical.retrieve("lease outbox", ["agent-substrate"], limit);
			return found.ok ? found.chunks.map((chunk) => chunk.source_url) : found.reason;
		};
		expect(await ranked(5)).toEqual([URL_A, URL_B]);
		expect(await ranked(1)).toEqual([URL_A]);
	});

	test("serves the lexical ranking alone when the vector's promise rejects", async () => {
		const store = memoryDocIndexStore();
		await createDocsIndex({ store, passages: fakeEmbedder(), queries: fakeEmbedder() }).write(page);
		const hits = await store.search({ question: "outbox", embedding: Promise.reject(new Error("down")), datasets: ["agent-substrate"], limit: 5 });
		expect(hits.map((hit) => hit.sourceUrl)).toEqual([URL_A]);
	});

	test("queries the store while the question is still being embedded", async () => {
		const stalled = Promise.withResolvers<{ ok: false; reason: string }>();
		const queried = Promise.withResolvers<void>();
		const store = memoryDocIndexStore();
		const docs = createDocsIndex({
			store: {
				...store,
				search: (query) => {
					queried.resolve();
					return store.search(query);
				},
			},
			passages: fakeEmbedder(),
			queries: { embed: () => stalled.promise },
		});
		await docs.write(page);
		const answer = docs.retrieve("outbox", ["agent-substrate"]);
		// Times the test out if the search waits for the embedder first.
		await queried.promise;
		stalled.resolve({ ok: false, reason: "timeout" });
		expect(await answer).toMatchObject({ ok: true, lexicalOnly: "embedding timeout", chunks: [{ source_url: URL_A }] });
	});

	test("serves the lexical ranking when the query vector is not finite", async () => {
		const store = memoryDocIndexStore();
		await createDocsIndex({ store, passages: fakeEmbedder(), queries: fakeEmbedder() }).write(page);
		const nan: DocEmbedder = { embed: async () => ({ ok: true, model: "fake-bow", vectors: [new Float32Array(384).fill(Number.NaN)] }) };
		const found = await createDocsIndex({ store, passages: nan, queries: nan }).retrieve("outbox", ["agent-substrate"]);
		expect(found).toMatchObject({ ok: true, lexicalOnly: "embedding answer unusable" });
		expect(found.ok && found.chunks.length).toBe(1);
	});

	test("writes nothing when a page cannot be embedded or the model has another width", async () => {
		const store = memoryDocIndexStore();
		const down: DocEmbedder = { embed: async () => ({ ok: false, reason: "not-configured" }) };
		expect(await createDocsIndex({ store, passages: down, queries: down }).write(page)).toEqual({ ok: false, reason: "doc index: embedding not-configured" });
		const narrow: DocEmbedder = { embed: async (texts) => ({ ok: true, model: "m", vectors: texts.map(() => new Float32Array(8)) }) };
		expect(await createDocsIndex({ store, passages: narrow, queries: narrow }).write(page)).toMatchObject({ ok: false });
		expect(await store.stats()).toEqual({ documents: 0, chunks: 0 });
	});

	test("replaces a page that lost all its text, and cuts an oversized question", async () => {
		const embedder = fakeEmbedder();
		const docs = index(embedder);
		await docs.write(page);
		expect(await docs.write({ ...page, body: "\n", sha256: "s2", version: 2 })).toMatchObject({ ok: true, chunks: 1 });
		expect((await docs.header("agent-substrate", URL_A))?.model).toBe("fake-bow");
		await docs.retrieve("x".repeat(MAX_QUESTION_CHARS + 50), ["agent-substrate"]);
		expect(embedder.texts.at(-1)?.length).toBe(QUERY_INSTRUCTION.length + MAX_QUESTION_CHARS);
	});

	test("answers an embedder that throws as a reason, and gives up on a page that takes too long", async () => {
		const store = memoryDocIndexStore();
		const broken: DocEmbedder = { embed: () => Promise.reject(new Error("socket closed")) };
		expect(await createDocsIndex({ store, passages: broken, queries: broken }).write(page)).toEqual({ ok: false, reason: "doc index: embedding socket closed" });
		let clock = 0;
		const slow = createDocsIndex({ store, passages: fakeEmbedder(), queries: fakeEmbedder(), now: () => (clock += PAGE_WRITE_BUDGET_MS) });
		const long = Array.from({ length: 40 }, (_, i) => `## Part ${i}\n\nText ${i}.`).join("\n\n");
		expect(await slow.write({ ...page, body: long })).toEqual({ ok: false, reason: "doc index: the page took too long to embed" });
		expect(await store.stats()).toEqual({ documents: 0, chunks: 0 });
	});

	test("refuses a short or non-finite embedding answer", async () => {
		const store = memoryDocIndexStore();
		const short: DocEmbedder = { embed: async () => ({ ok: true, model: "m", vectors: [] }) };
		expect(await createDocsIndex({ store, passages: short, queries: short }).write(page)).toMatchObject({ ok: false });
		const nan: DocEmbedder = { embed: async (texts) => ({ ok: true, model: "m", vectors: texts.map(() => new Float32Array(384).fill(Number.NaN)) }) };
		expect(await createDocsIndex({ store, passages: nan, queries: nan }).write(page)).toMatchObject({ ok: false });
		expect(await store.stats()).toEqual({ documents: 0, chunks: 0 });
	});

	test("answers a store failure as a reason, never a throw", async () => {
		const broken = { ...memoryDocIndexStore(), search: async () => Promise.reject(new Error("connection refused")) };
		const docs = createDocsIndex({ store: broken, passages: fakeEmbedder(), queries: fakeEmbedder() });
		expect(await docs.retrieve("outbox", ["agent-substrate"])).toEqual({ ok: false, reason: "doc index: connection refused" });
	});
});

describe("docs_ingest then docs_search on the index", () => {
	function harness() {
		const docs = index();
		const events: EventInput[] = [];
		const seen = new Map<string, IngestRecord>();
		const deps: IngestDeps = {
			config: null,
			backend: "index",
			documentIndex: docs,
			knownDatasets: ["agent-substrate"],
			seen,
			surface: "claude-code",
			emit: async (event) => {
				events.push(event);
			},
		};
		const search = (question: string) => {
			const searchDeps: SearchDeps = {
				config: null,
				backend: "index",
				datasetNames: ["agent-substrate"],
				indexRetrieve: (asked, datasets) => docs.retrieve(asked, datasets),
				emit: async (event) => {
					events.push(event);
				},
			};
			return searchDocs(searchDeps, question);
		};
		const ingest = (body: string, extra: { commit?: string; expected_version?: number; url?: string } = {}) =>
			ingestDocs(deps, {
				dataset: "agent-substrate",
				...(extra.commit !== undefined ? { commit: extra.commit } : {}),
				pages: [{ path: "docs/leases.md", source_url: extra.url ?? URL_B, body, ...(extra.expected_version !== undefined ? { expected_version: extra.expected_version } : {}) }],
			});
		return { docs, events, seen, search, ingest };
	}

	test("ingests, reports unchanged, replaces, and cites the newest text only", async () => {
		const { ingest, search, seen, events } = harness();
		const first = await ingest("# Leases\n\nA lease expires after thirty seconds.", { commit: "c1" });
		expect(first.ok && first.results[0]?.status).toBe("ingested");
		const again = await ingest("# Leases\n\nA lease expires after thirty seconds.", { commit: "c1" });
		expect(again.ok && again.results[0]?.status).toBe("unchanged");
		expect(again.ok && again.changed).toBe(false);
		const next = await ingest("# Leases\n\nA lease expires after ninety seconds.", { commit: "c2" });
		expect(next.ok && next.results[0]?.status).toBe("replaced");
		expect([...seen.values()]).toMatchObject([{ version: 2, commit: "c2" }]);
		expect([...seen.keys()][0]?.startsWith("index::")).toBe(true);

		const reply = await search("when does a lease expire");
		expect(reply.backend).toBe("index");
		expect(reply.chunks).toHaveLength(1);
		expect(reply.chunks[0]).toMatchObject({ source_url: URL_B, commit: "c2", heading_path: "Leases" });
		expect(reply.chunks[0]?.snippet).toContain("ninety seconds");
		expect(events.at(-1)?.payload).toMatchObject({ action: "docs.search", backend: "index" });
	});

	test("embeds an unchanged page again when another model is serving", async () => {
		const store = memoryDocIndexStore();
		const serving = (model: string): DocEmbedder => ({ embed: async (texts) => ({ ok: true, model, vectors: texts.map(fakeVector) }) });
		const ingestWith = (model: string) =>
			ingestDocs(
				{ config: null, backend: "index", documentIndex: createDocsIndex({ store, passages: serving(model), queries: serving(model) }), knownDatasets: ["agent-substrate"], surface: "claude-code", emit: async () => undefined },
				{ dataset: "agent-substrate", pages: [{ path: "docs/leases.md", source_url: URL_B, body: "# Leases\n\nThirty seconds." }] },
			);
		await ingestWith("old-model");
		const swapped = await ingestWith("new-model");
		expect(swapped.ok && swapped.results[0]?.status).toBe("replaced");
		expect((await store.header("agent-substrate", URL_B))?.model).toBe("new-model");
		const again = await ingestWith("new-model");
		expect(again.ok && again.results[0]?.status).toBe("unchanged");
	});

	test("refuses a stale expected_version with nothing written", async () => {
		const { ingest, search } = harness();
		await ingest("# Leases\n\nOld.");
		const stale = await ingest("# Leases\n\nNew words.", { expected_version: 7 });
		expect(stale).toMatchObject({ ok: false, reason: "version.stale", current_version: 1 });
		expect((await search("new words")).chunks[0]?.snippet).toContain("Old.");
	});

	test("keeps the secret gate: a page holding a credential is refused and never embedded", async () => {
		const { ingest, docs } = harness();
		const outcome = await ingest(`# Keys\n\n${["ghp", "a".repeat(36)].join("_")}`);
		expect(outcome).toMatchObject({ ok: false, reason: "secret-findings" });
		expect(await docs.stats()).toEqual({ documents: 0, chunks: 0 });
	});

	test("refuses when the backend is the index and there is none", async () => {
		const outcome = await ingestDocs(
			{ config: null, backend: "index", knownDatasets: ["agent-substrate"], surface: "claude-code", emit: async () => undefined },
			{ dataset: "agent-substrate", pages: [{ path: "docs/a.md", source_url: URL_B, body: "a" }] },
		);
		expect(outcome).toMatchObject({ ok: false, reason: "doc-index-not-configured" });
	});

	test("a search without the semantic ranking names every dataset as partial, and is not stored", async () => {
		const reply = await searchDocs(
			{
				config: null,
				backend: "index",
				datasetNames: ["agent-substrate"],
				indexRetrieve: async () => ({ ok: true, chunks: [], lexicalOnly: "embedding timeout" }),
				emit: async () => undefined,
			},
			"anything",
		);
		expect(reply.degraded_datasets).toEqual([{ dataset: "agent-substrate", reason: "lexical only: embedding timeout" }]);
		expect(searchReplyStorable(reply)).toBe(false);
	});

	test("an unconfigured index search is degraded with its reason", async () => {
		const reply = await searchDocs({ config: null, backend: "index", datasetNames: ["agent-substrate"], emit: async () => undefined }, "anything");
		expect(reply).toMatchObject({ degraded: true, reason: "doc-index-not-configured", chunks: [] });
	});
});

describe("caller-chosen document ids", () => {
	const page = { sourceUrl: URL_B, title: "leases.md", body: "# Leases\n\nA lease expires.", commit: null, sha256: "s1", version: 1 };

	test("accepts a corpus name in the corpus dataset", async () => {
		const docs = index();
		const documentId = `${CORPUS_NAME_PREFIX}acme:leases`;
		expect(await docs.write({ ...page, dataset: CORPUS_DATASET, documentId })).toMatchObject({ ok: true, documentId });
		expect(await docs.store.has(documentId)).toBe(true);
	});

	test.each([
		["another dataset", "agent-substrate", `${CORPUS_NAME_PREFIX}acme:leases`],
		["an id outside the corpus namespace", CORPUS_DATASET, "idx-0123"],
	])("refuses %s and writes nothing", async (_case, dataset, documentId) => {
		const docs = index();
		expect(await docs.write({ ...page, dataset, documentId })).toMatchObject({ ok: false });
		expect((await docs.stats()).documents).toBe(0);
	});
});
