import { describe, expect, test } from "bun:test";
import type { ControlSteeringCommand } from "../../../planes/spacetime-control.ts";
import type { ControlPlanePort } from "./control.ts";
import type { UnifiedData } from "./directive.ts";
import type { LivenessData } from "./liveness.ts";
import { agent, BINDING, ok, operator, server, sid, world } from "./testkit.ts";

const A = sid("a");
const IDENTITY = "c".repeat(64);

function fakeControl(commands: Map<string, ControlSteeringCommand> = new Map()) {
	const calls: [string, ...unknown[]][] = [];
	const port: ControlPlanePort = {
		publishDirective: (row) => void calls.push(["publishDirective", row]),
		advanceDirective: (id, state) => void calls.push(["advanceDirective", id, state]),
		bindSubscriber: (identity, sessionId) => void calls.push(["bindSubscriber", identity, sessionId]),
		publishLiveness: (row) => void calls.push(["publishLiveness", row]),
		appendTail: (entry) => void calls.push(["appendTail", entry]),
		closeTail: (sessionId) => void calls.push(["closeTail", sessionId]),
		steeringCommand: async (id) => commands.get(id) ?? null,
		boardSession: async () => ({ state: "open", lastSeenMs: Date.parse("2026-12-01T00:00:00.000Z") }),
	};
	const named = (name: string) => calls.filter((call) => call[0] === name).map((call) => call.slice(1));
	return { port, commands, named };
}

describe("control plane wiring", () => {
	test("a pushed directive is published without its body and follows its lifecycle", async () => {
		const control = fakeControl();
		const w = world(control.port);
		w.session(A);
		await w.queue("d1", A, "annotate", { body: "the private words" });
		ok(await w.harness.features.create("CF-STEERING-04", { directive_id: "d1", sequence: w.inbox.sequenceOf("d1") }));
		const [published] = control.named("publishDirective");
		expect(published).toMatchObject([{ directiveId: "d1", sessionId: A }]);
		expect(JSON.stringify(published)).not.toContain("private words");

		const key = `d1:${w.inbox.sequenceOf("d1")}`;
		ok(await w.harness.act(agent, "CF-STEERING-04", key, "subscribe", { session_binding: BINDING }));
		ok(await w.harness.act(agent, "CF-STEERING-04", key, "confirm", { session_binding: BINDING }));
		expect(control.named("advanceDirective")).toEqual([
			["d1", "subscribed"],
			["d1", "delivered"],
		]);
	});

	test("only the session's own proof binds a subscriber identity to it", async () => {
		const control = fakeControl();
		const w = world(control.port);
		w.session(A);
		await w.harness.query(agent, "CF-STEERING-04", "listen", { session_id: A, identity: IDENTITY });
		expect(control.named("bindSubscriber")).toEqual([]);
		const reply = await w.harness.query(agent, "CF-STEERING-04", "listen", { session_id: A, identity: IDENTITY, session_binding: BINDING });
		expect(reply).toMatchObject({ ok: true, result: { listening: true } });
		expect(control.named("bindSubscriber")).toEqual([[IDENTITY, A]]);
	});

	test("a control-plane command follows the same lifecycle and a rejection declines it", async () => {
		const command: ControlSteeringCommand = { commandId: "c1", targetSessionId: A, kind: "note", state: "queued", createdAtMs: Date.parse("2026-12-01T00:00:00.000Z") };
		const control = fakeControl(new Map([["c1", command]]));
		const w = world(control.port);
		const created = ok(await w.harness.create<UnifiedData>(operator, "CF-STEERING-01", { directive_id: "c1", source: "control-plane" }));
		expect(created.data).toMatchObject({ targetSessionId: A, verb: "annotate" });
		control.commands.set("c1", { ...command, state: "rejected" });
		await w.harness.sweep();
		expect((await w.harness.features.get("CF-STEERING-01", "c1"))?.state).toBe("declined");
	});

	test("an unreadable command stays unmapped", async () => {
		const w = world();
		const outcome = await w.harness.create(operator, "CF-STEERING-01", { directive_id: "c1", source: "control-plane" });
		expect(outcome).toMatchObject({ ok: false, error: expect.stringContaining("unmapped") });
	});

	test("the board counts as a liveness source only when it can be read", async () => {
		const control = fakeControl();
		const read = world(control.port);
		read.session(A);
		const withBoard = ok(await read.harness.create<LivenessData>(server, "CF-STEERING-15", { session_id: A }));
		expect(withBoard.data.missing).not.toContain("spacetime-board");
		expect(control.named("publishLiveness")).toMatchObject([[{ sessionId: A, verdict: "live" }]]);

		const off = world();
		off.session(A);
		const without = ok(await off.harness.create<LivenessData>(server, "CF-STEERING-15", { session_id: A }));
		expect(without.data.missing).toContain("spacetime-board");
	});

	test("an open tail receives redacted receipts and is cleared when it ends", async () => {
		const control = fakeControl();
		const w = world(control.port);
		w.session(A);
		ok(await w.harness.create(operator, "CF-STEERING-16", { session_id: A, from_sequence: 0 }));
		const key = `${A}:${operator.surface}:0`;
		ok(await w.harness.act(operator, "CF-STEERING-16", key, "start"));
		await w.harness.observe(w.receipt(A, "bash", { command: "deploy" }, "ran ghp_abcdefghijklmnopqrstuvwxyz0123456789ABCD"));
		const appended = control.named("appendTail");
		expect(appended).toMatchObject([[{ sessionId: A, tool: "bash" }]]);
		expect(JSON.stringify(appended)).not.toContain("ghp_abcdef");
		ok(await w.harness.act(operator, "CF-STEERING-16", key, "end"));
		expect(control.named("closeTail")).toEqual([[A]]);
	});
});
