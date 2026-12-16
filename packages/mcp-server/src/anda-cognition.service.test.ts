/**
 * The Anda cognition switches at the service seam (v1.17 phase 114): with every switch off, the substrate reads and writes
 * nothing for attention, graph state or lane outcomes; with each switch on, its path reaches the Nexus. A refused Nexus
 * write is logged once with its named reason. Runs against the recording {@link AndaFake}; no network.
 */
import { describe, expect, spyOn, test } from "bun:test";
import { AndaFake } from "./anda-fake.ts";
import { loadConfig } from "./config.ts";
import { Substrate } from "./service.ts";

const SURFACE_SPACE = "sub-claude-code";
const NOW = Date.parse("2026-12-16T12:00:00.000Z");

function substrateOver(fake: AndaFake, env: Record<string, string>): Substrate {
	return new Substrate(loadConfig({ ANDA_NEXUS_URL: "http://127.0.0.1:8399", SUBSTRATE_ANDA: "shadow", ...env }), {
		index: null,
		greptime: null,
		andaFetch: fake.fetch,
	});
}

const CLAIM = { surface: "claude-code", graphId: "g-7", nodeId: "n-3" };
const GRAPH_CLAIM = { kind: "graph_claim" as const, graphId: "g-7", nodeId: "n-3", surface: "claude-code", summary: "claimed" };

describe("Anda cognition switches at the service seam (phase 114)", () => {
	test("all three switches off: no attention read, no graph observation, no lane observation, no Nexus request", async () => {
		const fake = new AndaFake();
		fake.provision(SURFACE_SPACE);
		const substrate = substrateOver(fake, {});

		expect(await substrate.attentionDirectives("claude-code", { nowMs: NOW, horizonMs: 0 })).toEqual([]);
		expect(await substrate.observeGraph(GRAPH_CLAIM)).toBe(false);
		expect(await substrate.settleLane(CLAIM, "done", "merged")).toBe(false);
		expect(fake.requests).toEqual([]);
	});

	test("the attention switch on: the surface's overdue commitment is read, scored and returned as a due commitment", async () => {
		const fake = new AndaFake();
		fake.seedCommitment(SURFACE_SPACE, { name: "ship the ranking", summary: "ship it", dueAt: "2026-12-15T00:00:00.000Z" });
		const substrate = substrateOver(fake, { SUBSTRATE_ANDA_ATTENTION: "on" });

		const directives = await substrate.attentionDirectives("claude-code", { nowMs: NOW, horizonMs: 0 });

		expect(directives.map((directive) => [directive.kind, directive.due, directive.score])).toEqual([["commitment", true, 3]]);
	});

	test("the attention switch on: a graph claim is observed as its commitment in the surface's space", async () => {
		const fake = new AndaFake();
		fake.provision(SURFACE_SPACE);
		const substrate = substrateOver(fake, { SUBSTRATE_ANDA_ATTENTION: "on" });

		expect(await substrate.observeGraph(GRAPH_CLAIM)).toBe(true);
		expect(fake.requests.some((request) => request.path === "/kip")).toBe(true);
	});

	test("a refused graph write is logged once, with the named reason and no secret", async () => {
		const fake = new AndaFake();
		fake.provision(SURFACE_SPACE);
		const substrate = substrateOver(fake, { SUBSTRATE_ANDA_ATTENTION: "on" });
		const stderr = spyOn(process.stderr, "write").mockImplementation(() => true);
		fake.failNext(1, "http500");

		expect(await substrate.observeGraph(GRAPH_CLAIM)).toBe(false);

		const lines = stderr.mock.calls.map((call) => String(call[0])).filter((line) => line.includes("graph_claim"));
		expect(lines).toHaveLength(1);
		expect(lines[0]).toBe("[substrate] anda graph graph_claim g-7 node n-3 not observed: unavailable\n");
		stderr.mockRestore();
	});

	test("the playbook switch on: a settled lane outcome is observed in the surface's space, and a refusal is logged once", async () => {
		const fake = new AndaFake();
		fake.provision(SURFACE_SPACE);
		const substrate = substrateOver(fake, { SUBSTRATE_ANDA_PLAYBOOK: "on" });

		expect(await substrate.settleLane(CLAIM, "done", "merged")).toBe(true);
		expect(fake.requests.some((request) => request.path === "/kip")).toBe(true);

		const stderr = spyOn(process.stderr, "write").mockImplementation(() => true);
		fake.failNext(1, "http500");
		expect(await substrate.settleLane(CLAIM, "failed", "tests red")).toBe(false);
		expect(stderr.mock.calls.filter((call) => String(call[0]).includes("lane g-7 node n-3 failed outcome"))).toHaveLength(1);
		stderr.mockRestore();
	});
});
