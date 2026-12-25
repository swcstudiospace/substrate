/**
 * The steering audit sink: idempotent appends, conflicts on a saved key, typed failures, redaction, complete
 * payloads, and no environment reads. The SQL port is a deterministic fake that honours the unique key; no database.
 */
import { describe, expect, test } from "bun:test";
import type { SQL } from "bun";
import { REDACTED } from "../redact.ts";
import { SteeringInbox, type SteeringAuditEntry, type SteeringDirective } from "./steering.ts";
import {
	SteeringAuditConflictError,
	SteeringAuditError,
	SteeringEventCollisionError,
	SteeringAuditSink,
	bunSteeringAuditSql,
	type OrderedEventRow,
	type SteeringAuditRow,
	type SteeringAuditSql,
	type SteeringAuditTransition,
	type SteeringSavedRow,
	type SteeringSessionRow,
} from "./steering-store.ts";

const HUMAN = "ops.lead";
const WORKER = "worker-a";
const SECRET = "ghp_" + "c".repeat(36);

/**
 * Honours `(directive_id, transition)` uniqueness and keeps each saved row. `failWith` makes every call reject. `failInsert`
 * rejects an insert before it commits. `failEvent` rejects the event half after the row half has been staged inside the
 * transaction, so staging must roll back. `loseReplyAfterCommit` commits the insert, then rejects its reply. `failReadBack`
 * rejects the row read. `readBackDownAfterCommit` makes a lost reply also take the row read down, as a dropped connection would.
 */
class FakeAuditSql implements SteeringAuditSql {
	readonly rows: SteeringAuditRow[] = [];
	readonly sessions: SteeringSessionRow[] = [];
	readonly events: OrderedEventRow[] = [];
	failWith: unknown = null;
	failInsert: unknown = null;
	failEvent: unknown = null;
	loseReplyAfterCommit = false;
	failReadBack: unknown = null;
	readBackDownAfterCommit = false;
	private readonly saved = new Map<string, SteeringSavedRow>();

	async insertAbsent(row: SteeringAuditRow, event: OrderedEventRow): Promise<boolean> {
		if (this.failWith !== null) throw this.failWith;
		if (this.failInsert !== null) throw this.failInsert;
		const key = keyOf(row.directiveId, row.transition);
		// Mirrors the Bun adapter guard: a key already held writes no event, same or different payload.
		if (this.saved.has(key)) return false;
		// Stage both halves as the open Bun transaction does; nothing is durable until the commit below.
		const stagedSaved: SteeringSavedRow = { payloadSha256: row.payloadSha256, recordedAt: row.recordedAt };
		const stagedRow = { ...row };
		const stagedEvent = { ...event };
		// Mid-transaction failure after the first insert: the staged row is discarded, never committed.
		if (this.failEvent !== null) throw this.failEvent;
		// Mirrors the Bun adapter: a null seq is resolved here as max(queued seq, graph frontier) + 1
		// (never stored null), and an explicit seq already held by a different event collides.
		const queuedRow = stagedRow.transition === "queued" ? stagedRow : this.rows.find((saved) => saved.directiveId === stagedRow.directiveId && saved.transition === "queued");
		const queuedSeq = queuedRow?.deliverySequence ?? null;
		if (queuedSeq !== null && queuedSeq < 1) throw new RangeError("delivery sequence must be a positive integer");
		const frontier = this.events.reduce((max, saved) => (saved.graphId === stagedEvent.graphId && saved.seq !== null ? Math.max(max, saved.seq) : max), 0);
		const resolvedSeq = stagedEvent.seq ?? Math.max(queuedSeq ?? 0, frontier) + 1;
		if (!Number.isSafeInteger(resolvedSeq) || resolvedSeq >= Number.MAX_SAFE_INTEGER) throw new RangeError("delivery sequence must be a positive integer");
		if (stagedEvent.seq !== null && this.events.some((saved) => saved.graphId === stagedEvent.graphId && saved.seq === stagedEvent.seq && saved.eventId !== stagedEvent.eventId)) throw new SteeringEventCollisionError(stagedEvent.eventId);
		const resolvedEvent = { ...stagedEvent, seq: resolvedSeq };
		const held = this.events.find((saved) => saved.eventId === resolvedEvent.eventId);
		const identical =
			held === undefined ||
			(held.kind === resolvedEvent.kind &&
				held.surface === resolvedEvent.surface &&
				held.graphId === resolvedEvent.graphId &&
				held.seq === resolvedEvent.seq &&
				held.occurredAt.getTime() === resolvedEvent.occurredAt.getTime());
		if (!identical) throw new SteeringEventCollisionError(resolvedEvent.eventId);
		// Commit both halves together.
		this.saved.set(key, stagedSaved);
		this.rows.push(stagedRow);
		if (held === undefined) this.events.push(resolvedEvent);
		if (this.loseReplyAfterCommit) {
			if (this.readBackDownAfterCommit) this.failReadBack = Object.assign(new Error("read-back reset"), { code: "ECONNRESET" });
			throw Object.assign(new Error("reply lost after commit"), { code: "ECONNRESET" });
		}
		return true;
	}

	async savedRow(directiveId: string, transition: SteeringAuditTransition): Promise<SteeringSavedRow | null> {
		if (this.failReadBack !== null) throw this.failReadBack;
		if (this.failWith !== null) throw this.failWith;
		return this.saved.get(keyOf(directiveId, transition)) ?? null;
	}

	async insertSessionOutcome(row: SteeringSessionRow): Promise<void> {
		if (this.failWith !== null) throw this.failWith;
		if (!this.sessions.some((saved) => saved.directiveId === row.directiveId)) this.sessions.push({ ...row });
	}

}

function keyOf(directiveId: string, transition: SteeringAuditTransition): string {
	return `${directiveId}\u0000${transition}`;
}

function directive(overrides: Partial<SteeringDirective> = {}): SteeringDirective {
	return {
		id: "d-1",
		author: { principalId: HUMAN, kind: "human" },
		createdAtMs: 1_000,
		priority: "normal",
		targetSessionId: WORKER,
		action: "pause",
		body: "Hold the 53-01 plan until the review lands.",
		conflictsWithActivePlan: false,
		...overrides,
	};
}

function queuedEntry(overrides: Partial<SteeringDirective> = {}, atMs = 2_000): SteeringAuditEntry {
	return { event: "queued", atMs, directive: directive(overrides) };
}

