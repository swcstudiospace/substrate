/**
 * Snapshot-then-tail onboarding (G10, SPE-52827) at the service seam: a registered consumer with no position gets the graph's state and a cursor to tail from, recorded as
 * its first checkpoint; the tail from that cursor picks up exactly what comes after; a consumer that already has a position is not onboarded again.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { EventQuery, GreptimeClient } from "./greptime.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

const GRAPH = "ut-onboard-graph-1";
const REGISTRY = JSON.stringify({ "graph:search": { kind: "programme", owner: "hermes" } });
const GRANTS = JSON.stringify([{ scope: "graph:search", grantee: "omp", access: "read", granted_by: "hermes", granted_at: "2026-12-20T00:00:00.000Z" }]);
const OMP = { surface: "omp", isOperator: false } as const;

/** FakeLedger plus the keyset cursor on reads, so the tail from a cursor can be checked. */
class TailLedger extends FakeLedger {
	override async queryEvents(query: EventQuery): Promise<Array<Record<string, unknown>>> {
		const { after, matchIn: _matchIn, payloadPair: _pair, ...rest } = query;
		const rows = await super.queryEvents({ ...rest, limit: 10_000 });
		const direction = query.order === "asc" ? 1 : -1;
		const kept = rows.filter((row) => {
			if (after === undefined) return true;
			const bound = Date.parse(after.ts);
			const ts = Number(row.ts);
			return direction === 1 ? ts > bound || (ts === bound && String(row.id) > after.id) : ts < bound || (ts === bound && String(row.id) < after.id);
		});
		kept.sort((a, b) => direction * (Number(a.ts) - Number(b.ts) || (String(a.id) < String(b.id) ? -1 : 1)));
		return kept.slice(0, query.limit ?? 50);
	}
}

async function world(extra: Record<string, string> = {}) {
	const ledger = new TailLedger();
	const env = { SUBSTRATE_CONSUMERS: "on", SUBSTRATE_LOOP_CHECKPOINT: "shadow", SUBSTRATE_MEMORY_SCOPE_REGISTRY: REGISTRY, SUBSTRATE_MEMORY_SCOPE_GRANTS: GRANTS, ...extra };
	const substrate = new Substrate(loadConfig(env), { index: null, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
	await substrate.registerConsumer(OMP, { name: "indexer", programme: "search", purpose: "indexes loop state for search" });
	return { substrate, ledger };
}

let key = 0;
const transition = (node: string, seq: number, from: string, to: string) => {
	key += 1;
	return { surface: "omp" as const, kind: "note" as const, summary: `loop transition ${node} ${from} -> ${to}`, session_id: "s-omp-0001", ts: new Date(Date.UTC(2026, 11, 20, 0, 0, seq)).toISOString(), payload: { action: "loop.transition", graph_id: GRAPH, node_id: node, phase: "execute", from_state: from, to_state: to, correlation_id: "run-1", actor: "agent", evidence_refs: [], idempotency_key: `onboard-key-${key}-${seq}`, wall_ts: new Date(Date.UTC(2026, 11, 20, 0, 0, seq)).toISOString(), seq, schema_version: "1" } };
};

describe("onboard", () => {
	test("gets the state and the head cursor, records the cursor as the first checkpoint, and the tail from it holds only what comes after", async () => {
		const { substrate } = await world();
		await substrate.emit(transition("A", 1, "new", "running"));
		await substrate.emit(transition("B", 2, "new", "running"));
		const onboarded = await substrate.onboardConsumer(OMP, { name: "indexer", graph_id: GRAPH });
		expect(onboarded.status).toBe(200);
		const body = onboarded.body as { onboarded: boolean; cursor: string; snapshot: { nodes: Array<{ node_id: string; state: string }> }; resume_with: { after: string; graph_id: string; order: string } };
		expect(body.onboarded).toBe(true);
		expect(body.snapshot.nodes.map((node) => `${node.node_id}=${node.state}`).sort()).toEqual(["A=running", "B=running"]);
		expect((await substrate.resumeConsumer(OMP, { name: "indexer" })).body).toMatchObject({ cursor: body.cursor, kind: "checkpoint" });
		await substrate.emit(transition("A", 3, "running", "done"));
		const tail = await substrate.queryEvents({ graph_id: GRAPH, order: "asc", after: body.resume_with.after });
		expect(tail.events.map((event) => event.summary)).toEqual(["loop transition A running -> done"]);
	});

	test("a consumer that already has a position is not onboarded again and gets it back", async () => {
		const { substrate, ledger } = await world();
		await substrate.emit(transition("A", 1, "new", "running"));
		await substrate.onboardConsumer(OMP, { name: "indexer", graph_id: GRAPH });
		const before = ledger.events.length;
		const again = await substrate.onboardConsumer(OMP, { name: "indexer", graph_id: GRAPH });
		expect(again.body).toMatchObject({ ok: true, already_onboarded: true, kind: "checkpoint" });
		expect(ledger.events).toHaveLength(before);
	});

	test("a graph with no events starts from the beginning and records no checkpoint", async () => {
		const { substrate, ledger } = await world();
		const onboarded = await substrate.onboardConsumer(OMP, { name: "indexer", graph_id: GRAPH });
		expect(onboarded.body).toMatchObject({ ok: true, onboarded: true, cursor: null, resume_with: { after: null } });
		expect(ledger.byAction("consumer.checkpoint")).toHaveLength(0);
	});

	test("refused: an unregistered or retired consumer, a missing graph id, off, and a state read that is off records nothing", async () => {
		const { substrate, ledger } = await world();
		expect((await substrate.onboardConsumer(OMP, { name: "stranger", graph_id: GRAPH })).body).toMatchObject({ error: "consumers.not-registered" });
		expect((await substrate.onboardConsumer(OMP, { name: "indexer" })).status).toBe(400);
		expect((await substrate.onboardConsumer({ surface: null }, { name: "indexer", graph_id: GRAPH })).status).toBe(401);
		const off = await world({ SUBSTRATE_LOOP_CHECKPOINT: "off" });
		await off.substrate.emit(transition("A", 1, "new", "running"));
		const refused = await off.substrate.onboardConsumer(OMP, { name: "indexer", graph_id: GRAPH });
		expect(refused.body).toMatchObject({ onboarded: false, error: "loop-checkpoint.disabled" });
		expect(off.ledger.byAction("consumer.checkpoint")).toHaveLength(0);
		expect(ledger.byAction("consumer.checkpoint")).toHaveLength(0);
	});
});
