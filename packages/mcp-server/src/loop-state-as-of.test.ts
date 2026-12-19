import { describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { loadConfig } from "./config.ts";
import type { LoopTransition } from "./loop-graph.ts";
import { assembleAsOf, diffStates, eventsInCut, parseCut, stateAsOf } from "./loop-state-as-of.ts";
import { createMcpServer } from "./mcp.ts";
import { REPO_REGISTRY_ENV, REPO_SCOPES_ENV } from "./repo-scope.ts";
import { Substrate } from "./service.ts";

const NOW = Date.parse("2026-12-19T12:00:00.000Z");
let key = 0;
function tr(node: string, seq: number, from: string, to: string, ts: string, phase = "execute"): LoopTransition {
	key += 1;
	return { graph_id: "g1", node_id: node, from_state: from, to_state: to, phase, correlation_id: "run-1", actor: "agent", evidence_refs: [], idempotency_key: `k${key}`, wall_ts: ts, seq, schema_version: "1", inferred: false } as LoopTransition;
}
const events = [
	tr("A", 1, "new", "running", "2026-12-19T01:00:00.000Z"),
	tr("B", 2, "new", "running", "2026-12-19T02:00:00.000Z"),
	tr("A", 3, "running", "verifying", "2026-12-19T03:00:00.000Z", "verify"),
	tr("A", 4, "verifying", "done", "2026-12-19T04:00:00.000Z", "verify"),
	tr("B", 5, "running", "done", "2026-12-19T05:00:00.000Z"),
];

describe("parseCut", () => {
	test("exactly one of as_of or as_of_seq; an ISO instant not in the future; a non-negative integer", () => {
		expect(parseCut({ as_of: "2026-12-19T03:30:00Z" }, NOW)).toMatchObject({ ok: true, value: { basis: "ts", value: "2026-12-19T03:30:00.000Z" } });
		expect(parseCut({ as_of_seq: 3 }, NOW)).toEqual({ ok: true, value: { basis: "seq", value: 3 } });
		for (const bad of [{}, { as_of: "2026-12-19T03:30:00Z", as_of_seq: 3 }, { as_of: "yesterday" }, { as_of: "2027-01-01T00:00:00Z" }, { as_of_seq: -1 }, { as_of_seq: 1.5 }, { as_of_seq: "3" }]) {
			expect(parseCut(bad, NOW).ok).toBe(false);
		}
	});
});

describe("state as of a cut", () => {
	test("a seq cut folds exactly the transitions up to it", () => {
		const at = stateAsOf(events, { basis: "seq", value: 3 });
		expect(at.nodes).toEqual([{ node_id: "A", state: "verifying", phase: "verify" }, { node_id: "B", state: "running", phase: "execute" }]);
		expect(at.through_seq).toBe(3);
		expect(at.events_in_cut).toBe(3);
	});
	test("a timestamp cut is inclusive and ignores events with an unreadable time", () => {
		const bad = tr("C", 6, "new", "running", "not-a-time");
		const cut = parseCut({ as_of: "2026-12-19T04:00:00Z" }, NOW);
		if (!cut.ok) throw new Error("cut");
		expect(eventsInCut([...events, bad], cut.value).map((event) => event.seq)).toEqual([1, 2, 3, 4]);
		expect(stateAsOf(events, cut.value).nodes.find((node) => node.node_id === "A")?.state).toBe("done");
	});
	test("a cut before the first event is empty, and the state does not depend on input order", () => {
		expect(stateAsOf(events, { basis: "seq", value: 0 })).toEqual({ nodes: [], through_seq: null, events_in_cut: 0 });
		expect(stateAsOf([...events].reverse(), { basis: "seq", value: 3 })).toEqual(stateAsOf(events, { basis: "seq", value: 3 }));
	});
});

describe("diffStates", () => {
	test("names each node whose state changed, with null for a node absent on one side", () => {
		const a = stateAsOf(events, { basis: "seq", value: 2 }).nodes;
		const b = stateAsOf(events, { basis: "seq", value: 5 }).nodes;
		expect(diffStates(a, b)).toEqual([{ node_id: "A", from: "running", to: "done" }, { node_id: "B", from: "running", to: "done" }]);
		expect(diffStates([], a)).toEqual([{ node_id: "A", from: null, to: "running" }, { node_id: "B", from: null, to: "running" }]);
		expect(diffStates(b, b)).toEqual([]);
	});
});

describe("assembleAsOf", () => {
	test("answers the cut with its basis, and a diff from compare_to", () => {
		const reply = assembleAsOf("g1", events, false, 0, { as_of_seq: 5, compare_to: { as_of_seq: 2 } }, NOW);
		expect(reply).toMatchObject({ ok: true, body: { graph_id: "g1", cut: { basis: "seq", value: 5, through_seq: 5 }, diff: { from: { basis: "seq", value: 2 } } } });
		const changes = reply.ok ? (reply.body.diff as { changes: unknown[] }).changes : [];
		expect(changes).toHaveLength(2);
	});
	test("an invalid cut or compare_to is refused typed; a truncated fetch is unavailable, never answered from a partial window", () => {
		expect(assembleAsOf("g1", events, false, 0, {}, NOW)).toMatchObject({ ok: false, error: "as-of-invalid" });
		expect(assembleAsOf("g1", events, false, 0, { as_of_seq: 1, compare_to: { as_of: "nope" } }, NOW)).toMatchObject({ ok: false, error: "as-of-invalid" });
		expect(assembleAsOf("g1", events, true, 0, { as_of_seq: 1 }, NOW)).toMatchObject({ ok: false, error: "as-of-unavailable" });
	});
});

// ── graph_state_as_of through a real MCP client ─────────────────────────────

/** A ledger row carrying one transition, with an idempotency key the parser accepts. */
const ledgerRow = (event: LoopTransition) => ({ payload: { ...event, action: "loop.transition", idempotency_key: `loop:asof:${event.seq}` } });

async function connect(env: Record<string, string>, surface: "omp" | "claude-code" = "omp") {
	const graphReads: string[] = [];
	const index = {
		getGraph: async (graphId: string) => {
			graphReads.push(graphId);
			return graphId === "g1" ? { graph_id: "g1", repo: "owner/b", nodes: [], steps: [], edges: [] } : null;
		},
		liveSessions: () => null,
	};
	const substrate = new Substrate(loadConfig(env), { index: index as never, greptime: null });
	const ledger = spyOn(substrate, "queryEventsFor");
	const server = createMcpServer(substrate, surface);
	const client = new Client({ name: "substrate-test", version: "0.0.0" });
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
	await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
	const call = async (args: Record<string, unknown>) => {
		const result = await client.callTool({ name: "graph_state_as_of", arguments: args });
		const text = (result.content as Array<{ text?: string }>)[0]?.text ?? "";
		return { isError: result.isError === true, body: JSON.parse(text) as Record<string, unknown> };
	};
	return { call, ledger, graphReads };
}

describe("graph_state_as_of handler", () => {
	test("with the flag off it answers as-of-disabled before the graph or the ledger is read", async () => {
		const w = await connect({});
		expect(await w.call({ graph_id: "g1", as_of_seq: 1 })).toEqual({ isError: true, body: { error: "as-of-disabled", problem: "graph_state_as_of needs SUBSTRATE_RECALL_AS_OF=on" } });
		expect(w.graphReads).toEqual([]);
		expect(w.ledger).not.toHaveBeenCalled();
	});

	test("a graph whose repository is not granted is refused by scopedGraphRefusal, and the ledger is not read", async () => {
		const env = {
			SUBSTRATE_RECALL_AS_OF: "on",
			[REPO_REGISTRY_ENV]: JSON.stringify({ "owner/a": { checkouts: [mkdtempSync(join(tmpdir(), "asof-a-"))], worktrees: [] }, "owner/b": { checkouts: [mkdtempSync(join(tmpdir(), "asof-b-"))], worktrees: [] } }),
			[REPO_SCOPES_ENV]: JSON.stringify({ "claude-code": ["owner/a"] }),
		};
		const w = await connect(env, "claude-code");
		const reply = await w.call({ graph_id: "g1", as_of_seq: 1 });
		expect(reply).toMatchObject({ isError: true, body: { error: "repo-not-granted" } });
		expect(w.ledger).not.toHaveBeenCalled();
	});

	test("a ledger that could not answer is as-of-unavailable", async () => {
		const w = await connect({ SUBSTRATE_RECALL_AS_OF: "on" });
		w.ledger.mockResolvedValue({ ok: true, result: { events: [], count: 0, truncated: false, error: "ledger down" } } as never);
		expect(await w.call({ graph_id: "g1", as_of_seq: 1 })).toMatchObject({ isError: true, body: { error: "as-of-unavailable" } });
	});

	test("a cut is folded from the ledger rows, and a refused transition row is counted in skipped_transitions", async () => {
		const w = await connect({ SUBSTRATE_RECALL_AS_OF: "on" });
		const rows = [...events.map(ledgerRow), { payload: { action: "loop.transition", graph_id: "g1", junk: true } }];
		w.ledger.mockResolvedValue({ ok: true, result: { events: rows, count: rows.length, truncated: false } } as never);
		const reply = await w.call({ graph_id: "g1", as_of_seq: 3 });
		expect(reply.isError).toBe(false);
		expect(reply.body).toMatchObject({ graph_id: "g1", cut: { basis: "seq", value: 3, through_seq: 3 }, events_in_cut: 3, skipped_transitions: 1 });
		expect(reply.body.nodes).toEqual([{ node_id: "A", state: "verifying", phase: "verify" }, { node_id: "B", state: "running", phase: "execute" }]);
	});
});
