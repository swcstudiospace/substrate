/** The graph side-channel (ADR 0035): no request may leave LightRAG to call its LLM, and no failure may leave this module. */
import { describe, expect, test } from "bun:test";
import fixture from "./__fixtures__/lightrag-v1.5.7-query-data.json";
import { graphContext, graphFileSource, graphKeywords, parseGraphContext, relatedLines, RELATED_MAX_BYTES, RELATED_MAX_LINES } from "./lightrag-graph.ts";
import type { FetchLike } from "./lightrag.ts";

const config = { url: "http://lightrag.test", apiKey: "k" };

describe("graph keywords", () => {
	test("both lists are non-empty for any non-blank question, since an empty one makes LightRAG ask its LLM", () => {
		for (const question of ["devnet anchor signer budget", "why?", "is it?", "的", "a", "??"]) {
			const { hl, ll } = graphKeywords(question);
			expect({ question, hl: hl.length, ll: ll.length > 0 }).toEqual({ question, hl: 1, ll: true });
		}
		expect(graphKeywords("   ")).toEqual({ hl: [], ll: [] });
	});

	test("identifiers and quoted phrases come before plain words, at most eight, and the question is capped", () => {
		const { hl, ll } = graphKeywords(`how does "lease outbox" reach packages/mcp-server/src/service.ts and SUBSTRATE_PG_URL via searchDocs ${"filler ".repeat(100)}`);
		expect(ll.slice(0, 4)).toEqual(["lease outbox", "packages/mcp-server/src/service.ts", "SUBSTRATE_PG_URL", "searchDocs"]);
		expect(ll.length).toBeLessThanOrEqual(8);
		expect(ll).not.toContain("how");
		expect(hl[0]?.length).toBe(300);
	});
});

describe("graph context", () => {
	test("asks /query/data with both keyword lists and no re-ranking, and reads names and sources from a captured answer", async () => {
		const sent: { url: string; body: Record<string, unknown> }[] = [];
		const fetchImpl: FetchLike = async (input, init) => {
			sent.push({ url: String(input), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
			return Response.json(fixture);
		};
		const context = await graphContext(config, "devnet anchor signer budget", fetchImpl);
		expect(sent).toHaveLength(1);
		expect(sent[0]?.url).toBe("http://lightrag.test/query/data");
		expect(sent[0]?.body).toMatchObject({ mode: "hybrid", enable_rerank: false, only_need_context: true, hl_keywords: ["devnet anchor signer budget"], ll_keywords: ["devnet", "anchor", "signer", "budget"] });
		expect(context.degraded).toBeUndefined();
		expect(context.entities.map((entity) => entity.name)).toContain("Devnet Faucet");
		expect(context.relations[0]).toEqual({ from: "Owner", to: "Signing", keywords: "authorizes,performs", sources: [".planning__fsm-loop-contract__phases__SB-10__FIRST-ANCHOR-GATE.json"] });
		// A multi-document source is split on <SEP>.
		expect(context.entities.at(-1)?.sources).toHaveLength(2);
		// No chunk text and no description travels.
		expect(Object.keys(context.entities[0] ?? {}).sort()).toEqual(["name", "sources", "type"]);
	});

	test("an error answer, a wrong shape and a timeout are degraded, never a throw", async () => {
		const failing: FetchLike = async () => new Response("boom", { status: 500 });
		expect(await graphContext(config, "ledger", failing)).toEqual({ entities: [], relations: [], degraded: "lightrag 500" });
		const odd: FetchLike = async () => Response.json({ status: "success", data: {} });
		expect((await graphContext(config, "ledger", odd)).degraded).toBe("lightrag: unexpected response shape");
		const hung: FetchLike = (_input, init) => {
			const { promise, reject } = Promise.withResolvers<Response>();
			init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
			return promise;
		};
		const late = await graphContext(config, "ledger", hung, { timeoutMs: 20 });
		expect(late.relations).toEqual([]);
		expect(late.degraded).toContain("lightrag unreachable");
	});

	test("named datasets keep only sources that decode to one of them; legacy names are dropped", () => {
		const fed = graphFileSource("agent-substrate", "file:///r/.planning/STATE.md", "0123456789abcdef");
		const body = {
			data: {
				entities: [
					{ entity_name: "Fed", entity_type: "artifact", file_path: `${fed}<SEP>26-SUMMARY.md` },
					{ entity_name: "Legacy", entity_type: "artifact", file_path: "26-SUMMARY.md" },
				],
				relationships: [{ src_id: "A", tgt_id: "B", keywords: "uses", file_path: "corpus:o%2Fr:docs%2Fx.md@abc" }],
			},
		};
		const context = parseGraphContext(body, ["agent-substrate"]);
		expect(context?.entities).toEqual([{ name: "Fed", type: "artifact", sources: [fed] }]);
		expect(context?.relations).toEqual([]);
		expect(parseGraphContext(body, ["corpus"])?.relations).toHaveLength(1);
	});

	test("related lines name the fed page and stay within the line and byte budgets", () => {
		const source = graphFileSource("agent-substrate", "file:///r/docs/a.md", "ab".repeat(8));
		expect(relatedLines({ entities: [], relations: [{ from: "A", to: "B", keywords: "signs", sources: [source] }] })).toEqual(["A —signs→ B (file:///r/docs/a.md)"]);
		const many = Array.from({ length: 12 }, (_, index) => ({ from: `A${index}`, to: "B".repeat(200), keywords: "k", sources: ["x".repeat(100)] }));
		const lines = relatedLines({ entities: [], relations: many });
		expect(lines.length).toBeGreaterThan(0);
		expect(lines.length).toBeLessThanOrEqual(RELATED_MAX_LINES);
		expect(lines.reduce((sum, line) => sum + Buffer.byteLength(line), 0)).toBeLessThanOrEqual(RELATED_MAX_BYTES);
	});
});
