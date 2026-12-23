import { describe, expect, test } from "bun:test";
import { caseId, decodeCase, disputedEntryIds, encodeCase, isCaseId, parseCourtMode, parseOutcome, parseQuestion, parseRef, parseRefs, precedentText, type CaseRecord } from "./court.ts";

describe("mode and refs", () => {
	test("off unless shadow or enforce", () => {
		expect(["", "on", " SHADOW", "Enforce"].map(parseCourtMode)).toEqual(["off", "off", "shadow", "enforce"]);
	});
	test("a ref is a memory entry or a loop node's claimed state; anything else is refused", () => {
		expect(parseRef("memory:mem_abc")).toEqual({ ok: true, value: { kind: "memory", entry_id: "mem_abc" } });
		expect(parseRef("loop:g-1#n.2=running")).toEqual({ ok: true, value: { kind: "loop", graph_id: "g-1", node_id: "n.2", state: "running" } });
		for (const bad of ["memory:", "loop:g-1#n", "loop:g-1#n=RUNNING", "x:y", 5, "memory:a b"]) expect(parseRef(bad).ok).toBe(false);
	});
	test("2 to 4 distinct refs, sorted so the same dispute is the same case regardless of order", () => {
		const a = parseRefs(["memory:b", "memory:a"]);
		const b = parseRefs(["memory:a", "memory:b"]);
		expect(a).toEqual(b);
		for (const bad of [["memory:a"], ["memory:a", "memory:a"], ["memory:a", "memory:b", "memory:c", "memory:d", "memory:e"], "memory:a"]) expect(parseRefs(bad).ok).toBe(false);
	});
});

describe("case id and outcome", () => {
	test("the id is stable for the same dispute and differs for another scope or question; it has a recognisable shape", () => {
		const refs = parseRefs(["memory:a", "memory:b"]);
		if (!refs.ok) throw new Error("refs");
		const id = caseId("repo:x/y", refs.value, "which is right?");
		expect(id).toBe(caseId("repo:x/y", refs.value, "which is right?"));
		expect(id).not.toBe(caseId("repo:x/z", refs.value, "which is right?"));
		expect(id).not.toBe(caseId("repo:x/y", refs.value, "another question"));
		expect(isCaseId(id)).toBe(true);
		expect(isCaseId("ct_zz")).toBe(false);
		expect(parseQuestion(" q ")).toEqual({ ok: true, value: "q" });
		expect(parseQuestion("").ok).toBe(false);
	});
	test("an outcome is uphold:<index within the case's refs>, merge or dismiss", () => {
		expect(parseOutcome("uphold:1", 2)).toEqual({ ok: true, value: { kind: "uphold", ref_index: 1 } });
		expect(parseOutcome("merge", 2).ok).toBe(true);
		for (const bad of ["uphold:2", "uphold:-1", "uphold", "win", 3]) expect(parseOutcome(bad, 2).ok).toBe(false);
	});
});

describe("case record", () => {
	const record: CaseRecord = { v: 1, status: "open", question: "q", refs: ["memory:a", "loop:g#n=done"], filed_by: "omp", filed_at: "2026-12-19T00:00:00.000Z" };
	test("encodes and decodes; a malformed stored record is null, never trusted", () => {
		expect(decodeCase(encodeCase(record))).toEqual(record);
		const ruled: CaseRecord = { ...record, status: "ruled", ruling: { outcome: "merge", reason: "both", ruled_by: "claude-code", ruled_at: "2026-12-19T01:00:00.000Z" } };
		expect(decodeCase(encodeCase(ruled))).toEqual(ruled);
		for (const bad of ["{", "[]", "null", JSON.stringify({ ...record, v: 2 }), JSON.stringify({ ...record, status: "x" }), JSON.stringify({ ...record, refs: [1] }), JSON.stringify({ ...record, ruling: { outcome: 1 } })]) {
			expect(decodeCase(bad)).toBeNull();
		}
	});
	test("only memory refs mark entries disputed; a loop ref marks none", () => {
		expect(disputedEntryIds(record)).toEqual(["a"]);
	});
	test("the precedent names the ruling, the question, each claim and the reason, within the memory cap", () => {
		const text = precedentText("ct_1", record, { kind: "uphold", ref_index: 0 }, "the ledger shows it");
		expect(text).toContain("claim [0] is upheld");
		expect(text).toContain("[1] loop:g#n=done");
		expect(text).toContain("the ledger shows it");
		expect(precedentText("ct_1", record, { kind: "dismiss" }, "x".repeat(5000)).length).toBeLessThanOrEqual(3900);
	});
});
