/**
 * Deterministic loop replay (J3: F29) at the service seam, over a fake ledger: a loop replayed in pages with its digest, findings from a torn stream, the checkpoint cross-check, scope and
 * refusals typed, and the determinism claim (a second replay equals the first).
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { EventQuery, GreptimeClient } from "./greptime.ts";
import { LOOP_PHASE_SNAPSHOT_ACTION } from "./loop-phase-checkpoint.ts";
import { REPO_REGISTRY_ENV, REPO_SCOPES_ENV } from "./repo-scope.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

/** FakeLedger plus the payload-pair read the snapshot lookup uses. */
class PairLedger extends FakeLedger {
	override async queryEvents(query: EventQuery): Promise<Array<Record<string, unknown>>> {
		const { payloadPair, ...rest } = query;
		const rows = await super.queryEvents({ ...rest, ...(payloadPair === undefined ? {} : { limit: 1000 }) });
		if (payloadPair === undefined) return rows;
		return rows.filter((row) => String(row.payload).includes(`"${payloadPair.key}":"${payloadPair.value}"`)).slice(0, query.limit ?? 50);
	}
}

const OMP = { surface: "omp" } as const;
const GRAPH = "ut-replay-g1";
let key = 0;
const T0 = Date.UTC(2026, 11, 20, 0, 0, 0);
const transition = (node: string, seq: number, from: string, to: string, graph = GRAPH) => {
	key += 1;
	return { surface: "omp" as const, kind: "note" as const, summary: `${node} ${from} -> ${to}`, session_id: `s-${graph}`, ts: new Date(T0 + seq * 1000).toISOString(), payload: { action: "loop.transition", graph_id: graph, node_id: node, phase: "execute", from_state: from, to_state: to, correlation_id: "run-1", actor: "agent", evidence_refs: [`ref-${seq}`], idempotency_key: `replay-key-${key}`, wall_ts: new Date(T0 + seq * 1000).toISOString(), seq, schema_version: "1" } };
};
const SCRIPT = [transition("p1", 1, "PHASE_QUEUED", "PHASE_DISCUSSED"), transition("p1", 2, "PHASE_DISCUSSED", "PHASE_PLANNED"), transition("p2", 3, "PHASE_QUEUED", "PHASE_BLOCKED"), transition("p1", 4, "PHASE_PLANNED", "PHASE_EXECUTING")];

