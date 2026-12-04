/**
 * `loop-swarm-feed` lane run-start brief (S4 4.3 lane recall at dispatch):
 * the injected workbook digest and the frontier position.
 *
 * Proved here: `laneRunStartBrief` renders the injected workbook digest
 * verbatim (object and bare-function lookup shapes); it renders
 * `none-assigned` when no workbook is registered for the node; its
 * frontier done/pending counts agree with `planWaves` layering for a
 * fixture DAG; it fails open with the labelled `unavailable` digest when
 * the lookup is absent or throws, still carrying the frontier position;
 * and `resolveWorkbookDigest` never fabricates a digest — a non-empty
 * answer is carried verbatim and any no-digest answer is the explicit
 * `none-assigned` marker, never an invented hash.
 */
import { describe, expect, test } from "bun:test";
import {
	WORKBOOK_DIGEST_NONE_ASSIGNED,
	WORKBOOK_DIGEST_UNAVAILABLE,
	laneRunStartBrief,
	renderLaneRunStartBrief,
	resolveWorkbookDigest,
	type LaneRunStartBriefInput,
} from "./loop-swarm-feed.ts";
import { planWaves, type WaveEdge, type WaveNode } from "./loop-wave-plan.ts";

const DIGEST = "sha256:9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";

const NODES: readonly WaveNode[] = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }];
const EDGES: readonly WaveEdge[] = [
	{ from: "a", to: "b" },
	{ from: "a", to: "c" },
	{ from: "b", to: "d" },
	{ from: "c", to: "d" },
];

function briefInput(overrides: Partial<LaneRunStartBriefInput> = {}): LaneRunStartBriefInput {
	return {
		graphId: "graph-brief-1",
		nodeId: "d",
		nodes: NODES,
		edges: EDGES,
		doneNodeIds: ["a", "b"],
		...overrides,
	};
}

describe("laneRunStartBrief workbook digest", () => {
	test("laneRunStartBrief renders the injected workbook digest verbatim", () => {
		const brief = laneRunStartBrief(briefInput({ workbookDigestLookup: { digestForNode: () => DIGEST } }));
		expect(brief.workbookDigest).toBe(DIGEST);
		expect(brief.workbookDigestStatus).toBe("assigned");
		expect(brief.text).toContain(`workbook_digest: ${DIGEST}`);
		expect(brief.text).toContain("workbook_digest_status: assigned");
		expect(renderLaneRunStartBrief(brief)).toBe(brief.text);
	});

	test("a bare-function lookup renders its digest verbatim, padding included", () => {
		const padded = `  ${DIGEST}  `;
		const brief = laneRunStartBrief(briefInput({ workbookDigestLookup: () => padded }));
		expect(brief.workbookDigest).toBe(padded);
		expect(brief.workbookDigestStatus).toBe("assigned");
		expect(brief.text).toContain(`workbook_digest: ${padded}`);
	});

	test("renders none-assigned when no workbook registered", () => {
		const brief = laneRunStartBrief(briefInput({ workbookDigestLookup: { digestForNode: () => null } }));
		expect(brief.workbookDigest).toBe(WORKBOOK_DIGEST_NONE_ASSIGNED);
		expect(brief.workbookDigest).toBe("none-assigned");
		expect(brief.workbookDigestStatus).toBe("none-assigned");
		expect(brief.text).toContain("workbook_digest: none-assigned");
		expect(brief.text).toContain("workbook_digest_status: none-assigned");
	});
});

