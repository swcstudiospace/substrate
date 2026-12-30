import { describe, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { composeBrief, dataPlaneLines } from "../../brief.ts";
import { loadConfig } from "../../config.ts";
import type { Substrate } from "../../service.ts";
import type { FeatureSurface } from "../catalogue/spec.ts";
import { FeatureEngine } from "./engine.ts";
import { MemoryFeatureStore } from "./memory-store.ts";
import { createSearchIndex, DEFAULT_SEARCH_LIMIT, MAX_SEARCH_LIMIT, searchTerms, type SearchableFeature } from "./search.ts";
import { FEATURE_MODULES } from "./registry.ts";
import { registerDataplaneTools } from "./tools.ts";

const entry = (id: string, name: string, extra: Partial<SearchableFeature> = {}): SearchableFeature => ({
	id,
	name,
	surface: "core",
	problem: "",
	actions: [],
	queries: [],
	...extra,
});

interface Found {
	readonly matched: number;
	readonly features: readonly SearchableFeature[];
	readonly next: string;
}

/** The real catalogue on a memory store; describing reads nothing else. */
function catalogueEngine(surfaces: ReadonlySet<FeatureSurface> | null = null): FeatureEngine {
	return new FeatureEngine({
		modules: FEATURE_MODULES,
		store: new MemoryFeatureStore(),
		deps: {
			substrate: { scopedRepoRefusal: async () => null } as unknown as Substrate,
			config: { ...loadConfig({}), dataplane: { enabled: true, surfaces, runners: new Set() } },
			sql: null,
			ledger: async () => [],
			now: () => new Date(),
		},
	});
}

function found(outcome: unknown): Found {
	const answer = outcome as { readonly ok: boolean; readonly result: Found };
	expect(answer.ok).toBe(true);
	return answer.result;
}

describe("searching the catalogue", () => {
	test("word forms meet, and camel, snake and kebab names are split", () => {
		expect(searchTerms("leases leasing leased lease")).toEqual(["leas"]);
		expect(searchTerms("running run")).toEqual(["run"]);
		expect(searchTerms("approveSkill approve_skill approve-skill")).toEqual(["approv", "skill"]);
		expect(searchTerms("how do I do the thing about leases?")).toEqual(["leas"]);
	});

	test("a name outranks a problem sentence, and matching more of the question outranks one strong word", () => {
		const index = createSearchIndex([
			entry("CF-CORE-01", "Session records", { problem: "A token budget is not kept." }),
			entry("CF-CORE-02", "Token budget governor"),
			entry("CF-CORE-03", "Token receipts"),
		]);
		expect(index.search("token budget", 3).features.map((feature) => feature.id)).toEqual(["CF-CORE-02", "CF-CORE-01", "CF-CORE-03"]);
	});

	test("a compound written apart finds the single word", () => {
		const index = createSearchIndex([entry("CF-CORE-01", "Session rollback"), entry("CF-CORE-02", "Bad batch rolls")]);
		expect(index.search("roll back a session", 2).features[0]?.id).toBe("CF-CORE-01");
	});

	test("a compound may end in a stopword, and is never started by one", () => {
		const index = createSearchIndex([entry("CF-CORE-01", "Fanout breaker"), entry("CF-CORE-02", "Alease store")]);
		expect(index.search("fan out", 2).features.map((feature) => feature.id)).toEqual(["CF-CORE-01"]);
		expect(index.search("a lease", 2).features).toEqual([]);
	});

	test("a feature named by its id comes first, and the start of a word still finds it", () => {
		const index = createSearchIndex([entry("CF-CORE-01", "Contradiction court"), entry("CF-CORE-02", "Lease fencing")]);
		expect(index.search("what is CF-CORE-02", 2).features[0]?.id).toBe("CF-CORE-02");
		expect(index.search("contradict", 2).features[0]?.id).toBe("CF-CORE-01");
		expect(index.search("zzzz", 2)).toEqual({ matched: 0, features: [] });
	});
});

describe("dataplane_describe with search", () => {
	const engine = catalogueEngine();

	test("every served feature is found by its own name", () => {
		const listed = (engine.describe() as { readonly result: { readonly features: readonly { readonly id: string; readonly name: string }[] } }).result.features;
		expect(engine.enabledCount()).toBe(listed.length);
		const missed = listed.filter((feature) => !found(engine.describe(undefined, undefined, { text: feature.name, limit: 5 })).features.some((match) => match.id === feature.id));
		expect(missed).toEqual([]);
	});

	test("answers a few matches, not the catalogue", () => {
		const answer = found(engine.describe(undefined, undefined, { text: "memory" }));
		expect(answer.features.length).toBe(DEFAULT_SEARCH_LIMIT);
		expect(answer.matched).toBeGreaterThan(DEFAULT_SEARCH_LIMIT);
		expect(answer.next).toContain("feature");
		expect(JSON.stringify(answer).length).toBeLessThan(JSON.stringify(engine.describe()).length / 10);
	});

	test("surface narrows the search", () => {
		const answer = found(engine.describe(undefined, "skills", { text: "approve a skill" }));
		expect(answer.features.length).toBeGreaterThan(0);
		expect(new Set(answer.features.map((feature) => feature.surface))).toEqual(new Set(["skills"]));
	});

	test("a surface that is switched off is never offered", () => {
		const narrow = catalogueEngine(new Set(["memory"]));
		expect(new Set(found(narrow.describe(undefined, undefined, { text: "approve a skill" })).features.map((feature) => feature.surface))).not.toContain("skills");
		expect(narrow.enabledCount()).toBeLessThan(engine.enabledCount());
	});

	test("holds its own bound, whatever a caller passes", () => {
		const sizeOf = (limit: number) => found(engine.describe(undefined, undefined, { text: "memory", limit })).features.length;
		expect([sizeOf(0), sizeOf(-1), sizeOf(2.9), sizeOf(Number.NaN), sizeOf(10_000)]).toEqual([1, 1, 2, DEFAULT_SEARCH_LIMIT, MAX_SEARCH_LIMIT]);
	});

	test("refuses a search beside a feature, and one with nothing to look for", () => {
		expect(engine.describe("CF-CORE-01", undefined, { text: "lease" })).toMatchObject({ ok: false, code: "dataplane.invalid-input" });
		expect(engine.describe(undefined, undefined, { text: "how do I" })).toMatchObject({ ok: false, code: "dataplane.invalid-input" });
	});

	test("the MCP tool takes search and limit", async () => {
		const server = new McpServer({ name: "test", version: "0" });
		registerDataplaneTools(server, engine, { surface: "codex", isOperator: false });
		const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
		const client = new Client({ name: "test", version: "0" });
		await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
		const reply = await client.callTool({ name: "dataplane_describe", arguments: { search: "lease fencing", limit: 2 } });
		const content = reply.content as readonly { readonly text: string }[];
		expect(found(JSON.parse(content[0]?.text ?? "null") as unknown).features.length).toBe(2);
		await client.close();
	});
});

describe("what a coding agent means, on a plain surface", () => {
	const engine = catalogueEngine();
	const top = (text: string) => found(engine.describe(undefined, undefined, { text, limit: 3, actor: { surface: "omp", isOperator: false, isServer: false } })).features;

	test.each([
		["deploy", ["CF-OPERATIONS-05", "CF-OPERATIONS-01", "CF-OPERATIONS-02", "CF-OPERATIONS-03"]],
		["check before deploying", ["CF-OPERATIONS-05"]],
		["file conflict with another agent", ["CF-REALM-07", "CF-SWARM-20", "CF-SESSIONS-05"]],
		["hand off my work", ["CF-CORE-16"]],
		["my PR review failed", ["CF-ULTRATHINK-13"]],
		["verify a test run", ["CF-ULTRATHINK-15", "CF-OPERATIONS-02"]],
		["agent stuck in a loop", ["CF-OBSERVABILITY-09", "CF-THREADS-20", "CF-CORE-09"]],
		["token budget", ["CF-CORE-14", "CF-ULTRATHINK-05"]],
	])("%s", (text, wanted) => {
		expect(top(text).map((feature) => feature.id).filter((id) => wanted.includes(id))).not.toEqual([]);
	});

	test("each match says what this caller may do, without operator-only actions or the intent phrases", () => {
		const stuck = top("CF-OBSERVABILITY-09")[0];
		expect(stuck).toMatchObject({ id: "CF-OBSERVABILITY-09", you_can: { create: true, actions: [], queries: [] } });
		expect(stuck).not.toHaveProperty("when");
		const operator = found(engine.describe(undefined, undefined, { text: "CF-OBSERVABILITY-09", limit: 1, actor: { surface: "claude-code", isOperator: true, isServer: false } })).features[0];
		expect(operator).toMatchObject({ you_can: { create: true, actions: ["suspect", "confirm", "clear"] } });
	});
});

describe("the briefing's pointer", () => {
	const request = { repo: "owner/name", surface: "codex" } as const;
	const sources = { index: null, greptime: null };

	test("names how to search when there are features", async () => {
		const text = await composeBrief(request, sources, undefined, undefined, { dataPlaneFeatures: 386 });
		expect(text).toContain('data-plane: 386 features. Find one: dataplane_describe {"search": "what you want to do"}');
	});

	test("is absent when there are none, leaving the text as it was", async () => {
		expect(dataPlaneLines(0)).toEqual([]);
		expect(await composeBrief(request, sources, undefined, undefined, { dataPlaneFeatures: 0 })).toBe(await composeBrief(request, sources));
	});
});
