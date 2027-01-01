import { describe, expect, test } from "bun:test";
import { nextQueuedDirective, SteeringWaiters } from "../../../planning/steering-waiters.ts";
import { claimForPoll, pushedDirectives, type ReceiptData } from "./delivery.ts";
import { agent, BINDING, ok, server, sid, world, type World } from "./testkit.ts";

const A = sid("a");

const meta = (id: string, session = A) => ({
	directive_id: id,
	kind: "annotate" as const,
	from_surface: "omp",
	from_session: sid("f"),
	to_surface: "claude-code",
	to_session: session,
	repo: "acme/widgets",
	queued_at: "2026-12-01T00:00:00.000Z",
});

const queuedNote = (w: World, id: string): void => {
	w.ledger.push(w.event({ writer: "server", session_id: `steering-msg:${id}`, payload: { action: "steering.message.queued", ...meta(id) } }));
};

describe("CF-STEERING-03", () => {
	test("Given 5000 directives and a restart, then the first still reports its receipts.", async () => {
		const w = world();
		w.session(A);
		const entries = Array.from({ length: 5000 }, (_, index) => ({
			directive: { id: `m${index}`, author: { principalId: "omp", kind: "human" as const }, createdAtMs: w.clock.ms, priority: "normal" as const, targetSessionId: A, action: "annotate" as const, body: "note", conflictsWithActivePlan: false },
			queuedAtMs: w.clock.ms,
			deliverySequence: index + 1,
		}));
		await w.inbox.restore(entries);
		for (let index = 0; index < 5000; index += 1) ok(await w.harness.features.create("CF-STEERING-03", meta(`m${index}`)));
		w.restart();
		const report = await w.harness.query(agent, "CF-STEERING-03", "report", { directive_id: "m0", kind: "annotate" });
		expect(report).toMatchObject({ ok: true, result: { found: true, receipts: [{ kind: "queued" }] } });
	}, 30_000);

	test("Given a duplicate delivered report, then one receipt exists.", async () => {
		const w = world();
		w.session(A);
		queuedNote(w, "m1");
		ok(await w.harness.create(agent, "CF-STEERING-03", meta("m1")));
		ok(await w.harness.act(agent, "CF-STEERING-03", "m1:annotate", "deliver"));
		await w.harness.act(agent, "CF-STEERING-03", "m1:annotate", "deliver");
		const record = await w.harness.features.get<ReceiptData>("CF-STEERING-03", "m1:annotate");
		expect(record?.data.receipts.filter((receipt) => receipt.kind === "delivered")).toHaveLength(1);
	});

	test("a caller cannot name itself the recipient, and a note it appended is not a message", async () => {
		const w = world();
		w.session(A);
		await w.queue("m1", A);
		const intruder = { surface: "cursor", isOperator: false, isServer: false } as const;
		expect((await w.harness.create(intruder, "CF-STEERING-03", { ...meta("m1"), to_surface: "cursor" })).ok).toBe(false);
		w.ledger.push(w.event({ surface: "cursor", session_id: "steering-msg:m2", payload: { action: "steering.message.queued", ...meta("m2"), to_surface: "cursor" } }));
		expect((await w.harness.create(intruder, "CF-STEERING-03", meta("m2"))).ok).toBe(false);
		expect(ok(await w.harness.create<ReceiptData>(agent, "CF-STEERING-03", meta("m1"))).data.meta).toMatchObject({ from_surface: "omp", to_surface: "claude-code" });
	});
});

describe("CF-STEERING-04", () => {
	test("Given 500 live sessions, then each receives its directive without a waiter-cap refusal.", async () => {
		const w = world();
		const waiters = new SteeringWaiters();
		const parked = new AbortController();
		const wait = (sessionId: string) => waiters.wait({ sessionId, timeoutMs: 60_000, signal: parked.signal, check: () => null });
		for (let index = 0; index < 256; index += 1) void wait(`full-${index}`);
		expect(await wait("one-more")).toEqual({ status: "busy", scope: "total" });
		let delivered = 0;
		for (let index = 0; index < 500; index += 1) {
			const session = `ls_${index.toString(16).padStart(64, "0")}`;
			w.session(session);
			await w.queue(`p${index}`, session);
			const key = `p${index}:1`;
			ok(await w.harness.features.create("CF-STEERING-04", { directive_id: `p${index}`, sequence: 1 }));
			ok(await w.harness.features.act("CF-STEERING-04", key, "subscribe"));
			if ((await w.harness.features.act("CF-STEERING-04", key, "confirm")).ok) delivered += 1;
		}
		parked.abort();
		expect(delivered).toBe(500);
	}, 30_000);

	test("Given push and long-poll both deliver, then the hook injects it once.", async () => {
		const w = world();
		w.session(A);
		const waiters = new SteeringWaiters();
		const poll = async (): Promise<boolean> => {
			const pushed = await pushedDirectives(w.harness.features, w.inbox, A);
			const result = await waiters.wait({ sessionId: A, timeoutMs: 0, check: () => nextQueuedDirective(w.inbox, A, null, pushed) });
			return result.status === "directive" && (await claimForPoll(w.harness.features, w.inbox, result.record.directive.id));
		};
		const push = async (key: string): Promise<boolean> => {
			await w.harness.act(agent, "CF-STEERING-04", key, "subscribe", { session_binding: BINDING });
			const outcome = await w.harness.act(agent, "CF-STEERING-04", key, "confirm", { session_binding: BINDING });
			return outcome.ok && !outcome.replayed;
		};

		await w.queue("d1", A);
		ok(await w.harness.create(server, "CF-STEERING-04", { directive_id: "d1", sequence: 1 }));
		expect(await push("d1:1")).toBe(true);
		expect(await poll()).toBe(false);

		expect(await w.answer("d1", A)).toBe(true);
		await w.queue("d2", A);
		ok(await w.harness.create(server, "CF-STEERING-04", { directive_id: "d2", sequence: 2 }));
		expect(await poll()).toBe(true);
		expect(await push("d2:2")).toBe(false);
	});
});
