import { describe, expect, test } from "bun:test";
import { BUDGET_SET_ACTION, budgetSessionOf } from "../../../loop-budget.ts";
import { buildSnapshotNote } from "../../../loop-phase-checkpoint.ts";
import { SESSION_CHECKPOINT_ACTION } from "../../../session-events.ts";
import type { Substrate } from "../../../service.ts";
import type { Surface } from "../../../types.ts";
import { BINDING, bindingModule } from "./binding.ts";
import { BUDGET_HOLD, budgetHoldGate, budgetHoldModule, COVERAGE, coverageModule } from "./budget.ts";
import { WAIVER, waiverModule } from "./conformance.ts";
import { DEPENDENCY, dependencyHoldGate, dependencyModule } from "./dependency.ts";
import { ANOMALY, anomalyModule, FOREIGN, foreignModule, scanSequence } from "./integrity.ts";
import { graph, operator, peer, runner, who, world } from "./loops.testkit.ts";
import { OBJECTIVE, objectiveModule } from "./objective.ts";
import { POLICY, policyModule } from "./policy.ts";

const cursor = who("cursor").surface;
const claim = (surface: Surface, nodeId = "n1") => ({ graphId: "g1", nodeId, surface, sessionId: "s2" });

describe("CF-LOOPS-13 review", () => {
	test("A dependency removed while met and declared again holds its node.", async () => {
		const w = world([dependencyModule]);
		w.graphs.set("g1", graph("g1", [{}]));
		w.graphs.set("g2", graph("g2", [{ node_id: "t", state: "completed" }]));
		const made = await w.harness.create(runner, DEPENDENCY, { graphId: "g1", nodeId: "n1", onGraph: "g2", onNode: "t" });
		if (!made.ok) throw new Error(made.error);
		await w.harness.sweep();
		expect((await w.harness.act(runner, DEPENDENCY, made.record.key, "retract")).ok).toBe(true);
		w.graphs.set("g2", graph("g2", [{ node_id: "t", state: "started" }]));
		expect((await w.harness.act(runner, DEPENDENCY, made.record.key, "redeclare")).ok).toBe(true);
		expect((await dependencyHoldGate(await w.server(), claim(cursor), "enforce")).refusal?.reason).toBe("loop-dependency-held");
	});

	test("The server registers a dependency on a repository it holds no grant for.", async () => {
		const w = world([dependencyModule], { config: { repoScope: { enforced: true, registry: new Map(), grants: new Map() } } });
		w.graphs.set("g1", graph("g1", [{}]));
		w.graphs.set("g2", graph("g2", [{ node_id: "t" }], "o/r"));
		expect((await w.harness.features.create(DEPENDENCY, { graphId: "g1", onGraph: "g2" })).ok).toBe(true);
	});
});

describe("CF-LOOPS-09 review", () => {
	test("Another surface ending the session id does not release the binding.", async () => {
		const w = world([bindingModule]);
		const checkpoint = `ckpt_${"0".repeat(26)}`;
		w.graphs.set("g1", graph("g1", [{}]));
		w.append({ session_id: "s1", payload: { action: SESSION_CHECKPOINT_ACTION, ckpt_id: checkpoint } });
		const note = buildSnapshotNote("g1", { nodes: [{ node_id: "n1", state: "PHASE_PLANNED", phase: null }], through_seq: 1, events_in_cut: 1 }, "evt_source", w.now().toISOString());
		if (note === null) throw new Error("no snapshot");
		w.append({ session_id: note.session_id, payload: note.payload }, "server");
		const made = await w.harness.create(runner, BINDING, { sessionId: "s1", checkpointId: checkpoint, graphId: "g1" });
		if (!made.ok) throw new Error(made.error);
		await w.harness.observe(w.append({ session_id: "s1", kind: "session.end", payload: {} }, cursor));
		expect((await w.harness.features.get(BINDING, made.record.key))?.state).toBe("bound");
	});
});

describe("CF-LOOPS-10 review", () => {
	test("A holder whose lease expired no longer flags later writers.", async () => {
		const w = world([foreignModule]);
		for (const action of ["granted", "expired"]) {
			w.append({ graph_id: "g1", node_id: "n1", session_id: "s-a", surface: runner.surface, payload: { action, lease_epoch: 1 } }, "server");
			w.advance(1);
		}
		await w.harness.observe(w.transition("g1", "n1", 1, "PHASE_PLANNED", "PHASE_EXECUTING", cursor, "s-b"));
		expect(await w.harness.features.list(FOREIGN)).toHaveLength(0);
	});
});

describe("CF-LOOPS-11 review", () => {
	test("A dead-letter store too large to search refuses the ruling.", async () => {
		const listDeadLetters = (() => ({ dead_letters: [], count: 501 })) as unknown as Substrate["listDeadLetters"];
		const w = world([anomalyModule], { substrate: { listDeadLetters } });
		for (const seq of [1, 3]) w.transition("g1", "n1", seq, "PHASE_PLANNED", "PHASE_EXECUTING");
		await scanSequence(await w.server(), "g1");
		expect((await w.harness.act(operator, ANOMALY, "g1|2|gap", "ruleLost", { reason: "dropped" })).ok).toBe(false);
	});
});

