/** `SUBSTRATE_DOCS_GRAPH` on the server (ADR 0035): what `docs_search` and memory search carry, and when no graph call is made. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { ReadThroughCache, type CacheRedis } from "./cache.ts";
import { loadConfig } from "./config.ts";
import { datasetIdentity } from "./dataset-identity.ts";
import { fakeVector } from "./docs-index/fake-embedder.ts";
import { memoryDocIndexStore } from "./docs-index/store.ts";
import { reposSeam } from "./planning/tree.fixtures.ts";
import fixture from "./planes/__fixtures__/lightrag-v1.5.7-query-data.json";
import { graphFileSource } from "./planes/lightrag-graph.ts";
import type { FetchLike } from "./planes/lightrag.ts";
import { Substrate } from "./service.ts";
import { withoutHindsightEnv } from "./test-support.ts";

let restore: () => void = () => {};
beforeEach(() => {
	restore = withoutHindsightEnv();
});
afterEach(() => restore());

class MemoryRedis implements CacheRedis {
	readonly values = new Map<string, string>();
	async get(key: string): Promise<string | null> {
		return this.values.get(key) ?? null;
	}
	async set(key: string, value: string): Promise<void> {
		this.values.set(key, value);
	}
	async incr(key: string): Promise<number> {
		const next = Number(this.values.get(key) ?? "0") + 1;
		this.values.set(key, String(next));
		return next;
	}
}

const teiFetch: FetchLike = async (input, init) => {
	const url = String(input);
	if (url.endsWith("/info")) return Response.json({ model_id: "BAAI/bge-small-en-v1.5", max_input_length: 512, max_client_batch_size: 32 });
	if (!url.endsWith("/embed")) return new Response("ok");
	return Response.json((JSON.parse(String(init?.body)) as { inputs: string[] }).inputs.map((text) => Array.from(fakeVector(text))));
};

/** The production shape: the index serves documents, LightRAG only the graph. */
async function server(env: Record<string, string>, graph: () => Response = () => Response.json(fixture)) {
	const redis = new MemoryRedis();
	const asked: string[] = [];
	const fetchImpl: FetchLike = async (input, init) => {
		if (!String(input).endsWith("/query/data")) throw new Error(`unexpected LightRAG call ${String(input)}`);
		asked.push((JSON.parse(String(init?.body)) as { query: string }).query);
		return graph();
	};
	const docIndex = memoryDocIndexStore();
	await docIndex.put({
		dataset: "agent-substrate",
		sourceUrl: "file:///r/docs/a.md",
		documentId: "idx-a",
		title: "docs/a.md",
		commit: "c1",
		sha256: "s",
		version: 1,
		model: "BAAI/bge-small-en-v1.5",
		chunks: [{ headingPath: "Readers", content: "who reads lightrag", embedding: fakeVector("who reads lightrag") }],
	});
	const seam = reposSeam();
	const substrate = new Substrate(loadConfig({ ...seam.env, SUBSTRATE_DOCS_BACKEND: "index", TEI_URL: "http://tei.invalid", LIGHTRAG_URL: "http://lightrag.test", LIGHTRAG_API_KEY: "k", ...env }), {
		index: null,
		greptime: null,
		docIndex,
		teiFetch,
		lightragFetch: fetchImpl,
		cache: new ReadThroughCache({ redis, enabled: true, log: () => {} }),
		...seam.stores,
	});
	return { substrate, redis, asked };
}

const question = "who reads lightrag?";

