import { describe, expect, test } from "bun:test";
import type { SequenceData } from "./supersede.ts";
import { ok, operator, sid, world, type World } from "./testkit.ts";

const A = sid("a");

describe("CF-STEERING-09", () => {
	test("Given revoke and ack race, then exactly one wins and the loser is told which.", async () => {
		const w = world();
		w.session(A);
		await w.queue("d1", A);
		ok(await w.harness.create(operator, "CF-STEERING-09", { directive_id: "d1" }));
		const [acked, revoked] = await Promise.all([w.answer("d1", A), w.harness.act(operator, "CF-STEERING-09", "d1:", "revoke")]);
		expect(acked).not.toBe(revoked.ok);
		if (!revoked.ok) expect(revoked.error).toContain("acknowledgement committed first (outcome applied)");
		else expect(w.inbox.get("d1")).toMatchObject({ state: "acknowledged", outcome: "declined" });
	});

	test("Given a revoked directive already delivered, then the session receives a retraction.", async () => {
		const w = world();
		w.session(A);
		await w.queue("d1", A);
		ok(await w.harness.create(operator, "CF-STEERING-09", { directive_id: "d1" }));
		ok(await w.harness.act(operator, "CF-STEERING-09", "d1:", "revoke"));
		expect(w.inbox.queuedFor(A).map((entry) => entry.record.directive.id)).toEqual(["retract-d1"]);
		expect(w.inbox.get("retract-d1")?.directive.body).toContain("d1 was withdrawn");
	});
});

async function sequence(w: World, actions: readonly ("pause" | "annotate")[]): Promise<void> {
	w.session(A);
	ok(await w.harness.create(operator, "CF-STEERING-12", { sequence_id: "s1", session_id: A, steps: actions.map((action, index) => ({ action, body: `step ${index + 1}` })) }));
	ok(await w.harness.act(operator, "CF-STEERING-12", "s1", "start"));
}

describe("CF-STEERING-12", () => {
	test("Given step 2 depends on step 1, then it is not delivered before step 1 applies.", async () => {
		const w = world();
		await sequence(w, ["annotate", "annotate"]);
		await w.harness.sweep();
		expect(w.inbox.get("seq-s1-2")).toBeNull();
		await w.answer("seq-s1-1", A);
		await w.harness.sweep();
		expect(w.inbox.get("seq-s1-2")?.state).toBe("queued");
	});

	test("Given an abort mid-sequence that left the session paused, then a resume is offered to the operator.", async () => {
		const w = world();
		await sequence(w, ["pause", "annotate"]);
		await w.answer("seq-s1-1", A);
		await w.harness.sweep();
		await w.answer("seq-s1-2", A, "declined");
		await w.harness.sweep();
		const record = await w.harness.features.get<SequenceData>("CF-STEERING-12", "s1");
		expect(record?.state).toBe("aborted");
		const offers = await w.harness.query(operator, "CF-STEERING-12", "offers", { sequence_id: "s1" });
		expect(offers).toMatchObject({ ok: true, result: { resume: { session_id: A } } });
	});
});