function acknowledgedEntry(outcome: "applied" | "declined" = "applied", confirmed = false): SteeringAuditEntry {
	return { event: "acknowledged", atMs: 3_000, directiveId: "d-1", targetSessionId: WORKER, outcome, confirmed };
}

describe("SteeringAuditSink: idempotent appends", () => {
	test("the first write inserts one row carrying every field of the directive", async () => {
		const sql = new FakeAuditSql();
		const sink = new SteeringAuditSink(sql);

		const result = await sink.record(queuedEntry({ planRef: { phase: "53", plan: "53-01" } }));

		expect(result).toEqual({ ok: true, value: { inserted: true } });
		expect(sql.rows).toHaveLength(1);
		const [row] = sql.rows;
		expect(row).toMatchObject({
			directiveId: "d-1",
			transition: "queued",
			outcome: null,
			confirmed: null,
			authorPrincipal: HUMAN,
			authorKind: "human",
			targetSessionId: WORKER,
			bodyRedacted: "Hold the 53-01 plan until the review lands.",
			action: "pause",
			priority: "normal",
			planPhase: "53",
			planPlan: "53-01",
			conflictsWithActivePlan: false,
			directiveCreatedAtMs: 1_000,
		});
		expect(row?.recordedAt.getTime()).toBe(2_000);
		expect(row?.payloadSha256).toMatch(/^[0-9a-f]{64}$/);
	});

	test("a repeated write of the same payload is an idempotent success, from a fresh sink over the same store", async () => {
		const sql = new FakeAuditSql();

		const first = await new SteeringAuditSink(sql).record(queuedEntry());
		const second = await new SteeringAuditSink(sql).record(queuedEntry());

		expect(first).toEqual({ ok: true, value: { inserted: true } });
		expect(second).toEqual({ ok: true, value: { inserted: false } });
		expect(sql.rows).toHaveLength(1);
		await expect(new SteeringAuditSink(sql).append(queuedEntry())).resolves.toBeUndefined();
		expect(sql.rows).toHaveLength(1);
	});

	test("queued and acknowledged transitions of one directive are two distinct rows", async () => {
		const sql = new FakeAuditSql();
		const sink = new SteeringAuditSink(sql);

		await sink.append(queuedEntry());
		await sink.append(acknowledgedEntry("declined"));

		expect(sql.rows.map((row) => row.transition)).toEqual(["queued", "acknowledged"]);
		expect(sql.rows[1]).toMatchObject({
			directiveId: "d-1",
			outcome: "declined",
			authorPrincipal: null,
			authorKind: null,
			bodyRedacted: null,
			action: null,
			targetSessionId: WORKER,
		});
	});
});

