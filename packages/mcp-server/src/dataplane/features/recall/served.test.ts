import { describe, expect, test } from "bun:test";
import { repeatedVerdict, servedModule, servedSets, SERVED, type ServedData } from "./served.ts";
import { claude, rig, serve } from "./testkit.ts";

function setup() {
	const feedback: { recallId: string; itemKey: string }[] = [];
	const rigged = rig([servedModule], {
		recordRecallFeedback: async (request: { recallId: string; itemKey: string }) => {
			feedback.push(request);
			return { ok: true, stored: true };
		},
	});
	return { ...rigged, feedback };
}

test("a source that did not rank the item falls back to the one that did, and a repeat is recognised", async () => {
	const { h } = setup();
	await serve(h, "r1", "claude-code", [{ key: "A" }, { key: "B" }]);
	expect((await h.act(claude, SERVED, "r1", "judge", { itemKey: "A", outcome: "used", source: "lightrag" })).ok).toBe(true);
	await h.act(claude, SERVED, "r1", "judge", { itemKey: "B", outcome: "used" });
	expect((await h.features.get<ServedData>(SERVED, "r1"))?.data.verdicts["A"]?.source).toBe("hindsight");
	expect(await repeatedVerdict(h.features, "r1", "A", "used", "claude-code")).toBe(true);
	expect(await repeatedVerdict(h.features, "r1", "A", "ignored", "claude-code")).toBe(false);
});

test("served sets are read newest first and no further back than asked", async () => {
	const { h, time, context } = setup();
	await serve(h, "old", "claude-code", [{ key: "A" }]);
	time.advance(60_000);
	const since = time.now().toISOString();
	await serve(h, "new-1", "claude-code", [{ key: "A" }]);
	time.advance(1000);
	await serve(h, "new-2", "claude-code", [{ key: "A" }]);
	const read: string[] = [];
	for await (const set of servedSets(context, ["issued"], since)) read.push(set.key);
	expect(read).toEqual(["new-2", "new-1"]);
});

describe("CF-RECALL-01", () => {
	test("Given a recall served items A and B, when a verdict names item C, then it is refused and no bandit arm or kind utility changes.", async () => {
		const { h, feedback } = setup();
		await serve(h, "r1", "claude-code", [{ key: "A" }, { key: "B" }]);
		const reply = await h.act(claude, SERVED, "r1", "judge", { itemKey: "C", outcome: "helpful" });
		expect(reply.ok).toBe(false);
		expect(feedback).toEqual([]);
	});

	test("Given a derived hit that carries an entry id, when it is judged helpful, then the verdict counts towards that entry's memory kind.", async () => {
		const { h, feedback } = setup();
		await serve(h, "r1", "claude-code", [{ key: "hit-9", entryId: "mem-1" }]);
		expect((await h.act(claude, SERVED, "r1", "judge", { itemKey: "hit-9", outcome: "helpful" })).ok).toBe(true);
		expect(feedback.map((row) => row.itemKey)).toEqual(["mem-1"]);
	});

	test("Given two identical verdicts race, when both commit, then one is counted.", async () => {
		const { h, feedback } = setup();
		await serve(h, "r1", "claude-code", [{ key: "A" }]);
		await Promise.all([1, 2].map(() => h.act(claude, SERVED, "r1", "judge", { itemKey: "A", outcome: "used" })));
		const record = await h.features.get<{ verdicts: Record<string, unknown> }>(SERVED, "r1");
		expect(Object.keys(record?.data.verdicts ?? {})).toEqual(["A"]);
		expect(record?.version).toBe(2);
		expect(feedback).toHaveLength(1);
	});
});
