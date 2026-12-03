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
import { composeBriefSections } from "./brief-loop-compose.ts";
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
