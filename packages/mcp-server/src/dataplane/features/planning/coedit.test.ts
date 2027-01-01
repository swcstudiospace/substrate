import { describe, expect, test } from "bun:test";
import { changeSets } from "./changesets.ts";
import { holds, planningWriteGate } from "./holds.ts";
import { mergeSessions, type MergeData } from "./merge.ts";
import { planningSealRefusal, sectionSeals } from "./seals.ts";
import { agent, world } from "./testkit.ts";

const author = agent("claude-code");
const peer = agent("codex");
const scope = "repo:app";
const conflict = { kind: "planning.conflict", status: "open", repo: "o/app", key: { by: "phase", phase: "58" }, phases: ["58"], plans: [], sessionIds: ["s1", "s2"], detectedAtMs: 1 };
const write = { scope, doc: "phase-58-plan", section: "goal", text: "new goal" };

function gateWorld() {
	const w = world([holds]);
	const context = { deps: { substrate: w.substrate, config: { memoryScope: undefined }, now: () => new Date("2027-03-01T00:00:00.000Z") }, features: w.h.features, lock: w.h.lock };
	const gate = () => planningWriteGate(w.h as unknown as Parameters<typeof planningWriteGate>[0], context as unknown as Parameters<typeof planningWriteGate>[1], author, write, "enforce");
	return { w, gate };
}

describe("CF-PLANNING-02", () => {
	test("Given presence cannot be read under enforce, when a section of a phase document is written, then it is refused and names the reason.", async () => {
		const { w, gate } = gateWorld();
		w.state.presence = "unavailable";
		const result = await gate();
		expect(result.allow).toBe(false);
		expect(result.reason).toContain("presence cannot be read");
	});

	test("Given two checkouts hold an open conflict on a phase, when a section of a document naming that phase is written without an override, then it is held with the conflict signature.", async () => {
		const { w, gate } = gateWorld();
		w.state.conflicts = [conflict];
		const result = await gate();
		expect(result.allow).toBe(false);
		expect(result.conflictSignature).toMatch(/^[0-9a-f]{64}$/);
		expect((await w.h.features.get("CF-PLANNING-02", result.holdKey ?? ""))?.state).toBe("held");
	});

	test("Given the writer approves its own hold, when the call is made, then it is refused as forbidden.", async () => {
		const { w, gate } = gateWorld();
		w.state.conflicts = [conflict];
		const held = await gate();
		const own = await w.h.act(author, "CF-PLANNING-02", held.holdKey ?? "", "override", { reason: "mine" });
		expect(own).toMatchObject({ ok: false, code: "dataplane.forbidden" });
		expect((await w.h.act(peer, "CF-PLANNING-02", held.holdKey ?? "", "override", { reason: "agreed" })).ok).toBe(true);
		expect((await gate()).allow).toBe(true);
	});
});

const MERGE = "CF-PLANNING-05";

function mergeWorld() {
	const w = world([mergeSessions]);
	for (let version = 1; version <= 3; version += 1) w.writeSection(scope, "plan", "goal", `one\ntwo\nthree\nv${version}`, "omp");
	const base = "one\ntwo\nthree\nv3";
	const open = (text: string) => w.h.create<MergeData>(author, MERGE, { scope, doc: "plan", section: "goal", baseVersion: 3, text });
	const get = async (key: string) => w.h.features.get<MergeData>(MERGE, key);
	return { w, base, open, get };
}

describe(MERGE, () => {
	test("Given two writers changed different lines from version 3, when the second writes, then both changes are combined without manual resolution.", async () => {
		const { w, open, get } = mergeWorld();
		w.writeSection(scope, "plan", "goal", "ONE\ntwo\nthree\nv3", "codex");
		const made = await open("one\ntwo\nTHREE\nv3");
		if (!made.ok) throw new Error(made.error);
		expect((await get(made.record.key))?.state).toBe("applied");
		expect(w.sectionText(scope, "plan", "goal")).toBe("ONE\ntwo\nTHREE\nv3");
	});

	test("Given both changed the same line, when the merge opens, then that hunk carries base, ours and theirs.", async () => {
		const { w, open, get } = mergeWorld();
		w.writeSection(scope, "plan", "goal", "one\ntheirs\nthree\nv3", "codex");
		const made = await open("one\nours\nthree\nv3");
		if (!made.ok) throw new Error(made.error);
		const record = await get(made.record.key);
		expect(record?.state).toBe("conflicted");
		expect(record?.data.hunks).toMatchObject([{ base: "two", ours: "ours", theirs: "theirs" }]);
	});

	test("Given a third write lands before apply, when apply runs, then the merge returns to conflicted and nothing is overwritten.", async () => {
		const { w, open, get } = mergeWorld();
		w.writeSection(scope, "plan", "goal", "one\ntheirs\nthree\nv3", "codex");
		const made = await open("one\nours\nthree\nv3");
		if (!made.ok) throw new Error(made.error);
		await w.h.act(author, MERGE, made.record.key, "resolve", { resolutions: [{ hunk: 0, resolution: "ours" }] });
		w.writeSection(scope, "plan", "goal", "third", "omp");
		expect((await w.h.act(author, MERGE, made.record.key, "apply")).ok).toBe(false);
		expect((await get(made.record.key))?.state).toBe("conflicted");
		expect(w.sectionText(scope, "plan", "goal")).toBe("third");
	});
});

