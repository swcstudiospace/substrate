import { describe, expect, test } from "bun:test";
import { episodeModule, goldenModule, EPISODE, GOLDEN, runGolden } from "./golden.ts";
import { servedModule, SERVED } from "./served.ts";
import { claude, cursor, fakeIndex, operator, rig, serve, type Entry } from "./testkit.ts";

const entry = (id: string): Entry => ({ id, writer: "codex", kind: "fact", text: id, scope: "", created: "2026-01-01T00:00:00.000Z" });

function setup() {
	const entries = [entry("mem-1")];
	const planes = { hindsightDown: false, hindsight: ["h-1"] };
	const rigged = rig([servedModule, goldenModule, episodeModule], {
		index: fakeIndex(entries),
		recordRecallFeedback: async () => ({ ok: true, stored: true }),
		goldenTopIds: async () => {
			if (planes.hindsightDown) throw new Error("down");
			return planes.hindsight;
		},
	});
	return { ...rigged, entries, planes };
}

async function judged(rigged: ReturnType<typeof setup>, recallId: string, caller: "claude-code" | "cursor") {
	await serve(rigged.h, recallId, caller, [{ key: "a", entryId: "mem-1" }, { key: "h-1" }]);
	const actor = caller === "cursor" ? cursor : claude;
	await rigged.h.act(actor, SERVED, recallId, "judge", { itemKey: "a", outcome: "helpful" });
	await rigged.h.act(actor, SERVED, recallId, "judge", { itemKey: "h-1", outcome: "helpful" });
}

async function approved(rigged: ReturnType<typeof setup>): Promise<string> {
	await judged(rigged, "r1", "claude-code");
	const made = await rigged.h.create(claude, GOLDEN, { query: "how to rotate the key", intent: "procedural", recallIds: ["r1"] });
	if (!made.ok) throw new Error(made.error);
	const reply = await rigged.h.act(cursor, GOLDEN, made.record.key, "approve", {});
	if (!reply.ok) throw new Error(reply.error);
	return made.record.key;
}

describe("CF-RECALL-02", () => {
	test("Given two distinct callers judged the same item helpful for one query, when proposals are swept, then one proposal exists with both recall ids.", async () => {
		const rigged = setup();
		await judged(rigged, "r1", "claude-code");
		await judged(rigged, "r2", "cursor");
		await rigged.h.sweep();
		await rigged.h.sweep();
		const records = await rigged.h.features.list<{ supportingRecallIds: string[] }>(GOLDEN);
		expect(records).toHaveLength(1);
		expect(records[0]?.data.supportingRecallIds.sort()).toEqual(["r1", "r2"]);
	});

	test("Given an expected id is forgotten, when the sweep runs, then the question is stale and no run scores it as a regression.", async () => {
		const rigged = setup();
		const key = await approved(rigged);
		const [forgotten] = rigged.entries;
		if (forgotten !== undefined) forgotten.superseded_by = "forgotten:x";
		await rigged.h.sweep();
		expect((await rigged.h.features.get(GOLDEN, key))?.state).toBe("stale");
		expect(await rigged.h.features.list(EPISODE)).toEqual([]);
	});

	test("Given the proposer approves their own question, when submitted, then it is refused.", async () => {
		const rigged = setup();
		await judged(rigged, "r1", "claude-code");
		const made = await rigged.h.create(claude, GOLDEN, { query: "how to rotate the key", intent: "procedural", recallIds: ["r1"] });
		if (!made.ok) throw new Error(made.error);
		expect((await rigged.h.act(claude, GOLDEN, made.record.key, "approve", {})).ok).toBe(false);
	});
});

test("a surface whose verdicts produced a swept proposal cannot approve it", async () => {
	const rigged = setup();
	await judged(rigged, "r1", "claude-code");
	await judged(rigged, "r2", "cursor");
	await rigged.h.sweep();
	const [proposal] = await rigged.h.features.list(GOLDEN);
	expect((await rigged.h.act(cursor, GOLDEN, proposal?.key ?? "", "approve", {})).ok).toBe(false);
});

describe("CF-RECALL-03", () => {
	test("Given an approved question whose id drops out of the index top K, when a run completes, then one episode opens for the index plane.", async () => {
		const rigged = setup();
		await approved(rigged);
		rigged.entries.splice(0);
		await runGolden(rigged.context, "run-1");
		const episodes = await rigged.h.features.list<{ plane: string }>(EPISODE);
		expect(episodes.map((episode) => episode.data.plane)).toEqual(["index"]);
	});

	test("Given Hindsight is down during a run, when it completes, then its open episodes are unchanged.", async () => {
		const rigged = setup();
		await approved(rigged);
		rigged.planes.hindsight = [];
		await runGolden(rigged.context, "run-1");
		const before = await rigged.h.features.list(EPISODE);
		expect(before).toHaveLength(1);
		rigged.planes.hindsightDown = true;
		await runGolden(rigged.context, "run-2");
		expect(await rigged.h.features.list(EPISODE)).toEqual(before);
		expect((await rigged.h.act(operator, EPISODE, before[0]?.key ?? "", "acknowledge", {})).ok).toBe(true);
	});

	test("Given two runs overlap, when both see the same miss, then only one episode exists.", async () => {
		const rigged = setup();
		await approved(rigged);
		rigged.entries.splice(0);
		await Promise.all([runGolden(rigged.context, "run-1"), runGolden(rigged.context, "run-2")]);
		expect(await rigged.h.features.list(EPISODE)).toHaveLength(1);
	});
});