describe("CF-LOOPS-04 and 05 review", () => {
	async function waived() {
		const w = world([budgetHoldModule]);
		w.graphs.set("g1", graph("g1", [{ node_id: "n1" }]));
		w.append({ graph_id: "g1", session_id: budgetSessionOf("g1"), payload: { action: BUDGET_SET_ACTION, scope: "loop", max_tokens: 100, max_cost_usd: null, max_wall_s: null } });
		w.append({ graph_id: "g1", node_id: "n1", payload: { node_id: "n1", usage: { input_tokens: 500, output_tokens: 0 } } });
		const context = await w.server();
		await budgetHoldGate(context, claim(cursor), "enforce");
		const [held] = await w.harness.features.list(BUDGET_HOLD);
		if (held === undefined) throw new Error("no hold");
		return { w, context, key: held.key };
	}

	test("A claim on a node another surface holds does not spend the waiver.", async () => {
		const { w, context, key } = await waived();
		await w.harness.act(peer, BUDGET_HOLD, key, "waive", { reason: "one more" });
		const lease = new Date(w.now().getTime() + 60_000).toISOString();
		w.graphs.set("g1", graph("g1", [{ node_id: "n1", claimed_by: runner.surface, claim_session: "s1", lease_expires_at: lease }]));
		await budgetHoldGate(context, claim(cursor), "enforce");
		expect((await w.harness.features.get(BUDGET_HOLD, key))?.state).toBe("waived");
	});

	test("A runner that released the node cannot waive its own hold.", async () => {
		const { w, key } = await waived();
		w.append({ graph_id: "g1", node_id: "n1", surface: runner.surface, payload: { action: "granted", lease_epoch: 1 } }, "server");
		expect((await w.harness.act(runner, BUDGET_HOLD, key, "waive", { reason: "mine" })).ok).toBe(false);
	});

	test("Coverage takes its repository from the graph, not from the event.", async () => {
		const w = world([coverageModule]);
		w.graphs.set("g1", graph("g1", [{}]));
		const event = w.transition("g1", "n1", 1, "PHASE_PLANNED", "PHASE_EXECUTING");
		await w.harness.observe({ ...event, repo: "o/planted" });
		expect((await w.harness.features.get(COVERAGE, "g1"))?.repo).toBeNull();
	});
});

describe("CF-LOOPS-06 review", () => {
	test("A quiet repository is judged even when others fill the newest graphs.", async () => {
		const graphs = [...Array.from({ length: 200 }, (_, index) => ({ graph_id: `busy-${index}`, repo: "o/busy" })), { graph_id: "g1", repo: "o/quiet" }];
		const index = { recentGraphs: async (_since: number, limit: number) => graphs.slice(0, limit) } as unknown as Substrate["index"];
		const w = world([objectiveModule], { substrate: { index } });
		w.transition("g1", "n1", 1, "PHASE_IN_REVIEW", "PHASE_MERGED");
		await w.harness.create(operator, OBJECTIVE, { repo: "o/quiet", indicator: "convergence_rate", target: 0.8, windowDays: 1, errorBudget: 0.1 });
		await w.harness.sweep();
		const sample = (await w.harness.features.list<{ loopsJudged: number }>(OBJECTIVE)).find((record) => record.key.startsWith("s|"));
		expect(sample?.data.loopsJudged).toBe(1);
	});
});

describe("CF-LOOPS-01 review", () => {
	test("Rejected limits can be proposed again, and whoever does so cannot ratify them.", async () => {
		const w = world([policyModule]);
		w.graphs.set("g1", graph("g1", [{}]));
		const proposal = { graphId: "g1", maxIterations: 8, churnLimit: 3, stallS: 3600, reason: "tune" };
		const made = await w.harness.create(runner, POLICY, proposal);
		if (!made.ok) throw new Error(made.error);
		await w.harness.act(peer, POLICY, made.record.key, "decline", { reason: "no" });
		expect((await w.harness.create(runner, POLICY, proposal)).ok).toBe(false);
		expect((await w.harness.act(peer, POLICY, made.record.key, "repropose", { reason: "again" })).ok).toBe(true);
		expect((await w.harness.act(peer, POLICY, made.record.key, "ratify")).ok).toBe(false);
		expect((await w.harness.act(who("codex"), POLICY, made.record.key, "ratify")).ok).toBe(true);
	});
});

describe("CF-LOOPS-15 review", () => {
	test("An unreadable status can be waived, and a revoked waiver requested again.", async () => {
		const fsmContractStatus = (async () => ({ status: 503, body: { ok: false, error: "fsm-contract.unreadable" } })) as unknown as Substrate["fsmContractStatus"];
		const fsmContractBindings = new Map([["acme/app", { project: "p", table_name: "t", contract_id: "loop-contract" }]]);
		const w = world([waiverModule], { substrate: { fsmContractStatus }, config: { fsmContractBindings } });
		const made = await w.harness.create(runner, WAIVER, { repo: "acme/app", refusedStatus: "unreadable", reason: "registry down" });
		if (!made.ok) throw new Error(made.error);
		expect((await w.harness.act(operator, WAIVER, made.record.key, "grant", { ttlSeconds: 600 })).ok).toBe(true);
		await w.harness.act(operator, WAIVER, made.record.key, "revoke");
		expect((await w.harness.act(runner, WAIVER, made.record.key, "renew", { reason: "still down" })).ok).toBe(true);
	});
});
