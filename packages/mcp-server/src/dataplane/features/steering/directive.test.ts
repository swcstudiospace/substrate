import { describe, expect, test } from "bun:test";
import { agent, BINDING, ok, operator, server, sid, world, type World } from "./testkit.ts";

const A = sid("a");

const loopEvent = (w: World, id: string, status: string): void => {
	w.ledger.push(w.event({ session_id: A, payload: { action: "loop.steering-directive", directiveId: id, graphId: "ut-graph-00000000", nodeId: null, status } }));
};

describe("CF-STEERING-01", () => {
	test("Given a loop directive, when acknowledged through the inbox, then both views show one lifecycle.", async () => {
		const w = world();
		w.session(A);
		await w.queue("d1", A);
		loopEvent(w, "d1", "issued");
		ok(await w.harness.create(operator, "CF-STEERING-01", { directive_id: "d1", source: "loop" }));
		expect(await w.answer("d1", A)).toBe(true);
		await w.harness.sweep();
		const view = await w.harness.query(operator, "CF-STEERING-01", "view", { directive_id: "d1" });
		expect(view).toMatchObject({ ok: true, result: { lifecycle: "applied", inbox: "applied" } });
	});

	test("Given conflicting terminal reports from two sources, then the first stands and the second is refused.", async () => {
		const w = world();
		w.session(A);
		await w.queue("d1", A);
		ok(await w.harness.create(operator, "CF-STEERING-01", { directive_id: "d1", source: "inbox" }));
		await w.answer("d1", A, "declined");
		loopEvent(w, "d1", "applied");
		ok(await w.harness.act(agent, "CF-STEERING-01", "d1", "deliver", { session_binding: BINDING }));
		ok(await w.harness.act(server, "CF-STEERING-01", "d1", "acknowledge", {}));
		ok(await w.harness.act(operator, "CF-STEERING-01", "d1", "apply", { report_source: "loop" }));
		const late = await w.harness.act(operator, "CF-STEERING-01", "d1", "decline", { report_source: "inbox" });
		expect(late.ok).toBe(false);
		expect((await w.harness.features.get("CF-STEERING-01", "d1"))?.state).toBe("applied");
	});

	test("another surface's applied report, or a session proof with no evidence, moves nothing", async () => {
		const w = world();
		w.session(A);
		await w.queue("d1", A);
		ok(await w.harness.create(operator, "CF-STEERING-01", { directive_id: "d1", source: "inbox" }));
		w.ledger.push(w.event({ surface: "cursor", session_id: A, payload: { action: "loop.steering-directive", directiveId: "d1", graphId: "ut-graph-00000000", nodeId: null, status: "applied" } }));
		expect((await w.harness.act(agent, "CF-STEERING-01", "d1", "deliver", { session_binding: BINDING })).ok).toBe(false);
		await w.harness.sweep();
		expect((await w.harness.features.get("CF-STEERING-01", "d1"))?.state).toBe("issued");
	});
});

describe("CF-STEERING-02", () => {
	const queue = (w: World, id: string) => w.harness.create(operator, "CF-STEERING-02", { directive_id: id, target_session_id: A, action: "annotate", body: `note ${id}` });

	test("Given a queued directive, when the server restarts, then it is delivered once in its original sequence.", async () => {
		const w = world();
		w.session(A);
		ok(await queue(w, "d1"));
		ok(await queue(w, "d2"));
		w.restart();
		await w.harness.sweep();
		await w.harness.sweep();
		expect(w.inbox.queuedFor(A).map((entry) => [entry.record.directive.id, entry.sequence])).toEqual([["d1", 1], ["d2", 2]]);
		expect((await w.harness.features.get("CF-STEERING-02", "d1"))?.state).toBe("restored");
	});

	test("a directive the store cannot take is refused and not queued", async () => {
		const w = world();
		w.session(A);
		w.failStore();
		await expect(w.queue("d1", A)).rejects.toThrow("audit-unavailable");
		expect((await queue(w, "d2")).ok).toBe(false);
		expect(w.inbox.queuedFor(A)).toEqual([]);
	});

	test("every queued directive is stored before the queue answers", async () => {
		const w = world();
		w.session(A);
		await w.queue("d1", A);
		expect((await w.harness.features.get("CF-STEERING-02", "d1"))?.state).toBe("queued");
	});

	test("Given an ack racing the reload, then it applies once.", async () => {
		const w = world();
		w.session(A);
		ok(await queue(w, "d1"));
		w.restart();
		const ack = () => w.harness.act(agent, "CF-STEERING-02", "d1", "acknowledge", { outcome: "applied", session_binding: BINDING });
		await Promise.all([w.harness.sweep(), ack()]);
		await w.harness.sweep();
		await ack();
		const record = await w.harness.features.get("CF-STEERING-02", "d1");
		expect(record?.state).toBe("acknowledged");
		expect(w.inbox.get("d1")).toMatchObject({ state: "acknowledged", outcome: "applied" });
		expect(w.inbox.queuedFor(A)).toEqual([]);
	});
});
