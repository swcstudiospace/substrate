import { describe, expect, test } from "bun:test";
import type { EventFacts, EventWindow, MemoryFacts } from "./sources.ts";
import { gone, ok, run } from "./testkit.ts";

async function answer(...args: Parameters<typeof run>) {
	const result = await run(...args);
	if (!result.ok) throw new Error(result.problem);
	return result;
}

const entry = (over: Partial<MemoryFacts>): MemoryFacts => ({
	id: "m1", scope: "global", repo: "o/r", kind: "fact", subject: null, writer: "omp", created: "2026-03-01T11:00:00.000Z", needs_reverification: false, ...over,
});

const commit = (ts: string): EventFacts => ({
	ts, surface: "omp", kind: "commit", session_id: null, graph_id: null, node_id: null, repo: "swcstudiospace/substrate", summary: "commit", action: null, outcome: null, tool: null, duration_ms: null, recall5: null,
});

describe("batch 3 insights", () => {
	test("memory freshness folds entries per repository, stalest first", async () => {
		const result = await answer("memory-freshness-by-repo", {
			recentMemory: () => ok([
				entry({ created: "2026-03-01T11:00:00.000Z" }),
				entry({ id: "m2", created: "2026-03-01T10:00:00.000Z", writer: "codex", needs_reverification: true }),
				entry({ id: "m3", repo: "o/old", created: "2026-03-01T00:00:00.000Z" }),
			]),
		});
		expect(result.rows).toEqual([
			{ repo: "o/old", entries: 1, needs_reverification: 0, reverify_share: 0, writers: 1, newest_at: "2026-03-01T00:00:00.000Z", newest_age_s: 43200, oldest_at: "2026-03-01T00:00:00.000Z" },
			{ repo: "o/r", entries: 2, needs_reverification: 1, reverify_share: 0.5, writers: 2, newest_at: "2026-03-01T11:00:00.000Z", newest_age_s: 3600, oldest_at: "2026-03-01T10:00:00.000Z" },
		]);
		const missing = await answer("memory-freshness-by-repo", { recentMemory: () => gone("index-not-configured") });
		expect(missing.state).toBe("unavailable");
		expect(missing.reason).toContain("index-not-configured");
	});

	test("a recall miss naming a stale dataset is diagnosed as stale docs", async () => {
		const gaps = () => ok([{ text: "how do I deploy on agent skills", searches: 3, last_seen: "2026-03-01T00:00:00.000Z", best: 0.1 }]);
		const result = await answer("recall-miss-docs-gap", {
			corpusGaps: gaps,
			docsFreshness: () => ok([{ dataset: "agent-skills", newest_ingested_at: "2026-01-01T00:00:00.000Z", age_s: 100, stale: true }]),
		});
		expect(result.rows).toEqual([{ question: "how do I deploy on agent skills", searches: 3, best_score: 0.1, last_seen: "2026-03-01T00:00:00.000Z", dataset: "agent-skills", dataset_stale: true, dataset_age_s: 100, diagnosis: "stale-docs" }]);
		const partial = await answer("recall-miss-docs-gap", { corpusGaps: gaps, docsFreshness: () => gone("repo-not-granted") });
		expect(partial.state).toBe("partial");
		expect(partial.rows[0]?.["diagnosis"]).toBeNull();
	});

	test("churn counts the commits of a dataset's repository since its last ingest", async () => {
		const windows: EventWindow[] = [];
		const docsFreshness = () => ok([{ dataset: "substrate", newest_ingested_at: "2026-02-01T00:00:00.000Z", age_s: 500, stale: true }]);
		const result = await answer("doc-staleness-vs-churn", {
			docsFreshness,
			events: (window) => {
				windows.push(window);
				return ok([commit("2026-02-03T00:00:00.000Z"), commit("2026-02-02T00:00:00.000Z")]);
			},
		});
		expect(windows).toEqual([{ repo: "swcstudiospace/substrate", kind: "commit", sinceMs: Date.parse("2026-02-01T00:00:00.000Z") }]);
		expect(result.rows).toEqual([{ dataset: "substrate", repo: "swcstudiospace/substrate", ingested_at: "2026-02-01T00:00:00.000Z", age_s: 500, stale: true, commits_since: 2, latest_commit_at: "2026-02-03T00:00:00.000Z" }]);
		const partial = await answer("doc-staleness-vs-churn", { docsFreshness, events: () => gone("all-repos-not-granted") });
		expect(partial.state).toBe("partial");
		expect(partial.rows[0]?.["commits_since"]).toBeNull();
	});

	test("phase retrieval joins each node with the history found for it", async () => {
		const graphs = () => ok([{ graph_id: "g1", repo: "o/r" }]);
		const bare = (node_id: string) => ({ node_id, state: "done", claimed_by: null, claim_session: null, claimed_at: null, lease_expires_at: null, lease_heartbeat_at: null });
		const graphNodes = () => ok({ nodes: [bare("a"), bare("b")], edges: [] });
		const result = await answer("phase-retrieval-hit-rate", {
			graphs,
			graphNodes,
			phaseHistory: (_graph, nodeId) => ok(nodeId === "a" ? { similar: 4, worked: 3, failed: 1, scanned: 9, median_usd: 2 } : { similar: 0, worked: 0, failed: 0, scanned: 9, median_usd: null }),
		});
		expect(result.rows).toEqual([
			{ graph_id: "g1", node_id: "b", state: "done", hit: false, similar: 0, worked: 0, failed: 0, worked_rate: null, median_usd: null, scanned: 9 },
			{ graph_id: "g1", node_id: "a", state: "done", hit: true, similar: 4, worked: 3, failed: 1, worked_rate: 0.75, median_usd: 2, scanned: 9 },
		]);
		expect(result.summary).toBe("1 of 2 phases found similar history.");
		const off = await answer("phase-retrieval-hit-rate", { graphs, graphNodes });
		expect(off.state).toBe("unavailable");
		expect(off.reason).toContain("phase-entry.disabled");
	});

	test("planning divergence keeps work, lease and edge findings and joins surface activity", async () => {
		const found = (kind: string) => ({ kind, severity: "warn", detail: kind, graph_id: "g1", node_id: "a", surface: "omp", session_id: "s1" });
		const result = await answer(
			"planning-ledger-divergence",
			{ drift: () => ok({ findings: [found("lease.expired"), found("ledger.silent")], surfaces: [{ surface: "omp", last_ts: "2026-03-01T01:00:00.000Z" }] }) },
			{ repo: "o/r" },
		);
		expect(result.rows).toEqual([{ kind: "lease.expired", severity: "warn", graph_id: "g1", node_id: "a", surface: "omp", session_id: "s1", surface_last_at: "2026-03-01T01:00:00.000Z", detail: "lease.expired" }]);
		const unnamed = await answer("planning-ledger-divergence");
		expect(unnamed.state).toBe("unavailable");
		expect(unnamed.reason).toContain("repo is required");
	});

	test("a contradiction is mapped to the same-scope memory its question names", async () => {
		const courtCases = () => ok([{ case_id: "c1", status: "open", question: "Which deploy region is current?", ruling: null }]);
		const result = await answer("contradiction-map", {
			courtCases,
			recentMemory: () => ok([
				entry({ subject: "deploy:region", needs_reverification: true }),
				entry({ id: "m2", subject: "deploy:region", scope: "repo:o/r" }),
				entry({ id: "m3", subject: "lint:rules" }),
			]),
		});
		expect(result.rows).toEqual([{ case_id: "c1", status: "open", question: "Which deploy region is current?", ruling: null, related_entries: 1, needs_reverification: 1, writers: "omp", newest_entry_at: "2026-03-01T11:00:00.000Z" }]);
		const partial = await answer("contradiction-map", { courtCases, recentMemory: () => gone("index-not-configured") });
		expect(partial.state).toBe("partial");
		expect(partial.rows[0]?.["related_entries"]).toBeNull();
	});

	test("forget blast radius plans the scope and subject without changing anything", async () => {
		const selectors: unknown[] = [];
		const forgetPlan = (selector: unknown) => {
			selectors.push(selector);
			return ok({ will_forget: 1, left_alone: 1, entries: [{ id: "m0", state: "superseded", scope: "global", kind: "fact", writer: "omp" }, { id: "m1", state: "in-force", scope: "global", kind: "fact", writer: "omp" }] });
		};
		const result = await answer("forget-blast-radius", { forgetPlan }, { scope: "global", ref: "deploy:region" });
		expect(selectors).toEqual([{ scope: "global", subject: "deploy:region" }]);
		expect(result.rows.map((row) => row["entry_id"])).toEqual(["m1", "m0"]);
		const unnamed = await answer("forget-blast-radius", { forgetPlan }, { scope: "global" });
		expect(unnamed.state).toBe("unavailable");
		expect(unnamed.reason).toContain("ref (the subject) required");
		expect(selectors).toHaveLength(1);
	});

	test("receipt audit counts unanchored, unrecorded and mismatched writes per bank", async () => {
		const receipt = { bank: "b1", recorded_at: "2026-03-01T11:00:00.000Z", anchor_period: "2026-03-01T11", entry_id: "m1", hash_matches: true };
		const result = await answer("receipt-freshness-audit", {
			memoryReceipts: () => ok([receipt, { ...receipt, recorded_at: "2026-03-01T11:59:00.000Z", anchor_period: null, entry_id: null, hash_matches: null }, { ...receipt, hash_matches: false }]),
		});
		expect(result.rows).toEqual([{ bank: "b1", receipts: 3, unanchored: 1, oldest_unanchored_age_s: 60, unrecorded: 1, hash_mismatches: 1, newest_recorded_at: "2026-03-01T11:59:00.000Z", newest_age_s: 60 }]);
		const off = await answer("receipt-freshness-audit", { memoryReceipts: () => gone("memory-receipts.disabled") });
		expect(off.state).toBe("unavailable");
	});

	test("brief composition shows each section's share and the sources that failed", async () => {
		const result = await answer("brief-composition-explain", { brief: () => ok({ state: "degraded", failed: ["handoffs"], sections: [{ heading: "Memory", bytes: 25 }, { heading: "Work", bytes: 75 }] }) }, { repo: "o/r" });
		expect(result.state).toBe("partial");
		expect(result.rows).toEqual([
			{ part: "handoffs", status: "failed", bytes: null, share: null },
			{ part: "Work", status: "included", bytes: 75, share: 0.75 },
			{ part: "Memory", status: "included", bytes: 25, share: 0.25 },
		]);
		const unnamed = await answer("brief-composition-explain");
		expect(unnamed.reason).toContain("repo is required");
	});
});
