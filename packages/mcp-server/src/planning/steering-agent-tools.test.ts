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
