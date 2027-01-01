/** The MCP `instructions`: who receives them, and that every recipe in them runs as a plain surface. */
import { expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { loadConfig } from "../../config.ts";
import { receiptId } from "../contracts.ts";
import { eventHash } from "../../event.ts";
import { BUDGET_SET_ACTION, budgetSessionOf } from "../../loop-budget.ts";
import { createMcpServer } from "../../mcp.ts";
import { Substrate } from "../../service.ts";
import type { GraphView, SubstrateEvent, Surface } from "../../types.ts";
import type { RepoSource } from "../features/core/repo.ts";
import { budgetModules } from "../features/core/budget.ts";
import { leaseModules } from "../features/core/lease.ts";
import { OPERATIONS_MODULES } from "../features/operations/index.ts";
import { regionLease } from "../features/swarm/regions.ts";
import { ULTRATHINK_MODULES } from "../features/ultrathink/index.ts";
import { testHarness } from "./testing.ts";
import { dataplaneInstructions } from "./tools.ts";
import { WRITER_FIELD, type Actor, type Outcome } from "./types.ts";

async function instructionsFor(surface: Surface): Promise<string | undefined> {
	const substrate = new Substrate(loadConfig({ SUBSTRATE_DATAPLANE: "1" }), { index: null, greptime: null });
	const server = createMcpServer(substrate, surface);
	const [near, far] = InMemoryTransport.createLinkedPair();
	const client = new Client({ name: "test", version: "1" });
	await Promise.all([server.connect(far), client.connect(near)]);
	const instructions = client.getInstructions();
	await client.close();
	await substrate.drainPendingEvents(0, { abandon: true });
	return instructions;
}

test("an omp session is told about the data plane at initialize; a guest is not", async () => {
	expect(await instructionsFor("omp")).toContain("dataplane_describe");
	expect(await instructionsFor("guest-01")).toBeUndefined();
});

test("the instructions stay short, and name only what this process runs", () => {
	expect(dataplaneInstructions({ runs: () => true }, true).length).toBeLessThan(1500);
	const coreOnly = dataplaneInstructions({ runs: (surface) => surface === "core" }, false);
	expect(coreOnly).toContain("CF-CORE-16");
	expect(coreOnly).not.toMatch(/CF-(SWARM|OPERATIONS|ULTRATHINK)|loop_budget_set/);
});

const omp: Actor = { surface: "omp", isOperator: false, isServer: false };
const codex: Actor = { surface: "codex", isOperator: false, isServer: false };
const REPO = "owner/name";
const PLAN = "ut-plan-0000000a";

function ledgered(fields: Partial<SubstrateEvent> & Pick<SubstrateEvent, "id" | "surface" | "kind" | "payload">): SubstrateEvent {
	const unsigned = {
		ts: new Date().toISOString(),
		session_id: null,
		graph_id: null,
		node_id: null,
		linear_identifier: null,
		step: null,
		repo: null,
		branch: null,
		actor: "agent" as const,
		summary: fields.id,
		prev: null,
		...fields,
		payload: { ...fields.payload, [WRITER_FIELD]: fields.surface },
	};
	return { ...unsigned, hash: eventHash(unsigned) };
}

function done(outcome: Outcome) {
	if (!outcome.ok) throw new Error(`${outcome.code}: ${outcome.error}`);
	return outcome.record;
}

test("every recipe runs on the real modules as a plain surface", async () => {
	const ledger = [
		ledgered({ id: "limit", surface: "omp", kind: "note", session_id: budgetSessionOf(PLAN), graph_id: PLAN, payload: { action: BUDGET_SET_ACTION, scope: "loop", max_tokens: 1000, max_cost_usd: null, max_wall_s: null } }),
		ledgered({ id: "call", surface: "omp", kind: "tool.call", session_id: "s1", graph_id: PLAN, payload: { action: "tool.receipt", call_id: "c1", tool: "bash", outcome: "ok", started_at: new Date().toISOString(), duration_ms: 5, args_digest: "a".repeat(64), args_keys: ["command"] } }),
	];
	const repo: Pick<RepoSource, "exists"> = { exists: async () => true };
	const harness = testHarness([regionLease, ...leaseModules(() => repo as RepoSource), ...budgetModules, ...OPERATIONS_MODULES, ...ULTRATHINK_MODULES], {
		ledger,
		substrate: { getGraph: async () => ({ graph_id: PLAN, repo: null, surface: "omp", nodes: [], steps: [], edges: [] }) as unknown as GraphView },
	});

	const region = (taskId: string, sessionId: string, pathPrefix: string) => ({ taskId, sessionId, host: "vps", repo: REPO, regions: [{ pathPrefix, mode: "write" }], ttlSeconds: 600 });
	const claim = done(await harness.create(omp, "CF-SWARM-20", region("t1", "s1", "src/x")));
	expect(claim.state).toBe("held");
	const second = done(await harness.create(codex, "CF-SWARM-20", region("t2", "s2", "src/x/a.ts")));
	expect(second).toMatchObject({ state: "contended", data: { blockedBy: [claim.key] } });
	expect(done(await harness.act(omp, "CF-SWARM-20", claim.key, "release")).state).toBe("released");

	const offer = done(await harness.create(omp, "CF-CORE-16", { runId: "run-1", packetDigest: "b".repeat(64), repo: REPO, toRole: "reviewer", members: ["codex"], artefacts: [{ path: "a.ts", commit: "c".repeat(40) }] }));
	done(await harness.act(codex, "CF-CORE-16", offer.key, "claim", { sessionId: "s2", role: "reviewer" }));
	expect(done(await harness.act(codex, "CF-CORE-16", offer.key, "accept", { sessionId: "s2" })).state).toBe("accepted");

	expect(await harness.query(omp, "CF-OPERATIONS-05", "check", { tag: "v1" })).toMatchObject({ ok: true, result: { frozen: false } });
	expect((await harness.query(omp, "CF-OPERATIONS-01", "current", { host: "vps" })).ok).toBe(true);

	const criterion = done(await harness.create(omp, "CF-ULTRATHINK-15", { planSessionId: PLAN, criterion: "the parser rejects empty input", repo: REPO }));
	done(await harness.act(omp, "CF-ULTRATHINK-15", criterion.key, "claim", { receipts: [receiptId("omp", "s1", "c1")], sessionId: "s1" }));
	expect(done(await harness.act(codex, "CF-ULTRATHINK-15", criterion.key, "prove")).state).toBe("proven");

	const finding = done(await harness.create(codex, "CF-ULTRATHINK-13", { reviewId: "r1", findingKey: "f1", severity: "high", author: "omp", path: "a.ts", startLine: 1, endLine: 2, repo: REPO }));
	expect(done(await harness.act(omp, "CF-ULTRATHINK-13", finding.key, "dispute", { rebuttal: "the input is validated upstream" })).state).toBe("disputed");

	const reserved = done(await harness.create(omp, "CF-CORE-14", { runId: "run-1", ordinal: 1, poolKey: PLAN, tokens: 500 }));
	expect((await harness.features.get("CF-CORE-14", reserved.key))?.state).toBe("reserved");
	expect(done(await harness.act(omp, "CF-CORE-14", reserved.key, "settle", { used: 400 })).state).toBe("settled");
});
