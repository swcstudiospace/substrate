/** The loops, planning and governance hooks in the server: the court's reserved records and notes. */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import { MemoryFeatureStore } from "./dataplane/engine/memory-store.ts";
import type { GreptimeClient } from "./greptime.ts";
import { reservedActionOf } from "./reserved-actions.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

const write = (env: Record<string, string>) =>
	new Substrate(loadConfig(env), { index: null, greptime: null }).writeMemory(
		{ scope: "global", kind: "decision", subject: " Court:Precedent:ct_1", text: "claim two wins", writer: "omp" },
		"omp",
	);

describe("governance wiring", () => {
	test("a court subject is refused to every door while the governance surface runs, and only then", async () => {
		expect((await write({ SUBSTRATE_DATAPLANE: "on" })).reason).toBe("subject.reserved");
		expect((await write({})).reason).toBe("store.unavailable");
		expect((await write({ SUBSTRATE_DATAPLANE: "on", SUBSTRATE_DATAPLANE_SURFACES: "memory" })).reason).toBe("store.unavailable");
	});

	test("the server's court, segment and dependency notes cannot be emitted by a client", () => {
		for (const action of ["court.ruled", "loops.checkpoint.segment", "loops.dependency.notice"]) expect(reservedActionOf({ action })).toBe(action);
	});
});

function server(env: Record<string, string>, index: Record<string, unknown>) {
	const ledger = new FakeLedger();
	const substrate = new Substrate(loadConfig(env), { index: { ...index, close: async () => {} } as never, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
	return { substrate, ledger };
}

describe("loop dependency claim gate wiring", () => {
	const graphs: Record<string, Record<string, string>> = { a: { "a/execute": "started" }, b: { "b/execute": "started" } };
	const world = () => {
		const store = new MemoryFeatureStore();
		return server(
			{ SUBSTRATE_DATAPLANE: "on", SUBSTRATE_LOOP_DEPENDENCIES: "enforce" },
			{
				featureStore: () => store,
				featureSql: () => null,
				getGraph: async (id: string) => (graphs[id] === undefined ? null : { graph_id: id, repo: null, nodes: Object.entries(graphs[id] ?? {}).map(([node_id, state]) => ({ graph_id: id, node_id, state })), edges: [] }),
			},
		);
	};
	const input = { graph_id: "a", node_id: "a/execute", on_graph: "b", on_node: "b/execute" };
	const claim = async (substrate: Substrate): Promise<string | undefined> => {
		const gates = substrate as unknown as {
			surfaceContext(surface: string): unknown;
			loopHoldClaimCheck(context: unknown, node: unknown, surface: string, session: string, caller: string): Promise<{ refused?: { reason: string } }>;
		};
		const node = { graph_id: "a", node_id: "a/execute", claimed_by: null, claim_session: null, lease_expires_at: null };
		return (await gates.loopHoldClaimCheck(gates.surfaceContext("loops"), node, "omp", "s1", "omp")).refused?.reason;
	};

	test("a dependency removed and declared again holds the claim again", async () => {
		const { substrate } = world();
		expect((await substrate.loopDependencyDeclareReply({ surface: "omp" }, input)).status).toBe(200);
		expect(await claim(substrate)).toBe("loop-dependency-held");
		expect((await substrate.loopDependencyDeclareReply({ surface: "omp" }, { ...input, remove: true })).status).toBe(200);
		expect(await claim(substrate)).toBeUndefined();
		expect((await substrate.loopDependencyDeclareReply({ surface: "omp" }, input)).status).toBe(200);
		expect(await claim(substrate)).toBe("loop-dependency-held");
	});

	test("another surface cannot remove a dependency", async () => {
		const { substrate } = world();
		await substrate.loopDependencyDeclareReply({ surface: "omp" }, input);
		expect((await substrate.loopDependencyDeclareReply({ surface: "cursor" }, { ...input, remove: true })).status).toBe(403);
		expect(await claim(substrate)).toBe("loop-dependency-held");
	});
});

describe("server ledger wiring", () => {
	test("a forget of more than 50 entries records every id before its forget note", async () => {
		const ids = Array.from({ length: 60 }, (_, at) => `mem_${String(at).padStart(3, "0")}`);
		const { substrate, ledger } = server(
			{},
			{
				readEntry: async (id: string) => ({ id, writer: "omp", scope: "global", kind: "fact", text: "t", created: "2026-01-01T00:00:00.000Z" }),
				markMemoryForgotten: async (marked: string[]) => marked,
				memoryDocumentShared: async () => false,
			},
		);
		await substrate.memoryForget({ reason: "operator", entry_ids: ids, actor: "human" }, { surface: "omp", session_id: "s-forget" });
		const listed = ledger.byAction("session.rollback.forget_batch")[0]?.payload["entry_ids"];
		expect(listed).toEqual(ids);
		expect(ledger.events.findIndex((event) => event.payload["action"] === "session.rollback.forget_batch")).toBeLessThan(ledger.events.findIndex((event) => event.payload["action"] === "memory.forget"));
	});
});
