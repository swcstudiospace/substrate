/**
 * The greptime leg at the search seam (MF7). A served entry that carries a graph id is what lets the leg read that graph's events; the leg
 * offers only the caller's own surface's events that name a query term. Off, it reads nothing.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import { Substrate } from "./service.ts";

type Row = Record<string, unknown>;

/** A served entry: the leg needs only its id, its text and the graph it belongs to. */
function served(id: string, text: string, graphId: string | undefined): never {
	return (graphId === undefined ? { id, text } : { id, text, graph_id: graphId }) as never;
}

/** A ledger whose graph reads answer from `rowsByGraph`; the other reads are inert. */
function ledgerWith(rowsByGraph: Record<string, Row[]>) {
	const reads: string[] = [];
	return {
		reads,
		greptime: {
			ensureAppendMode: async () => true,
			lastHash: async (): Promise<string | null> => null,
			insertEvent: async () => {},
			queryEvents: async () => [],
			readEvents: async () => [],
			graphChainLeafHours: async () => [],
			graphIngest: async () => [],
			firstIngestMs: async () => null,
			readRecentEvents: async (column: "session_id" | "graph_id", value: string, limit: number) => {
				reads.push(`${column}:${value}`);
				return (rowsByGraph[value] ?? []).slice(0, limit);
			},
		},
	};
}

/** An index that serves the given entries whatever the query. The constructor asks it for live sessions; this search has none. */
function indexServing(entries: never[]) {
	return { searchMemory: async () => entries, liveSessions: () => null };
}

function substrateWith(env: Record<string, string>, index: unknown, greptime: unknown): Substrate {
	return new Substrate(loadConfig(env), { index: index as never, greptime: greptime as never });
}

const ROWS: Row[] = [
	{ id: "ev-1", ts: "2026-12-16T10:00:00Z", kind: "note", surface: "omp", node_id: null, summary: "deploy window moved to Friday" },
	{ id: "ev-2", ts: "2026-12-16T09:00:00Z", kind: "note", surface: "claude", node_id: null, summary: "deploy window moved to Monday" },
];

describe("the greptime leg in memory search (MF7)", () => {
	test("off: a search over a graph's entries reads no graph events and serves no greptime hit", async () => {
		const { greptime, reads } = ledgerWith({ g1: ROWS });
		const substrate = substrateWith({}, indexServing([served("m1", "deploy freeze notes", "g1")]), greptime);
		const reply = await substrate.searchMemory("deploy", "graph:g1", 10, false, "omp");
		expect(reply.derived.filter((hit) => hit.bank === "greptime")).toEqual([]);
		expect(reads).toEqual([]);
	});

	test("on: offers only this surface's events of a served graph that name a query term", async () => {
		const { greptime } = ledgerWith({ g1: ROWS });
		const substrate = substrateWith({ SUBSTRATE_RECALL_GREPTIME: "on" }, indexServing([served("m1", "deploy freeze notes", "g1")]), greptime);
		const reply = await substrate.searchMemory("deploy", "graph:g1", 10, false, "omp");
		const hits = reply.derived.filter((hit) => hit.bank === "greptime");
		expect(hits.map((hit) => hit.id)).toEqual(["ev-1"]);
		expect(hits[0]?.text).toBe("deploy window moved to Friday");
	});

	test("on: a search whose served entries carry no graph reads nothing", async () => {
		const { greptime, reads } = ledgerWith({ g1: ROWS });
		const substrate = substrateWith({ SUBSTRATE_RECALL_GREPTIME: "on" }, indexServing([served("m2", "deploy notes", undefined)]), greptime);
		const reply = await substrate.searchMemory("deploy", undefined, 10, false, "omp");
		expect(reply.derived.filter((hit) => hit.bank === "greptime")).toEqual([]);
		expect(reads).toEqual([]);
	});
});
