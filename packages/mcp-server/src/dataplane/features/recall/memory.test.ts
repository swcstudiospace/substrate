import { describe, expect, test } from "bun:test";
import type { SQL } from "bun";
import { reinforcementLines, reinforceModule, reverifyModule, REINFORCE, REVERIFY } from "./memory.ts";
import { claude, clock, cursor, fakeIndex, operator, rig, server, type Entry } from "./testkit.ts";

const DEADLINE = "2026-02-01T00:00:00.000Z";

function reverifying() {
	const entries: Entry[] = [{ id: "mem-1", writer: "claude-code", kind: "fact", text: "x", scope: "", created: "2026-01-01T00:00:00.000Z", reverify_after: DEADLINE }];
	const rigged = rig([reverifyModule], {
		index: fakeIndex(entries),
		stampReverifyAfter: async (id: string, iso: string) => {
			const entry = entries.find((candidate) => candidate.id === id);
			if (entry !== undefined) entry.reverify_after = iso;
			return true;
		},
		artefactGet: async () => ({ status: 200, body: { created_at: "2026-02-15T00:00:00.000Z" } }),
		memoryForget: async () => ({ counts: { marked: 1, already_forgotten: 0, already_superseded: 0 } }),
		memoryScopeView: () => ({ registry: new Map(), grants: [] }),
	});
	const key = `mem-1|${DEADLINE}`;
	const open = async () => {
		await rigged.h.create(server, REVERIFY, { memoryId: "mem-1", deadline: DEADLINE });
		await rigged.h.act(cursor, REVERIFY, key, "claim", {});
	};
	return { ...rigged, entries, key, open };
}

const evidence = { evidenceRef: "artefact|repo:o/r|abc" };

describe("CF-RECALL-13", () => {
	test("Given an entry past its deadline, when a peer confirms it with evidence, then the deadline moves forward and the next recall no longer marks it.", async () => {
		const { h, key, open, entries, time } = reverifying();
		await open();
		const reply = await h.act(cursor, REVERIFY, key, "confirm", evidence);
		expect(reply.ok).toBe(true);
		expect(Date.parse(entries[0]?.reverify_after ?? "")).toBeGreaterThan(time.now().getTime());
	});

	test("Given the writer confirms its own entry, when submitted, then it is refused and the deadline is unchanged.", async () => {
		const { h, key, open, entries } = reverifying();
		await open();
		expect((await h.act(claude, REVERIFY, key, "confirm", evidence)).ok).toBe(false);
		expect(entries[0]?.reverify_after).toBe(DEADLINE);
	});

	test("Given the entry is superseded while claimed, when the holder then confirms, then it is refused and the item reads refuted.", async () => {
		const { h, key, open, entries } = reverifying();
		await open();
		const [entry] = entries;
		if (entry !== undefined) entry.superseded_by = "mem-2";
		expect((await h.act(cursor, REVERIFY, key, "confirm", evidence)).ok).toBe(false);
		expect((await h.features.get(REVERIFY, key))?.state).toBe("refuted");
	});
});

test("a peer without a write grant cannot make an entry be forgotten; an operator with newer evidence can", async () => {
	const { h, key, open } = reverifying();
	await open();
	expect((await h.act(cursor, REVERIFY, key, "refute", evidence)).ok).toBe(false);
	expect((await h.act(operator, REVERIFY, key, "refute", { evidenceRef: "event:none" })).ok).toBe(false);
	expect((await h.act(operator, REVERIFY, key, "refute", evidence)).ok).toBe(true);
});

function reinforcing() {
	const time = clock();
	// Utility 0.925: at 20 days the factor (about 0.87) sits between the floor and the due line.
	const entries: Entry[] = [{ id: "mem-1", writer: "claude-code", kind: "fact", text: "rotate keys monthly", scope: "", created: new Date(time.now().getTime() - 20 * 86_400_000).toISOString() }];
	const sql = ((first: TemplateStringsArray | unknown[]) => ("raw" in first ? Promise.resolve(entries) : first)) as unknown as SQL;
	const rigged = rig(
		[reinforceModule],
		{ index: fakeIndex(entries, { readRecallDecayRows: async () => [{ memoryClass: "fact", halfLifeS: 30 * 86_400, utilitySum: 90, sampleCount: 95, refreshedMs: 0 }] }) },
		time,
		sql,
	);
	return { ...rigged, entries };
}

test("another repository's private entry is not carried into a brief", async () => {
	const { h, context, entries } = reinforcing();
	await h.sweep();
	const [entry] = entries;
	if (entry !== undefined) entry.scope = "agent:claude-code";
	expect(await reinforcementLines(context, "claude-code", "b1", "o/r")).toEqual([]);
	expect((await h.features.get(REINFORCE, "mem-1"))?.state).toBe("due");
});

describe("CF-RECALL-16", () => {
	test("Given a due entry, when its writer is next briefed, then it is carried once and reads surfaced.", async () => {
		const { h, context } = reinforcing();
		await h.sweep();
		expect(await reinforcementLines(context, "claude-code", "b1")).toEqual(["rotate keys monthly"]);
		expect(await reinforcementLines(context, "claude-code", "b2")).toEqual([]);
		expect((await h.features.get(REINFORCE, "mem-1"))?.state).toBe("surfaced");
	});

	test("Given the server restarts inside the cooldown, when the round runs, then the entry is not scheduled again.", async () => {
		const { h, context } = reinforcing();
		await h.sweep();
		await reinforcementLines(context, "claude-code", "b1");
		await h.sweep();
		const records = await h.features.list(REINFORCE);
		expect(records.map((record) => record.state)).toEqual(["surfaced"]);
	});

	test("Given the entry is forgotten after scheduling, when the brief is composed, then it is not carried and reads lapsed.", async () => {
		const { h, context, entries } = reinforcing();
		await h.sweep();
		const [entry] = entries;
		if (entry !== undefined) entry.superseded_by = "forgotten:x";
		expect(await reinforcementLines(context, "claude-code", "b1")).toEqual([]);
		expect((await h.features.get(REINFORCE, "mem-1"))?.state).toBe("lapsed");
	});
});
