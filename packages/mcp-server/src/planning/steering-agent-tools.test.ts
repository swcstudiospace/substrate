/**
 * Governed agent-to-agent steering, propose-only (phase 125, F2): the tool-surface half. The queue path
 * derives the agent principal from the proposer's own live-session binding (never a request field), and
 * an agent principal attempting `steering_acknowledge` is refused. Runs on the in-memory live-session
 * authority: no network, no database.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { loadConfig } from "../config.ts";
import { auditToolCalls, createObservability } from "../observe.ts";
import { Substrate } from "../service.ts";
import { createTestLiveSessionAuthority, issueLiveSession } from "./live-session.test-support.ts";
import { STEERING_AGENT_PRINCIPALS_ENV, type SteeringAuditEntry, type SteeringHistorySink } from "./steering.ts";
import { acknowledgeSteering, listSteering, queueSteering, type LiveSessionAuditPort, type SteeringCaller } from "./steering-tools.ts";

class RecordingHistory implements SteeringHistorySink {
	readonly entries: SteeringAuditEntry[] = [];
	async append(entry: SteeringAuditEntry): Promise<void> {
		this.entries.push(entry);
	}
	queuedRows(): SteeringAuditEntry[] {
		return this.entries.filter((entry) => entry.event === "queued");
	}
}

const NOW = 1_800_000_000_000;
const OPERATOR: SteeringCaller = { surface: "omp", isOperator: true };
const AGENT_CALLER: SteeringCaller = { surface: "swarm-a01-orch", isOperator: true };
const stops: Array<() => void> = [];
afterEach(() => {
	for (const stop of stops.splice(0)) stop();
});

describe("F2 governed agent authorship: the queue and acknowledge tools", () => {
	async function harness() {
		const env = {
			SUBSTRATE_PLANNING_STEERING: "on",
			SUBSTRATE_PLANNING_STEERING_PRINCIPALS: "omp",
			[STEERING_AGENT_PRINCIPALS_ENV]: "swarm-a01-orch",
		};
		const config = loadConfig(env);
		const observability = createObservability(config, env);
		await observability.start();
		stops.push(() => observability.stop());
		const authority = createTestLiveSessionAuthority({ nowMs: NOW });
		const target = await issueLiveSession(authority, { caller: { surface: "cursor", isOperator: false }, state: "ACTIVE" });
		const proposer = await issueLiveSession(authority, { caller: { surface: "swarm-a01-orch", isOperator: false }, state: "ACTIVE" });
		const stranger = await issueLiveSession(authority, { caller: { surface: "cursor", isOperator: false }, state: "ACTIVE" });
		const sink = new RecordingHistory();
		const audit: LiveSessionAuditPort = {
			auditCalls: (caller, calls, transport) => auditToolCalls(observability, caller.surface, calls, transport),
		};
		const substrate = new Substrate(config, { index: null, greptime: null, steering: { history: sink, liveSessions: authority, nowMs: () => NOW } }, observability.observer, audit);
		return { wiring: substrate.steering, inbox: substrate.steering.inbox, sink, target, proposer, stranger };
	}

	function agentQueue(targetSessionId: string, proposer: { sessionId: string; sessionBinding: string }) {
		return {
			target_session_id: targetSessionId,
			action: "annotate" as const,
			priority: "normal" as const,
			body: "Note from a peer agent: the review landed.",
			conflicts_with_active_plan: false,
			author_kind: "agent" as const,
			proposer_session_id: proposer.sessionId,
			proposer_session_binding: proposer.sessionBinding,
		};
	}

	test("crit1 (tools): a binding-derived agent principal queues a proposal that the target can list", async () => {
		const h = await harness();
		const queued = await queueSteering(h.wiring, AGENT_CALLER, agentQueue(h.target.sessionId, h.proposer));
		expect(queued.status).toBe("queued");
		if (queued.status !== "queued") throw new Error("the agent proposal should queue");
		expect(h.inbox?.get(queued.directive_id)?.directive.author).toEqual({ principalId: "swarm-a01-orch", kind: "agent" });
		expect(h.sink.queuedRows()).toHaveLength(1);
		const listed = await listSteering(h.wiring, OPERATOR, { session_id: h.target.sessionId });
		expect(listed.status).toBe("listed");
		if (listed.status !== "listed") throw new Error("the target should list its directives");
		expect(listed.directives.map((directive) => directive.id)).toEqual([queued.directive_id]);
		expect(listed.directives[0]?.author_principal_id).toBe("swarm-a01-orch");
	});

	test("crit2e (tools): an agent attempting steering_acknowledge on any directive is refused and writes no acknowledgement", async () => {
		const h = await harness();
		const queued = await queueSteering(h.wiring, AGENT_CALLER, agentQueue(h.target.sessionId, h.proposer));
		if (queued.status !== "queued") throw new Error("the agent proposal should queue");
		const refused = await acknowledgeSteering(h.wiring, AGENT_CALLER, { directive_id: queued.directive_id, session_id: h.target.sessionId, outcome: "declined" });
		expect(refused).toEqual({ status: "refused", error: { code: "agent-acknowledge-refused" } });
		expect(h.inbox?.get(queued.directive_id)?.state).toBe("queued");
		expect(h.sink.entries.map((entry) => entry.event)).toEqual(["queued"]);
		// The target session itself can still acknowledge the proposal.
		const acked = await acknowledgeSteering(h.wiring, OPERATOR, { directive_id: queued.directive_id, session_id: h.target.sessionId, outcome: "declined" });
		expect(acked.status).toBe("acknowledged");
	});

	test("crit2f (tools): a proposer binding owned by another surface does not resolve to the caller and queues nothing", async () => {
		const h = await harness();
		const refused = await queueSteering(h.wiring, AGENT_CALLER, agentQueue(h.target.sessionId, h.stranger));
		expect(refused).toEqual({ status: "refused", error: { code: "not-found" } });
		expect(h.sink.queuedRows()).toEqual([]);
		const noBinding = await queueSteering(h.wiring, AGENT_CALLER, { ...agentQueue(h.target.sessionId, h.proposer), proposer_session_id: undefined, proposer_session_binding: undefined });
		expect(noBinding).toEqual({ status: "refused", error: { code: "not-found" } });
		expect(h.sink.queuedRows()).toEqual([]);
	});
});

describe("the muse-agent surface: Muse's dedicated F2 agent authorship (owner commission 2026-12-29)", () => {
	const AGENT: SteeringCaller = { surface: "muse-agent", isOperator: true };
	const MUSE: SteeringCaller = { surface: "muse", isOperator: true };

	async function harness() {
		const env = {
			SUBSTRATE_PLANNING_STEERING: "on",
			// `muse` stays the human principal of the Muse connector, dual-listed on
			// the agent list since the 2026-12-29 W5 switch; `muse-agent` is agent-listed only.
			SUBSTRATE_PLANNING_STEERING_PRINCIPALS: "muse,omp",
			[STEERING_AGENT_PRINCIPALS_ENV]: "muse,muse-agent",
		};
		const config = loadConfig(env);
		const observability = createObservability(config, env);
		await observability.start();
		stops.push(() => observability.stop());
		const authority = createTestLiveSessionAuthority({ nowMs: NOW });
		const target = await issueLiveSession(authority, { caller: { surface: "cursor", isOperator: false }, state: "ACTIVE" });
		const proposer = await issueLiveSession(authority, { caller: { surface: "muse-agent", isOperator: false }, state: "ACTIVE" });
		const museProposer = await issueLiveSession(authority, { caller: { surface: "muse", isOperator: false }, state: "ACTIVE" });
		const sink = new RecordingHistory();
		const audit: LiveSessionAuditPort = {
			auditCalls: (caller, calls, transport) => auditToolCalls(observability, caller.surface, calls, transport),
		};
		const substrate = new Substrate(config, { index: null, greptime: null, steering: { history: sink, liveSessions: authority, nowMs: () => NOW } }, observability.observer, audit);
		return { wiring: substrate.steering, inbox: substrate.steering.inbox, sink, target, proposer, museProposer };
	}

	function agentQueue(action: "annotate" | "redirect" | "pause", targetSessionId: string, proposer: { sessionId: string; sessionBinding: string }) {
		return {
			target_session_id: targetSessionId,
			action,
			priority: "normal" as const,
			body: "Note from Muse's agent surface: the review landed.",
			conflicts_with_active_plan: false,
			author_kind: "agent" as const,
			proposer_session_id: proposer.sessionId,
			proposer_session_binding: proposer.sessionBinding,
		};
	}

	test("a muse-agent binding queues annotate and redirect, audited under the muse-agent principal", async () => {
		const h = await harness();
		for (const action of ["annotate", "redirect"] as const) {
			const queued = await queueSteering(h.wiring, AGENT, agentQueue(action, h.target.sessionId, h.proposer));
			expect(queued.status).toBe("queued");
			if (queued.status !== "queued") throw new Error("the muse-agent proposal should queue");
			expect(h.inbox?.get(queued.directive_id)?.directive.author).toEqual({ principalId: "muse-agent", kind: "agent" });
		}
		const rows = h.sink.queuedRows();
		expect(rows).toHaveLength(2);
		expect(rows.map((row) => (row.event === "queued" ? row.directive.author : null))).toEqual([
			{ principalId: "muse-agent", kind: "agent" },
			{ principalId: "muse-agent", kind: "agent" },
		]);
		const listed = await listSteering(h.wiring, AGENT, { session_id: h.target.sessionId });
		expect(listed.status).toBe("listed");
		if (listed.status !== "listed") throw new Error("the target should list its directives");
		expect(listed.directives.map((directive) => directive.author_principal_id)).toEqual(["muse-agent", "muse-agent"]);
	});

	test("pause and acknowledge stay refused for the agent surface", async () => {
		const h = await harness();
		const paused = await queueSteering(h.wiring, AGENT, agentQueue("pause", h.target.sessionId, h.proposer));
		expect(paused).toEqual({ status: "refused", error: { code: "agent-action-not-allowed" } });
		const queued = await queueSteering(h.wiring, AGENT, agentQueue("annotate", h.target.sessionId, h.proposer));
		if (queued.status !== "queued") throw new Error("the muse-agent proposal should queue");
		const acked = await acknowledgeSteering(h.wiring, AGENT, { directive_id: queued.directive_id, session_id: h.target.sessionId, outcome: "declined" });
		expect(acked).toEqual({ status: "refused", error: { code: "agent-acknowledge-refused" } });
		expect(h.inbox?.get(queued.directive_id)?.state).toBe("queued");
	});

	test("regression: the dual-listed muse surface still refuses agent authorship as a kind/principal mismatch", async () => {
		const h = await harness();
		const refused = await queueSteering(h.wiring, MUSE, agentQueue("annotate", h.target.sessionId, h.museProposer));
		expect(refused).toEqual({ status: "refused", error: { code: "kind-principal-mismatch" } });
		expect(h.sink.queuedRows()).toEqual([]);
	});
});