describe("SteeringAuditSink: the ordered event log", () => {
	test("a queued transition lands one ordered event naming the row's own fields", async () => {
		const sql = new FakeAuditSql();
		const sink = new SteeringAuditSink(sql);

		const result = await sink.record({ event: "queued", atMs: 2_000, directive: directive(), deliverySequence: 3 });

		expect(result).toEqual({ ok: true, value: { inserted: true } });
		expect(sql.events).toEqual([
			{
				eventId: "steering:3:d-1:queued",
				kind: "steering.queued",
				surface: "author:human",
				graphId: WORKER,
				seq: 3,
				occurredAt: new Date(2_000),
			},
		]);
	});

	test("a keyed transition's event surface is the caller surface the row stores", async () => {
		const sql = new FakeAuditSql();
		const sink = new SteeringAuditSink(sql);

		await sink.append({
			event: "queued",
			atMs: 2_000,
			directive: directive(),
			deliverySequence: 1,
			idempotency: { surface: "mcp", key: "queue-key-1", fingerprint: "f".repeat(64) },
		});

		expect(sql.events).toHaveLength(1);
		// Claimed caller surface stays in its own namespace, never bare `author:`/principal values.
		expect(sql.events[0]).toMatchObject({ eventId: "steering:3:d-1:queued", surface: "keyed:mcp", seq: 1 });
	});

	test("an acknowledged transition lands its own event, with no sequence and the steering surface", async () => {
		const sql = new FakeAuditSql();
		const sink = new SteeringAuditSink(sql);

		await sink.append(queuedEntry());
		await sink.append(acknowledgedEntry("applied", true));

		expect(sql.events.map((event) => event.eventId)).toEqual(["steering:3:d-1:queued", "steering:3:d-1:acknowledged"]);
		// An acknowledgement carries no delivery sequence of its own: the fake resolves it like the Bun
		// adapter, to max(queued seq, graph frontier) + 1 — here the queued event took seq 1, so 2.
		expect(sql.events[1]).toMatchObject({ kind: "steering.acknowledged", surface: "steering", graphId: WORKER, seq: 2 });
		expect(sql.events[1]?.occurredAt.getTime()).toBe(3_000);
	});

	test("a repeated write of the same payload lands no second event", async () => {
		const sql = new FakeAuditSql();

		await new SteeringAuditSink(sql).record(queuedEntry());
		const second = await new SteeringAuditSink(sql).record(queuedEntry());

		expect(second).toEqual({ ok: true, value: { inserted: false } });
		expect(sql.rows).toHaveLength(1);
		expect(sql.events).toHaveLength(1);
	});

	test("a conflicting payload lands no event for the refused write", async () => {
		const sql = new FakeAuditSql();
		await new SteeringAuditSink(sql).append(queuedEntry());

		const result = await new SteeringAuditSink(sql).record(queuedEntry({ body: "A different instruction." }));

		expect(result.ok).toBe(false);
		expect(sql.events).toHaveLength(1);
	});

	test("the Bun adapter skips the event insert when the audit insert wrote nothing (repeat or conflict)", async () => {
		const row: SteeringAuditRow = {
			directiveId: "d-1", transition: "queued", outcome: null, confirmed: null, authorPrincipal: HUMAN, authorKind: "human",
			targetSessionId: WORKER, bodyRedacted: "x", action: "pause", priority: "normal", planPhase: null, planPlan: null,
			conflictsWithActivePlan: false, directiveCreatedAtMs: 1_000, reason: null, deliverySequence: 1,
			idempotencySurface: null, idempotencyKey: null, idempotencyFingerprint: null, payloadSha256: "0".repeat(64), recordedAt: new Date(2_000),
		};
		const event: OrderedEventRow = { eventId: "steering:3:d-1:queued", kind: "steering.queued", surface: "author:human", graphId: WORKER, seq: 1, occurredAt: new Date(2_000) };
		const fakeAdapter = (auditWritten: number, eventWritten = 1) => {
			const statements: string[] = [];
			const tx = (async (strings: TemplateStringsArray) => {
				const text = strings.join(" ");
				statements.push(text);
				if (text.includes("ordered_event_log")) return Array.from({ length: eventWritten }, () => ({ event_id: 1 }));
				return text.includes("planning_steering_audit") ? Array.from({ length: auditWritten }, () => ({ id: 1 })) : [];
			}) as unknown as SQL;
			const sql = Object.assign(tx, { begin: async (cb: (tx: SQL) => Promise<unknown>) => cb(tx) }) as unknown as SQL;
			return { port: bunSteeringAuditSql(sql), statements };
		};

		const conflict = fakeAdapter(0);
		await expect(conflict.port.insertAbsent(row, event)).resolves.toBe(false);
		expect(conflict.statements.some((s) => s.includes("ordered_event_log"))).toBe(false);

		const wrote = fakeAdapter(1);
		await expect(wrote.port.insertAbsent(row, event)).resolves.toBe(true);
		expect(wrote.statements.some((s) => s.includes("ordered_event_log"))).toBe(true);

		// A pre-existing event_id whose held row does not match this event is a collision, not a silent
		// no-op: the adapter reads the held row back and throws, rolling the audit row back with it.
		const collide = fakeAdapter(1, 0);
		await expect(collide.port.insertAbsent(row, event)).rejects.toBeInstanceOf(SteeringEventCollisionError);

		// Transactional fake: begin stages statements and discards them when the callback throws,
		// so a successful audit insert followed by a failing event insert rolls the audit row back.
		const durable: string[] = [];
		let staged: string[] = [];
		const txFn = (async (strings: TemplateStringsArray) => {
			const text = strings.join(" ");
			staged.push(text);
			if (text.includes("ordered_event_log")) throw Object.assign(new Error("event write failed"), { code: "ECONNRESET" });
			return text.includes("planning_steering_audit") ? [{ id: 1 }] : [];
		}) as unknown as SQL;
		const txSql = Object.assign(txFn, {
			begin: async (cb: (tx: SQL) => Promise<unknown>) => {
				staged = [];
				try {
					const result = await cb(txFn);
					durable.push(...staged);
					return result;
				} catch (cause) {
					staged = [];
					throw cause;
				}
			},
		}) as unknown as SQL;
		await expect(bunSteeringAuditSql(txSql).insertAbsent(row, event)).rejects.toMatchObject({ code: "ECONNRESET" });
		expect(staged).toEqual([]);
		expect(durable.some((s) => s.includes("planning_steering_audit"))).toBe(false);
		expect(durable).toEqual([]);
	});

	test("a failed event half fails the whole atomic write: neither row nor event is durable, and the retry converges", async () => {
		const sql = new FakeAuditSql();
		sql.failEvent = Object.assign(new Error("connection reset by peer"), { code: "ECONNRESET" });
		const sink = new SteeringAuditSink(sql);

		const failed = await sink.record(queuedEntry());

		expect(failed.ok).toBe(false);
		if (failed.ok) return;
		expect(failed.error).toBeInstanceOf(SteeringAuditError);
		expect(failed.error.code).toBe("ECONNRESET");
		// No split-brain: the transaction committed neither half, so a caller retrying on !ok applies nothing twice.
		expect(sql.rows).toHaveLength(0);
		expect(sql.events).toHaveLength(0);

		sql.failEvent = null;
		const retried = await sink.record(queuedEntry());

		expect(retried).toEqual({ ok: true, value: { inserted: true } });
		expect(sql.rows).toHaveLength(1);
		expect(sql.events).toHaveLength(1);
		expect(sql.events[0]?.eventId).toBe("steering:3:d-1:queued");
	});

	test("a lost reply after the atomic commit still lands the event with the audit row", async () => {
		const sql = new FakeAuditSql();
		sql.loseReplyAfterCommit = true;
		const result = await new SteeringAuditSink(sql).record(queuedEntry());
		expect(result).toEqual({ ok: true, value: { inserted: false } });
		expect(sql.rows).toHaveLength(1);
		expect(sql.events).toHaveLength(1);
	});

	test("directive ids containing ':' cannot forge another directive's event id", async () => {
		const sql = new FakeAuditSql();
		const sink = new SteeringAuditSink(sql);
		await sink.append(queuedEntry({ id: "a:queued" }));
		await sink.append({ event: "acknowledged", atMs: 3_000, directiveId: "a", targetSessionId: WORKER, outcome: "applied", confirmed: false });
		expect(sql.events.map((e) => e.eventId)).toEqual(["steering:8:a:queued:queued", "steering:1:a:acknowledged"]);
		// A length-like prefix inside the id (`1:a`) parses by its stated length (3), never as another (id, transition).
		await sink.append(queuedEntry({ id: "1:a" }));
		await sink.append({ event: "acknowledged", atMs: 3_000, directiveId: "1:a", targetSessionId: WORKER, outcome: "applied", confirmed: false });
		await sink.append(queuedEntry());
		expect(sql.events.map((e) => e.eventId)).toEqual([
			"steering:8:a:queued:queued",
			"steering:1:a:acknowledged",
			"steering:3:1:a:queued",
			"steering:3:1:a:acknowledged",
			"steering:3:d-1:queued",
		]);
		// The prefix counts code points: "a😀" is 2 code points but 3 UTF-16 code units.
		await sink.append(queuedEntry({ id: "a😀" }));
		expect(sql.events.at(-1)?.eventId).toBe("steering:2:a😀:queued");
		expect(new Set(sql.events.map((e) => e.eventId)).size).toBe(sql.events.length);
	});

	test("a pre-existing eventId with identical fields is an idempotent no-op; differing fields collide and land neither half", async () => {
		const sql = new FakeAuditSql();
		const row = (directiveId: string): SteeringAuditRow => ({
			directiveId, transition: "queued", outcome: null, confirmed: null, authorPrincipal: HUMAN, authorKind: "human",
			targetSessionId: WORKER, bodyRedacted: "x", action: "pause", priority: "normal", planPhase: null, planPlan: null,
			conflictsWithActivePlan: false, directiveCreatedAtMs: 1_000, reason: null, deliverySequence: 1,
			idempotencySurface: null, idempotencyKey: null, idempotencyFingerprint: null, payloadSha256: "0".repeat(64), recordedAt: new Date(2_000),
		});
		const event: OrderedEventRow = { eventId: "steering:3:d-1:queued", kind: "steering.queued", surface: "author:human", graphId: WORKER, seq: 1, occurredAt: new Date(2_000) };
		await expect(sql.insertAbsent(row("d-1"), event)).resolves.toBe(true);
		// Same eventId under a different audit key with a forged seq: a collision — neither the audit
		// row nor a second event lands, and the held row is left untouched (never silent spoofing).
		await expect(sql.insertAbsent(row("d-2"), { ...event, seq: 2 })).rejects.toBeInstanceOf(SteeringEventCollisionError);
		expect(sql.rows.map((r) => r.directiveId)).toEqual(["d-1"]);
		expect(sql.events).toHaveLength(1);
		// Identical fields under the same eventId: idempotent no-op on the event half, audit row lands.
		await expect(sql.insertAbsent(row("d-2"), event)).resolves.toBe(true);
		expect(sql.rows.map((r) => r.directiveId)).toEqual(["d-1", "d-2"]);
		expect(sql.events).toHaveLength(1);
	});

	test("a queued sequence of -1 or 0 is refused before any row or event is written", async () => {
		for (const deliverySequence of [-1, 0]) {
			const sql = new FakeAuditSql();
			const result = await new SteeringAuditSink(sql).record({ event: "queued", atMs: 2_000, directive: directive(), deliverySequence });
			expect(result.ok).toBe(false);
			if (!result.ok) expect(result.error).toBeInstanceOf(SteeringAuditError);
			// append() (the SteeringInbox path) throws that same typed failure, never a bare RangeError.
			await expect(new SteeringAuditSink(sql).append({ event: "queued", atMs: 2_000, directive: directive(), deliverySequence })).rejects.toThrow(SteeringAuditError);
			expect(sql.rows).toHaveLength(0);
			expect(sql.events).toHaveLength(0);
		}
	});

	test("a pre-inserted guessable event id with identical fields cannot roll back the victim audit row; forged fields collide loudly", async () => {
		const sql = new FakeAuditSql();
		// Another writer of the shared log pre-inserted the deterministic id this write derives, with
		// exactly this event's fields (queuedEntry carries no delivery sequence, so its event seq is null).
		sql.events.push({ eventId: "steering:3:d-1:queued", kind: "steering.queued", surface: "author:human", graphId: WORKER, seq: 1, occurredAt: new Date(2_000) });
		const result = await new SteeringAuditSink(sql).record(queuedEntry());
		// Forged fields under the same id: a loud collision, and no audit row lands beside the forged event.
		const forged = new FakeAuditSql();
		forged.events.push({ eventId: "steering:3:d-1:queued", kind: "steering.queued", surface: "author:human", graphId: WORKER, seq: 999, occurredAt: new Date(2_000) });
		await expect(forged.insertAbsent({ directiveId: "d-1", transition: "queued", outcome: null, confirmed: null, authorPrincipal: HUMAN, authorKind: "human", targetSessionId: WORKER, bodyRedacted: "x", action: "pause", priority: "normal", planPhase: null, planPlan: null, conflictsWithActivePlan: false, directiveCreatedAtMs: 1_000, reason: null, deliverySequence: null, idempotencySurface: null, idempotencyKey: null, idempotencyFingerprint: null, payloadSha256: "0".repeat(64), recordedAt: new Date(2_000) }, { eventId: "steering:3:d-1:queued", kind: "steering.queued", surface: "author:human", graphId: WORKER, seq: null, occurredAt: new Date(2_000) })).rejects.toBeInstanceOf(SteeringEventCollisionError);
		expect(forged.rows).toHaveLength(0);
		expect(result).toEqual({ ok: true, value: { inserted: true } });
		expect(sql.rows).toHaveLength(1);
		// The held event is untouched and no duplicate is added; append stays a success on retry.
		expect(sql.events).toHaveLength(1);
		await expect(new SteeringAuditSink(sql).append(queuedEntry())).resolves.toBeUndefined();
		expect(sql.rows).toHaveLength(1);
	});

	test("the Bun adapter refuses a SQL handle without begin() at construction", () => {
		const bare = (async () => []) as unknown as SQL;
		expect(() => bunSteeringAuditSql(bare)).toThrow(TypeError);
	});

	test("the Bun adapter resolves a null-seq acknowledgement to max(queued sequence, graph frontier) + 1 — never the queued seq itself", async () => {
		const ackRow: SteeringAuditRow = {
			directiveId: "d-1", transition: "acknowledged", outcome: "applied", confirmed: true, authorPrincipal: null, authorKind: null,
			targetSessionId: WORKER, bodyRedacted: null, action: null, priority: null, planPhase: null, planPlan: null,
			conflictsWithActivePlan: null, directiveCreatedAtMs: null, reason: null, deliverySequence: null,
			idempotencySurface: null, idempotencyKey: null, idempotencyFingerprint: null, payloadSha256: "0".repeat(64), recordedAt: new Date(3_000),
		};
		const ackEvent: OrderedEventRow = { eventId: "steering:3:d-1:acknowledged", kind: "steering.acknowledged", surface: "steering", graphId: WORKER, seq: null, occurredAt: new Date(3_000) };
		const adapterWithQueuedSeq = (queuedSeq: number | null | undefined, maxSeq: number | string = 41) => {
			const eventValues: unknown[][] = [];
			const tx = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
				const text = strings.join(" ");
				if (text.includes("insert into ordered_event_log")) { eventValues.push(values); return [{ event_id: 1 }]; }
				if (text.includes("max(seq)")) return [{ max_seq: maxSeq }];
				if (text.includes("select delivery_sequence")) return queuedSeq === undefined ? [] : [{ delivery_sequence: queuedSeq }];
				return [{ id: 1 }];
			}) as unknown as SQL;
			const sql = Object.assign(tx, { begin: async (cb: (tx: SQL) => Promise<unknown>) => cb(tx) }) as unknown as SQL;
			return { port: bunSteeringAuditSql(sql), eventValues };
		};

		const inherited = adapterWithQueuedSeq(7);
		await expect(inherited.port.insertAbsent(ackRow, ackEvent)).resolves.toBe(true);
		expect(inherited.eventValues).toHaveLength(1);
		// Frontier (41) + 1, strictly above the queued seq 7: sharing 7 would give two events one (graph, seq).
		expect(inherited.eventValues[0]).toContain(42);
		expect(inherited.eventValues[0]).not.toContain(7);
		expect(inherited.eventValues[0]).not.toContain(-1);

		// Queued seq above the frontier (legacy queued event missing from the log): queued seq + 1.
		const aboveFrontier = adapterWithQueuedSeq(7, 3);
		await expect(aboveFrontier.port.insertAbsent(ackRow, ackEvent)).resolves.toBe(true);
		expect(aboveFrontier.eventValues[0]).toContain(8);

		// Legacy queued row with a null sequence: the event is still written, at the graph
		// frontier + 1 — never omitted, and never a -1/0 sentinel.
		const none = adapterWithQueuedSeq(null);
		await expect(none.port.insertAbsent(ackRow, ackEvent)).resolves.toBe(true);
		expect(none.eventValues).toHaveLength(1);
		expect(none.eventValues[0]).toContain(42);
		expect(none.eventValues[0]).not.toContain(-1);
		expect(none.eventValues[0]).not.toContain(0);

		// Ack-before-queued (no queued row at all): same fallback, in the same transaction.
		const absent = adapterWithQueuedSeq(undefined, 0);
		await expect(absent.port.insertAbsent(ackRow, ackEvent)).resolves.toBe(true);
		expect(absent.eventValues).toHaveLength(1);
		expect(absent.eventValues[0]).toContain(1);
		expect(absent.eventValues[0]).not.toContain(-1);

		// A frontier at the safe-integer / bigint column maximum: the derived seq must be refused
		// before inserting (never overflow into an unsafe seq rolled back on every retry).
		for (const frontierMax of [Number.MAX_SAFE_INTEGER, "9223372036854775807"]) {
			const overflow = adapterWithQueuedSeq(7, frontierMax);
			await expect(overflow.port.insertAbsent(ackRow, ackEvent)).rejects.toThrow(RangeError);
			expect(overflow.eventValues).toEqual([]);
		}

		// A corrupt queued sequence (negative/zero, numeric or text) is refused, never treated as 0.
		for (const corruptQueued of [-1, 0] as const) {
			const corrupt = adapterWithQueuedSeq(corruptQueued);
			await expect(corrupt.port.insertAbsent(ackRow, ackEvent)).rejects.toThrow(RangeError);
			expect(corrupt.eventValues).toEqual([]);
		}

		// Explicit-seq path: the advisory lock is taken and the frontier re-read under it, so a seq
		// already held by another event for this graph (e.g. an ack resolved to frontier + 1 after
		// this seq was allocated) collides instead of duplicating (graph_id, seq).
		const explicitStatements: string[] = [];
		const explicitEventValues: unknown[][] = [];
		const txExplicit = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
			const text = strings.join(" ");
			explicitStatements.push(text);
			if (text.includes("insert into ordered_event_log")) { explicitEventValues.push(values); return [{ event_id: 1 }]; }
			if (text.includes("max(seq)")) return [{ max_seq: 42 }];
			// Same-id holder first, a different event second: every holder is checked, not just the first.
			if (text.includes("and seq =")) return values.includes(42) ? [{ event_id: "steering:3:d-1:queued" }, { event_id: "steering:3:other:queued" }] : [{ event_id: "steering:3:d-1:queued" }];
			return [{ id: 1 }];
		}) as unknown as SQL;
		const sqlExplicit = Object.assign(txExplicit, { begin: async (cb: (tx: SQL) => Promise<unknown>) => cb(txExplicit) }) as unknown as SQL;
		const portExplicit = bunSteeringAuditSql(sqlExplicit);
		const queuedRow: SteeringAuditRow = {
			directiveId: "d-1", transition: "queued", outcome: null, confirmed: null, authorPrincipal: HUMAN, authorKind: "human",
			targetSessionId: WORKER, bodyRedacted: "x", action: "pause", priority: "normal", planPhase: null, planPlan: null,
			conflictsWithActivePlan: false, directiveCreatedAtMs: 1_000, reason: null, deliverySequence: 42,
			idempotencySurface: null, idempotencyKey: null, idempotencyFingerprint: null, payloadSha256: "0".repeat(64), recordedAt: new Date(3_000),
		};
		// A different-event holder of seq 42 does not roll the write back: under the pre-insert lock the
		// adapter reallocates to max(frontier, seq) + 1 = 43 and lands the audit row (rewritten to 43)
		// with its event, so a retry converges instead of repeating the stale seq.
		await expect(portExplicit.insertAbsent(queuedRow, { ...ackEvent, eventId: "steering:3:d-1:queued", kind: "steering.queued", seq: 42 })).resolves.toBe(true);
		expect(explicitStatements.some((s) => s.includes("pg_advisory_xact_lock"))).toBe(true);
		expect(explicitStatements.some((s) => s.includes("max(seq)"))).toBe(true);
		expect(explicitStatements.findIndex((s) => s.includes("pg_advisory_xact_lock"))).toBeLessThan(explicitStatements.findIndex((s) => s.includes("insert into planning_steering_audit")));
		expect(explicitEventValues).toHaveLength(1);
		expect(explicitEventValues[0]).toContain(43);
		expect(explicitEventValues[0]).not.toContain(42);
		// A seq above the re-read frontier still inserts, under the same lock.
		await expect(portExplicit.insertAbsent({ ...queuedRow, deliverySequence: 43 }, { ...ackEvent, eventId: "steering:3:d-1:queued", kind: "steering.queued", seq: 43 })).resolves.toBe(true);
		expect(explicitEventValues).toHaveLength(2);
		expect(explicitEventValues[1]).toContain(43);
	});

	test("the Bun read adapter refuses a poisoned frontier at the safe-integer ceiling instead of seeding it", async () => {
		const readSql = (rows: Array<Record<string, unknown>>) => Object.assign((async () => rows) as unknown as SQL, {}) as SQL;
		const { bunSteeringAuditReadSql } = await import("./steering-store.ts");
		await expect(bunSteeringAuditReadSql(readSql([{ session_id: WORKER, max_sequence: Number.MAX_SAFE_INTEGER }])).maxDeliverySequences()).rejects.toThrow(RangeError);
		await expect(bunSteeringAuditReadSql(readSql([{ session_id: WORKER, max_sequence: "9223372036854775807" }])).maxDeliverySequences()).rejects.toThrow(RangeError);
		await expect(bunSteeringAuditReadSql(readSql([{ max_sequence: Number.MAX_SAFE_INTEGER }])).maxDeliverySequence()).rejects.toThrow(RangeError);
		// Negative poison (numeric or text) fails the read path too, even beside a smaller parseable
		// per-source row that a SQL-side max() would have let mask it.
		for (const poisoned of [-1, "-1", -5n] as const) {
			await expect(bunSteeringAuditReadSql(readSql([{ session_id: WORKER, max_sequence: poisoned }, { session_id: WORKER, max_sequence: 5 }])).maxDeliverySequences()).rejects.toThrow(RangeError);
			await expect(bunSteeringAuditReadSql(readSql([{ max_sequence: poisoned }])).maxDeliverySequence()).rejects.toThrow(RangeError);
		}
		// An absent/null frontier (coalesce should have produced 0) on the write path fails loudly
		// instead of reseeding seq 1 over rows the failed max() did not surface.
		for (const absent of [null, undefined] as const) {
			const ackRow: SteeringAuditRow = {
				directiveId: "d-1", transition: "acknowledged", outcome: "applied", confirmed: true, authorPrincipal: null, authorKind: null,
				targetSessionId: WORKER, bodyRedacted: null, action: null, priority: null, planPhase: null, planPlan: null,
				conflictsWithActivePlan: null, directiveCreatedAtMs: null, reason: null, deliverySequence: null,
				idempotencySurface: null, idempotencyKey: null, idempotencyFingerprint: null, payloadSha256: "0".repeat(64), recordedAt: new Date(3_000),
			};
			const ackEvent: OrderedEventRow = { eventId: "steering:3:d-1:acknowledged", kind: "steering.acknowledged", surface: "steering", graphId: WORKER, seq: null, occurredAt: new Date(3_000) };
			const eventValues: unknown[][] = [];
			const tx = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
				const text = strings.join(" ");
				if (text.includes("insert into ordered_event_log")) { eventValues.push(values); return [{ event_id: 1 }]; }
				if (text.includes("max(seq)")) return absent === undefined ? [] : [{ max_seq: absent }];
				if (text.includes("select delivery_sequence")) return [{ delivery_sequence: 7 }];
				return [{ id: 1 }];
			}) as unknown as SQL;
			const sqlTx = Object.assign(tx, { begin: async (cb: (tx: SQL) => Promise<unknown>) => cb(tx) }) as unknown as SQL;
			await expect(bunSteeringAuditSql(sqlTx).insertAbsent(ackRow, ackEvent)).rejects.toThrow(RangeError);
			expect(eventValues).toEqual([]);
		}
	});

	test("the Bun adapter refuses a sentinel-colliding event sequence (-1/0) before opening a transaction", async () => {
		const row: SteeringAuditRow = {
			directiveId: "d-1", transition: "queued", outcome: null, confirmed: null, authorPrincipal: HUMAN, authorKind: "human",
			targetSessionId: WORKER, bodyRedacted: "x", action: "pause", priority: "normal", planPhase: null, planPlan: null,
			conflictsWithActivePlan: false, directiveCreatedAtMs: 1_000, reason: null, deliverySequence: 1,
			idempotencySurface: null, idempotencyKey: null, idempotencyFingerprint: null, payloadSha256: "0".repeat(64), recordedAt: new Date(2_000),
		};
		const event: OrderedEventRow = { eventId: "steering:3:d-1:queued", kind: "steering.queued", surface: "author:human", graphId: WORKER, seq: 1, occurredAt: new Date(2_000) };
		for (const bad of [{ ...row, deliverySequence: -1 }, { ...row, deliverySequence: 0 }]) {
			const statements: string[] = [];
			const tx = (async (strings: TemplateStringsArray) => { statements.push(strings.join(" ")); return [{ id: 1 }]; }) as unknown as SQL;
			const sql = Object.assign(tx, { begin: async (cb: (tx: SQL) => Promise<unknown>) => cb(tx) }) as unknown as SQL;
			await expect(bunSteeringAuditSql(sql).insertAbsent(bad, event)).rejects.toThrow(RangeError);
			expect(statements).toEqual([]);
		}
		for (const seq of [-1, 0, 1.5, undefined] as const) {
			const statements: string[] = [];
			const tx = (async (strings: TemplateStringsArray) => { statements.push(strings.join(" ")); return [{ id: 1 }]; }) as unknown as SQL;
			const sql = Object.assign(tx, { begin: async (cb: (tx: SQL) => Promise<unknown>) => cb(tx) }) as unknown as SQL;
			await expect(bunSteeringAuditSql(sql).insertAbsent(row, { ...event, seq: seq as unknown as number })).rejects.toThrow(RangeError);
			expect(statements).toEqual([]);
		}
	});

	test("a port without the atomic writer is refused at construction, not silently skipped", async () => {
		expect(() => new SteeringAuditSink({} as SteeringAuditSql)).toThrow(TypeError);
		// Arity is not inspected (Function.length drops for wrappers/rest/defaults): the two-argument
		// atomic write is the SteeringAuditSql type contract, verified below by the event arriving.
		// A two-argument port is wired up only on the promise it writes both halves: it must receive the event.
		const rows: SteeringAuditRow[] = [];
		const events: OrderedEventRow[] = [];
		const saved = new Map<string, SteeringSavedRow>();
		const port: SteeringAuditSql = {
			async insertAbsent(row, event) {
				const key = keyOf(row.directiveId, row.transition);
				if (saved.has(key)) return false;
				saved.set(key, { payloadSha256: row.payloadSha256, recordedAt: row.recordedAt });
				rows.push({ ...row });
				events.push({ ...event });
				return true;
			},
			async savedRow(directiveId, transition) {
				return saved.get(keyOf(directiveId, transition)) ?? null;
			},
			async insertSessionOutcome() {},
		};

		const result = await new SteeringAuditSink(port).record(queuedEntry());

		expect(result).toEqual({ ok: true, value: { inserted: true } });
		expect(rows).toHaveLength(1);
		expect(events).toEqual([{ eventId: "steering:3:d-1:queued", kind: "steering.queued", surface: "author:human", graphId: WORKER, seq: null, occurredAt: new Date(2_000) }]);
	});
});

