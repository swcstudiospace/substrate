import { describe, expect, test } from "bun:test";
import type { NexusResult, ReviseInput } from "./anda/port.ts";
import {
	assertionKey,
	detectContradictions,
	normalizeAssertion,
	parseContradictionMode,
	runContradictionPass,
	withContradictionMarks,
	type AssertionRow,
	type ContradictionMode,
} from "./memory-contradiction.ts";
import type { MemoryEntry } from "./types.ts";

function row(over: Partial<AssertionRow> & Pick<AssertionRow, "id" | "text">): AssertionRow {
	return {
		scope: "repo:acme/app",
		kind: "fact",
		subject: "deploy target",
		writer: "claude-code",
		created: "2026-09-30T10:00:00.000Z",
		...over,
	};
}

function standing(over: Partial<MemoryEntry> & Pick<MemoryEntry, "id" | "text">): MemoryEntry {
	return {
		scope: "repo:acme/app",
		kind: "fact",
		subject: "deploy target",
		writer: "claude-code",
		created: "2026-09-30T10:00:00.000Z",
		actor: "agent",
		trust: "agent-claimed",
		ttl: "permanent",
		version: 1,
		entry_hash: "h",
		needs_reverification: false,
		...over,
	};
}

/** A nexus stand-in that keeps one revision per idempotency key, as the Nexus replays a key once. */
function fakeNexus(answer: NexusResult<{ revised: boolean }> = { ok: true, value: { revised: true } }) {
	const byKey = new Map<string, ReviseInput>();
	const calls: ReviseInput[] = [];
	const revise = async (input: ReviseInput): Promise<NexusResult<{ revised: boolean }>> => {
		calls.push(input);
		if (!byKey.has(input.idempotencyKey)) byKey.set(input.idempotencyKey, input);
		return answer;
	};
	return { revise, calls, byKey };
}

const OLDER = row({ id: "m_old", text: "Deploy target is Fly.io", created: "2026-09-30T10:00:00.000Z" });
const NEWER = row({ id: "m_new", text: "Deploy target is Railway", created: "2026-10-01T09:00:00.000Z" });

describe("normalizeAssertion", () => {
	test("lowercases, drops punctuation and collapses whitespace, so a reword that differs only in case or spacing is the same assertion", () => {
		expect(normalizeAssertion("  Deploy   TARGET is  Railway! ")).toBe("deploy target is railway");
		expect(normalizeAssertion("Deploy target is Railway.")).toBe(normalizeAssertion("deploy target is railway"));
	});
});

describe("assertionKey", () => {
	test("is scope, kind and the normalised subject, and is absent when the entry names no subject", () => {
		expect(assertionKey({ scope: "repo:acme/app", kind: "fact", subject: "  Deploy Target. " })).toBe("repo:acme/app|fact|deploy target");
		expect(assertionKey({ scope: "repo:acme/app", kind: "fact", subject: undefined })).toBeNull();
		expect(assertionKey({ scope: "repo:acme/app", kind: "fact", subject: "  " })).toBeNull();
	});
});

describe("detectContradictions", () => {
	test("a fixture with two conflicting facts yields exactly one pair, the older item against the newer", () => {
		expect(detectContradictions([NEWER, OLDER])).toEqual([
			{ key: "repo:acme/app|fact|deploy target", olderId: "m_old", olderText: "Deploy target is Fly.io", olderWriter: "claude-code", newerId: "m_new" },
		]);
	});

	test("the same assertion reworded only in case or punctuation is not a conflict", () => {
		const reworded = row({ id: "m_same", text: "deploy target is railway", created: "2026-09-30T11:00:00.000Z" });
		expect(detectContradictions([NEWER, reworded])).toEqual([]);
	});

	test("different subjects, different kinds and entries without a subject never conflict", () => {
		const otherSubject = row({ id: "m_other", subject: "log sink", text: "Log sink is Loki" });
		const otherKind = row({ id: "m_decision", kind: "decision", text: "Deploy target is Fly.io" });
		const noSubject = row({ id: "m_none", subject: undefined, text: "Deploy target is Fly.io" });
		expect(detectContradictions([NEWER, otherSubject, otherKind, noSubject])).toEqual([]);
	});

	test("three conflicting entries under one key yield one pair per older item, all against the newest", () => {
		const middle = row({ id: "m_mid", text: "Deploy target is Render", created: "2026-09-30T20:00:00.000Z" });
		const pairs = detectContradictions([OLDER, middle, NEWER]);
		expect(pairs.map((pair) => [pair.olderId, pair.newerId])).toEqual([
			["m_mid", "m_new"],
			["m_old", "m_new"],
		]);
	});

	test("the newest row wins by creation time, not by the order it is given", () => {
		expect(detectContradictions([NEWER, OLDER]).map((pair) => pair.newerId)).toEqual(["m_new"]);
		expect(detectContradictions([OLDER, NEWER]).map((pair) => pair.newerId)).toEqual(["m_new"]);
	});
});

