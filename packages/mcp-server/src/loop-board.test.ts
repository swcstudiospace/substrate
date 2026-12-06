/**
 * `loop-board`: the loop board query functions over clock aggregates and
 * frontier health.
 *
 * Proved here: a node idle longer than 24 h is stuck and a fresh one is not;
 * a node at 3 loop-backs is hot and one at 2 is not; slowest gates order
 * descending and respect the limit; the anchor backlog reports count plus
 * the oldest batch; and the ingest-lag breach flag flips exactly at the
 * 5-minute threshold. Every item carries its query id and inputs.
 */
import { describe, expect, test } from "bun:test";

import {
	BOARD_ANCHOR_BACKLOG_LIMIT,
	BOARD_INGEST_LAG_BREACH_MS,
	BRIEF_SECTION_ORDER,
	boardAnchorBacklog,
	boardExpiredDirectives,
	boardHotNodes,
	boardHtilExpired,
	boardHtilQueue,
	boardIngestLag,
	boardNode,
	boardPendingSteering,
	boardSlowestGates,
	boardStuckNodes,
	composeBriefSectionsInOrder,
	steeringSection,
	type BoardNode,
	type HtilBoardInput,
	type HtilExpiredBoardInput,
	type SteeringDirectiveInput,
	boardConformanceFailures,
	type ConformanceFailureBoardInput,
	boardCorpusRollups,
	type CorpusRollupInput,
} from "./loop-board.ts";
import type { LoopGraphNode } from "./loop-graph.ts";

const NOW_MS = Date.parse("2026-12-01T00:00:00.000Z");
const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

function node(overrides: Partial<BoardNode> & { id: string }): BoardNode {
	return { state: "running", phase: "execute", lastTransitionMs: NOW_MS, ...overrides };
}

function graphNode(id: string, wallTs: string[], state: string | null = "running"): LoopGraphNode {
	return {
		id,
		graphId: "graph-1",
		type: "workunit",
		state,
		phase: "execute",
		stateHistory: wallTs.map((ts, index) => ({
			from: index === 0 ? "new" : "running",
			to: state ?? "running",
			seq: index + 1,
			wall_ts: ts,
			inferred: false,
			phase: "execute",
			schema_version: "1",
			correlation_id: "run-1",
			idempotency_key: `loop:test:${id}:${index}`,
			provenance: "legacy",
		})),
		provenance: "legacy",
		inferred: false,
		schema_version: null,
		correlation_id: null,
	};
}

describe("boardStuckNodes", () => {
	test("a node idle longer than 24h is stuck, a fresh one is not", () => {
		const items = boardStuckNodes(
			[node({ id: "stuck", lastTransitionMs: NOW_MS - 25 * HOUR_MS }), node({ id: "fresh", lastTransitionMs: NOW_MS - HOUR_MS })],
			NOW_MS,
		);
		expect(items).toEqual([
			{
				query: "stuck-nodes",
				inputs: { nowMs: NOW_MS, thresholdMs: 24 * HOUR_MS },
				nodeId: "stuck",
				state: "running",
				phase: "execute",
				lastTransitionMs: NOW_MS - 25 * HOUR_MS,
				ageMs: 25 * HOUR_MS,
			},
		]);
	});

	test("exactly at the 24h threshold is not stuck; a terminal node never is", () => {
		const items = boardStuckNodes(
			[
				node({ id: "edge", lastTransitionMs: NOW_MS - 24 * HOUR_MS }),
				node({ id: "done", state: "shipped", lastTransitionMs: NOW_MS - 48 * HOUR_MS }),
			],
			NOW_MS,
		);
		expect(items).toEqual([]);
	});

	test("a custom threshold and age ordering apply", () => {
		const items = boardStuckNodes(
			[node({ id: "a", lastTransitionMs: NOW_MS - 3 * HOUR_MS }), node({ id: "b", lastTransitionMs: NOW_MS - 5 * HOUR_MS })],
			NOW_MS,
			2 * HOUR_MS,
		);
		expect(items.map((item) => item.nodeId)).toEqual(["b", "a"]);
		expect(items[0]?.inputs).toEqual({ nowMs: NOW_MS, thresholdMs: 2 * HOUR_MS });
	});

	test("boardNode adapts a LoopGraphNode from its newest history entry", () => {
		const adapted = boardNode(graphNode("wu-1", ["2026-11-29T00:00:00.000Z", "2026-11-29T12:00:00.000Z"]));
		expect(adapted).toEqual({ id: "wu-1", state: "running", phase: "execute", lastTransitionMs: Date.parse("2026-11-29T12:00:00.000Z") });
		expect(boardStuckNodes([adapted], NOW_MS).map((item) => item.nodeId)).toEqual(["wu-1"]);
		expect(boardNode(graphNode("wu-2", []))).toMatchObject({ id: "wu-2", lastTransitionMs: null });
	});
});

