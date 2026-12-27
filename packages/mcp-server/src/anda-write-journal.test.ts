import { describe, expect, test } from "bun:test";
import { ANDA_JOURNAL_HOST_WRITER, ANDA_JOURNAL_MAX_ACTOR_LENGTH, ANDA_JOURNAL_UNBOUND_WRITER, andaWriteJournalRow, createAndaWriteJournal, eventKind, surfaceOfSpace, writerOf } from "./anda-write-journal.ts";
import type { AndaWriteJournalRow } from "./greptime.ts";
import type { AndaWriteEvent } from "./planes/anda.ts";

function event(partial: Partial<AndaWriteEvent>): AndaWriteEvent {
	return {
		method: "observe",
		space: "sub-claude-code",
		actor: null,
		idempotencyKey: null,
		verb: null,
		namesWriteVerb: false,
		outcome: "ok",
		receiptId: null,
		...partial,
	};
}

describe("surfaceOfSpace", () => {
	test("names the surface a space carries", () => {
		expect(surfaceOfSpace("sub-claude-code")).toBe("claude-code");
		expect(surfaceOfSpace("sub-shared")).toBe("shared");
		expect(surfaceOfSpace("elsewhere")).toBe("elsewhere");
	});
});

describe("eventKind", () => {
	test("classifies the typed write methods as writes", () => {
		expect(eventKind(event({ method: "observe" }))).toBe("write");
		expect(eventKind(event({ method: "revise" }))).toBe("write");
		expect(eventKind(event({ method: "forget" }))).toBe("write");
		expect(eventKind(event({ method: "maintain" }))).toBe("write");
	});
	test("classifies executeKip by its verb: a write verb is a write, any other reported verb or none is unclassified", () => {
		expect(eventKind(event({ method: "executeKip", verb: "UPSERT" }))).toBe("write");
		expect(eventKind(event({ method: "executeKip", verb: "UPDATE" }))).toBe("write");
		expect(eventKind(event({ method: "executeKip", verb: "BOGUS" }))).toBe("unclassified");
		expect(eventKind(event({ method: "executeKip", verb: null }))).toBe("unclassified");
	});
	test("classifies a read-led executeKip that also carries a write statement as a write", () => {
		expect(eventKind(event({ method: "executeKip", verb: "FIND", namesWriteVerb: true }))).toBe("write");
		expect(eventKind(event({ method: "executeKip", verb: null, namesWriteVerb: true }))).toBe("write");
	});
});

describe("andaWriteJournalRow", () => {
	test("attributes an observe to its actor and carries the receipt", () => {
		const row = andaWriteJournalRow(event({ actor: "claude-code", receiptId: "rcpt-1" }), "2026-12-27T00:00:00.000Z");
		expect(row.writer).toBe("claude-code");
		expect(row.surface).toBe("claude-code");
		expect(row.receipt).toBe("rcpt-1");
		expect(row.at).toBe("2026-12-27T00:00:00.000Z");
	});
	test("names the host as writer when the write carries no actor, and invents no session", () => {
		const row = andaWriteJournalRow(event({ method: "revise", actor: null }), "2026-12-27T00:00:00.000Z");
		expect(row.writer).toBe(ANDA_JOURNAL_HOST_WRITER);
		expect(row.session).toBe("");
	});
	test("never records an actor its space is not bound to: a spoofed, malformed or oversized actor is unbound", () => {
		const at = "2026-12-27T00:00:00.000Z";
		expect(andaWriteJournalRow(event({ space: "sub-other", actor: "claude-code" }), at).writer).toBe(ANDA_JOURNAL_UNBOUND_WRITER);
		expect(andaWriteJournalRow(event({ space: "sub-shared", actor: "muse" }), at).writer).toBe(ANDA_JOURNAL_UNBOUND_WRITER);
		expect(andaWriteJournalRow(event({ space: "sub-Claude Code", actor: "Claude Code" }), at).writer).toBe(ANDA_JOURNAL_UNBOUND_WRITER);
		const oversized = "a".repeat(10_000);
		expect(andaWriteJournalRow(event({ space: `sub-${oversized}`, actor: oversized }), at).writer).toBe(ANDA_JOURNAL_UNBOUND_WRITER);
	});
	test("bounds the actor itself: one past the surface-name bound is unbound, one at it is kept", () => {
		const atBound = "a".repeat(ANDA_JOURNAL_MAX_ACTOR_LENGTH);
		expect(writerOf(event({ space: `sub-${atBound}`, actor: atBound }))).toBe(atBound);
		const pastBound = `${atBound}a`;
		expect(writerOf(event({ space: `sub-${pastBound}`, actor: pastBound }))).toBe(ANDA_JOURNAL_UNBOUND_WRITER);
	});
});