describe("parseContradictionMode", () => {
	test("shadow and enforce are read in any case and surrounding space; anything else is off", () => {
		expect(parseContradictionMode(" ENFORCE ")).toBe("enforce");
		expect(parseContradictionMode("shadow")).toBe("shadow");
		expect(parseContradictionMode("on")).toBe("off");
		expect(parseContradictionMode("")).toBe("off");
		expect(parseContradictionMode(undefined)).toBe("off");
	});
});

describe("runContradictionPass", () => {
	test("enforce writes exactly one supersession for the conflicting pair, keyed by the pair, and keeps the older text", async () => {
		const nexus = fakeNexus();
		const result = await runContradictionPass({ mode: "enforce", rows: async () => [OLDER, NEWER], revise: nexus.revise });
		expect(result).toEqual({ mode: "enforce", detected: 1, superseded: 1, pending: 0 });
		expect(nexus.calls).toHaveLength(1);
		const [call] = nexus.calls;
		expect(call?.space).toBe("sub-claude-code");
		expect(call?.assertionId).toBe("m_old");
		expect(call?.idempotencyKey).toBe("contradiction:m_old:m_new");
		expect(call?.text).toBe("Deploy target is Fly.io [superseded by contradiction m_new]");
	});

	test("a rerun over the same rows replays the same key and leaves one revision in the nexus", async () => {
		const nexus = fakeNexus();
		await runContradictionPass({ mode: "enforce", rows: async () => [OLDER, NEWER], revise: nexus.revise });
		const second = await runContradictionPass({ mode: "enforce", rows: async () => [OLDER, NEWER], revise: nexus.revise });
		expect(second.superseded).toBe(1);
		expect(nexus.byKey.size).toBe(1);
	});

	test("shadow detects and logs one line of counts and revises nothing", async () => {
		const nexus = fakeNexus();
		const lines: string[] = [];
		const result = await runContradictionPass({ mode: "shadow", rows: async () => [OLDER, NEWER], revise: nexus.revise, log: (line) => lines.push(line) });
		expect(result).toEqual({ mode: "shadow", detected: 1, superseded: 0, pending: 0 });
		expect(nexus.calls).toHaveLength(0);
		expect(lines).toEqual(["memory contradictions (shadow): 1 conflicting pair(s), nothing written"]);
	});

	test("off reads no rows and revises nothing", async () => {
		const nexus = fakeNexus();
		let reads = 0;
		const result = await runContradictionPass({
			mode: "off",
			rows: async () => {
				reads += 1;
				return [OLDER, NEWER];
			},
			revise: nexus.revise,
		});
		expect(result).toEqual({ mode: "off", detected: 0, superseded: 0, pending: 0 });
		expect(reads).toBe(0);
		expect(nexus.calls).toHaveLength(0);
	});

	test("the source rows are byte-identical after an enforce pass", async () => {
		const sources = [OLDER, NEWER];
		const before = JSON.stringify(sources);
		await runContradictionPass({ mode: "enforce", rows: async () => sources, revise: fakeNexus().revise });
		expect(JSON.stringify(sources)).toBe(before);
		expect(sources).toHaveLength(2);
	});

	test("a refused revise is pending for the next pass, never counted as superseded", async () => {
		const refused: NexusResult<{ revised: boolean }> = { ok: false, reason: "unavailable" };
		const result = await runContradictionPass({ mode: "enforce", rows: async () => [OLDER, NEWER], revise: fakeNexus(refused).revise });
		expect(result).toEqual({ mode: "enforce", detected: 1, superseded: 0, pending: 1 });
	});

	test("a writer that names no valid surface space is pending and is never sent to the nexus", async () => {
		const nexus = fakeNexus();
		const bad = row({ id: "m_bad", writer: "Not A Surface!", text: "Deploy target is Fly.io" });
		const result = await runContradictionPass({ mode: "enforce", rows: async () => [bad, NEWER], revise: nexus.revise });
		expect(result).toEqual({ mode: "enforce", detected: 1, superseded: 0, pending: 1 });
		expect(nexus.calls).toHaveLength(0);
	});
});

describe("withContradictionMarks", () => {
	const older = standing({ id: "m_old", text: "Deploy target is Fly.io", created: "2026-09-30T10:00:00.000Z" });
	const newer = standing({ id: "m_new", text: "Deploy target is Railway", created: "2026-10-01T09:00:00.000Z" });

	test("enforce marks the older item superseded by the newer one, and only that item", () => {
		const marked = withContradictionMarks([older, newer], "enforce");
		expect(marked.map((entry) => [entry.id, entry.superseded_by])).toEqual([
			["m_old", "m_new"],
			["m_new", undefined],
		]);
	});

	test("the input entries are not mutated", () => {
		withContradictionMarks([older, newer], "enforce");
		expect(older.superseded_by).toBeUndefined();
	});

	test("shadow, off and an unset mode return the entries unchanged", () => {
		const modes: Array<ContradictionMode | undefined> = ["shadow", "off", undefined];
		for (const mode of modes) {
			const out = withContradictionMarks([older, newer], mode);
			expect(out).toEqual([older, newer]);
			expect(out[0]?.superseded_by).toBeUndefined();
		}
	});
});