const SET = "CF-PLANNING-06";

function setWorld() {
	const w = world([changeSets, sectionSeals]);
	for (const section of ["a", "b", "c"]) w.writeSection(scope, "plan", section, `${section}1`, "omp");
	const edits = (versions: number[] = [1, 1, 1]) => ["a", "b", "c"].map((section, index) => ({ section, text: `${section}2`, expectedVersion: versions[index] ?? 1 }));
	const texts = () => ["a", "b", "c"].map((section) => w.sectionText(scope, "plan", section));
	return { w, edits, texts };
}

describe(SET, () => {
	test("Given three sections with current versions, when applied, then all three advance together.", async () => {
		const { w, edits, texts } = setWorld();
		const made = await w.h.create(author, SET, { scope, doc: "plan", changeSetId: "s1", edits: edits() });
		if (!made.ok) throw new Error(made.error);
		expect((await w.h.features.get(SET, made.record.key))?.state).toBe("applied");
		expect(texts()).toEqual(["a2", "b2", "c2"]);
	});

	test("Given one section is stale, when the set is submitted, then none is written.", async () => {
		const { w, edits, texts } = setWorld();
		const made = await w.h.create(author, SET, { scope, doc: "plan", changeSetId: "s2", edits: edits([1, 7, 1]) });
		if (!made.ok) throw new Error(made.error);
		expect((await w.h.features.get(SET, made.record.key))?.state).toBe("rejected");
		expect(texts()).toEqual(["a1", "b1", "c1"]);
	});

	test("Given the process dies after the first write, when the sweep runs, then the set ends applied or fully compensated.", async () => {
		const { w, edits, texts } = setWorld();
		w.state.failWrite = 2;
		const made = await w.h.create(author, SET, { scope, doc: "plan", changeSetId: "s3", edits: edits() });
		if (!made.ok) throw new Error(made.error);
		expect((await w.h.features.get(SET, made.record.key))?.state).toBe("applying");
		await w.h.sweep();
		expect((await w.h.features.get(SET, made.record.key))?.state).toBe("applied");
		expect(texts()).toEqual(["a2", "b2", "c2"]);
	});
});

const SEAL = "CF-PLANNING-07";

async function sealWorld() {
	const w = world([sectionSeals]);
	const version = w.writeSection(scope, "plan", "goal", "agreed", "claude-code");
	const made = await w.h.create(author, SEAL, { scope, doc: "plan", section: "goal", sealedVersion: version });
	if (!made.ok) throw new Error(made.error);
	const context = { deps: { substrate: w.substrate, now: () => new Date("2027-03-01T00:00:00.000Z") }, features: w.h.features, lock: w.h.lock } as unknown as Parameters<typeof planningSealRefusal>[0];
	return { w, key: made.record.key, context };
}

describe(SEAL, () => {
	test("Given a sealed section, when another agent writes it with the correct version, then the write is refused and names the seal.", async () => {
		const { w, key, context } = await sealWorld();
		await w.h.act(peer, SEAL, key, "approve", {});
		expect(await planningSealRefusal(context, { scope, doc: "plan", section: "goal" })).toContain(key);
	});

	test("Given the section changes while approval is pending, when the peer approves, then the seal is rejected.", async () => {
		const { w, key } = await sealWorld();
		w.writeSection(scope, "plan", "goal", "changed", "omp");
		expect((await w.h.act(peer, SEAL, key, "approve", {})).ok).toBe(false);
		expect((await w.h.features.get(SEAL, key))?.state).toBe("rejected");
	});

	test("Given the author approves its own request, then it is refused.", async () => {
		const { w, key } = await sealWorld();
		expect(await w.h.act(author, SEAL, key, "approve", {})).toMatchObject({ ok: false, code: "dataplane.forbidden" });
	});
});
