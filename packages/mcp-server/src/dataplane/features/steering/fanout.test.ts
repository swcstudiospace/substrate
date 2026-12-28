import { describe, expect, test } from "bun:test";
import type { FanoutData } from "./fanout.ts";
import { ok, operator, sid, world, type World } from "./testkit.ts";

const SESSIONS = ["1", "2", "3", "4", "5"].map(sid);
const KEY = "omp:stop-1";

async function dispatched(w: World): Promise<FanoutData> {
	for (const [index, session] of SESSIONS.entries()) {
		w.session(session);
		w.leases.push({ graphId: "ut-graph-00000000", nodeId: `n${index}`, sessionId: session, lease: { lease_id: `l${index}`, surface: "claude-code", session_id: session, claimed_at: null, heartbeat_at: null, expires_at: w.iso(60_000), epoch: 1 } });
	}
	ok(await w.harness.create(operator, "CF-STEERING-10", { idempotency_key: "stop-1", selector: { graph_id: "ut-graph-00000000" }, action: "pause", body: "stop", quorum: 3 }));
	return ok(await w.harness.act<FanoutData>(operator, "CF-STEERING-10", KEY, "dispatch")).data;
}

describe("CF-STEERING-10", () => {
	test("Given 5 live sessions on a graph, then each gets one directive and one shared fanout id.", async () => {
		const w = world();
		const data = await dispatched(w);
		for (const session of SESSIONS) {
			const queued = w.inbox.queuedFor(session);
			expect(queued).toHaveLength(1);
			expect(queued[0]?.record.directive.id.startsWith(`${data.fanoutId}-`)).toBe(true);
		}
	});

	test("Given a session starting after the snapshot, then it is reported as not targeted.", async () => {
		const w = world();
		await dispatched(w);
		const late = w.session(sid("9"));
		w.leases.push({ graphId: "ut-graph-00000000", nodeId: "n9", sessionId: late, lease: { lease_id: "l9", surface: "claude-code", session_id: late, claimed_at: null, heartbeat_at: null, expires_at: w.iso(60_000), epoch: 1 } });
		const status = await w.harness.query(operator, "CF-STEERING-10", "status", { key: KEY });
		expect(status).toMatchObject({ ok: true, result: { not_targeted: [late] } });
		expect(w.inbox.queuedFor(late)).toEqual([]);
	});
});

describe("CF-STEERING-10 answers", () => {
	test("directives the plane withdrew are not counted toward the quorum", async () => {
		const w = world();
		const data = await dispatched(w);
		for (const target of data.targets) {
			ok(await w.harness.create(operator, "CF-STEERING-09", { directive_id: target.directiveId }));
			ok(await w.harness.act(operator, "CF-STEERING-09", `${target.directiveId}:`, "revoke"));
		}
		await w.harness.sweep();
		expect((await w.harness.features.get("CF-STEERING-10", KEY))?.state).toBe("dispatched");
		expect(await w.harness.query(operator, "CF-STEERING-10", "status", { key: KEY })).toMatchObject({ ok: true, result: { acknowledged: [] } });
		expect((await w.harness.features.get("CF-STEERING-02", data.targets[0]?.directiveId ?? ""))?.state).toBe("expired");
	});
});

const OLD = sid("a");

async function stranded(w: World, successors: readonly string[]): Promise<void> {
	w.session(OLD);
	w.sessions.delete(OLD);
	await w.queue("d1", OLD);
	for (const successor of successors) {
		w.session(successor);
		w.ledger.push(w.event({ writer: "server", session_id: successor, payload: { previous_session_id: OLD } }));
	}
	ok(await w.harness.create(operator, "CF-STEERING-11", { directive_id: "d1", to_session_id: successors[0] }));
}

describe("CF-STEERING-11", () => {
	test("Given a restarted session with proven lineage, then the annotate moves once.", async () => {
		const w = world();
		const next = sid("b");
		await stranded(w, [next]);
		await w.harness.sweep();
		await w.harness.sweep();
		expect((await w.harness.features.get("CF-STEERING-11", `d1:${next}`))?.state).toBe("moved");
		expect(w.inbox.queuedFor(next)).toHaveLength(1);
		expect(w.inbox.queuedFor(OLD)).toEqual([]);
	});

	test("Given two candidate successors, then nothing moves without an operator.", async () => {
		const w = world();
		const [first, other] = [sid("b"), sid("c")];
		await stranded(w, [first, other]);
		await w.harness.sweep();
		await w.harness.sweep();
		expect((await w.harness.features.get("CF-STEERING-11", `d1:${first}`))?.state).toBe("proposed");
		expect(w.inbox.queuedFor(first)).toEqual([]);
		expect(w.inbox.queuedFor(OLD)).toHaveLength(1);
		expect(ok(await w.harness.act(operator, "CF-STEERING-11", `d1:${first}`, "accept")).state).toBe("moved");
	});

	test("a successor's own claim of lineage never moves a directive by itself", async () => {
		const w = world();
		const next = sid("b");
		w.session(OLD);
		w.sessions.delete(OLD);
		await w.queue("d1", OLD);
		w.session(next);
		w.ledger.push(w.event({ session_id: next, payload: { previous_session_id: OLD } }));
		ok(await w.harness.create(operator, "CF-STEERING-11", { directive_id: "d1", to_session_id: next }));
		await w.harness.sweep();
		await w.harness.sweep();
		expect((await w.harness.features.get("CF-STEERING-11", `d1:${next}`))?.state).toBe("proposed");
		expect(w.inbox.queuedFor(next)).toEqual([]);
	});

	test("events written into a dead session do not make it another surface's", async () => {
		const w = world();
		const thief = w.session(sid("c"), "cursor");
		w.session(OLD);
		w.sessions.delete(OLD);
		await w.queue("d1", OLD);
		w.ledger.push(w.event({ surface: "cursor", session_id: OLD, payload: { action: "docs.steering" } }));
		w.ledger.push(w.event({ surface: "cursor", session_id: thief, payload: { previous_session_id: OLD } }));
		const intruder = { surface: "cursor", isOperator: false, isServer: false } as const;
		expect((await w.harness.create(intruder, "CF-STEERING-11", { directive_id: "d1", to_session_id: thief })).ok).toBe(false);
	});
});
