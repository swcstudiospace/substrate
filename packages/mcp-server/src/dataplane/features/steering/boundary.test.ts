import { describe, expect, test } from "bun:test";
import type { CheckpointData } from "./boundary.ts";
import { agent, BINDING, ok, operator, sid, world, type World } from "./testkit.ts";

const A = sid("a");

const boundary = (w: World, call: string, tool = "edit") =>
	w.harness.create<CheckpointData>(agent, "CF-STEERING-06", { session_id: A, tool_call_id: call, tool, session_binding: BINDING });

describe("CF-STEERING-06", () => {
	test("Given a redirect queued before a tool call, then the agent sees it before that call runs.", async () => {
		const w = world();
		w.session(A);
		await w.queue("r1", A, "redirect", { body: "work on the parser instead" });
		const record = ok(await boundary(w, "t1"));
		expect(record.state).toBe("pending");
		expect(record.data.decision).toBe("redirect");
		expect(record.data.directives).toEqual([{ id: "r1", action: "redirect", body: "work on the parser instead" }]);
	});

	test("Given a directive arriving mid-call, then it is applied at the next boundary and the gap is recorded.", async () => {
		const w = world();
		w.session(A);
		ok(await boundary(w, "t1"));
		w.advance(1000);
		await w.queue("n1", A);
		w.advance(2000);
		const next = ok(await boundary(w, "t2"));
		expect(next.state).toBe("pending");
		expect(next.data.lateArrivals).toEqual([{ directiveId: "n1", gapMs: 2000 }]);
		expect(ok(await w.harness.act(agent, "CF-STEERING-06", `${A}:t2`, "inject", { session_binding: BINDING })).state).toBe("clear");
	});
});

async function paused(w: World): Promise<void> {
	w.session(A);
	await w.queue("p1", A, "pause");
	ok(await w.harness.create(operator, "CF-STEERING-07", { directive_id: "p1", session_id: A }));
	ok(await w.harness.act(operator, "CF-STEERING-07", "p1", "arm"));
}

describe("CF-STEERING-07", () => {
	test("Given a paused session, when it attempts an edit through a supporting hook, then the edit is refused.", async () => {
		const w = world();
		await paused(w);
		const check = await w.harness.query(agent, "CF-STEERING-07", "check", { session_id: A, tool: "edit" });
		expect(check).toMatchObject({ ok: true, result: { allowed: false } });
		expect(ok(await boundary(w, "t1")).data.decision).toBe("hold");
	});

	test("Given an unsupported harness edits anyway, then a violation is raised within one receipt.", async () => {
		const w = world();
		await paused(w);
		w.advance(1000);
		await w.harness.observe(w.receipt(A, "edit", { path: "src/a.ts" }, "edit src/a.ts"));
		expect((await w.harness.features.get("CF-STEERING-07", "p1"))?.state).toBe("violated");
	});

	test("a queued pause arms its gate and holds every tool not known to be read-only", async () => {
		const w = world();
		w.session(A);
		await w.queue("p1", A, "pause");
		const allowed = async (tool: string): Promise<boolean> => {
			const check = await w.harness.query(agent, "CF-STEERING-07", "check", { session_id: A, tool });
			if (!check.ok) throw new Error(check.error);
			return (check.result as { allowed: boolean }).allowed;
		};
		// Held before anything observed the queue.
		expect(await allowed("str_replace_editor")).toBe(false);
		await w.harness.observe(w.hint("p1"));
		expect((await w.harness.features.get("CF-STEERING-07", "p1"))?.state).toBe("enforced");
		for (const tool of ["edit_file", "search_replace", "run_terminal_cmd", "write_file", "delete_file", "patch", "terminal"]) expect(await allowed(tool)).toBe(false);
		for (const tool of ["read", "Grep", "mcp__substrate__steering_acknowledge"]) expect(await allowed(tool)).toBe(true);
	});
});
