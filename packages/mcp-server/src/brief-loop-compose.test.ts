/**
 * `brief-loop-compose`: the frontier and recall sections joined into one
 * brief block.
 *
 * Proved here: both non-empty sections join with exactly `"\n\n"` in
 * frontier-then-recall order; a single non-empty section passes through
 * unchanged; two empty (or missing) sections compose to `""`; and the
 * real `frontierSection`/`loopRecallSection` outputs compose into the
 * exact two-section brief block.
 */
import { describe, expect, test } from "bun:test";
import { composeBriefSections, composeGraphLoopBrief, DEFAULT_GRAPH_BRIEF_BUDGET_MS, htilSection } from "./brief-loop-compose.ts";
import { frontierSection } from "./brief-loop-frontier.ts";
import { loopRecallSection } from "./brief-loop-recall.ts";
import type { RecallPack } from "./loop-recall.ts";

const FRONTIER = "## Frontier\nReady: 1, total: 2, blocked: 0\n- ready: b";
const RECALL = "## Loop recall\nPrior: 1, lessons: 0, failure patterns: 0\n- node-1: shipped";

describe("composeBriefSections", () => {
	test("both non-empty sections join with a blank line, frontier first", () => {
		expect(composeBriefSections({ frontier: FRONTIER, recall: RECALL })).toBe(`${FRONTIER}\n\n${RECALL}`);
	});

	test("a single non-empty section passes through unchanged", () => {
		expect(composeBriefSections({ frontier: FRONTIER, recall: "" })).toBe(FRONTIER);
		expect(composeBriefSections({ frontier: "", recall: RECALL })).toBe(RECALL);
	});

	test("both empty sections compose to the empty string", () => {
		expect(composeBriefSections({ frontier: "", recall: "" })).toBe("");
		expect(composeBriefSections({})).toBe("");
		expect(composeBriefSections({ frontier: null, recall: null })).toBe("");
	});

	test("the real section outputs compose into the exact brief block", () => {
		const frontier = frontierSection(
			[
				{ id: "a", state: "done" },
				{ id: "b", state: "running" },
			],
			[{ from: "b", to: "a", kind: "depends" }],
		);
		const pack: RecallPack = {
			graphId: "graph-1",
			nodeId: "node-7",
			phase: "plan",
			prior: [{ nodeId: "node-1", outcome: "shipped", similarity: 0.8 }],
			lessons: [],
			patterns: [],
			counts: { prior: 1, lessons: 0, patterns: 0 },
		};
		const recall = loopRecallSection(pack);
		const composed = composeBriefSections({ frontier, recall });
		expect(composed).toBe(`${frontier}\n\n${recall}`);
		expect(composed).toBe(`${FRONTIER}\n\n${RECALL}`);
	});

	test("a rendered-out empty section leaves the other section byte-identical", () => {
		const recall = loopRecallSection(null);
		const composed = composeBriefSections({ frontier: FRONTIER, recall });
		expect(composed).toBe(FRONTIER);
		expect(`## Substrate brief: acme/app\n- already there${composed}`).toBe(`## Substrate brief: acme/app\n- already there${FRONTIER}`);
	});
});

