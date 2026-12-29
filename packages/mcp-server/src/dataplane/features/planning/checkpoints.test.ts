import { describe, expect, test } from "bun:test";
import { checkpoints } from "./checkpoints.ts";
import { agent, world } from "./testkit.ts";

const ID = "CF-PLANNING-01";
const first = agent("claude-code");
const second = agent("codex");
const hash = (c: string): string => c.repeat(64);
const steps = [
	{ step: "a", fileHash: hash("a") },
	{ step: "b", fileHash: hash("b") },
	{ step: "c", fileHash: hash("c") },
];

async function open() {
	const w = world([checkpoints]);
	const made = await w.h.create(first, ID, { kind: "run", repo: "o/r", phase: "58", steps });
	if (!made.ok) throw new Error(made.error);
	const done = (actor: ReturnType<typeof agent>, step: string, fileHash: string) => w.h.create(actor, ID, { kind: "completion", repo: "o/r", runKey: made.record.key, step, fileHash });
	const resume = async (current = steps) => {
		const reply = await w.h.query(second, ID, "resume", { repo: "o/r", phase: "58", steps: current });
		if (!reply.ok) throw new Error(reply.error);
		return reply.result as { run: { step: string; fileChanged: boolean }[]; completed: unknown[] };
	};
	return { w, runKey: made.record.key, done, resume };
}

describe(ID, () => {
	test("Given two of three steps completed, when a successor asks for the resume plan after a restart, then only the third step is listed to run.", async () => {
		const { w, runKey, done, resume } = await open();
		await done(first, "a", hash("a"));
		await done(first, "b", hash("b"));
		expect((await resume()).run.map((entry) => entry.step)).toEqual(["c"]);
		expect((await w.h.features.get(ID, runKey))?.state).toBe("partial");
		await done(first, "c", hash("c"));
		expect((await w.h.features.get(ID, runKey))?.state).toBe("complete");
	});

	test("Given two surfaces record the same step and hash at once, when both calls settle, then exactly one completion exists.", async () => {
		const { w, done } = await open();
		const both = await Promise.all([done(first, "a", hash("a")), done(second, "a", hash("a"))]);
		expect(both.map((outcome) => outcome.ok)).toEqual([true, true]);
		expect((await w.h.features.list(ID, { keyPrefix: "done|" })).length).toBe(1);
	});

	test("Given a completed step whose file hash changed, when the plan is read, then the step runs again and is flagged fileChanged.", async () => {
		const { done, resume } = await open();
		await done(first, "a", hash("a"));
		const plan = await resume([{ step: "a", fileHash: hash("d") }]);
		expect(plan.run).toMatchObject([{ step: "a", fileChanged: true }]);
	});
});