describe("SteeringAuditSink: a saved key never hides a different payload", () => {
	test("the same key with a different payload is a typed conflict, and the saved row is left as it was", async () => {
		const sql = new FakeAuditSql();
		await new SteeringAuditSink(sql).append(queuedEntry());

		const result = await new SteeringAuditSink(sql).record(queuedEntry({ body: "A different instruction." }));

		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.error).toBeInstanceOf(SteeringAuditConflictError);
		expect(result.error.code).toBe("AUDIT_CONFLICT");
		expect(sql.rows).toHaveLength(1);
		expect(sql.rows[0]?.bodyRedacted).toBe("Hold the 53-01 plan until the review lands.");
	});

	test("append throws the conflict, so the inbox reports audit-unavailable with the code", async () => {
		const sql = new FakeAuditSql();
		await new SteeringAuditSink(sql).append(queuedEntry());
		const inbox = new SteeringInbox({
			history: new SteeringAuditSink(sql),
			clock: { nowMs: () => 1_000_000 },
			policy: { allowlist: [HUMAN], ratePerMin: 10 },
		});

		const result = await inbox.enqueue({ ...directive({ body: "A different instruction." }), createdAtMs: 1_000 });

		expect(result).toEqual({ ok: false, error: { code: "audit-unavailable", attempts: 2, lastErrorCode: "AUDIT_CONFLICT" } });
	});
});

