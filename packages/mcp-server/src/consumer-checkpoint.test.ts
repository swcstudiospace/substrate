import { describe, expect, test } from "bun:test";
import { checkpointSession, cleanReason, compareCursor, CONSUMER_CHECKPOINT_ACTION, CONSUMER_RESET_ACTION, decideCheckpoint, foldPosition, formatCursor, parseCursor, type PositionRow } from "./consumer-checkpoint.ts";

const c = (second: number, id: string) => `2026-12-20T00:00:0${second}.000Z|${id}`;
const cp = (surface: string, ts: string, cursor: string, over: Record<string, unknown> = {}): PositionRow => ({ surface, ts, payload: { action: CONSUMER_CHECKPOINT_ACTION, name: "indexer", cursor, ...over } });
const reset = (surface: string, ts: string, to: string | null, over: Record<string, unknown> = {}): PositionRow => ({ surface, ts, payload: { action: CONSUMER_RESET_ACTION, name: "indexer", consumer_surface: "omp", to_cursor: to, reason: "replay after the fix", ...over } });

describe("cursors", () => {
	test("a cursor is an ISO timestamp that round-trips and an event id; anything else is null", () => {
		expect(parseCursor(c(1, "evt_aa"))).toEqual({ ts: "2026-12-20T00:00:01.000Z", id: "evt_aa" });
		for (const bad of [undefined, 7, "", "nope", "|evt_x", "2026-12-20T00:00:01.000Z|", "2026-12-20|evt_x", "2026-12-20T00:00:01Z|evt_x", "2026-12-20T00:00:01.000Z|evt x"]) expect(parseCursor(bad)).toBeNull();
	});

	test("order is by time, then id", () => {
		const a = parseCursor(c(1, "evt_aa")) as NonNullable<ReturnType<typeof parseCursor>>;
		const b = parseCursor(c(1, "evt_bb")) as NonNullable<ReturnType<typeof parseCursor>>;
		const later = parseCursor(c(2, "evt_00")) as NonNullable<ReturnType<typeof parseCursor>>;
		expect(compareCursor(a, b)).toBeLessThan(0);
		expect(compareCursor(b, later)).toBeLessThan(0);
		expect(compareCursor(a, a)).toBe(0);
		expect(formatCursor(a)).toBe(c(1, "evt_aa"));
		expect(checkpointSession("omp", "indexer")).toBe("consumer-checkpoint:omp:indexer");
	});
});

describe("decideCheckpoint", () => {
	test("forward and the first checkpoint are allowed, the same one is a repeat, and going back is refused", () => {
		const at = (second: number, id: string) => parseCursor(c(second, id)) as NonNullable<ReturnType<typeof parseCursor>>;
		expect(decideCheckpoint(null, at(1, "evt_aa"))).toEqual({ ok: true, deduplicated: false });
		expect(decideCheckpoint(c(2, "evt_aa"), at(3, "evt_aa"))).toEqual({ ok: true, deduplicated: false });
		expect(decideCheckpoint(c(2, "evt_aa"), at(2, "evt_bb"))).toEqual({ ok: true, deduplicated: false });
		expect(decideCheckpoint(c(2, "evt_aa"), at(2, "evt_aa"))).toEqual({ ok: true, deduplicated: true });
		expect(decideCheckpoint(c(2, "evt_aa"), at(1, "evt_zz"))).toMatchObject({ ok: false, error: "checkpoint-regression" });
	});
});

describe("foldPosition", () => {
	test("no note is the start; the last counted note wins; a reset shows who and why and a later checkpoint clears it", () => {
		expect(foldPosition([], "omp", "indexer")).toEqual({ cursor: null, kind: "none", at: null, checkpoints: 0, resets: 0 });
		const rows = [cp("omp", "t1", c(1, "evt_aa")), cp("omp", "t2", c(2, "evt_bb")), reset("claude-code", "t3", c(1, "evt_aa"))];
		const reset1 = foldPosition(rows, "omp", "indexer");
		expect(reset1).toMatchObject({ cursor: c(1, "evt_aa"), kind: "reset", checkpoints: 2, resets: 1, reset: { by: "claude-code", reason: "replay after the fix" } });
		const after = foldPosition([...rows, cp("omp", "t4", c(3, "evt_cc"))], "omp", "indexer");
		expect(after).toMatchObject({ cursor: c(3, "evt_cc"), kind: "checkpoint" });
		expect(after.reset).toBeUndefined();
	});

	test("a reset to null is the start", () => {
		expect(foldPosition([cp("omp", "t1", c(2, "evt_bb")), reset("claude-code", "t2", null)], "omp", "indexer")).toMatchObject({ cursor: null, kind: "reset" });
	});

	test("a checkpoint another surface wrote, another consumer's note, a reset with no reason and malformed rows are ignored", () => {
		const rows = [cp("muse", "t1", c(5, "evt_zz")), cp("omp", "t2", c(1, "evt_aa"), { name: "other" }), reset("claude-code", "t3", c(4, "evt_dd"), { reason: "" }), reset("claude-code", "t4", c(4, "evt_dd"), { consumer_surface: "muse" }), cp("omp", "t5", "garbage"), cp("omp", "t6", c(2, "evt_bb"))];
		expect(foldPosition(rows, "omp", "indexer")).toMatchObject({ cursor: c(2, "evt_bb"), checkpoints: 1, resets: 0 });
	});

	test("a reason needs 8 characters and is redacted and capped", () => {
		expect(cleanReason("short")).toBeNull();
		expect(cleanReason(undefined)).toBeNull();
		const secret = `ghp_${"a1B2c3D4e5F6g7H8i9J0".repeat(2)}`;
		const cleaned = cleanReason(`replay after leaking ${secret} ${"x".repeat(400)}`);
		expect(cleaned).not.toContain(secret);
		expect(cleaned?.length).toBeLessThanOrEqual(240);
	});
});
