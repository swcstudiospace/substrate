import { describe, expect, test } from "bun:test";
import { eventIdDeterministicFromEnv } from "./event-id.ts";
import { normalizeEvent, verifyChain } from "./event.ts";
import type { EventInput } from "./types.ts";

const base = (over: Partial<EventInput> = {}): EventInput => ({ surface: "omp", kind: "note", summary: "build finished", session_id: "s-one-0001", ts: "2026-12-20T00:00:00.000Z", payload: { a: 1 }, ...over });
const det = { deterministicId: true };

describe("the switch", () => {
	test("deterministic only when exactly that, in any case; everything else is random", () => {
		expect(eventIdDeterministicFromEnv("deterministic")).toBe(true);
		expect(eventIdDeterministicFromEnv(" Deterministic ")).toBe(true);
		for (const other of [undefined, "", "random", "on", "true"]) expect(eventIdDeterministicFromEnv(other)).toBe(false);
	});
});

describe("unkeyed events", () => {
	test("the same event at the same chain position is the same id, and the id has the random form's shape", () => {
		const a = normalizeEvent(base(), "p".repeat(64), undefined, det);
		const b = normalizeEvent(base(), "p".repeat(64), undefined, det);
		expect(a.id).toBe(b.id);
		expect(a.hash).toBe(b.hash);
		expect(a.id).toMatch(/^evt_[0-9a-f]{32}$/);
	});

	test("a different position, content or time is a different id", () => {
		const ref = normalizeEvent(base(), null, undefined, det).id;
		expect(normalizeEvent(base(), "p".repeat(64), undefined, det).id).not.toBe(ref);
		expect(normalizeEvent(base({ summary: "other" }), null, undefined, det).id).not.toBe(ref);
		expect(normalizeEvent(base({ ts: "2026-12-20T00:00:01.000Z" }), null, undefined, det).id).not.toBe(ref);
		expect(normalizeEvent(base({ payload: { a: 2 } }), null, undefined, det).id).not.toBe(ref);
	});

	test("random mode still draws a fresh id each time", () => {
		expect(normalizeEvent(base(), null).id).not.toBe(normalizeEvent(base(), null).id);
	});

	test("deterministic events chain and verify like any other", () => {
		const first = normalizeEvent(base({ summary: "one" }), null, undefined, det);
		const second = normalizeEvent(base({ summary: "two" }), first.hash, undefined, det);
		expect(verifyChain([first, second])).toEqual({ ok: true });
	});
});

describe("keyed events", () => {
	const keyed = (key: string, over: Partial<EventInput> = {}, prev: string | null = null) => normalizeEvent(base(over), prev, { key }, det);

	test("the id follows the surface, the session and the key, and nothing else", () => {
		const ref = keyed("idem-key-0001");
		expect(keyed("idem-key-0001", { summary: "different words", payload: { z: 9 }, ts: "2027-01-01T00:00:00.000Z" }, "p".repeat(64)).id).toBe(ref.id);
		expect(keyed("idem-key-0002").id).not.toBe(ref.id);
		expect(keyed("idem-key-0001", { session_id: "s-two-0002" }).id).not.toBe(ref.id);
		expect(keyed("idem-key-0001", { surface: "muse" }).id).not.toBe(ref.id);
	});

	test("a keyed event with no session still has a stable id", () => {
		expect(keyed("idem-key-0001", { session_id: undefined }).id).toBe(keyed("idem-key-0001", { session_id: undefined }).id);
	});
});
