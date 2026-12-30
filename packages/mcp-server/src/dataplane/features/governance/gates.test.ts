import { expect, test } from "bun:test";
import { htilShapeFingerprint } from "../../../loop-htil-bus.ts";
import { answerDigestOf, WITHDRAWAL_DISPOSITION_ACTION, type WithdrawData } from "./gates.ts";
import { claude, codex, ledgerEvent, node, omp, operator, stateOf, world } from "./testkit.ts";

const R = "CF-GOVERNANCE-03";
const W = "CF-GOVERNANCE-04";
const ASK = { header: "Ship", question: "Ship it?", options: [{ label: "yes" }, { label: "no" }] };
const FP = htilShapeFingerprint(ASK);
const KEY = `${FP}|${answerDigestOf("yes")}`;

async function pair(by: readonly ["codex" | "cursor", "claude-code" | "cursor"], writers = by as readonly ("codex" | "claude-code" | "cursor")[]) {
	const w = world();
	for (const [index, id] of ["q1", "q2"].entries()) {
		await w.ask({ question_id: id, fingerprint: FP });
		await w.answer(id, "yes", by[index] ?? "cursor", writers[index] ?? "codex");
	}
	await w.harness.create(omp, R, { fingerprint: FP, answer: "yes" });
	const recommend = async () => {
		const reply = await w.harness.query(omp, R, "recommend", ASK);
		return reply.ok ? (reply.result as { recommendation: string; matches: { count: number; confidence: string }[] }) : undefined;
	};
	return { w, recommend };
}

test("Given two answers one surface submitted under an operator name, when evaluated, then the precedent is contested and advisory.", async () => {
	const { w, recommend } = await pair(["cursor", "cursor"], ["codex", "codex"]);
	expect(await stateOf(w, R, KEY)).toBe("contested");
	expect((await recommend())?.matches[0]?.confidence).toBe("advisory");
});

test("Given an unratified unanimous pair, when gate_precedent is asked, then the recommendation is ask.", async () => {
	const { w, recommend } = await pair(["codex", "claude-code"]);
	expect(await stateOf(w, R, KEY)).toBe("attested");
	expect((await recommend())?.recommendation).toBe("ask");
	await w.harness.act(operator, R, KEY, "ratify", {});
	expect((await recommend())?.recommendation).toBe("answer-from-precedent");
});

test("Given a disagreeing answer lands while an operator ratifies, then the compare-and-swap leaves it contested.", async () => {
	const { w } = await pair(["codex", "claude-code"]);
	w.advance(60);
	await w.ask({ question_id: "q3", fingerprint: FP });
	await w.answer("q3", "no", "omp");
	await w.harness.act(operator, R, KEY, "ratify", {});
	expect(await stateOf(w, R, KEY)).toBe("contested");
});

const applied = (graph: string) => ledgerEvent({ graph_id: graph, payload: { action: "gate.precedent.applied", applied: true, from: ["q1"] } });
const flagged = (w: ReturnType<typeof world>) => w.ledger.filter((event) => event.payload["action"] === "governance.ruling_withdrawal.reliance_flagged").map((event) => event.graph_id);
const WKEY = `q1|${answerDigestOf("yes")}`;

async function withdraw(w: ReturnType<typeof world>) {
	await w.harness.create(codex, W, { questionId: "q1", answerDigest: answerDigestOf("yes"), reason: "mistake" });
	await w.harness.act(operator, W, WKEY, "approve", {});
}

test("Given a withdrawn answer, when gate_precedent is asked for that shape, then it no longer counts toward any match.", async () => {
	const { w, recommend } = await pair(["codex", "claude-code"]);
	expect((await recommend())?.matches[0]?.count).toBe(2);
	await withdraw(w);
	expect((await recommend())?.matches[0]?.count).toBe(1);
});

test("Given three loops applied it, when withdrawn, then each is flagged once even if the sweep runs twice.", async () => {
	const { w } = await pair(["codex", "claude-code"]);
	for (const graph of ["g1", "g2", "g3"]) {
		w.setGraph(graph, [node(graph, "n1")]);
		w.ledger.push(applied(graph));
	}
	await withdraw(w);
	await w.harness.sweep();
	await w.harness.sweep();
	expect(flagged(w).sort()).toEqual(["g1", "g2", "g3"]);
});

test("an application recorded just after a withdrawal nothing had applied is still flagged before the record closes", async () => {
	const { w } = await pair(["codex", "claude-code"]);
	w.setGraph("g1", [node("g1", "n1")]);
	await withdraw(w);
	expect(await stateOf(w, W, WKEY)).toBe("withdrawn");
	w.ledger.push(applied("g1"));
	await w.harness.sweep();
	expect(await stateOf(w, W, WKEY)).toBe("notifying");
	expect(flagged(w)).toEqual(["g1"]);
});

test("Given a loop records an application concurrently with the withdrawal, then the next sweep flags it before the record can close.", async () => {
	const { w } = await pair(["codex", "claude-code"]);
	w.setGraph("g1", [node("g1", "n1", { claimed_by: claude.surface })]);
	w.setGraph("g2", [node("g2", "n1")]);
	w.ledger.push(applied("g1"));
	await withdraw(w);
	w.ledger.push(applied("g2"));
	w.ledger.push(ledgerEvent({ writer: "claude-code", graph_id: "g1", payload: { action: WITHDRAWAL_DISPOSITION_ACTION, key: WKEY, disposition: "reaffirmed" } }));
	await w.harness.sweep();
	expect(await stateOf(w, W, WKEY)).toBe("notifying");
	expect(flagged(w)).toContain("g2");
	w.setState("g2", "n1", "completed");
	await w.harness.sweep();
	const record = await w.harness.features.get<WithdrawData>(W, WKEY);
	expect(record?.state).toBe("closed");
});