describe("createAndaWriteJournal", () => {
	test("records rows through the sink", async () => {
		const rows: AndaWriteJournalRow[] = [];
		const journal = createAndaWriteJournal({
			sink: { insertAndaWriteJournal: async (row) => void rows.push(row) },
			now: () => Date.parse("2026-12-27T00:00:00.000Z"),
		});
		journal.record(event({ actor: "claude-code" }));
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(rows).toHaveLength(1);
		expect(rows[0]?.writer).toBe("claude-code");
	});
	test("swallows sink failures and reports them once per failure episode", async () => {
		const errors: unknown[] = [];
		let down = true;
		const journal = createAndaWriteJournal({
			sink: {
				insertAndaWriteJournal: async () => {
					if (down) throw new Error("greptime down");
				},
			},
			onError: (cause) => void errors.push(cause),
		});
		expect(() => journal.record(event({}))).not.toThrow();
		journal.record(event({}));
		await new Promise((resolve) => setTimeout(resolve, 0));
		journal.record(event({}));
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(errors).toHaveLength(1);
		down = false;
		journal.record(event({}));
		await new Promise((resolve) => setTimeout(resolve, 0));
		down = true;
		journal.record(event({}));
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(errors).toHaveLength(2);
	});
	test("a row that fails to build never holds an in-flight slot", async () => {
		const errors: unknown[] = [];
		let inserts = 0;
		let at = Number.NaN;
		const journal = createAndaWriteJournal({
			sink: { insertAndaWriteJournal: async () => { inserts += 1; } },
			now: () => at,
			maxInFlight: 1,
			onError: (cause) => void errors.push(cause),
		});
		for (let i = 0; i < 3; i += 1) expect(() => journal.record(event({}))).not.toThrow();
		expect(errors).toHaveLength(1);
		at = Date.parse("2026-12-27T00:00:00.000Z");
		journal.record(event({}));
		expect(inserts).toBe(1);
	});
	test("never throws when a sink returns a non-promise value", () => {
		const errors: unknown[] = [];
		const journal = createAndaWriteJournal({
			sink: { insertAndaWriteJournal: (() => undefined) as unknown as () => Promise<void> },
			onError: (cause) => void errors.push(cause),
		});
		expect(() => journal.record(event({}))).not.toThrow();
		expect(() => journal.record(event({}))).not.toThrow();
		expect(errors).toEqual([]);
	});
	test("drops events while the sink is unavailable", async () => {
		const rows: AndaWriteJournalRow[] = [];
		const sink = { insertAndaWriteJournal: async (row: AndaWriteJournalRow) => void rows.push(row) };
		let available = false;
		const journal = createAndaWriteJournal({ sink: () => (available ? sink : null) });
		expect(() => journal.record(event({ actor: "dropped" }))).not.toThrow();
		expect(rows).toHaveLength(0);
		available = true;
		journal.record(event({ space: "sub-kept", actor: "kept" }));
		expect(rows.map((row) => row.writer)).toEqual(["kept"]);
	});
	test("drops events past the in-flight bound, reports once per saturation, and resumes once inserts drain", async () => {
		const errors: unknown[] = [];
		const pending: Array<() => void> = [];
		let inserts = 0;
		const journal = createAndaWriteJournal({
			sink: {
				insertAndaWriteJournal: () => {
					inserts += 1;
					const { promise, resolve } = Promise.withResolvers<void>();
					pending.push(resolve);
					return promise;
				},
			},
			maxInFlight: 2,
			onError: (cause) => void errors.push(cause),
		});
		for (let i = 0; i < 5; i += 1) journal.record(event({}));
		expect(inserts).toBe(2);
		expect(errors).toHaveLength(1);
		for (const resolve of pending.splice(0)) resolve();
		// One macrotask turn lets each insert's catch/finally chain settle, as the tests above do.
		await new Promise((resolve) => setTimeout(resolve, 0));
		journal.record(event({}));
		expect(inserts).toBe(3);
		expect(errors).toHaveLength(1);
	});
});