describe("composeGraphLoopBrief (S8 8.4)", () => {
	const NOW = 1_700_000_000_000;

	function fixture() {
		return {
			graphId: "graph-1",
			nodes: [
				{ id: "a", state: "done", stateHistory: [{ from: "planning", to: "done", seq: 1 }] },
				{ id: "b", state: "running", stateHistory: [{ from: "planning", to: "running", seq: 1 }] },
			],
			history: [
				{ id: "a", stateHistory: [{ from: "planning", to: "done", seq: 1 }] },
				{ id: "b", stateHistory: [{ from: "planning", to: "running", seq: 1 }] },
			],
			directives: [{ id: "d-1", graphId: "graph-1", nodeId: "b", instruction: "finish the build", issuedAtMs: NOW - 1000, expiresAtMs: NOW + 60_000 }],
			slaItems: [{ node_id: "b", gate: "review", severity: "high" as const, dueState: "open", gateEnteredAtMs: NOW - 5000 }],
			drift: { stale: false, projectedThroughSeq: 7, fsmSeq: 7, lagMs: 12 },
		};
	}

	test("graph-scoped brief composes all five sections in wave-6 order", () => {
		const result = composeGraphLoopBrief(fixture(), { nowMs: NOW });
		const headings = ["## Frontier", "## History", "## Steering", "## Burn", "## Drift"];
		const positions = headings.map((heading) => result.text.indexOf(heading));
		for (const position of positions) expect(position).toBeGreaterThanOrEqual(0);
		for (let i = 1; i < positions.length; i += 1) expect(positions[i] ?? -1).toBeGreaterThan(positions[i - 1] ?? -1);
		expect(result.text).toContain("Ready: 1, total: 2, blocked: 0");
		expect(result.failedSources).toEqual([]);
		expect(result.degraded).toBe(false);
		expect(result.overBudget).toBe(false);
	});

	test("measured composition latency is reported on the result", () => {
		const ticks = [1000, 1007];
		const result = composeGraphLoopBrief(fixture(), { nowMs: NOW, clock: () => ticks.shift() ?? 1007 });
		expect(result.latencyMs).toBe(7);
		expect(result.budgetMs).toBe(DEFAULT_GRAPH_BRIEF_BUDGET_MS);
	});

	test("a budget breach is a labelled degraded line, not a failure", () => {
		const ticks = [0, 500];
		const result = composeGraphLoopBrief(fixture(), { nowMs: NOW, budgetMs: 100, clock: () => ticks.shift() ?? 500 });
		expect(result.overBudget).toBe(true);
		expect(result.degraded).toBe(true);
		expect(result.failedSources).toEqual([]);
		expect(result.text).toContain("Degraded: composition 500ms over brief budget 100ms");
	});

	test("a loop-source failure yields a degraded brief naming the source", () => {
		const failures: Array<[string, unknown]> = [];
		const result = composeGraphLoopBrief(
			{
				...fixture(),
				history: () => {
					throw new Error("history store down");
				},
			},
			{ nowMs: NOW, onError: (source, cause) => failures.push([source, cause]) },
		);
		expect(result.degraded).toBe(true);
		expect(result.failedSources).toEqual(["history"]);
		expect(result.text).toContain("## History");
		expect(result.text).toContain("degraded");
		expect(result.text).toContain("## Frontier");
		expect(failures).toHaveLength(1);
		expect(failures[0]?.[0]).toBe("history");
	});
});

describe("htilSection + the appended HTIL source (SB-4)", () => {
	const NOW = 1_700_000_000_000;
	const item = { questionId: "htil-1", header: "Token?", project: "agent-substrate", severity: "high", burnStatus: "healthy", expiry: null as "overdue" | null };

	test("empty or null renders the empty string", () => {
		expect(htilSection(null)).toBe("");
		expect(htilSection([])).toBe("");
	});

	test("counts line plus one line per attention item only", () => {
		const text = htilSection([
			item,
			{ ...item, questionId: "htil-2", burnStatus: "breached", expiry: "overdue" },
			{ ...item, questionId: "htil-3", burnStatus: "approaching" },
		]);
		expect(text).toContain("## HTIL");
		expect(text).toContain("Open: 3, breached: 1, approaching: 1, overdue: 1");
		expect(text).not.toContain("htil-1");
		expect(text).toContain("htil-2");
		expect(text).toContain("overdue");
		expect(text).toContain("htil-3");
	});

	test("composeGraphLoopBrief appends the HTIL section after the ordered sections, and omits it when no source is given", () => {
		const withHtil = composeGraphLoopBrief({ htil: [{ ...item, burnStatus: "breached", expiry: "overdue" }] }, { nowMs: NOW });
		expect(withHtil.text).toContain("## HTIL");
		const without = composeGraphLoopBrief({}, { nowMs: NOW });
		expect(without.text).not.toContain("## HTIL");
	});

	test("a throwing HTIL source degrades the section and names the source", () => {
		const result = composeGraphLoopBrief(
			{
				htil: () => {
					throw new Error("bus down");
				},
			},
			{ nowMs: NOW },
		);
		expect(result.degraded).toBe(true);
		expect(result.failedSources).toContain("htil");
		expect(result.text).toContain("Queue: unavailable (degraded)");
	});
});