describe("SteeringAuditSink: typed failures", () => {
	test("a failing port surfaces a typed error to the caller and writes nothing", async () => {
		const sql = new FakeAuditSql();
		sql.failWith = Object.assign(new Error("connection reset by peer"), { code: "ECONNRESET" });
		const sink = new SteeringAuditSink(sql);

		const result = await sink.record(queuedEntry());

		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.error).toBeInstanceOf(SteeringAuditError);
		expect(result.error.code).toBe("ECONNRESET");
		expect(sql.rows).toHaveLength(0);
	});

	test("a failing port with no driver code surfaces UNKNOWN, never a silent success", async () => {
		const sql = new FakeAuditSql();
		sql.failWith = new Error("no code here");
		const sink = new SteeringAuditSink(sql);

		await expect(sink.append(queuedEntry())).rejects.toMatchObject({ name: "SteeringAuditError", code: "UNKNOWN" });
	});

	test("the inbox refuses to queue a directive whose audit write fails, and the caller sees the code", async () => {
		const sql = new FakeAuditSql();
		sql.failWith = Object.assign(new Error("connection reset by peer"), { code: "ECONNRESET" });
		const inbox = new SteeringInbox({
			history: new SteeringAuditSink(sql),
			clock: { nowMs: () => 1_000_000 },
			policy: { allowlist: [HUMAN], ratePerMin: 10 },
		});

		const result = await inbox.enqueue(directive());

		expect(result).toEqual({
			ok: false,
			error: { code: "audit-unavailable", attempts: 2, lastErrorCode: "ECONNRESET" },
		});
		expect(inbox.get("d-1")).toBeNull();
		expect(sql.rows).toHaveLength(0);
	});
});

