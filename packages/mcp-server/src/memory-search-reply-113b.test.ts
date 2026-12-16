/**
 * The `memory_search` reply through the MCP handler (MF10, MF6): with SUBSTRATE_RECALL_CAUSAL and SUBSTRATE_RECALL_FEEDBACK on,
 * the reply carries `because` and `recall_id`; with both off, the reply text is the one captured from the code before this lane
 * (fixtures/memory-search-flags-off.golden.txt). Set CAPTURE_GOLDEN=1 to write that golden from the current run, and only do so
 * from a tree that predates the lane.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { eventHash } from "./event.ts";
import { loadConfig } from "./config.ts";
import { createMcpServer } from "./mcp.ts";
import { Substrate } from "./service.ts";
import type { SubstrateEvent } from "./types.ts";

const GOLDEN = join(import.meta.dir, "..", "fixtures", "memory-search-flags-off.golden.txt");
const REQUEST = { query: "lease", scope: "repo:acme/widgets", limit: 5 };

/** A ledger event with its stored hash computed from its content, as the ledger writes it. */
function sealed(id: string, prev: string | null): SubstrateEvent {
	const body: Omit<SubstrateEvent, "hash"> = {
		id,
		ts: "2026-12-01T00:00:00.000Z",
		surface: "claude-code",
		session_id: "s1",
		graph_id: null,
		node_id: null,
		linear_identifier: null,
		step: null,
		repo: "agent-substrate",
		branch: null,
		actor: "agent",
		kind: "prompt",
		summary: `summary of ${id}`,
		payload: {},
		prev,
	};
	return { ...body, hash: eventHash(body) };
}

/** The row shape Greptime returns: epoch-millis ts and a JSON payload string, which `rowToEvent` maps back. */
function asRow(event: SubstrateEvent): Record<string, unknown> {
	return { ...event, ts: Date.parse(event.ts), payload: JSON.stringify(event.payload) };
}

/** A ledger reader over fixed events; the decision read finds nothing, so only the prev hops are walked. */
function ledgerOver(events: readonly SubstrateEvent[]) {
	return {
		readEvent: async (id: string) => {
			const event = events.find((candidate) => candidate.id === id);
			return event === undefined ? null : asRow(event);
		},
		eventRowByHash: async (hash: string) => {
			const event = events.find((candidate) => candidate.hash === hash);
			return event === undefined ? null : asRow(event);
		},
		andaDecisionLink: async () => null,
	};
}

/** An index stub with one entry that names a source event, and a recall store that accepts writes. */
function indexWithEntry() {
	const entry = { id: "mem_1", scope: "repo:acme/widgets", kind: "fact", text: "lease held by the outbox", created: "2026-10-01T00:00:00.000Z", source_event: "e2" };
	return {
		searchMemory: async () => [entry],
		searchMemoryPage: async () => ({ entries: [entry], next: null }),
		recordRecallIssued: async () => undefined,
	};
}

async function connect(env: Record<string, string>, greptime: unknown) {
	const substrate = new Substrate(loadConfig(env), { index: indexWithEntry() as never, greptime: greptime as never, steering: { history: null, liveSessions: null } });
	const server = createMcpServer(substrate, "omp");
	const client = new Client({ name: "substrate-test", version: "0.0.0" });
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
	await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
	return client;
}

/** The tool's text reply, exactly as the client receives it. */
async function searchText(client: Client): Promise<string> {
	const result = await client.callTool({ name: "memory_search", arguments: REQUEST });
	const content = result.content as Array<{ type: string; text?: string }>;
	return content[0]?.text ?? "";
}

describe("memory_search reply through the MCP handler", () => {
	const e1 = sealed("e1", null);
	const e2 = sealed("e2", e1.hash);

	test("flags on: the reply carries the because lines of the verified chain and a recall_id", async () => {
		const client = await connect({ SUBSTRATE_RECALL_CAUSAL: "on", SUBSTRATE_RECALL_FEEDBACK: "on" }, ledgerOver([e1, e2]));
		const reply = JSON.parse(await searchText(client)) as { because?: unknown; recall_id?: unknown; entries: Array<{ id: string }> };
		expect(reply.entries.map((entry) => entry.id)).toEqual(["mem_1"]);
		expect(reply.because).toEqual(["because: event e2 -> event e1"]);
		expect(typeof reply.recall_id).toBe("string");
		expect(reply.recall_id).not.toBe("");
	});

	test("flags off: the reply text is byte-identical to the one captured before this lane", async () => {
		const client = await connect({}, ledgerOver([e1, e2]));
		const text = await searchText(client);
		if (process.env.CAPTURE_GOLDEN === "1") writeFileSync(GOLDEN, text);
		expect(existsSync(GOLDEN)).toBe(true);
		expect(text).toBe(readFileSync(GOLDEN, "utf8"));
	});

	test("flags off: the reply carries neither because nor recall_id", async () => {
		const client = await connect({}, ledgerOver([e1, e2]));
		const reply = JSON.parse(await searchText(client)) as Record<string, unknown>;
		expect(reply).not.toHaveProperty("because");
		expect(reply).not.toHaveProperty("recall_id");
	});
});
