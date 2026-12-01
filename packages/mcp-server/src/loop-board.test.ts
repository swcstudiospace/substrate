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
	boardAnchorBacklog,
	boardHotNodes,
	boardIngestLag,
	boardNode,
	boardSlowestGates,
	boardStuckNodes,
	type BoardNode,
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
