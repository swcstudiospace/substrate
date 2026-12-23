/**
 * Gate precedent (J5: F30) at the service seam, over the real in-memory HTIL bus: answered questions found as precedent, binding only when unanimous, repeated and recent, the substrate never
 * answering, the use of a precedent recorded, and repository scope hiding rulings of graphs the caller is not granted.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { GreptimeClient } from "./greptime.ts";
import { HtilBus, InMemoryHtilBusDriver } from "./loop-htil-bus.ts";
import { REPO_REGISTRY_ENV, REPO_SCOPES_ENV } from "./repo-scope.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

const OMP = { surface: "omp" } as const;
const OPTIONS = [{ label: "Squash" }, { label: "Rebase" }];
const HEADER = "Merge strategy";
const QUESTION = "Squash or rebase when merging a feature branch?";

function world(env: Record<string, string> = {}, repos: Record<string, string> = {}) {
	const ledger = new FakeLedger();
	const driver = new InMemoryHtilBusDriver();
	const bus = new HtilBus(driver);
	const index = { htilBus: () => bus, getGraph: async (id: string) => (repos[id] === undefined ? null : { graph_id: id, repo: repos[id] }), close: async () => {} };
	const substrate = new Substrate(loadConfig({ SUBSTRATE_GATE_PRECEDENT: "on", ...env }), { index: index as never, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
	return { substrate, ledger, bus };
}
let id = 0;
const rule = async (bus: HtilBus, answer: string, graph = "ut-g1", over: Record<string, unknown> = {}) => {
	id += 1;
	const asked = await bus.ask({ question_id: `q-${id}`, project: "substrate", graph_id: graph, header: HEADER, question: QUESTION, options: OPTIONS, ...over });
	await bus.answer({ question_id: asked.item.question_id, answer, answered_by: "ove" });
	return asked.item.question_id;
};

describe("gate_precedent", () => {
	test("off, no index, unauthenticated and malformed are refused typed", async () => {
		expect((await world({ SUBSTRATE_GATE_PRECEDENT: "off" }).substrate.gatePrecedentReply(OMP, { question: QUESTION })).body).toMatchObject({ error: "gate-precedent.disabled" });
		const noIndex = new Substrate(loadConfig({ SUBSTRATE_GATE_PRECEDENT: "on" }), { index: null, greptime: new FakeLedger() as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
		expect((await noIndex.gatePrecedentReply(OMP, { question: QUESTION })).body).toMatchObject({ error: "gate-precedent.unavailable" });
		const { substrate } = world();
		expect((await substrate.gatePrecedentReply({ surface: null }, { question: QUESTION })).status).toBe(401);
		expect((await substrate.gatePrecedentReply(OMP, {})).status).toBe(400);
		expect((await substrate.gatePrecedentReply(OMP, { question: QUESTION, options: [{ nope: 1 }] })).status).toBe(400);
	});

	test("nothing ruled means ask; one ruling is advisory; the same ruling twice is binding", async () => {
		const { substrate, bus } = world();
		const ask = { header: HEADER, question: QUESTION, options: OPTIONS };
		expect((await substrate.gatePrecedentReply(OMP, ask)).body).toMatchObject({ recommendation: "ask", matches: [], considered: 0 });
		await rule(bus, "Squash");
		expect((await substrate.gatePrecedentReply(OMP, ask)).body).toMatchObject({ recommendation: "ask", matches: [{ kind: "exact", confidence: "advisory", count: 1 }] });
		await rule(bus, "Squash", "ut-g2");
		const reply = await substrate.gatePrecedentReply(OMP, ask);
		expect(reply.body).toMatchObject({ recommendation: "answer-from-precedent", best: { kind: "exact", confidence: "binding", count: 2, agreement: 1, top_answer: "Squash" } });
	});

	test("rulings that disagree are never binding", async () => {
		const { substrate, bus } = world();
		await rule(bus, "Squash");
		await rule(bus, "Rebase", "ut-g2");
		expect((await substrate.gatePrecedentReply(OMP, { header: HEADER, question: QUESTION, options: OPTIONS })).body).toMatchObject({ recommendation: "ask", matches: [{ agreement: 0.5, confidence: "advisory" }] });
	});

	test("an unanswered (open) question is not precedent", async () => {
		const { substrate, bus } = world();
		await bus.ask({ question_id: "q-open", project: "substrate", graph_id: "ut-g1", header: HEADER, question: QUESTION, options: OPTIONS });
		expect((await substrate.gatePrecedentReply(OMP, { header: HEADER, question: QUESTION, options: OPTIONS })).body).toMatchObject({ matches: [], considered: 0 });
	});

	test("under repository scope only rulings of a granted graph's repository count", async () => {
		const scope = { [REPO_REGISTRY_ENV]: JSON.stringify({ "owner/a": { checkouts: ["/tmp/a"], worktrees: [] }, "owner/b": { checkouts: ["/tmp/b"], worktrees: [] } }), [REPO_SCOPES_ENV]: JSON.stringify({ omp: ["owner/a"] }) };
		const { substrate, bus } = world(scope, { "ut-a": "owner/a", "ut-b": "owner/b" });
		await rule(bus, "Squash", "ut-a");
		await rule(bus, "Squash", "ut-b");
		await rule(bus, "Squash", "ut-unknown");
		const reply = await substrate.gatePrecedentReply(OMP, { header: HEADER, question: QUESTION, options: OPTIONS });
		expect(reply.body).toMatchObject({ considered: 1, matches: [{ count: 1, confidence: "advisory" }] });
	});
});

describe("gate_precedent_record", () => {
	test("records the use of a ruling on the loop's precedent chain, once per call, naming what it relied on", async () => {
		const { substrate, bus, ledger } = world();
		const q1 = await rule(bus, "Squash");
		const q2 = await rule(bus, "Squash", "ut-g2");
		const reply = await substrate.gatePrecedentRecordReply(OMP, { graph_id: "ut-g9", node_id: "p1", from: [q2, q1], applied: true, answer: "Squash" });
		expect(reply).toMatchObject({ status: 200, body: { ok: true, applied: true, from: [q1, q2].sort() } });
		const [note] = ledger.byAction("gate.precedent.applied");
		expect(note).toMatchObject({ surface: "omp", session_id: "gate-precedent:ut-g9" });
		expect(note?.payload).toMatchObject({ applied: true, node_id: "p1", answer: "Squash" });
	});

	test("a citation of a question that is not an answered, visible ruling is refused, and nothing is written", async () => {
		const { substrate, ledger } = world();
		expect((await substrate.gatePrecedentRecordReply(OMP, { graph_id: "ut-g9", from: ["q-ghost"], applied: false })).status).toBe(404);
		expect((await substrate.gatePrecedentRecordReply(OMP, { graph_id: "ut-g9", from: [], applied: false })).status).toBe(400);
		expect((await substrate.gatePrecedentRecordReply(OMP, { graph_id: "ut-g9", from: ["q"] })).status).toBe(400);
		expect(ledger.byAction("gate.precedent.applied")).toHaveLength(0);
	});
});
