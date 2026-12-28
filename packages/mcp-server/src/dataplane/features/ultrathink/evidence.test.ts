import { expect, test } from "bun:test";
import { receiptId } from "../../contracts.ts";
import { EXECUTOR, OWNER, PLAN, REVIEWER, node, record, stateOf, world } from "./test-support.ts";

const E = "CF-ULTRATHINK-15";
const criterion = { planSessionId: PLAN, criterion: "the parser rejects empty input", nodeId: "n1" };

function toolCall(w: ReturnType<typeof world>, sessionId: string, callId = "c1"): string {
	w.report("tool.receipt", {
		surface: "codex",
		kind: "tool.call",
		session: sessionId,
		payload: { call_id: callId, tool: "bash", outcome: "ok", started_at: "2026-12-28T10:00:00.000Z", duration_ms: 5, args_digest: "a".repeat(64), args_keys: ["command"] },
	});
	return receiptId("codex", sessionId, callId);
}

test("Given a claim citing a receipt from another session, When checked, Then it is refuted.", async () => {
	const w = world();
	w.graph(PLAN, [w.leased("n1", "codex")]);
	const foreign = toolCall(w, "other-session");
	const created = record(await w.harness.create(OWNER, E, criterion));
	record(await w.harness.act(EXECUTOR, E, created.key, "claim", { receipts: [foreign], sessionId: "my-session" }));
	expect((await w.harness.act(REVIEWER, E, created.key, "prove")).ok).toBe(false);
	record(await w.harness.act(REVIEWER, E, created.key, "refute", {}));
	expect(await stateOf(w.harness, E, created.key)).toBe("refuted");
});

test("a lease on one node binds no criterion to another, or to the plan", async () => {
	const w = world();
	w.graph(PLAN, [node("n1"), w.leased("n2", "codex")]);
	expect((await w.harness.create(EXECUTOR, E, criterion)).ok).toBe(false);
	expect((await w.harness.create(EXECUTOR, E, { planSessionId: PLAN, criterion: criterion.criterion })).ok).toBe(false);
	expect((await w.harness.create(EXECUTOR, E, { ...criterion, nodeId: "n2" })).ok).toBe(true);
});

test("Given an amendment lands after proof, When applied, Then the criterion is voided and blocks closure.", async () => {
	const w = world();
	w.graph(PLAN, [node("n1"), w.leased("n2", "codex")]);
	const receipt = toolCall(w, "my-session");
	const created = record(await w.harness.create(OWNER, E, criterion));
	record(await w.harness.act(EXECUTOR, E, created.key, "claim", { receipts: [receipt], sessionId: "my-session" }));
	record(await w.harness.act(REVIEWER, E, created.key, "prove"));
	const amendment = record(
		await w.harness.create(OWNER, "CF-ULTRATHINK-01", { planSessionId: PLAN, clientKey: "a", baseRevision: 1, invalidates: ["n1"], reason: "input rules changed" }),
	);
	record(await w.harness.act(OWNER, "CF-ULTRATHINK-01", amendment.key, "submit"));
	expect(await stateOf(w.harness, E, created.key)).toBe("voided");
	const closable = async (): Promise<boolean> => {
		const closure = await w.harness.query(OWNER, E, "closure", { planSessionId: PLAN, nodeId: "n1" });
		if (!closure.ok) throw new Error(closure.error);
		return (closure.result as { closable: boolean }).closable;
	};
	expect(await closable()).toBe(false);

	// A newer proof of the same criterion replaces the voided one.
	w.advance(1);
	const again = toolCall(w, "my-session", "c2");
	const reproof = record(await w.harness.create(OWNER, E, { ...criterion, receipts: [again] }));
	record(await w.harness.act(EXECUTOR, E, reproof.key, "claim", { receipts: [again], sessionId: "my-session" }));
	expect(await closable()).toBe(false);
	record(await w.harness.act(REVIEWER, E, reproof.key, "prove"));
	expect(await closable()).toBe(true);
});