describe("boardHotNodes", () => {
	test("a node at 3 loop-backs is hot, one at 2 is not", () => {
		const items = boardHotNodes(
			new Map([
				["hot", 3],
				["cold", 2],
			]),
		);
		expect(items).toEqual([{ query: "hot-nodes", inputs: { min: 3 }, nodeId: "hot", loopCount: 3 }]);
	});

	test("a plain record and a custom minimum both work, ordered by count desc", () => {
		const items = boardHotNodes({ low: 2, mid: 4, peak: 9 }, 2);
		expect(items.map((item) => item.nodeId)).toEqual(["peak", "mid", "low"]);
		expect(items[0]?.inputs).toEqual({ min: 2 });
	});
});

describe("boardSlowestGates", () => {
	test("gates order by wait descending and the limit truncates", () => {
		const waits = new Map([
			["verify", 1 * HOUR_MS],
			["ship", 3 * HOUR_MS],
			["discuss", 2 * HOUR_MS],
		]);
		const items = boardSlowestGates(waits, 2);
		expect(items).toEqual([
			{ query: "slowest-gates", inputs: { limit: 2 }, gate: "ship", waitMs: 3 * HOUR_MS },
			{ query: "slowest-gates", inputs: { limit: 2 }, gate: "discuss", waitMs: 2 * HOUR_MS },
		]);
	});

	test("the default limit is 10 and ties break by gate id", () => {
		const items = boardSlowestGates({ b: 5, a: 5 });
		expect(items.map((item) => item.gate)).toEqual(["a", "b"]);
		expect(boardSlowestGates({ only: 1 }).length).toBe(1);
		expect(BOARD_ANCHOR_BACKLOG_LIMIT).toBe(10);
	});
});

describe("boardAnchorBacklog", () => {
	test("reports the count and the oldest batch, numbers only", () => {
		const result = boardAnchorBacklog([{ enqueuedAtMs: NOW_MS - 1000 }, { enqueuedAtMs: NOW_MS - 5000 }, { enqueuedAtMs: NOW_MS - 3000 }]);
		expect(result).toEqual({
			query: "anchor-backlog",
			inputs: { limit: 10 },
			count: 3,
			limit: 10,
			oldestEnqueuedAtMs: NOW_MS - 5000,
			enqueuedAtMs: [NOW_MS - 5000, NOW_MS - 3000, NOW_MS - 1000],
		});
	});

	test("the limit truncates the list but not the count; empty is zero with no oldest", () => {
		const many = Array.from({ length: 12 }, (_, index) => ({ enqueuedAtMs: NOW_MS - index * 1000 }));
		const result = boardAnchorBacklog(many);
		expect(result.count).toBe(12);
		expect(result.enqueuedAtMs).toHaveLength(10);
		expect(result.oldestEnqueuedAtMs).toBe(NOW_MS - 11 * 1000);
		expect(boardAnchorBacklog([])).toMatchObject({ count: 0, oldestEnqueuedAtMs: null, enqueuedAtMs: [] });
	});
});

describe("boardIngestLag", () => {
	test("below the 5-minute p95 is not breached, at it is not, above it is", () => {
		expect(boardIngestLag({ p50Ms: 1000, p95Ms: 5 * MINUTE_MS - 1 })).toMatchObject({ p50Ms: 1000, p95Ms: 5 * MINUTE_MS - 1, breached: false });
		expect(boardIngestLag({ p50Ms: 1000, p95Ms: 5 * MINUTE_MS })).toMatchObject({ breached: false });
		expect(boardIngestLag({ p50Ms: 1000, p95Ms: 5 * MINUTE_MS + 1 })).toMatchObject({ breached: true });
	});

	test("the default breach threshold is 5 minutes and echoes in the inputs", () => {
		const result = boardIngestLag({ p50Ms: 60 * 1000, p95Ms: 6 * MINUTE_MS });
		expect(result).toEqual({ query: "ingest-lag", inputs: { breachThresholdMs: BOARD_INGEST_LAG_BREACH_MS }, p50Ms: 60 * 1000, p95Ms: 6 * MINUTE_MS, breached: true });
	});

	test("raw samples derive percentiles by nearest rank", () => {
		const samples = Array.from({ length: 100 }, (_, index) => (index + 1) * MINUTE_MS);
		const result = boardIngestLag({ samplesMs: samples });
		expect(result).toMatchObject({ p50Ms: 50 * MINUTE_MS, p95Ms: 95 * MINUTE_MS, breached: true });
		expect(boardIngestLag({ samplesMs: [] })).toMatchObject({ p50Ms: 0, p95Ms: 0, breached: false });
	});
});

