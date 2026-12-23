import { describe, expect, test } from "bun:test";
import { isForgetMarker, type ForgetReport } from "./memory-forget.ts";
import { buildReceipt, entryState, FORGET_NOT_REACHED, parseNote, parseSelector, planDigest, planEntry } from "./governed-forget.ts";
import type { MemoryEntry } from "./types.ts";

const entry = (over: Partial<MemoryEntry> = {}): MemoryEntry => ({ id: "m1", scope: "repo:a/b", kind: "fact", subject: "s", text: "t", writer: "omp", actor: "agent", trust: "agent-claimed", ttl: "permanent", created: "2026-12-19T00:00:00.000Z", version: 1, entry_hash: "h", needs_reverification: false, ...over }) as MemoryEntry;

describe("selector", () => {
	test("exactly one of entry_ids or scope+subject; ids are deduped and sorted; bounds are enforced", () => {
		expect(parseSelector({ entry_ids: ["b", "a", "a"] })).toEqual({ ok: true, value: { by: "ids", entry_ids: ["a", "b"] } });
		expect(parseSelector({ scope: " repo:a/b ", subject: " s " })).toEqual({ ok: true, value: { by: "subject", scope: "repo:a/b", subject: "s" } });
		for (const bad of [{}, { entry_ids: ["a"], scope: "x", subject: "y" }, { entry_ids: [] }, { entry_ids: [1] }, { entry_ids: Array.from({ length: 201 }, (_, i) => `m${i}`) }, { scope: "x" }, { subject: "y" }, { scope: " ", subject: "y" }]) {
			expect(parseSelector(bad).ok).toBe(false);
		}
	});
});

describe("entry state", () => {
	test("in force, forgotten by a forget marker, superseded by a real entry, or missing", () => {
		expect(entryState(entry(), isForgetMarker)).toBe("in-force");
		expect(entryState(entry({ superseded_by: "forgotten:fg_0123456789abcdef0123456789" }), isForgetMarker)).toBe("already-forgotten");
		expect(entryState(entry({ superseded_by: "m2" }), isForgetMarker)).toBe("superseded");
		expect(entryState(null, isForgetMarker)).toBe("missing");
	});
});

describe("plan digest", () => {
	test("order does not matter; any change to what would be forgotten changes it", () => {
		const a = planEntry("a", entry({ id: "a" }), isForgetMarker);
		const b = planEntry("b", entry({ id: "b" }), isForgetMarker);
		expect(planDigest([a, b])).toBe(planDigest([b, a]));
		expect(planDigest([a, b])).not.toBe(planDigest([a, planEntry("b", entry({ id: "b", superseded_by: "m9" }), isForgetMarker)]));
		expect(planDigest([a, b])).not.toBe(planDigest([a, planEntry("b", null, isForgetMarker)]));
		expect(planDigest([a])).not.toBe(planDigest([a, b]));
	});
});

describe("receipt", () => {
	const report = (over: Partial<ForgetReport> = {}): ForgetReport => ({ forget_id: "fg_1", marker: "forgotten:fg_1", reason: "operator", at: "2026-12-19T00:00:00.000Z", entry_count: 2, counts: { marked: 2, already_forgotten: 0, already_superseded: 0, missing: 0 }, plane: { deleted: 2, absent: 0, pending: 0, skipped: 0 }, plane_pending: 0, entries: [], ledger: { emitted: true, idempotency_key: "k" }, ...over });
	test("complete only when nothing is pending and the note landed; the layers not reached are always named", () => {
		const done = buildReceipt(report(), "d");
		expect(done).toMatchObject({ complete: true, plan_digest: "d", layers: { index: { marked: 2 }, plane: { deleted: 2 }, ledger: { emitted: true } } });
		expect(done.not_reached).toEqual(FORGET_NOT_REACHED);
		expect(buildReceipt(report({ plane_pending: 1, plane: { deleted: 1, absent: 0, pending: 1, skipped: 0 } }), "d").complete).toBe(false);
		expect(buildReceipt(report({ ledger: { emitted: false, reason: "down" } }), "d")).toMatchObject({ complete: false, layers: { ledger: { emitted: false, reason: "down" } } });
	});
	test("the note is trimmed and capped", () => {
		expect(parseNote("  why  ")).toBe("why");
		expect(parseNote("x".repeat(500))).toHaveLength(300);
		expect(parseNote(5)).toBe("");
	});
});