describe("laneRunStartBrief frontier", () => {
	test("frontier done/pending counts match planWaves for a fixture DAG", () => {
		const plan = planWaves(NODES, EDGES);
		if (!plan.ok) throw new Error("fixture DAG unexpectedly cyclic");
		expect(plan.waves).toEqual([["a"], ["b", "c"], ["d"]]);

		const brief = laneRunStartBrief(briefInput());
		const wave = plan.waves.findIndex((wave) => wave.includes(brief.nodeId));
		expect(brief.frontier.wave).toBe(wave);
		expect(brief.frontier.waveCount).toBe(plan.waves.length);
		expect(brief.frontier.done).toBe(2);
		expect(brief.frontier.pending).toBe(2);
		expect(brief.depsDone).toBe(1);
		expect(brief.depsPending).toBe(1);
		expect(brief.text).toContain(`frontier_wave: ${wave}`);
		expect(brief.text).toContain(`frontier_waves: ${plan.waves.length}`);
		expect(brief.text).toContain("frontier_deps_done: 1");
		expect(brief.text).toContain("frontier_deps_pending: 1");
		expect(brief.text).toContain("frontier_done: 2");
		expect(brief.text).toContain("frontier_pending: 2");
	});

	test("frontier counts track the done set, not just the node's own deps", () => {
		const brief = laneRunStartBrief(briefInput({ nodeId: "c", doneNodeIds: ["a"] }));
		expect(brief.frontier.wave).toBe(1);
		expect(brief.frontier.waveCount).toBe(3);
		expect(brief.frontier.done).toBe(1);
		expect(brief.frontier.pending).toBe(3);
		expect(brief.depsDone).toBe(1);
		expect(brief.depsPending).toBe(0);
	});
});

describe("laneRunStartBrief fail-open", () => {
	test("fails open with labelled unavailable digest when lookup unavailable", () => {
		for (const workbookDigestLookup of [undefined, null] as const) {
			const brief = laneRunStartBrief(
				workbookDigestLookup === undefined ? briefInput() : briefInput({ workbookDigestLookup }),
			);
			expect(brief.workbookDigest).toBe(WORKBOOK_DIGEST_UNAVAILABLE);
			expect(brief.workbookDigest).toBe("unavailable");
			expect(brief.workbookDigestStatus).toBe("unavailable");
			expect(brief.text).toContain("workbook_digest: unavailable");
			expect(brief.text).toContain("workbook_digest_status: unavailable");
			expect(brief.frontier.done).toBe(2);
			expect(brief.frontier.pending).toBe(2);
			expect(brief.graphId).toBe("graph-brief-1");
		}
	});

	test("a throwing lookup fails open with the labelled unavailable digest", () => {
		const lookups = [
			() => {
				throw new Error("registry down");
			},
			{
				digestForNode: () => {
					throw new Error("registry down");
				},
			},
		] as const;
		for (const workbookDigestLookup of lookups) {
			const brief = laneRunStartBrief(briefInput({ workbookDigestLookup }));
			expect(brief.workbookDigest).toBe("unavailable");
			expect(brief.workbookDigestStatus).toBe("unavailable");
			expect(brief.frontier.wave).toBe(2);
			expect(brief.frontier.waveCount).toBe(3);
		}
	});
});

describe("resolveWorkbookDigest", () => {
	test("resolveWorkbookDigest never fabricates", () => {
		expect(resolveWorkbookDigest({ digestForNode: () => DIGEST }, "d")).toEqual({ digest: DIGEST, status: "assigned" });
		expect(resolveWorkbookDigest(() => DIGEST, "d")).toEqual({ digest: DIGEST, status: "assigned" });

		for (const answer of [null, undefined, ""] as const) {
			expect(resolveWorkbookDigest(() => answer, "d")).toEqual({ digest: "none-assigned", status: "none-assigned" });
			expect(resolveWorkbookDigest({ digestForNode: () => answer }, "d")).toEqual({
				digest: "none-assigned",
				status: "none-assigned",
			});
		}

		expect(resolveWorkbookDigest(null, "d")).toEqual({ digest: "unavailable", status: "unavailable" });
		expect(resolveWorkbookDigest(undefined, "d")).toEqual({ digest: "unavailable", status: "unavailable" });
		expect(
			resolveWorkbookDigest(
				() => {
					throw new Error("registry down");
				},
				"d",
			),
		).toEqual({ digest: "unavailable", status: "unavailable" });
	});
});