describe("SteeringAuditSink: stored content", () => {
	test("body text containing a secret-shaped value is stored redacted", async () => {
		const sql = new FakeAuditSql();
		const sink = new SteeringAuditSink(sql);

		await sink.append(queuedEntry({ body: `deploy with token ${SECRET} tonight` }));

		const [row] = sql.rows;
		expect(row?.bodyRedacted).toContain(REDACTED);
		expect(row?.bodyRedacted).not.toContain(SECRET);
	});

	test("two directives that differ only in one meaning-bearing field hash differently", async () => {
		const hashOf = async (overrides: Partial<SteeringDirective>): Promise<string | undefined> => {
			const sql = new FakeAuditSql();
			await new SteeringAuditSink(sql).append(queuedEntry(overrides));
			return sql.rows[0]?.payloadSha256;
		};
		const baseline = await hashOf({});

		expect(await hashOf({ action: "redirect" })).not.toBe(baseline);
		expect(await hashOf({ priority: "high" })).not.toBe(baseline);
		expect(await hashOf({ planRef: { phase: "53", plan: "53-01" } })).not.toBe(baseline);
		expect(await hashOf({ conflictsWithActivePlan: true })).not.toBe(baseline);
		expect(await hashOf({ createdAtMs: 1_001 })).not.toBe(baseline);
	});

	test("the payload hash is deterministic for the same fields and differs when a confirm flag changes", async () => {
		const applied = new FakeAuditSql();
		const repeated = new FakeAuditSql();
		const declined = new FakeAuditSql();
		await new SteeringAuditSink(applied).append(acknowledgedEntry("applied", true));
		await new SteeringAuditSink(repeated).append(acknowledgedEntry("applied", true));
		await new SteeringAuditSink(declined).append(acknowledgedEntry("applied", false));

		const hash = applied.rows[0]?.payloadSha256;
		expect(hash).toMatch(/^[0-9a-f]{64}$/);
		expect(repeated.rows[0]?.payloadSha256).toBe(hash);
		expect(declined.rows[0]?.payloadSha256).not.toBe(hash);
	});

	test("the sink reads no environment variables", async () => {
		const descriptor = Object.getOwnPropertyDescriptor(process, "env");
		Object.defineProperty(process, "env", {
			configurable: true,
			get(): never {
				throw new Error("environment read");
			},
		});
		try {
			const sql = new FakeAuditSql();
			await expect(new SteeringAuditSink(sql).append(queuedEntry())).resolves.toBeUndefined();
			expect(sql.rows).toHaveLength(1);
		} finally {
			if (descriptor !== undefined) Object.defineProperty(process, "env", descriptor);
		}
	});
});

