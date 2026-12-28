import { describe, expect, test } from "bun:test";
import { agent, BINDING, ok, operator, sid, world, type World } from "./testkit.ts";

const A = sid("a");

interface Deliverable {
	directives: { id: string }[];
}

async function redirects(w: World): Promise<void> {
	w.session(A);
	await w.queue("r1", A, "redirect");
	await w.queue("r2", A, "redirect", { author: "cursor" });
	await w.harness.observe(w.hint("r2"));
}

async function deliverable(w: World): Promise<string[]> {
	const outcome = await w.harness.query(agent, "CF-STEERING-13", "deliverable", { session_id: A, session_binding: BINDING });
	if (!outcome.ok) throw new Error(outcome.error);
	return (outcome.result as Deliverable).directives.map((directive) => directive.id);
}

describe("CF-STEERING-13", () => {
	test("Given two pending redirects, then neither is injected until resolved.", async () => {
		const w = world();
		await redirects(w);
		expect(await deliverable(w)).toEqual([]);
		const [open] = await w.harness.features.list("CF-STEERING-13", { state: "held" });
		ok(await w.harness.act(operator, "CF-STEERING-13", open?.key ?? "", "pick", { winner: "r2" }));
		expect(await deliverable(w)).toEqual(["r2"]);
	});

	test("two redirects are held before any record exists, and priority decides them", async () => {
		const w = world();
		w.session(A);
		await w.queue("r1", A, "redirect");
		await w.queue("r2", A, "redirect", { author: "cursor", priority: "high" });
		expect(await deliverable(w)).toEqual([]);
		await w.harness.observe(w.hint("r2"));
		await w.harness.sweep();
		expect(await deliverable(w)).toEqual(["r2"]);
	});

	test("Given a pause among them, then the pause applies immediately.", async () => {
		const w = world();
		await redirects(w);
		await w.queue("p1", A, "pause");
		await w.harness.observe(w.hint("p1"));
		expect(await deliverable(w)).toEqual(["p1"]);
	});
});

async function armed(w: World): Promise<void> {
	w.session(A);
	ok(
		await w.harness.create(operator, "CF-STEERING-14", {
			conditional_id: "c1",
			target_session_id: A,
			action: "annotate",
			body: "auth is frozen; ask first",
			trigger: { event_kind: "file.edit", path_scope: "src/auth/**" },
			expires_at: w.iso(3_600_000),
		}),
	);
	w.advance(1000);
}

const touch = (w: World) => w.receipt(A, "edit", { path: "src/auth/login.ts" }, "edit src/auth/login.ts");

describe("CF-STEERING-14", () => {
	test("Given a path trigger, when the matching edit receipt lands, then one directive queues.", async () => {
		const w = world();
		await armed(w);
		await w.harness.observe(touch(w));
		expect(w.inbox.queuedFor(A)).toHaveLength(1);
		expect((await w.harness.features.get("CF-STEERING-14", "c1"))?.state).toBe("queued");
	});

	test("Given two matching events at once, then it fires once.", async () => {
		const w = world();
		await armed(w);
		await Promise.all([w.harness.observe(touch(w)), w.harness.observe(touch(w))]);
		expect(w.inbox.queuedFor(A)).toHaveLength(1);
		expect((await w.harness.features.get("CF-STEERING-14", "c1"))?.version).toBe(3);
	});
});