const DIRECTIVES: SteeringDirectiveInput[] = [
	{ id: "dir-old", graphId: "graph-1", nodeId: "node-a", instruction: "prioritise node-a", issuedAtMs: NOW_MS - 3 * HOUR_MS, expiresAtMs: NOW_MS + HOUR_MS },
	{ id: "dir-new", graphId: "graph-1", nodeId: "node-b", instruction: "skip node-b", issuedAtMs: NOW_MS - HOUR_MS, expiresAtMs: NOW_MS + HOUR_MS },
	{ id: "dir-other-graph", graphId: "graph-2", nodeId: "node-c", instruction: "other graph", issuedAtMs: NOW_MS - 2 * HOUR_MS, expiresAtMs: NOW_MS + HOUR_MS },
	{ id: "dir-delivered", graphId: "graph-1", nodeId: "node-d", instruction: "already delivered", issuedAtMs: NOW_MS - 4 * HOUR_MS, expiresAtMs: NOW_MS + HOUR_MS, deliveredAtMs: NOW_MS - 2 * HOUR_MS },
	{
		id: "dir-expired",
		graphId: "graph-1",
		nodeId: "node-e",
		instruction: "never delivered",
		issuedAtMs: NOW_MS - 5 * HOUR_MS,
		expiresAtMs: NOW_MS - HOUR_MS,
		cause: "graph-node-missing",
	},
];

describe("boardPendingSteering", () => {
	test("lists pending directives with ages for one graph, delivered and expired excluded", () => {
		const items = boardPendingSteering(DIRECTIVES, NOW_MS, "graph-1");
		expect(items).toEqual([
			{
				query: "pending-steering",
				inputs: { nowMs: NOW_MS, graphId: "graph-1" },
				directiveId: "dir-old",
				graphId: "graph-1",
				nodeId: "node-a",
				instruction: "prioritise node-a",
				issuedAtMs: NOW_MS - 3 * HOUR_MS,
				ageMs: 3 * HOUR_MS,
				expiresAtMs: NOW_MS + HOUR_MS,
			},
			{
				query: "pending-steering",
				inputs: { nowMs: NOW_MS, graphId: "graph-1" },
				directiveId: "dir-new",
				graphId: "graph-1",
				nodeId: "node-b",
				instruction: "skip node-b",
				issuedAtMs: NOW_MS - HOUR_MS,
				ageMs: HOUR_MS,
				expiresAtMs: NOW_MS + HOUR_MS,
			},
		]);
	});

	test("without a graph id every graph's pending directives list; an unavailable list is empty", () => {
		expect(boardPendingSteering(DIRECTIVES, NOW_MS).map((item) => item.directiveId)).toEqual(["dir-old", "dir-other-graph", "dir-new"]);
		expect(boardPendingSteering(null, NOW_MS)).toEqual([]);
		expect(boardPendingSteering(undefined, NOW_MS)).toEqual([]);
	});
});

describe("boardExpiredDirectives", () => {
	test("an expired-undelivered directive appears as a finding with identity and cause", () => {
		const findings = boardExpiredDirectives(DIRECTIVES, NOW_MS, "graph-1");
		expect(findings).toEqual([
			{
				query: "expired-directives",
				inputs: { nowMs: NOW_MS, graphId: "graph-1" },
				severity: "warning",
				directiveId: "dir-expired",
				graphId: "graph-1",
				nodeId: "node-e",
				cause: "graph-node-missing",
				issuedAtMs: NOW_MS - 5 * HOUR_MS,
				ageMs: 5 * HOUR_MS,
				expiresAtMs: NOW_MS - HOUR_MS,
				expiredAgeMs: HOUR_MS,
			},
		]);
	});

	test("findings are read-only projections: the input list is unchanged", () => {
		const before = DIRECTIVES.map((directive) => ({ ...directive }));
		boardExpiredDirectives(DIRECTIVES, NOW_MS);
		boardPendingSteering(DIRECTIVES, NOW_MS);
		expect(DIRECTIVES).toEqual(before);
	});
});

