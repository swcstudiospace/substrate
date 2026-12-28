import { describe, expect, test } from "bun:test";
import { agent, BINDING, sid, world, type World } from "./testkit.ts";

const A = sid("a");

interface Block {
	included: { id: string }[];
	pointers: { id: string; read_with: string }[];
	omitted: number;
}

async function block(w: World, budget: number): Promise<Block> {
	const outcome = await w.harness.query(agent, "CF-STEERING-18", "assemble", { session_id: A, budget_tokens: budget, session_binding: BINDING });
	if (!outcome.ok) throw new Error(outcome.error);
	return outcome.result as Block;
}

describe("CF-STEERING-18", () => {
	test("Given more notes than fit, then high priority is included first and the rest are counted.", async () => {
		const w = world();
		w.session(A);
		for (const id of ["low1", "low2", "low3"]) await w.queue(id, A, "annotate", { priority: "low", body: "x".repeat(400) });
		await w.queue("urgent", A, "redirect", { priority: "high", body: "y".repeat(400) });
		const result = await block(w, 110);
		expect(result.included.map((item) => item.id)).toEqual(["urgent"]);
		expect(result.pointers).toEqual([]);
		expect(result.omitted).toBe(3);
	});

	test("Given a truncated directive, then the agent is given the id to read it in full.", async () => {
		const w = world();
		w.session(A);
		await w.queue("long", A, "redirect", { body: "z".repeat(2000) });
		const result = await block(w, 40);
		expect(result.included).toEqual([]);
		expect(result.pointers[0]?.read_with).toContain("long");
	});
});
