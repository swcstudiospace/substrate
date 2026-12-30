/** The source ports of batches 2 to 6: who they answer, and what they leave out of an answer. */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "../config.ts";
import type { GreptimeClient } from "../greptime.ts";
import { Substrate } from "../service.ts";
import { FakeLedger } from "../session-rollback.testkit.ts";
import { substrateSources } from "./sources.ts";

const OPERATOR_TOKEN = "operator-token-0123456789";
const PLAIN_TOKEN = "plain-token-0123456789abc";

function substrate(env: Record<string, string> = {}) {
	return new Substrate(loadConfig(env), { index: null, greptime: null, steering: { history: null, liveSessions: null } });
}

const sourcesOf = (made: Substrate, isOperator = false) => substrateSources(made, { surface: "omp", isOperator });

describe("operator ports", () => {
	test("a non-operator is refused without the service being read", async () => {
		const made = substrate();
		let reads = 0;
		made.listDeadLetters = () => {
			reads += 1;
			return { dead_letters: [], count: 0 };
		};
		const sources = sourcesOf(made);
		const refused = { ok: false, reason: "operator-required" } as const;
		expect(await sources.deadLetters(10)).toEqual(refused);
		expect(await sources.tokenInventory()).toEqual(refused);
		expect(await sources.flags()).toEqual(refused);
		expect(reads).toBe(0);
	});

	test("the token inventory counts tokens and never returns one", async () => {
		const made = substrate({ SUBSTRATE_TOKEN_OMP: `${OPERATOR_TOKEN} ${PLAIN_TOKEN}`, SUBSTRATE_OPERATOR_TOKENS: OPERATOR_TOKEN });
		const read = await sourcesOf(made, true).tokenInventory();
		expect(read).toEqual({ ok: true, data: [{ surface: "omp", tokens: 2, operator_tokens: 1 }] });
	});

	test("a server with no outbox has no backlog reading, not an empty one", async () => {
		expect(await sourcesOf(substrate(), true).outboxLag()).toEqual({ ok: false, reason: "outbox-not-configured" });
	});
});

describe("ledger events", () => {
	test("a scoped caller must name a granted repository", async () => {
		const made = substrate({ SUBSTRATE_REPO_SCOPES: JSON.stringify({ omp: ["o/granted"] }) });
		let reads = 0;
		made.queryEvents = async () => {
			reads += 1;
			return { events: [], count: 0, truncated: false };
		};
		const sources = sourcesOf(made);
		expect(await sources.events({})).toEqual({ ok: false, reason: "all-repos-not-granted" });
		expect(await sources.events({ repo: "o/private" })).toMatchObject({ ok: false });
		expect(reads).toBe(0);
	});

	test("an action filter passes the service's own validation to the ledger", async () => {
		const ledger = new FakeLedger();
		const made = new Substrate(loadConfig({}), { index: null, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
		expect(await sourcesOf(made).events({ action: "docs.canary" })).toMatchObject({ ok: true });
		expect(ledger.queries.at(-1)?.payloadPair).toEqual({ key: "action", value: "docs.canary" });
	});

	test("an event answers its named facts and none of the rest of its payload", async () => {
		const made = substrate();
		made.queryEvents = async () => ({
			events: [{ id: "e1", ts: "2026-03-01T00:00:00.000Z", surface: "grok-build", session_id: "s", graph_id: null, node_id: null, linear_identifier: null, step: null, repo: "o/r", branch: null, actor: "agent", kind: "tool.call", summary: "read", hash: "h", prev: null, payload: { tool: "read", outcome: "success", duration_ms: 12, private_note: "x" } }],
			count: 1,
			truncated: true,
		});
		const read = await sourcesOf(made).events({ repo: "o/r" });
		expect(read).toEqual({
			ok: true,
			partial: "window-full",
			data: [{ ts: "2026-03-01T00:00:00.000Z", surface: "grok-build", kind: "tool.call", session_id: "s", graph_id: null, node_id: null, repo: "o/r", summary: "read", action: null, outcome: "success", tool: "read", duration_ms: 12, recall5: null }],
		});
	});

	test("the nodes of an ungranted graph are refused", async () => {
		const made = substrate({ SUBSTRATE_REPO_SCOPES: JSON.stringify({ omp: ["o/granted"] }) });
		expect(await sourcesOf(made).graphNodes("g-unknown")).toEqual({ ok: false, reason: "repo-not-granted" });
	});
});

describe("recent memory", () => {
	test("forgotten entries and unreadable scopes are left out", async () => {
		const made = substrate({ SUBSTRATE_MEMORY_SCOPE_REGISTRY: JSON.stringify({ "repo:o/private": { kind: "repo", owner: "hermes" } }) });
		const entry = (id: string, scope: string) => ({ id, scope, kind: "fact", writer: "omp", text: "t", created: "2026-03-01T00:00:00.000Z", needs_reverification: false });
		// The port reads only these two index methods.
		Object.defineProperty(made, "index", {
			value: {
				memoryEntriesRecent: async () => [entry("kept", "global"), entry("gone", "global"), entry("held", "repo:o/private")],
				forgottenEntryIds: async () => new Set(["gone"]),
			},
		});
		const read = await sourcesOf(made).recentMemory(10);
		expect(read.ok && read.data.map((found) => found.id)).toEqual(["kept"]);
	});
});
