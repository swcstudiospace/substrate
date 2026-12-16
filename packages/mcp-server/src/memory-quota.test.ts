import { describe, expect, test } from "bun:test";
import { checkQuota, parseMemoryQuota, payloadIsSafe } from "./memory-quota.ts";

describe("quota (NF29)", () => {
	test("unset, zero, negative and junk mean no quota", () => {
		for (const raw of [undefined, "", "0", "-3", "abc", "1.5", "NaN"]) expect(parseMemoryQuota(raw)).toBeNull();
		expect(parseMemoryQuota(" 500 ")).toBe(500);
	});
	test("at the cap a write is refused; below it, allowed", async () => {
		const counts: Record<string, number> = { omp: 3, hermes: 2 };
		const deps = { max: 3, countFor: async (w: string) => counts[w] ?? 0 };
		expect(await checkQuota(deps, "omp")).toEqual({ ok: false, used: 3, max: 3 });
		expect(await checkQuota(deps, "hermes")).toEqual({ ok: true, used: 2 });
		expect(await checkQuota(deps, "new")).toEqual({ ok: true, used: 0 });
	});
	test("a superseding write is never refused, even above the cap", async () => {
		const deps = { max: 2, countFor: async () => 5 };
		expect(await checkQuota(deps, "omp", { superseding: true })).toEqual({ ok: true, used: 5 });
		expect(await checkQuota(deps, "omp")).toEqual({ ok: false, used: 5, max: 2 });
	});
});

describe("vector payload safety (NF29)", () => {
	const ok = { bank: "decision", content_hash: "a".repeat(64), kind: "memory", created_at: "2026-12-16T00:00:00Z", entry_id: "mem_0123456789abcdef" };
	test("the exact payload the sync writes is safe", () => {
		expect(payloadIsSafe(ok)).toBe(true);
	});
	test("a field outside the allowlist, such as the text, is refused", () => {
		expect(payloadIsSafe({ ...ok, text: "hello" })).toBe(false);
		expect(payloadIsSafe({ ...ok, body: "x" })).toBe(false);
	});
	test("a secret-shaped value in an allowed field is refused", () => {
		expect(payloadIsSafe({ ...ok, entry_id: "AKIAIOSFODNN7EXAMPLE" })).toBe(false);
		expect(payloadIsSafe({ ...ok, entry_id: "ghp_abcdefghijklmnopqrstuvwxyz0123456789" })).toBe(false);
		expect(payloadIsSafe({ ...ok, content_hash: "sk-abcdefghijklmnopqrstuvwxyz0123456789abcdef" })).toBe(false);
	});
});