describe("SteeringAuditSink: a lost reply after a committed write", () => {
	const inboxOver = (sql: FakeAuditSql) =>
		new SteeringInbox({
			history: new SteeringAuditSink(sql),
			clock: { nowMs: () => 1_000_000 },
			policy: { allowlist: [HUMAN], ratePerMin: 10 },
		});

	test("a committed insert whose reply was lost resolves to acknowledged, not left queued", async () => {
		const sql = new FakeAuditSql();
		const inbox = inboxOver(sql);
		expect((await inbox.enqueue(directive())).ok).toBe(true);
		sql.loseReplyAfterCommit = true;

		const result = await inbox.acknowledge({ directiveId: "d-1", sessionId: WORKER, outcome: "declined" });

		expect(result.ok).toBe(true);
		expect(inbox.get("d-1")).toMatchObject({ state: "acknowledged", outcome: "declined" });
		expect(sql.rows.map((row) => row.transition)).toEqual(["queued", "acknowledged"]);
	});

	test("an absent row leaves the directive queued, and a later attempt acknowledges it", async () => {
		const sql = new FakeAuditSql();
		const inbox = inboxOver(sql);
		expect((await inbox.enqueue(directive())).ok).toBe(true);
		sql.failInsert = Object.assign(new Error("connection reset"), { code: "ECONNRESET" });

		expect(await inbox.acknowledge({ directiveId: "d-1", sessionId: WORKER, outcome: "declined" })).toEqual({
			ok: false,
			error: { code: "audit-unavailable", attempts: 2, lastErrorCode: "ECONNRESET" },
		});
		expect(inbox.get("d-1")).toMatchObject({ state: "queued" });

		sql.failInsert = null;
		expect((await inbox.acknowledge({ directiveId: "d-1", sessionId: WORKER, outcome: "declined" })).ok).toBe(true);
		expect(inbox.get("d-1")).toMatchObject({ state: "acknowledged" });
	});
});