describe("steeringSection", () => {
	test("renders the pending-steering section in brief order between history and burn", () => {
		const steering = steeringSection(DIRECTIVES, NOW_MS, { graphId: "graph-1" });
		expect(steering).toBe(
			[
				"## Steering",
				"Pending: 2, expired-undelivered: 1",
				`- dir-old (graph-1/node-a): prioritise node-a (age ${3 * HOUR_MS}ms)`,
				`- dir-new (graph-1/node-b): skip node-b (age ${HOUR_MS}ms)`,
				`- expired: dir-expired (graph-1/node-e): cause=graph-node-missing, age ${5 * HOUR_MS}ms`,
			].join("\n"),
		);
		const composed = composeBriefSectionsInOrder({ frontier: "## Frontier", history: "## History", steering, burn: "## Burn", drift: "## Drift" });
		const headings = composed.split("\n").filter((line) => line.startsWith("## "));
		expect(headings).toEqual(["## Frontier", "## History", "## Steering", "## Burn", "## Drift"]);
		expect(BRIEF_SECTION_ORDER).toEqual(["frontier", "history", "steering", "burn", "drift"]);
		expect(composed.startsWith("## Frontier\n\n## History\n\n## Steering")).toBe(true);
	});

	test("an unavailable directive list renders the section labelled degraded, never fails", () => {
		const degraded = "## Steering\nPending: unavailable (degraded)";
		expect(steeringSection(null, NOW_MS)).toBe(degraded);
		expect(steeringSection(undefined, NOW_MS)).toBe(degraded);
		expect(
			steeringSection(() => {
				throw new Error("directive store down");
			}, NOW_MS),
		).toBe(degraded);
	});
});

describe("boardHtilQueue + boardHtilExpired (SB-4)", () => {
	const NOW = 1_700_000_000_000;
	const item = (over: Partial<HtilBoardInput>): HtilBoardInput => ({
		questionId: "htil-a",
		project: "agent-substrate",
		graphId: "g1",
		nodeId: null,
		header: "H",
		severity: "high",
		burnStatus: "healthy",
		waitMs: 1000,
		burnRatio: 0.1,
		askedAtMs: NOW - 1000,
		dueAtMs: NOW + 1000,
		expiry: null,
		askerCount: 1,
		...over,
	});

	test("orders burn-first, then by due, stamps query id and inputs, respects the limit", () => {
		const items = boardHtilQueue(
			[
				item({ questionId: "htil-healthy", burnStatus: "healthy", dueAtMs: NOW + 500 }),
				item({ questionId: "htil-breached", burnStatus: "breached", dueAtMs: NOW - 500, expiry: "overdue" }),
				item({ questionId: "htil-approaching", burnStatus: "approaching", dueAtMs: NOW + 100 }),
			],
			NOW,
			2,
		);
		expect(items.map((i) => i.questionId)).toEqual(["htil-breached", "htil-approaching"]);
		expect(items[0]?.query).toBe("htil-queue");
		expect(items[0]?.inputs).toEqual({ nowMs: NOW, limit: 2 });
		expect(items[0]?.expiry).toBe("overdue");
	});

	test("expired findings carry warning severity, oldest expiry first, unknown ages last but listed", () => {
		const expired = (over: Partial<HtilExpiredBoardInput>): HtilExpiredBoardInput => ({
			questionId: "htil-x",
			project: "agent-swarm",
			graphId: "g2",
			nodeId: null,
			header: "H",
			severity: "critical",
			dueAtMs: NOW - 1000,
			expiredAgeMs: 1000,
			...over,
		});
		const findings = boardHtilExpired(
			[expired({ questionId: "htil-young", expiredAgeMs: 10 }), expired({ questionId: "htil-old", expiredAgeMs: 9999 }), expired({ questionId: "htil-unknown", expiredAgeMs: null })],
			NOW,
		);
		expect(findings.map((f) => f.questionId)).toEqual(["htil-old", "htil-young", "htil-unknown"]);
		expect(findings[0]?.query).toBe("htil-expired");
		expect(findings[0]?.severity).toBe("warning");
		expect(findings[0]?.questionSeverity).toBe("critical");
	});
});


