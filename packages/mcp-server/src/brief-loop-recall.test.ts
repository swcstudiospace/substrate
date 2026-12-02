/**
 * `brief-loop-recall`: the `## Loop recall` section rendered from an injected
 * recall pack.
 *
 * Proved here: a pack renders a `## Loop recall` section with its counts,
 * prior ids and outcomes, and its failure patterns; a null pack renders an
 * empty string, so a brief appended with it is byte-identical; an empty
 * (cold-start) pack renders the header and zero counts; the compose helper
 * calls its injected builder exactly once and fails open (null pack and
 * throwing builder both render "").
 */
import { describe, expect, test } from "bun:test";
import { composeLoopRecallSection, loopRecallSection } from "./brief-loop-recall.ts";
import type { RecallPack } from "./loop-recall.ts";

function pack(overrides: Partial<RecallPack> = {}): RecallPack {
	return {
		graphId: "graph-1",
		nodeId: "node-7",
		phase: "plan",
		prior: [
			{ nodeId: "node-1", outcome: "shipped", similarity: 0.8 },
			{ nodeId: "node-2", outcome: "failed", similarity: 0.6 },
		],
		lessons: [{ id: "lesson-1", phase: "plan", text: "keep the plan small" }],
		patterns: [{ kind: "code", pattern: "skipped review" }],
		counts: { prior: 2, lessons: 1, patterns: 1 },
		...overrides,
	};
}

const SECTION = "## Loop recall\nPrior: 2, lessons: 1, failure patterns: 1\n- node-1: shipped\n- node-2: failed\n- code: skipped review";

describe("loopRecallSection", () => {
	test("a pack renders the section with its counts, prior ids and outcomes, and failure patterns", () => {
		expect(loopRecallSection(pack())).toBe(SECTION);
	});

	test("a null pack renders an empty string, so the brief is byte-identical", () => {
		const brief = "## Substrate brief: acme/app\n- already there";
		expect(loopRecallSection(null)).toBe("");
		expect(`${brief}${loopRecallSection(null)}`).toBe(brief);
	});

	test("an empty pack renders the header and zero counts", () => {
		const cold = pack({ prior: [], lessons: [], patterns: [], counts: { prior: 0, lessons: 0, patterns: 0 } });
		expect(loopRecallSection(cold)).toBe("## Loop recall\nPrior: 0, lessons: 0, failure patterns: 0");
	});
});

describe("composeLoopRecallSection", () => {
	test("the injected builder is called once and its pack is rendered", () => {
		let calls = 0;
		const section = composeLoopRecallSection(() => {
			calls += 1;
			return pack();
		});
		expect(calls).toBe(1);
		expect(section).toBe(SECTION);
	});

	test("fails open: a null pack and a throwing builder both render empty", () => {
		expect(composeLoopRecallSection(() => null)).toBe("");
		expect(
			composeLoopRecallSection(() => {
				throw new Error("recall unavailable");
			}),
		).toBe("");
	});
});