describe("SteeringInbox: the saved row, not memory, sets a retried transition's time", () => {
	test("a retry after a lost reply uses the same time and hash, and resolves to acknowledged with no AUDIT_CONFLICT", async () => {
		const sql = new FakeAuditSql();
		let now = 1_000_000;
		const inbox = new SteeringInbox({
			history: new SteeringAuditSink(sql),
			clock: { nowMs: () => now },
			policy: { allowlist: [HUMAN], ratePerMin: 10 },
		});
		expect((await inbox.enqueue(directive())).ok).toBe(true);

		// The acknowledgement commits, loses its reply, and cannot confirm the row: both attempts fail.
		sql.loseReplyAfterCommit = true;
		sql.readBackDownAfterCommit = true;
		now = 2_000;
		expect((await inbox.acknowledge({ directiveId: "d-1", sessionId: WORKER, outcome: "declined" })).ok).toBe(false);
		expect(inbox.get("d-1")).toMatchObject({ state: "queued" });

		// The retry happens later, on a clock that has moved on, and the database is healthy again.
		sql.loseReplyAfterCommit = false;
		sql.readBackDownAfterCommit = false;
		sql.failReadBack = null;
		now = 5_000;
		const retried = await inbox.acknowledge({ directiveId: "d-1", sessionId: WORKER, outcome: "declined" });

		expect(retried.ok).toBe(true);
		expect(inbox.get("d-1")).toMatchObject({ state: "acknowledged", acknowledgedAtMs: 2_000 });
		const acknowledgedRows = sql.rows.filter((row) => row.transition === "acknowledged");
		expect(acknowledgedRows).toHaveLength(1);
		expect(acknowledgedRows[0]?.recordedAt.getTime()).toBe(2_000);
	});

	test("a queue retry after a lost reply uses the same time and hash, and succeeds with no AUDIT_CONFLICT", async () => {
		const sql = new FakeAuditSql();
		let now = 1_000_000;
		const inbox = new SteeringInbox({
			history: new SteeringAuditSink(sql),
			clock: { nowMs: () => now },
			policy: { allowlist: [HUMAN], ratePerMin: 10 },
		});

		// The queue row commits, loses its reply, and cannot be confirmed: both attempts fail.
		sql.loseReplyAfterCommit = true;
		sql.readBackDownAfterCommit = true;
		now = 2_000;
		expect(await inbox.enqueue(directive())).toMatchObject({ ok: false, error: { code: "audit-unavailable" } });
		expect(inbox.get("d-1")).toBeNull();

		// The retry happens later, on a moved clock, with the database healthy again.
		sql.loseReplyAfterCommit = false;
		sql.readBackDownAfterCommit = false;
		sql.failReadBack = null;
		now = 5_000;
		const retried = await inbox.enqueue(directive());

		expect(retried.ok).toBe(true);
		expect(inbox.get("d-1")).toMatchObject({ state: "queued", queuedAtMs: 2_000 });
		const queuedRows = sql.rows.filter((row) => row.transition === "queued");
		expect(queuedRows).toHaveLength(1);
		expect(queuedRows[0]?.recordedAt.getTime()).toBe(2_000);
	});

	test("filling the retry state past its old cap after an acknowledgement commits with a lost reply leaves the retry on the stored time", async () => {
		const sql = new FakeAuditSql();
		let now = 1_000_000;
		const inbox = new SteeringInbox({
			history: new SteeringAuditSink(sql),
			clock: { nowMs: () => now },
			policy: { allowlist: [HUMAN], ratePerMin: 10 },
		});
		expect((await inbox.enqueue(directive())).ok).toBe(true);

		sql.loseReplyAfterCommit = true;
		sql.readBackDownAfterCommit = true;
		now = 2_000;
		expect((await inbox.acknowledge({ directiveId: "d-1", sessionId: WORKER, outcome: "declined" })).ok).toBe(false);
		expect(inbox.get("d-1")).toMatchObject({ state: "queued" });

		// Other directives fail while the sink is down, far past any cap a memory cache could have held.
		sql.failWith = Object.assign(new Error("sink down"), { code: "ECONNRESET" });
		for (let i = 0; i < 1000; i++) {
			now += 1;
			expect((await inbox.enqueue(directive({ id: `down-${i}` }))).ok).toBe(false);
		}

		// The database recovers. The retry reads the committed row, reuses its time, and so matches its hash.
		sql.failWith = null;
		sql.loseReplyAfterCommit = false;
		sql.readBackDownAfterCommit = false;
		sql.failReadBack = null;
		now = 5_000;
		const retried = await inbox.acknowledge({ directiveId: "d-1", sessionId: WORKER, outcome: "declined" });

		expect(retried.ok).toBe(true);
		expect(inbox.get("d-1")).toMatchObject({ state: "acknowledged", acknowledgedAtMs: 2_000 });
		const acknowledgedRows = sql.rows.filter((row) => row.transition === "acknowledged");
		expect(acknowledgedRows).toHaveLength(1);
		expect(acknowledgedRows[0]?.recordedAt.getTime()).toBe(2_000);
	});
});
