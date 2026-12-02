/**
 * `loop-phase-snapshot`: phase snapshot serialize/restore (C3).
 *
 * Proved here: a snapshot round-trips exactly (restore returns the state and
 * cursor it was given, and the wire JSON carries version, state, cursor and
 * capturedAt); serialization is deterministic whatever order the phase map was
 * built in; corrupt payloads — unparseable JSON, a non-object, an unknown
 * version, a missing or mistyped field, a non-integer or out-of-range cursor —
 * throw a typed SnapshotError; and inputs are never mutated while restored
 * state is a fresh copy on every call.
 */
import { describe, expect, test } from "bun:test";
import { restoreSnapshot, SNAPSHOT_VERSION, snapshotState, SnapshotError } from "./loop-phase-snapshot.ts";

const CAPTURED_AT = "2026-12-02T00:00:00.000Z";

function input(overrides: { state?: Record<string, string>; cursor?: number; capturedAt?: string } = {}) {
	return {
		state: overrides.state ?? { a: "discuss", b: "plan" },
		cursor: overrides.cursor ?? 3,
		capturedAt: overrides.capturedAt ?? CAPTURED_AT,
	};
}

describe("snapshotState / restoreSnapshot round-trip", () => {
	test("a snapshot round-trips exactly", () => {
		const json = snapshotState(input());
		expect(restoreSnapshot(json)).toEqual({ state: { a: "discuss", b: "plan" }, cursor: 3 });
	});

	test("the wire JSON carries version, state, cursor and capturedAt", () => {
		expect(JSON.parse(snapshotState(input()))).toEqual({
			version: SNAPSHOT_VERSION,
			state: { a: "discuss", b: "plan" },
			cursor: 3,
			capturedAt: CAPTURED_AT,
		});
	});

	test("an empty state at the initial cursor round-trips", () => {
		const json = snapshotState(input({ state: {}, cursor: -1 }));
		expect(restoreSnapshot(json)).toEqual({ state: {}, cursor: -1 });
	});

	test("serialization is deterministic whatever order the phase map was built in", () => {
		const forward = snapshotState(input({ state: { a: "discuss", b: "plan", c: "ship" } }));
		const backward = snapshotState(input({ state: { c: "ship", b: "plan", a: "discuss" } }));
		expect(forward).toBe(backward);
		expect(snapshotState(input())).toBe(snapshotState(input()));
	});

	test("snapshotState does not mutate its input", () => {
		const snap = input();
		const before = JSON.stringify(snap);
		snapshotState(snap);
		expect(JSON.stringify(snap)).toBe(before);
	});

	test("restored state is a fresh copy on every call", () => {
		const json = snapshotState(input());
		const first = restoreSnapshot(json);
		first.state.a = "mutated";
		expect(restoreSnapshot(json)).toEqual({ state: { a: "discuss", b: "plan" }, cursor: 3 });
	});

	test("snapshotState rejects input it could not restore back", () => {
		expect(() => snapshotState(input({ cursor: 1.5 }))).toThrow(SnapshotError);
		expect(() => snapshotState(input({ cursor: -2 }))).toThrow(SnapshotError);
		expect(() => snapshotState(input({ capturedAt: "" }))).toThrow(SnapshotError);
		expect(() => snapshotState(input({ state: { a: 7 as unknown as string } }))).toThrow(SnapshotError);
	});
});

describe("restoreSnapshot corruption", () => {
	test("unparseable JSON throws SnapshotError", () => {
		expect(() => restoreSnapshot("not json")).toThrow(SnapshotError);
		expect(() => restoreSnapshot('{"version":1,"state":{')).toThrow(SnapshotError);
	});

	test("a non-object payload throws SnapshotError", () => {
		expect(() => restoreSnapshot("null")).toThrow(SnapshotError);
		expect(() => restoreSnapshot("42")).toThrow(SnapshotError);
		expect(() => restoreSnapshot("[]")).toThrow(SnapshotError);
		expect(() => restoreSnapshot('"snapshot"')).toThrow(SnapshotError);
	});

	test("a non-string payload throws SnapshotError", () => {
		expect(() => restoreSnapshot(undefined as never)).toThrow(SnapshotError);
		expect(() => restoreSnapshot(42 as never)).toThrow(SnapshotError);
	});

	test("an unknown snapshot version throws SnapshotError", () => {
		const json = JSON.stringify({ version: 2, state: {}, cursor: 0, capturedAt: CAPTURED_AT });
		expect(() => restoreSnapshot(json)).toThrow(SnapshotError);
	});

	test("a missing or mistyped field throws SnapshotError", () => {
		const good = { version: SNAPSHOT_VERSION, state: { a: "plan" }, cursor: 0, capturedAt: CAPTURED_AT };
		expect(() => restoreSnapshot(JSON.stringify({ ...good, state: undefined }))).toThrow(SnapshotError);
		expect(() => restoreSnapshot(JSON.stringify({ ...good, state: { a: 1 } }))).toThrow(SnapshotError);
		expect(() => restoreSnapshot(JSON.stringify({ ...good, cursor: "0" }))).toThrow(SnapshotError);
		expect(() => restoreSnapshot(JSON.stringify({ ...good, cursor: 0.5 }))).toThrow(SnapshotError);
		expect(() => restoreSnapshot(JSON.stringify({ ...good, cursor: -2 }))).toThrow(SnapshotError);
		expect(() => restoreSnapshot(JSON.stringify({ ...good, capturedAt: "" }))).toThrow(SnapshotError);
		expect(() => restoreSnapshot(JSON.stringify({ state: good.state, cursor: 0, capturedAt: CAPTURED_AT }))).toThrow(
			SnapshotError,
		);
	});

	test("SnapshotError is a typed error carrying the corrupt-snapshot code", () => {
		let caught: unknown;
		try {
			restoreSnapshot("nope");
		} catch (error) {
			caught = error;
		}
		expect(caught).toBeInstanceOf(SnapshotError);
		expect(caught).toBeInstanceOf(Error);
		expect((caught as SnapshotError).name).toBe("SnapshotError");
		expect((caught as SnapshotError).code).toBe("corrupt-snapshot");
	});
});