describe("docs_search graph", () => {
	test("off, graph: true changes nothing and asks no graph", async () => {
		const { substrate, asked } = await server({});
		const reply = await substrate.searchDocs({ question, graph: true }, "omp");
		expect(reply.chunks.length).toBeGreaterThan(0);
		expect(reply).not.toHaveProperty("graph_context");
		expect(asked).toEqual([]);
	});

	test("a cached answer still carries the graph, which is never stored; without graph: true there is none", async () => {
		const { substrate, redis, asked } = await server({ SUBSTRATE_DOCS_GRAPH: "on" });
		const first = await substrate.searchDocs({ question, graph: true }, "omp");
		expect(first.graph_context?.relations.length).toBeGreaterThan(0);
		expect([...redis.values.values()].some((value) => value.includes("graph_context"))).toBe(false);
		const second = await substrate.searchDocs({ question, graph: true }, "omp");
		expect(second.cached).toBe(true);
		expect(second.graph_context).toEqual(first.graph_context as NonNullable<typeof first.graph_context>);
		expect(await substrate.searchDocs({ question }, "omp")).not.toHaveProperty("graph_context");
		expect(asked).toEqual([question, question]);
	});

	test("a failing graph degrades only itself", async () => {
		const { substrate } = await server({ SUBSTRATE_DOCS_GRAPH: "on" }, () => new Response("boom", { status: 500 }));
		const reply = await substrate.searchDocs({ question, graph: true }, "omp");
		expect(reply.degraded).toBe(false);
		expect(reply.chunks.length).toBeGreaterThan(0);
		expect(reply.graph_context).toEqual({ entities: [], relations: [], degraded: "lightrag 500" });
	});

	test("named datasets keep only the sources of those the search can read", async () => {
		const relation = (src_id: string, dataset: string) => ({ src_id, tgt_id: "Ledger", keywords: "uses", file_path: graphFileSource(dataset, `file:///r/${src_id}.md`, "ab".repeat(8)) });
		const body = { data: { entities: [], relationships: [relation("Ours", "agent-substrate"), relation("Theirs", "programming-desk"), relation("Retired", "retired-repo")] } };
		const { substrate } = await server({ SUBSTRATE_DOCS_GRAPH: "on" }, () => Response.json(body));
		const reply = await substrate.searchDocs({ question, graph: true, datasets: ["agent-substrate", "retired-repo"] }, "omp");
		expect(reply.graph_context?.relations.map((entry) => entry.from)).toEqual(["Ours"]);
	});

	test("under repository scoping there is no graph", async () => {
		const { substrate, asked } = await server({ SUBSTRATE_DOCS_GRAPH: "on", SUBSTRATE_REPO_SCOPES: "{}" });
		expect(await substrate.searchDocs({ question, graph: true }, "omp")).not.toHaveProperty("graph_context");
		expect(await substrate.searchMemory("which services depend on the ledger", undefined, undefined, undefined, "omp")).not.toHaveProperty("related");
		expect(asked).toEqual([]);
	});
});

describe("memory search related lines", () => {
	test("relational and causal queries carry them; other intents make no graph call", async () => {
		const { substrate, asked } = await server({ SUBSTRATE_DOCS_GRAPH: "on" });
		for (const query of ["which services depend on the ledger", "why did the anchor fail"]) {
			const reply = await substrate.searchMemory(query, undefined, undefined, undefined, "omp");
			expect(reply.related?.[0]).toStartWith("Owner —authorizes,performs→ Signing (");
		}
		expect(await substrate.searchMemory("what is the default port", undefined, undefined, undefined, "omp")).not.toHaveProperty("related");
		expect(asked).toEqual(["which services depend on the ledger", "why did the anchor fail"]);
	});

	test("a search naming a repository carries only that repository's relations", async () => {
		const relation = (src_id: string, dataset: string) => ({ src_id, tgt_id: "Ledger", keywords: "uses", file_path: graphFileSource(dataset, `file:///r/${src_id}.md`, "ab".repeat(8)) });
		const body = { data: { entities: [], relationships: [relation("Ours", "agent-substrate"), relation("Theirs", "programming-desk")] } };
		const { substrate, asked } = await server({ SUBSTRATE_DOCS_GRAPH: "on" }, () => Response.json(body));
		const query = "which services depend on the ledger";
		const search = (repo: string) => substrate.searchMemory(query, undefined, undefined, undefined, "omp", undefined, repo);
		expect((await search(datasetIdentity("agent-substrate"))).related).toEqual(["Ours —uses→ Ledger (file:///r/Ours.md)"]);
		expect(await search("someone/unknown")).not.toHaveProperty("related");
		expect(asked).toEqual([query]);
	});

	test("off, no related lines and no graph call", async () => {
		const { substrate, asked } = await server({});
		expect(await substrate.searchMemory("which services depend on the ledger", undefined, undefined, undefined, "omp")).not.toHaveProperty("related");
		expect(asked).toEqual([]);
	});
});