function world(env: Record<string, string> = {}) {
	const ledger = new PairLedger();
	const substrate = new Substrate(loadConfig({ SUBSTRATE_LOOP_REPLAY: "on", ...env }), { index: null, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
	return { substrate, ledger };
}
const load = async (substrate: Substrate, script = SCRIPT) => {
	for (const input of script) await substrate.emit(input);
};

describe("loop_replay", () => {
	test("off, unauthenticated, bad arguments are refused typed", async () => {
		expect((await world({ SUBSTRATE_LOOP_REPLAY: "off" }).substrate.loopReplayReply(OMP, { graph_id: GRAPH })).body).toMatchObject({ error: "loop-replay.disabled" });
		const { substrate } = world();
		expect((await substrate.loopReplayReply({ surface: null }, { graph_id: GRAPH })).status).toBe(401);
		expect((await substrate.loopReplayReply(OMP, {})).status).toBe(400);
		expect((await substrate.loopReplayReply(OMP, { graph_id: GRAPH, from_seq: -1 })).status).toBe(400);
		expect((await substrate.loopReplayReply(OMP, { graph_id: GRAPH, limit: 0 })).status).toBe(400);
		expect((await substrate.loopReplayReply(OMP, { graph_id: GRAPH, limit: 500 })).status).toBe(400);
	});

	test("a clean loop replays step for step with its evidence, final state and digest", async () => {
		const { substrate } = world();
		await load(substrate);
		const reply = await substrate.loopReplayReply(OMP, { graph_id: GRAPH });
		expect(reply.status).toBe(200);
		expect(reply.body).toMatchObject({ total_steps: 4, clean: true, first_seq: 1, through_seq: 4, next_seq: null, findings_total: 0, checkpoint: null });
		const steps = reply.body["steps"] as Array<{ seq: number; evidence_refs: string[]; continuity: string; legal: boolean }>;
		expect(steps.map((step) => step.seq)).toEqual([1, 2, 3, 4]);
		expect(steps[1]).toMatchObject({ evidence_refs: ["ref-2"], continuity: "ok", legal: true });
		expect(reply.body["state"]).toEqual([{ node_id: "p1", state: "PHASE_EXECUTING" }, { node_id: "p2", state: "PHASE_BLOCKED" }]);
	});

	test("determinism: a second replay, and a replay on a second substrate over the same events, give the same digest", async () => {
		const a = world();
		const b = world();
		await load(a.substrate);
		await load(b.substrate);
		const first = await a.substrate.loopReplayReply(OMP, { graph_id: GRAPH });
		const again = await a.substrate.loopReplayReply(OMP, { graph_id: GRAPH });
		const other = await b.substrate.loopReplayReply(OMP, { graph_id: GRAPH });
		expect(again.body["digest"]).toBe(first.body["digest"]);
		expect(other.body["digest"]).toBe(first.body["digest"]);
		// Event ids are the ledger's own and differ between substrates; everything the replay derives from the events does not.
		const bare = (reply: { body: Record<string, unknown> }) => (reply.body["steps"] as Array<Record<string, unknown>>).map(({ event_id: _ignored, ...rest }) => rest);
		expect(bare(other)).toEqual(bare(first));
	});

	test("pages: limit and next_seq walk the loop; to_seq replays it as of a step", async () => {
		const { substrate } = world();
		await load(substrate);
		const one = await substrate.loopReplayReply(OMP, { graph_id: GRAPH, limit: 2 });
		expect((one.body["steps"] as unknown[]).length).toBe(2);
		expect(one.body["next_seq"]).toBe(3);
		const two = await substrate.loopReplayReply(OMP, { graph_id: GRAPH, from_seq: one.body["next_seq"], limit: 2 });
		expect((two.body["steps"] as Array<{ seq: number }>).map((step) => step.seq)).toEqual([3, 4]);
		expect(two.body["next_seq"]).toBeNull();
		const asOf = await substrate.loopReplayReply(OMP, { graph_id: GRAPH, to_seq: 2 });
		expect(asOf.body).toMatchObject({ as_of_seq: 2, total_steps: 2, through_seq: 2, state: [{ node_id: "p1", state: "PHASE_PLANNED" }] });
		expect(asOf.body["digest"]).not.toBe(one.body["digest"]);
	});

	test("a torn stream (a missing seq) is a finding and the loop is not clean", async () => {
		const { substrate } = world();
		await load(substrate, [SCRIPT[0] as (typeof SCRIPT)[number], transition("p2", 3, "PHASE_QUEUED", "PHASE_BLOCKED")]);
		const reply = await substrate.loopReplayReply(OMP, { graph_id: GRAPH });
		expect(reply.body).toMatchObject({ clean: false, findings_total: 1 });
		expect((reply.body["findings"] as Array<{ kind: string }>)[0]?.kind).toBe("gap");
	});

	test("a checkpoint is cross-checked against the replay at its own position: a faithful one matches, a corrupted one names the node", async () => {
		const { substrate, ledger } = world();
		await load(substrate);
		const snapshotNote = (state: Record<string, string>, cursor: number) => ({ id: `evt_snap_${cursor}_${Object.values(state).join("")}`, ts: new Date(T0 + 10_000).toISOString(), surface: "substrate", kind: "note", summary: "snapshot", session_id: `loop-snapshot:${GRAPH}`, graph_id: null, payload: { action: LOOP_PHASE_SNAPSHOT_ACTION, snapshot_graph: GRAPH, snapshot: JSON.stringify({ version: 1, state, cursor, capturedAt: "2026-12-20T00:01:00.000Z" }) }, prev: null, hash: `h-snap-${cursor}` });
		await ledger.insertEvent(snapshotNote({ p1: "PHASE_PLANNED" }, 2) as never);
		expect((await substrate.loopReplayReply(OMP, { graph_id: GRAPH })).body["checkpoint"]).toMatchObject({ through_seq: 2, matches: true, differing: [] });
		await ledger.insertEvent({ ...snapshotNote({ p1: "PHASE_AUDITED" }, 2), id: "evt_snap_bad", ts: new Date(T0 + 20_000).toISOString(), hash: "h-snap-bad" } as never);
		expect((await substrate.loopReplayReply(OMP, { graph_id: GRAPH })).body["checkpoint"]).toMatchObject({ matches: false, differing: [{ node_id: "p1", replayed: "PHASE_PLANNED", checkpoint: "PHASE_AUDITED" }] });
	});

	test("a graph of a repository outside the caller's grant is refused; a ledger error is 503", async () => {
		const scope = { [REPO_REGISTRY_ENV]: JSON.stringify({ "owner/a": { checkouts: ["/tmp/a"], worktrees: [] } }), [REPO_SCOPES_ENV]: JSON.stringify({ omp: ["owner/a"] }) };
		expect((await world(scope).substrate.loopReplayReply(OMP, { graph_id: GRAPH })).status).toBe(403);
		const { substrate, ledger } = world();
		ledger.failQuery = "ledger down";
		expect((await substrate.loopReplayReply(OMP, { graph_id: GRAPH })).status).toBe(503);
	});
});