describe("boardConformanceFailures (SB-3)", () => {
	const NOW = Date.parse("2026-12-07T00:00:00.000Z");
	const input = (over: Partial<ConformanceFailureBoardInput>): ConformanceFailureBoardInput => ({
		verdictId: "verd-1",
		submissionId: "sub-1",
		project: "agent-substrate",
		tableName: "loop-phase-states",
		corpusDigest: "d".repeat(64),
		walksTotal: 130,
		walksPassed: 87,
		evaluatedAtMs: NOW,
		firstFailure: {
			walkId: "scenario-htil-round-trip",
			kind: "legal",
			reason: "step 0: no recorded transition from verifying on open(HTIL)",
			steps: [{ event: "open(HTIL)", to: "awaiting-decision" }],
		},
		...over,
	});

	test("a failing verdict prints with its first failing walk", () => {
		const findings = boardConformanceFailures([input({})], NOW);
		expect(findings.length).toBe(1);
		expect(findings[0]?.query).toBe("conformance-failures");
		expect(findings[0]?.severity).toBe("warning");
		expect(findings[0]?.walksFailed).toBe(43);
		expect(findings[0]?.firstFailingWalk?.walkId).toBe("scenario-htil-round-trip");
		expect(findings[0]?.firstFailingWalk?.steps[0]?.event).toBe("open(HTIL)");
	});

	test("findings order by walks failed descending, then project, then verdict id", () => {
		const findings = boardConformanceFailures(
			[
				input({ verdictId: "verd-b", project: "agent-swarm", walksPassed: 100 }),
				input({ verdictId: "verd-a", project: "agent-realm", walksPassed: 100 }),
				input({ verdictId: "verd-c", project: "agent-swarm", walksPassed: 20 }),
			],
			NOW,
		);
		expect(findings.map((finding) => finding.verdictId)).toEqual(["verd-c", "verd-a", "verd-b"]);
	});

	test("the list is bounded by the limit", () => {
		const many = Array.from({ length: 15 }, (_, i) => input({ verdictId: `verd-${i}`, walksPassed: i }));
		expect(boardConformanceFailures(many, NOW).length).toBe(10);
		expect(boardConformanceFailures(many, NOW, 3).length).toBe(3);
	});
});

describe("boardCorpusRollups (SB-7.3)", () => {
	function rollupInput(project: string, graphId: string, overrides: Partial<CorpusRollupInput> = {}): CorpusRollupInput {
		return {
			graph_id: graphId,
			project,
			ready: 1,
			blocked: 2,
			terminal: 3,
			node_count: 6,
			states: { ready: 1, started: 2, completed: 3 },
			...overrides,
		};
	}

	test("rolls up per project with exact separation, plus a totals row", () => {
		const items = boardCorpusRollups(
			[rollupInput("proj-b", "g-b1"), rollupInput("proj-a", "g-a1"), rollupInput("proj-a", "g-a2")],
			NOW_MS,
		);
		expect(items.map((item) => item.project)).toEqual(["proj-a", "proj-b", null]);
		const a = items[0];
		expect(a?.kind).toBe("corpus-project");
		expect(a?.graphs).toBe(2);
		expect(a?.frontier).toEqual({ ready: 2, blocked: 4, terminal: 6 });
		expect(a?.nodes).toBe(12);
		expect(a?.states).toEqual({ ready: 2, started: 4, completed: 6 });
		const totals = items[2];
		expect(totals?.kind).toBe("corpus-totals");
		expect(totals?.projects).toBe(2);
		expect(totals?.graphs).toBe(3);
		expect(totals?.frontier).toEqual({ ready: 3, blocked: 6, terminal: 9 });
		expect(totals?.nodes).toBe(18);
	});

	test("every item is stamped with the query id and its inputs", () => {
		const items = boardCorpusRollups([rollupInput("proj-a", "g-a1")], NOW_MS, 5);
		for (const item of items) {
			expect(item.query).toBe("corpus-rollups");
			expect(item.inputs).toEqual({ nowMs: NOW_MS, limit: 5 });
		}
	});

	test("the limit bounds project rows but the totals row always rides along", () => {
		const items = boardCorpusRollups(
			[rollupInput("proj-a", "g-a1"), rollupInput("proj-b", "g-b1"), rollupInput("proj-c", "g-c1")],
			NOW_MS,
			2,
		);
		expect(items.map((item) => item.project)).toEqual(["proj-a", "proj-b", null]);
		expect(items[2]?.graphs).toBe(3);
	});

	test("an empty corpus is one totals row over zero projects, not an error", () => {
		const items = boardCorpusRollups([], NOW_MS);
		expect(items).toHaveLength(1);
		expect(items[0]?.kind).toBe("corpus-totals");
		expect(items[0]?.projects).toBe(0);
		expect(items[0]?.graphs).toBe(0);
	});
});
