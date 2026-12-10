/**
 * F40: `requiresIncompleteHeldCount` proven against a real Postgres — held node
 * with an incomplete requires predecessor counts; completing the predecessor,
 * releasing the hold, or a gated_by edge does not. Skips unless a database is
 * given, like its sibling live suites:
 * G48: `gateOpenHeldCount` counts that same gated held node, completing its
 * gating predecessor clears it, and a gated_by edge never counts in either
 * requires-incomplete reading.
 *
 *     SUBSTRATE_TEST_PG_URL=postgres://… bun test index-store.edges
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { IndexStore } from "./index-store.ts";
import { defined } from "./test-support.ts";

const PG_URL = process.env.SUBSTRATE_TEST_PG_URL?.trim();
const GRAPH = `ut-edgetest-${Date.now().toString(36)}`;

let a: IndexStore;

const describeLive = PG_URL ? describe : describe.skip;

describeLive("requires-incomplete held count against a live index", () => {
	beforeAll(async () => {
		a = new IndexStore(defined(PG_URL, "SUBSTRATE_TEST_PG_URL"));
		await a.migrate();
	});

	afterAll(async () => {
		if (!PG_URL) return;
		await a.registerGraph({ graph_id: GRAPH }).catch(() => undefined);
		await a.close().catch(() => undefined);
	});

	test("held node with incomplete requires predecessor counts once; completing it clears", async () => {
		await a.registerGraph({
			graph_id: GRAPH,
			repo: "swcstudiospace/agent-substrate",
			nodes: [{ node_id: "dep" }, { node_id: "held" }, { node_id: "gated" }],
			edges: [
				{ from_node: "held", to_node: "dep", kind: "requires" },
				{ from_node: "gated", to_node: "dep", kind: "gated_by" },
			],
		});
		const before = await a.requiresIncompleteHeldCount();
		await a.claimNode(GRAPH, "held", "grok-bot", "sess-1", "grok-bot", 3600);
		await a.claimNode(GRAPH, "gated", "grok-bot", "sess-2", "grok-bot", 3600);
		expect(await a.requiresIncompleteHeldCount()).toBe(before + 1);

		// Completing the predecessor clears the held node's count.
		await a.registerGraph({ graph_id: GRAPH, nodes: [{ node_id: "dep", state: "completed" }] });
		expect(await a.requiresIncompleteHeldCount()).toBe(before);

		// Re-opening the predecessor counts again; releasing the hold clears.
		await a.registerGraph({ graph_id: GRAPH, nodes: [{ node_id: "dep", state: "started" }] });
		expect(await a.requiresIncompleteHeldCount()).toBe(before + 1);
		await a.releaseNode(GRAPH, "held", { force: true }, null);
		expect(await a.requiresIncompleteHeldCount()).toBe(before);
	});

	test("G48: gated held node counts in gateOpenHeldCount only; completing the gating predecessor clears it", async () => {
		await a.registerGraph({
			graph_id: GRAPH,
			nodes: [{ node_id: "g2dep" }, { node_id: "g2held" }],
			edges: [{ from_node: "g2held", to_node: "g2dep", kind: "gated_by" }],
		});
		const gateBefore = await a.gateOpenHeldCount();
		const requiresBefore = await a.requiresIncompleteHeldCount();
		await a.claimNode(GRAPH, "g2held", "grok-bot", "sess-g48", "grok-bot", 3600);
		expect(await a.gateOpenHeldCount()).toBe(gateBefore + 1);
		// A gated_by edge never counts as requires-incomplete (F40's method).
		expect(await a.requiresIncompleteHeldCount()).toBe(requiresBefore);

		// Completing the gating predecessor clears the gate-open count.
		await a.registerGraph({ graph_id: GRAPH, nodes: [{ node_id: "g2dep", state: "completed" }] });
		expect(await a.gateOpenHeldCount()).toBe(gateBefore);
		expect(await a.requiresIncompleteHeldCount()).toBe(requiresBefore);
	});
});
