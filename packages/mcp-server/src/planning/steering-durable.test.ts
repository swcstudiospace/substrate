/**
 * The durable steering inbox (phase 58): the audit log rebuilds the inbox after a restart, and a directive nobody acknowledges
 * expires to `declined:timeout`. Every collaborator is deterministic: a fake SQL port that honours the unique key and answers
 * the read port from its own rows, and an injected clock. No database, no network, no timers.
 */
import { createHash } from "node:crypto";
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import {
	STEERING_ACK_TTL_BOUNDS_S,
	STEERING_ACK_TTL_ENV,
	STEERING_AUDIT_ATTEMPTS,
	STEERING_EXPIRY_BATCH,
	STEERING_EXPIRY_SWEEP_BOUNDS_S,
	STEERING_EXPIRY_SWEEP_ENV,
	STEERING_READ_BACK_LIMIT,
	STEERING_READ_BACK_NO_CURSOR_CODE,
	SteeringInbox,
	loadSteeringExpirySettings,
	type SteeringAuditEntry,
	type SteeringClock,
	type SteeringHistorySink,
	type SteeringKeyedRequest,
	type SteeringOpenReadResult,
} from "./steering.ts";
import {
	SteeringAuditConflictError,
	SteeringAuditReadError,
	SteeringAuditSink,
	SteeringEventCollisionError,
	STEERING_READ_LIMIT_MAX,
	restoreSteeringInbox,
	restoreSteeringInboxPaged,
	type SteeringAuditReadQuery,
	type SteeringAuditReadSql,
	type SteeringAuditRow,
	type SteeringAuditSql,
	type SteeringAuditTransition,
	type SteeringSavedRow,
	type SteeringStoredAckRow,
	type SteeringStoredDirectiveRow,
} from "./steering-store.ts";
import type { OrderedEventRow, SteeringKeyedAckSaved, SteeringKeyedQueueSaved, SteeringSessionRow } from "./steering-store.ts";
import type { SessionStateOutcome } from "./steering-delivery.ts";
import { loadConfig } from "../config.ts";
import { auditToolCalls, createObservability } from "../observe.ts";
import { Substrate } from "../service.ts";
// [F-2] mirror steering-wiring.test.ts: the default audit sink is built over the IndexStore SQL handle.
import { IndexStore } from "../index-store.ts";
import { createTestLiveSessionAuthority, issueLiveSession } from "./live-session.test-support.ts";
import { STEERING_ACKNOWLEDGED_HISTORY_LIMIT } from "./steering-rest.ts";
import type { LiveSessionAuditPort } from "./steering-tools.ts";

const HUMAN = "ops.lead";
const WORKER = "worker-a";
const OTHER = "worker-b";
const T0 = 1_000_000;
const TTL = 10_000;

class ManualClock implements SteeringClock {
	constructor(private now: number) {}
	nowMs(): number {
		return this.now;
	}
}

/** Honours `(directive_id, transition)` uniqueness, and answers the read port from the rows it holds. */
class DurableSql implements SteeringAuditSql, SteeringAuditReadSql {
	readonly rows: SteeringAuditRow[] = [];
	failInsert: unknown = null;
	failReads: unknown = null;
	insertAttempts = 0;
	readonly sessions: SteeringSessionRow[] = [];
	readonly events: OrderedEventRow[] = [];

	async insertAbsent(row: SteeringAuditRow, event: OrderedEventRow): Promise<boolean> {
		this.insertAttempts += 1;
		if (this.failInsert !== null) throw this.failInsert;
		if (typeof event?.eventId !== "string" || event.eventId === "") throw new TypeError("ordered event is required");
		// Verify event content, not just its id: a surface/seq mapping regression in the sink fails here.
		const expectedSurface = row.idempotencySurface !== null ? `keyed:${row.idempotencySurface}` : row.authorKind !== null ? `author:${row.authorKind}` : "steering";
		if (event.eventId !== `steering:${[...row.directiveId].length}:${row.directiveId}:${row.transition}` || event.kind !== `steering.${row.transition}` || event.surface !== expectedSurface || event.graphId !== row.targetSessionId || (event.seq !== null && event.seq !== row.deliverySequence) || event.occurredAt.getTime() !== row.recordedAt.getTime()) throw new Error(`ordered event does not match its audit row: ${event.eventId}`);
		if (this.find(row.directiveId, row.transition) !== undefined) return false;
		// Mirrors the Bun adapter: resolve a null seq as max(queued seq, graph frontier) + 1 (never store
		// null), collide on an explicit seq held by a different event, and on any held-field mismatch.
		const queuedSeq = (row.transition === "queued" ? row : this.find(row.directiveId, "queued"))?.deliverySequence ?? null;
		if (queuedSeq !== null && queuedSeq < 1) throw new RangeError("delivery sequence must be a positive integer");
		const frontier = this.events.reduce((max, saved) => (saved.graphId === event.graphId && saved.seq !== null ? Math.max(max, saved.seq) : max), 0);
		const resolved = { ...event, seq: event.seq ?? Math.max(queuedSeq ?? 0, frontier) + 1 };
		if (!Number.isSafeInteger(resolved.seq) || (resolved.seq as number) >= Number.MAX_SAFE_INTEGER) throw new RangeError("delivery sequence must be a positive integer");
		if (event.seq !== null && this.events.some((saved) => saved.graphId === event.graphId && saved.seq === event.seq && saved.eventId !== event.eventId)) throw new SteeringEventCollisionError(event.eventId);
		const held = this.events.find((saved) => saved.eventId === event.eventId);
		const identical =
			held === undefined ||
			(held.kind === resolved.kind &&
				held.surface === resolved.surface &&
				held.graphId === resolved.graphId &&
				held.seq === resolved.seq &&
				held.occurredAt.getTime() === resolved.occurredAt.getTime());
		if (!identical) throw new SteeringEventCollisionError(event.eventId);
		this.rows.push({ ...row });
		if (held === undefined) this.events.push(resolved);
		return true;
	}

	async savedRow(directiveId: string, transition: SteeringAuditTransition): Promise<SteeringSavedRow | null> {
		const row = this.find(directiveId, transition);
		return row === undefined ? null : { payloadSha256: row.payloadSha256, recordedAt: row.recordedAt };
	}

	async readOpen(query: SteeringAuditReadQuery): Promise<SteeringStoredDirectiveRow[]> {
		if (this.failReads !== null) throw this.failReads;
		const after = query.after ?? null;
		return this.queued(query.sessionId)
			.filter((row) => this.find(row.directiveId, "acknowledged") === undefined)
			.sort((a, b) => (a.directiveCreatedAtMs ?? 0) - (b.directiveCreatedAtMs ?? 0) || compare(a.directiveId, b.directiveId))
			.filter((row) => after === null || (row.directiveCreatedAtMs ?? 0) > after.createdAtMs || ((row.directiveCreatedAtMs ?? 0) === after.createdAtMs && compare(row.directiveId, after.directiveId) > 0))
			.slice(0, query.limit)
			.map((row) => stored(row, null));
	}

	async readClosed(query: SteeringAuditReadQuery): Promise<SteeringStoredDirectiveRow[]> {
		if (this.failReads !== null) throw this.failReads;
		const closed: Array<{ row: SteeringAuditRow; ack: SteeringAuditRow }> = [];
		for (const row of this.queued(query.sessionId)) {
			const ack = this.find(row.directiveId, "acknowledged");
			if (ack !== undefined) closed.push({ row, ack });
		}
		return closed
			.sort((a, b) => b.ack.recordedAt.getTime() - a.ack.recordedAt.getTime() || compare(b.row.directiveId, a.row.directiveId))
			.slice(0, query.limit)
			.map(({ row, ack }) => stored(row, storedAck(ack, this.sessions)));
	}

	async savedAcknowledgement(directiveId: string): Promise<SteeringStoredAckRow | null> {
		if (this.failReads !== null) throw this.failReads;
		const ack = this.find(directiveId, "acknowledged");
		return ack === undefined ? null : storedAck(ack, this.sessions);
	}

	async insertSessionOutcome(row: SteeringSessionRow): Promise<void> {
		if (this.sessions.some((saved) => saved.directiveId === row.directiveId)) return;
		this.sessions.push({ ...row });
	}

	async savedKeyedQueue(surface: string, key: string): Promise<SteeringKeyedQueueSaved | null> {
		if (this.failReads !== null) throw this.failReads;
		const row = this.rows.find((candidate) => candidate.transition === "queued" && candidate.idempotencySurface === surface && candidate.idempotencyKey === key);
		if (row === undefined) return null;
		return { directiveId: row.directiveId, targetSessionId: row.targetSessionId, queuedAtMs: row.recordedAt.getTime(), deliverySequence: row.deliverySequence, fingerprint: row.idempotencyFingerprint ?? "" };
	}

	async savedKeyedAcknowledgement(surface: string, key: string): Promise<SteeringKeyedAckSaved | null> {
		if (this.failReads !== null) throw this.failReads;
		const ack = this.rows.find((candidate) => candidate.transition === "acknowledged" && candidate.idempotencySurface === surface && candidate.idempotencyKey === key);
		if (ack === undefined) return null;
		if (ack.outcome === null || ack.confirmed === null) throw new Error("keyed acknowledgement row without an outcome");
		const saved = this.sessions.find((row) => row.directiveId === ack.directiveId);
		return {
			directiveId: ack.directiveId,
			outcome: ack.outcome,
			confirmed: ack.confirmed,
			fingerprint: ack.idempotencyFingerprint ?? "",
			deliverySequence: this.find(ack.directiveId, "queued")?.deliverySequence ?? null,
			session: saved === undefined ? null : sessionOutcomeOf(saved),
			checkpointHint: saved?.checkpointHint ?? false,
		};
	}

	async maxDeliverySequence(): Promise<number> {
		if (this.failReads !== null) throw this.failReads;
		return this.rows.reduce((max, row) => Math.max(max, row.deliverySequence ?? 0), 0);
	}

	async maxDeliverySequences(): Promise<ReadonlyMap<string, number>> {
		if (this.failReads !== null) throw this.failReads;
		const floors = new Map<string, number>();
		for (const row of this.rows) {
			if (row.deliverySequence === null) continue;
			floors.set(row.targetSessionId, Math.max(floors.get(row.targetSessionId) ?? 0, row.deliverySequence));
		}
		return floors;
	}

	async targetSessionOf(directiveId: string): Promise<string | null> {
		if (this.failReads !== null) throw this.failReads;
		return this.find(directiveId, "queued")?.targetSessionId ?? null;
	}

	/** A row written behind the sink's back, as another process or a bad edit would. */
	seed(row: SteeringAuditRow): void {
		this.rows.push(row);
	}

	acknowledgedRows(): SteeringAuditRow[] {
		return this.rows.filter((row) => row.transition === "acknowledged");
	}

	private find(directiveId: string, transition: SteeringAuditTransition): SteeringAuditRow | undefined {
		return this.rows.find((row) => row.directiveId === directiveId && row.transition === transition);
	}

	private queued(sessionId: string | null): SteeringAuditRow[] {
		return this.rows.filter((row) => row.transition === "queued" && (sessionId === null || row.targetSessionId === sessionId));
	}
}

function compare(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

function storedAck(row: SteeringAuditRow, sessions: readonly SteeringSessionRow[]): SteeringStoredAckRow {
	const moved = sessions.some((saved) => saved.directiveId === row.directiveId && saved.sessionStatus === "applied");
	return { outcome: row.outcome, confirmed: row.confirmed, reason: row.reason, recordedAt: row.recordedAt, sessionMoved: moved };
}

/** The session outcome a fake movement row holds, in the shape the reply carries. */
function sessionOutcomeOf(row: SteeringSessionRow): SessionStateOutcome {
	if (row.sessionStatus === "unchanged") return { status: "unchanged" };
	if (row.sessionState === null) throw new Error("session row without a state");
	if (row.sessionStatus === "applied") return { status: "applied", state: row.sessionState };
	if (row.refusalReason === null) throw new Error("refused session row without a reason");
	return { status: "refused", state: row.sessionState, reason: row.refusalReason };
}

function stored(row: SteeringAuditRow, acknowledgement: SteeringStoredAckRow | null): SteeringStoredDirectiveRow {
	return {
		directiveId: row.directiveId,
		authorPrincipal: row.authorPrincipal,
		authorKind: row.authorKind,
		targetSessionId: row.targetSessionId,
		bodyRedacted: row.bodyRedacted,
		action: row.action,
		priority: row.priority,
		planPhase: row.planPhase,
		planPlan: row.planPlan,
		conflictsWithActivePlan: row.conflictsWithActivePlan,
		directiveCreatedAtMs: row.directiveCreatedAtMs,
		deliverySequence: row.deliverySequence,
		queuedAt: row.recordedAt,
		acknowledgement,
	};
}

function queuedRow(overrides: Partial<SteeringAuditRow> = {}): SteeringAuditRow {
	return {
		directiveId: "d-1",
		transition: "queued",
		outcome: null,
		confirmed: null,
		reason: null,
		authorPrincipal: HUMAN,
		authorKind: "human",
		targetSessionId: WORKER,
		bodyRedacted: "Hold the plan until the review lands.",
		action: "pause",
		priority: "normal",
		planPhase: null,
		planPlan: null,
		conflictsWithActivePlan: false,
		directiveCreatedAtMs: 1_000,
		idempotencySurface: null,
		idempotencyKey: null,
		idempotencyFingerprint: null,
		deliverySequence: null,
		payloadSha256: "seeded",
		recordedAt: new Date(T0),
		...overrides,
	};
}

function directive(overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		id: "d-1",
		author: { principalId: HUMAN, kind: "human" },
		createdAtMs: 1_000,
		priority: "normal",
		targetSessionId: WORKER,
		action: "pause",
		body: "Hold the plan until the review lands.",
		conflictsWithActivePlan: false,
		...overrides,
	};
}

interface ServerProcess {
	inbox: SteeringInbox;
	sink: SteeringAuditSink;
}

/** One server process: an inbox over the shared store, with its own memory. */
function processOver(sql: DurableSql, clock: SteeringClock, options: { ackTtlMs?: number | null } = {}): ServerProcess {
	const sink = new SteeringAuditSink(sql, sql);
	const ackTtlMs = options.ackTtlMs === null ? undefined : (options.ackTtlMs ?? TTL);
	const inbox = new SteeringInbox({
		history: sink,
		clock,
		policy: { allowlist: [HUMAN], ratePerMin: 100, ...(ackTtlMs === undefined ? {} : { ackTtlMs }) },
	});
	return { inbox, sink };
}

class CountingHistory implements SteeringHistorySink {
	readonly appended: SteeringAuditEntry[] = [];
	async append(entry: SteeringAuditEntry): Promise<void> {
		this.appended.push(entry);
	}
}

describe("restore from the audit log", () => {
	test("a restart reloads queued directives, in priority order, and writes no audit row", async () => {
		const sql = new DurableSql();
		const before = processOver(sql, new ManualClock(T0));
		expect((await before.inbox.enqueue(directive({ id: "d-1" }))).ok).toBe(true);
		expect((await before.inbox.enqueue(directive({ id: "d-2", priority: "high", createdAtMs: 2_000 }))).ok).toBe(true);
		const rowsBefore = sql.rows.length;

		const after = processOver(sql, new ManualClock(T0 + 5));
		const restored = await restoreSteeringInbox(after.inbox, after.sink, { limit: 10 });

		expect(restored).toEqual({ ok: true, value: { report: { restored: ["d-1", "d-2"], unchanged: [], skipped: [] }, truncated: false } });
		expect(after.inbox.pendingFor(WORKER).map((entry) => entry.id)).toEqual(["d-2", "d-1"]);
		expect(after.inbox.get("d-1")).toMatchObject({ state: "queued", queuedAtMs: T0 });
		expect(sql.rows).toHaveLength(rowsBefore);
		expect(sql.insertAttempts).toBe(rowsBefore);
	});

	test("open directives exclude acknowledged ones, which come back through readRecent with their outcome", async () => {
		const sql = new DurableSql();
		const before = processOver(sql, new ManualClock(T0));
		await before.inbox.enqueue(directive({ id: "d-1" }));
		await before.inbox.enqueue(directive({ id: "d-2", createdAtMs: 2_000 }));
		expect((await before.inbox.acknowledge({ directiveId: "d-2", sessionId: WORKER, outcome: "declined" })).ok).toBe(true);

		const after = processOver(sql, new ManualClock(T0 + 50));
		const open = await restoreSteeringInbox(after.inbox, after.sink, { limit: 10 });
		expect(open).toMatchObject({ ok: true, value: { report: { restored: ["d-1"] } } });
		expect(after.inbox.get("d-2")).toBeNull();

		const recent = await after.sink.readRecent({ limit: 10 });
		expect(recent.ok).toBe(true);
		if (!recent.ok) return;
		expect((await after.inbox.restore(recent.value.entries)).restored).toEqual(["d-2"]);
		expect(after.inbox.get("d-2")).toMatchObject({ state: "acknowledged", outcome: "declined", confirmed: false, acknowledgedAtMs: T0 });
		expect(after.inbox.get("d-2")).not.toHaveProperty("reason");
		expect(after.inbox.pendingFor(WORKER).map((entry) => entry.id)).toEqual(["d-1"]);
	});

	test("a malformed row is skipped and named by field path, and the sound rows still load", async () => {
		const sql = new DurableSql();
		sql.seed(queuedRow({ directiveId: "bad-action", action: null, directiveCreatedAtMs: 1 }));
		sql.seed(queuedRow({ directiveId: "bad-author", authorKind: "agent", directiveCreatedAtMs: 2 }));
		sql.seed(queuedRow({ directiveId: "good", directiveCreatedAtMs: 3 }));
		const { inbox, sink } = processOver(sql, new ManualClock(T0));

		const restored = await restoreSteeringInbox(inbox, sink, { limit: 10 });

		expect(restored).toEqual({
			ok: true,
			value: {
				truncated: false,
				report: {
					restored: ["good"],
					unchanged: [],
					skipped: [
						{ index: 0, directiveId: "bad-action", code: "invalid-entry", issues: ["directive.action"] },
						{ index: 1, directiveId: "bad-author", code: "agent-author-refused", issues: [] },
					],
				},
			},
		});
		expect(inbox.get("bad-action")).toBeNull();
		expect(inbox.get("bad-author")).toBeNull();
		expect(inbox.get("good")).toMatchObject({ state: "queued" });
	});

	test("restore never throws on garbage and reports an ill-formed id as null", async () => {
		const { inbox } = processOver(new DurableSql(), new ManualClock(T0));

		const report = await inbox.restore([null, 42, "text", { directive: { id: "ok" } }, { directive: { id: "not valid!" } }]);

		expect(report.restored).toEqual([]);
		expect(report.skipped.map((skip) => [skip.index, skip.directiveId, skip.code])).toEqual([
			[0, null, "invalid-entry"],
			[1, null, "invalid-entry"],
			[2, null, "invalid-entry"],
			[3, "ok", "invalid-entry"],
			[4, null, "invalid-entry"],
		]);
	});

	test("restore is idempotent, upgrades a queued record to acknowledged, and never downgrades", async () => {
		const { inbox } = processOver(new DurableSql(), new ManualClock(T0));
		const queued = { directive: directive(), queuedAtMs: T0 };
		const acknowledged = { ...queued, acknowledgement: { atMs: T0 + 9, outcome: "applied", confirmed: true } };

		expect((await inbox.restore([queued])).restored).toEqual(["d-1"]);
		expect(await inbox.restore([queued])).toMatchObject({ restored: [], unchanged: ["d-1"] });
		expect((await inbox.restore([acknowledged])).restored).toEqual(["d-1"]);
		expect(inbox.get("d-1")).toMatchObject({ state: "acknowledged", outcome: "applied", confirmed: true, acknowledgedAtMs: T0 + 9 });
		expect(await inbox.restore([queued, acknowledged])).toMatchObject({ restored: [], unchanged: ["d-1", "d-1"] });
		expect(inbox.get("d-1")?.state).toBe("acknowledged");
	});

	test("restore never audits: a sink that rejects every append is never called", async () => {
		const inbox = new SteeringInbox({
			history: {
				append: async () => {
					throw new Error("restore must not audit");
				},
			},
			clock: new ManualClock(T0),
			policy: { allowlist: [HUMAN], ratePerMin: 10 },
		});

		expect((await inbox.restore([{ directive: directive(), queuedAtMs: T0 }])).restored).toEqual(["d-1"]);
	});

	test("the session filter reads only that session's directives", async () => {
		const sql = new DurableSql();
		sql.seed(queuedRow({ directiveId: "a-1", targetSessionId: WORKER, directiveCreatedAtMs: 1 }));
		sql.seed(queuedRow({ directiveId: "b-1", targetSessionId: OTHER, directiveCreatedAtMs: 2 }));
		const { inbox, sink } = processOver(sql, new ManualClock(T0));

		const restored = await restoreSteeringInbox(inbox, sink, { sessionId: OTHER, limit: 10 });

		expect(restored).toMatchObject({ ok: true, value: { report: { restored: ["b-1"] } } });
		expect(inbox.get("a-1")).toBeNull();
	});

	test("a page is bounded, oldest creation time first then by id, and says when it was cut", async () => {
		const sql = new DurableSql();
		sql.seed(queuedRow({ directiveId: "d-b", directiveCreatedAtMs: 5 }));
		sql.seed(queuedRow({ directiveId: "d-a", directiveCreatedAtMs: 5 }));
		sql.seed(queuedRow({ directiveId: "d-0", directiveCreatedAtMs: 9 }));
		const { sink } = processOver(sql, new ManualClock(T0));

		const cut = await sink.readOpenDirectives({ limit: 2 });
		const whole = await sink.readOpenDirectives({ limit: 3 });

		expect(cut.ok && cut.value.truncated).toBe(true);
		expect(cut.ok && cut.value.entries.map((entry) => entry.directive.id)).toEqual(["d-a", "d-b"]);
		expect(whole.ok && whole.value.truncated).toBe(false);
		expect(whole.ok && whole.value.entries.map((entry) => entry.directive.id)).toEqual(["d-a", "d-b", "d-0"]);
	});

	describe("the paged restart read", () => {
		/** Seeds open rows whose creation times tie across page boundaries: the keyset cursor must neither repeat nor skip a tie. */
		function seedOpen(sql: DurableSql, ids: ReadonlyArray<readonly [string, number]>): void {
			for (const [directiveId, directiveCreatedAtMs] of ids) sql.seed(queuedRow({ directiveId, directiveCreatedAtMs }));
		}
		const SEVEN = [["d-g", 9], ["d-a", 5], ["d-c", 5], ["d-b", 5], ["d-e", 7], ["d-f", 7], ["d-d", 6]] as const;

		test("every open directive is restored, page by page, past the first page", async () => {
			const sql = new DurableSql();
			seedOpen(sql, SEVEN);

			// One read of three is the old behavior: the other four open directives stay in the audit table, unrestored.
			const single = processOver(sql, new ManualClock(T0));
			const one = await restoreSteeringInbox(single.inbox, single.sink, { limit: 3 });
			expect(one).toMatchObject({ ok: true, value: { truncated: true } });
			expect(single.inbox.pendingFor(WORKER)).toHaveLength(3);

			const paged = processOver(sql, new ManualClock(T0));
			const all = await restoreSteeringInboxPaged(paged.inbox, paged.sink, { limit: 3 });
			expect(all).toEqual({
				ok: true,
				value: { report: { restored: ["d-a", "d-b", "d-c", "d-d", "d-e", "d-f", "d-g"], unchanged: [], skipped: [] }, truncated: false, pages: 3, stoppedBy: null },
			});
			expect(paged.inbox.pendingFor(WORKER)).toHaveLength(7);
			expect(sql.rows).toHaveLength(7);
		});

		test("a read that fits one page is one read, and nothing open is an empty restore", async () => {
			const sql = new DurableSql();
			const empty = processOver(sql, new ManualClock(T0));
			expect(await restoreSteeringInboxPaged(empty.inbox, empty.sink, { limit: 3 })).toEqual({
				ok: true,
				value: { report: { restored: [], unchanged: [], skipped: [] }, truncated: false, pages: 1, stoppedBy: null },
			});
			seedOpen(sql, [["d-a", 1], ["d-b", 2], ["d-c", 3]]);
			const exact = processOver(sql, new ManualClock(T0));
			expect(await restoreSteeringInboxPaged(exact.inbox, exact.sink, { limit: 3 })).toMatchObject({ ok: true, value: { truncated: false, pages: 1, stoppedBy: null } });
		});

		test("the page cap is a hard bound, and hitting it is a named truncation", async () => {
			const sql = new DurableSql();
			seedOpen(sql, SEVEN);
			const capped = processOver(sql, new ManualClock(T0));
			const result = await restoreSteeringInboxPaged(capped.inbox, capped.sink, { limit: 3, maxPages: 2 });
			expect(result).toMatchObject({ ok: true, value: { truncated: true, pages: 2, stoppedBy: "page-cap" } });
			expect(capped.inbox.pendingFor(WORKER).map((entry) => entry.id).sort()).toEqual(["d-a", "d-b", "d-c", "d-d", "d-e", "d-f"]);

			for (const bad of [0, -1, 1.5]) {
				const refused = await restoreSteeringInboxPaged(capped.inbox, capped.sink, { limit: 3, maxPages: bad });
				expect(refused.ok).toBe(false);
			}
		});

		test("a first page that cannot be read loads nothing; a later one keeps the earlier pages and names the failure", async () => {
			const sql = new DurableSql();
			seedOpen(sql, SEVEN);
			let calls = 0;
			const failingOn = (failAt: number): SteeringAuditSink =>
				new SteeringAuditSink(sql, {
					readOpen: async (query) => {
						calls += 1;
						if (calls === failAt) throw Object.assign(new Error("connection reset"), { code: "ECONNRESET" });
						return sql.readOpen(query);
					},
					readClosed: (query) => sql.readClosed(query),
					savedAcknowledgement: (directiveId) => sql.savedAcknowledgement(directiveId),
					savedKeyedQueue: (surface, key) => sql.savedKeyedQueue(surface, key),
					savedKeyedAcknowledgement: (surface, key) => sql.savedKeyedAcknowledgement(surface, key),
					maxDeliverySequence: () => sql.maxDeliverySequence(),
					targetSessionOf: (id) => sql.targetSessionOf(id),
				});

			const first = processOver(sql, new ManualClock(T0));
			const none = await restoreSteeringInboxPaged(first.inbox, failingOn(1), { limit: 3 });
			expect(none.ok).toBe(false);
			expect(first.inbox.pendingFor(WORKER)).toEqual([]);

			calls = 0;
			const later = processOver(sql, new ManualClock(T0));
			const partial = await restoreSteeringInboxPaged(later.inbox, failingOn(2), { limit: 3 });
			expect(partial).toMatchObject({ ok: true, value: { truncated: true, pages: 1, stoppedBy: "read-failed" } });
			expect(later.inbox.pendingFor(WORKER)).toHaveLength(3);
		});

		test("a read that cannot advance its cursor stops with a named truncation instead of looping", async () => {
			const sql = new DurableSql();
			seedOpen(sql, SEVEN);
			// A port that ignores the cursor answers the first page every time.
			const deaf = new SteeringAuditSink(sql, {
				readOpen: (query) => sql.readOpen({ ...query, after: null }),
				readClosed: (query) => sql.readClosed(query),
				savedAcknowledgement: (directiveId) => sql.savedAcknowledgement(directiveId),
				savedKeyedQueue: (surface, key) => sql.savedKeyedQueue(surface, key),
				savedKeyedAcknowledgement: (surface, key) => sql.savedKeyedAcknowledgement(surface, key),
				maxDeliverySequence: () => sql.maxDeliverySequence(),
				targetSessionOf: (id) => sql.targetSessionOf(id),
			});
			const stuck = processOver(sql, new ManualClock(T0));
			const result = await restoreSteeringInboxPaged(stuck.inbox, deaf, { limit: 3 });
			expect(result).toMatchObject({ ok: true, value: { truncated: true, pages: 2, stoppedBy: "no-cursor" } });
		});

		test("the cursor is validated", async () => {
			const { sink } = processOver(new DurableSql(), new ManualClock(T0));
			for (const after of [{ createdAtMs: -1, directiveId: "d-a" }, { createdAtMs: 1.5, directiveId: "d-a" }, { createdAtMs: 1, directiveId: "" }]) {
				const result = await sink.readOpenDirectives({ limit: 3, after });
				expect(result.ok).toBe(false);
				if (!result.ok) expect(result.error.code).toBe("INVALID_QUERY");
			}
		});
	});

	test("recent closed directives come newest acknowledgement first", async () => {
		const sql = new DurableSql();
		for (const [id, ackAt] of [["d-1", 10], ["d-2", 30], ["d-3", 20]] as const) {
			sql.seed(queuedRow({ directiveId: id }));
			sql.seed(queuedRow({ directiveId: id, transition: "acknowledged", outcome: "applied", confirmed: false, authorPrincipal: null, authorKind: null, bodyRedacted: null, action: null, priority: null, conflictsWithActivePlan: null, directiveCreatedAtMs: null, recordedAt: new Date(ackAt) }));
		}
		const { sink } = processOver(sql, new ManualClock(T0));

		const recent = await sink.readRecent({ limit: 2 });

		expect(recent.ok && recent.value.entries.map((entry) => entry.directive.id)).toEqual(["d-2", "d-3"]);
		expect(recent.ok && recent.value.truncated).toBe(true);
	});

	test("a read refuses a bad query, reports a missing port, and carries the driver's code on failure", async () => {
		const sql = new DurableSql();
		const { sink } = processOver(sql, new ManualClock(T0));

		for (const limit of [0, -1, 1.5, STEERING_READ_LIMIT_MAX + 1, Number.NaN]) {
			const result = await sink.readOpenDirectives({ limit });
			expect(result.ok).toBe(false);
			if (!result.ok) expect(result.error.code).toBe("INVALID_QUERY");
		}
		const badSession = await sink.readOpenDirectives({ sessionId: "has space", limit: 1 });
		expect(badSession.ok === false && badSession.error.code).toBe("INVALID_QUERY");

		const writeOnly = await new SteeringAuditSink(sql).readOpenDirectives({ limit: 1 });
		expect(writeOnly.ok === false && writeOnly.error).toBeInstanceOf(SteeringAuditReadError);
		expect(writeOnly.ok === false && writeOnly.error.code).toBe("READ_UNAVAILABLE");

		sql.failReads = Object.assign(new Error("connection reset"), { code: "ECONNRESET" });
		const driver = await sink.readOpenDirectives({ limit: 1 });
		expect(driver.ok === false && driver.error.code).toBe("ECONNRESET");
		const { inbox } = processOver(sql, new ManualClock(T0));
		const restored = await restoreSteeringInbox(inbox, sink, { limit: 1 });
		expect(restored.ok === false && restored.error.code).toBe("ECONNRESET");
	});
});

describe("acknowledgement deadline", () => {
	async function queuedAt(sql: DurableSql, clock: ManualClock, ids: string[] = ["d-1"]) {
		const owner = processOver(sql, clock);
		for (const id of ids) expect((await owner.inbox.enqueue(directive({ id }))).ok).toBe(true);
		return owner;
	}

	test("one millisecond before the deadline nothing expires; at the deadline the directive is declined for timeout, audited first", async () => {
		const sql = new DurableSql();
		const clock = new ManualClock(T0);
		const { inbox } = await queuedAt(sql, clock);

		expect(await inbox.expireStale(T0 + TTL - 1)).toEqual({ ttlMs: TTL, checked: 1, expired: [], adopted: [], failed: [], deferred: 0, readBackTruncated: false, readBackErrorCode: null });
		expect(inbox.pendingFor(WORKER)).toHaveLength(1);
		expect(sql.acknowledgedRows()).toHaveLength(0);

		const report = await inbox.expireStale(T0 + TTL);

		expect(report.expired).toEqual(["d-1"]);
		expect(inbox.pendingFor(WORKER)).toEqual([]);
		expect(inbox.get("d-1")).toMatchObject({ state: "acknowledged", outcome: "declined", confirmed: false, reason: "timeout", acknowledgedAtMs: T0 + TTL });
		const [row] = sql.acknowledgedRows();
		expect(row).toMatchObject({ directiveId: "d-1", outcome: "declined", confirmed: false, reason: "timeout", targetSessionId: WORKER });
		expect(row?.recordedAt.getTime()).toBe(T0 + TTL);
	});

	test("the audit append happens before the directive leaves the pending set", async () => {
		const clock = new ManualClock(T0);
		let pendingAtAppend = null as number | null;
		const history: SteeringHistorySink = {
			append: async (entry) => {
				if (entry.event === "acknowledged") pendingAtAppend = inbox.pendingFor(WORKER).length;
			},
		};
		const inbox: SteeringInbox = new SteeringInbox({ history, clock, policy: { allowlist: [HUMAN], ratePerMin: 10, ackTtlMs: TTL } });
		await inbox.restore([{ directive: directive(), queuedAtMs: T0 }]);

		await inbox.expireStale(T0 + TTL);

		expect(pendingAtAppend).toBe(1);
		expect(inbox.pendingFor(WORKER)).toEqual([]);
	});

	test("an audit failure keeps the directive pending and is reported; the next pass closes it", async () => {
		const sql = new DurableSql();
		const clock = new ManualClock(T0);
		const { inbox } = await queuedAt(sql, clock);
		const attemptsBefore = sql.insertAttempts;
		sql.failInsert = Object.assign(new Error("connection reset"), { code: "ECONNRESET" });

		const failed = await inbox.expireStale(T0 + TTL + 1);

		expect(failed.expired).toEqual([]);
		expect(failed.failed).toEqual([{ directiveId: "d-1", lastErrorCode: "ECONNRESET" }]);
		expect(sql.insertAttempts - attemptsBefore).toBe(STEERING_AUDIT_ATTEMPTS);
		expect(inbox.get("d-1")?.state).toBe("queued");
		expect(inbox.pendingFor(WORKER)).toHaveLength(1);

		sql.failInsert = null;
		expect((await inbox.expireStale(T0 + TTL + 2)).expired).toEqual(["d-1"]);
		expect(sql.acknowledgedRows()).toHaveLength(1);
	});

	test("an outage ends the pass, so a down store is not hammered, and the rest are deferred", async () => {
		const sql = new DurableSql();
		const { inbox } = await queuedAt(sql, new ManualClock(T0), ["d-1", "d-2", "d-3"]);
		const attemptsBefore = sql.insertAttempts;
		sql.failInsert = Object.assign(new Error("down"), { code: "ECONNRESET" });

		const report = await inbox.expireStale(T0 + TTL);

		expect(report.failed).toEqual([{ directiveId: "d-1", lastErrorCode: "ECONNRESET" }]);
		expect(report.deferred).toBe(2);
		expect(sql.insertAttempts - attemptsBefore).toBe(STEERING_AUDIT_ATTEMPTS);
	});

	test("running it twice changes nothing the second time", async () => {
		const sql = new DurableSql();
		const { inbox } = await queuedAt(sql, new ManualClock(T0), ["d-1", "d-2"]);

		const first = await inbox.expireStale(T0 + TTL);
		const rows = sql.rows.length;
		const second = await inbox.expireStale(T0 + TTL + 5_000);

		expect(first.expired).toEqual(["d-1", "d-2"]);
		expect(second).toEqual({ ttlMs: TTL, checked: 0, expired: [], adopted: [], failed: [], deferred: 0, readBackTruncated: false, readBackErrorCode: null });
		expect(sql.rows).toHaveLength(rows);
	});

	test("an expiry pass reads back a due open directive this process never restored, and closes it at its deadline", async () => {
		const sql = new DurableSql();
		await queuedAt(sql, new ManualClock(T0));
		// A second process over the same log whose boot restore never loaded the directive (the restore read
		// failed, or was cut short): its inbox starts empty even though the log holds the directive open.
		const stranded = processOver(sql, new ManualClock(T0 + 1));
		expect(stranded.inbox.pendingFor(WORKER)).toEqual([]);

		// Before its deadline the directive stays with the process that queued it: the read-back does not take it over.
		const before = await stranded.inbox.expireStale(T0 + TTL - 1);
		expect(before).toEqual({ ttlMs: TTL, checked: 0, expired: [], adopted: [], failed: [], deferred: 0, readBackTruncated: false, readBackErrorCode: null });
		expect(stranded.inbox.get("d-1")).toBeNull();

		// The next read-back (one TTL later, the throttle's cap here) finds it due and closes it, audited at the deadline.
		const report = await stranded.inbox.expireStale(T0 + 2 * TTL - 1);
		expect(report.expired).toEqual(["d-1"]);
		expect(stranded.inbox.get("d-1")).toMatchObject({ state: "acknowledged", outcome: "declined", confirmed: false, reason: "timeout", acknowledgedAtMs: T0 + TTL });
		expect(sql.acknowledgedRows()).toHaveLength(1);
		expect(sql.acknowledgedRows()[0]?.recordedAt.getTime()).toBe(T0 + TTL);
	});

	test("a sink built without a read port has nothing to read back, and the pass still closes what the inbox holds", async () => {
		const sql = new DurableSql();
		const sink = new SteeringAuditSink(sql);
		const inbox = new SteeringInbox({ history: sink, clock: new ManualClock(T0), policy: { allowlist: [HUMAN], ratePerMin: 10, ackTtlMs: TTL } });
		expect((await inbox.enqueue(directive({ id: "d-1" }))).ok).toBe(true);

		const report = await inbox.expireStale(T0 + TTL);

		expect(report.expired).toEqual(["d-1"]);
		expect(sql.acknowledgedRows()).toHaveLength(1);
	});

	test("a read-back failure is reported, the pass still closes what the inbox holds, and the read is retried only after the interval", async () => {
		const appended: SteeringAuditEntry[] = [];
		let reads = 0;
		const history: SteeringHistorySink = {
			append: async (entry) => {
				appended.push(entry);
			},
			readOpenDirectives: async (): Promise<SteeringOpenReadResult> => {
				reads += 1;
				if (reads === 1) throw Object.assign(new Error("connection reset"), { code: "ECONNRESET" });
				if (reads === 2) return { ok: false, error: { code: "relation steering_audit does not exist\n[substrate] forged line" } };
				return { ok: true, value: { entries: [], truncated: false } };
			},
		};
		const inbox = new SteeringInbox({ history, clock: new ManualClock(T0), policy: { allowlist: [HUMAN], ratePerMin: 10, ackTtlMs: TTL } });
		await inbox.restore([{ directive: directive(), queuedAtMs: T0 }]);

		const failed = await inbox.expireStale(T0 + TTL);
		expect(failed).toMatchObject({ expired: ["d-1"], readBackErrorCode: "ECONNRESET" });
		expect(appended).toHaveLength(1);

		// A sink that throws waits out the interval (here the TTL) like a complete read.
		expect((await inbox.expireStale(T0 + TTL + 1)).readBackErrorCode).toBeNull();
		expect(reads).toBe(1);

		// An answered failure is throttled too, and a code that is not a short identifier is not passed through.
		expect((await inbox.expireStale(T0 + 2 * TTL)).readBackErrorCode).toBe("UNKNOWN");
		expect(reads).toBe(2);
		await inbox.expireStale(T0 + 2 * TTL + 1);
		expect(reads).toBe(2);

		expect((await inbox.expireStale(T0 + 3 * TTL)).readBackErrorCode).toBeNull();
		expect(reads).toBe(3);
	});

	test("a truncated read-back walks on page by page, so open directives past a page of held ones are reached", async () => {
		const reads: Array<{ limit: number; after?: { createdAtMs: number; directiveId: string } }> = [];
		const held = directive({ id: "d-1" });
		const answers: Array<{ entries: unknown[]; truncated: boolean }> = [
			{ entries: [{ directive: held, queuedAtMs: T0 + 2 * TTL }], truncated: true },
			{
				entries: [
					{ directive: directive({ id: "d-2" }), queuedAtMs: T0 },
					{ directive: directive({ id: "d-3" }), queuedAtMs: T0 + 2 * TTL },
				],
				truncated: false,
			},
		];
		const history: SteeringHistorySink = {
			append: async () => {},
			readOpenDirectives: async (options): Promise<SteeringOpenReadResult> => {
				reads.push(options);
				return { ok: true, value: answers[reads.length - 1] ?? { entries: [], truncated: false } };
			},
		};
		const inbox = new SteeringInbox({ history, clock: new ManualClock(T0), policy: { allowlist: [HUMAN], ratePerMin: 10, ackTtlMs: TTL } });
		// The first page holds only a directive this inbox already holds, and it is not yet due.
		await inbox.restore([{ directive: held, queuedAtMs: T0 + 2 * TTL }]);

		const first = await inbox.expireStale(T0 + TTL);
		expect(first).toMatchObject({ expired: [], readBackTruncated: true });

		// The next page is paced by the read-back interval (here the TTL), not read on the very next pass.
		await inbox.expireStale(T0 + TTL + 1);
		expect(reads).toHaveLength(1);
		const second = await inbox.expireStale(T0 + 2 * TTL);
		expect(second).toMatchObject({ expired: ["d-2"], readBackTruncated: false });
		// d-3 is open but not yet due, so the read-back leaves it with whichever process queued it.
		expect(inbox.get("d-3")).toBeNull();
		expect(reads).toEqual([{ limit: STEERING_READ_BACK_LIMIT }, { limit: STEERING_READ_BACK_LIMIT, after: { createdAtMs: 1_000, directiveId: "d-1" } }]);

		await inbox.expireStale(T0 + 2 * TTL + 1);
		expect(reads).toHaveLength(2);
		await inbox.expireStale(T0 + 3 * TTL);
		expect(reads).toHaveLength(3);
		expect(reads[2]).toEqual({ limit: STEERING_READ_BACK_LIMIT });
	});

	test("a malformed row at the end of a truncated page does not send the read-back walk back to the oldest", async () => {
		const reads: Array<{ limit: number; after?: { createdAtMs: number; directiveId: string } }> = [];
		const held = directive({ id: "d-1" });
		const answers: Array<{ entries: unknown[]; truncated: boolean }> = [
			{ entries: [{ directive: held, queuedAtMs: T0 + 2 * TTL }, { directive: { id: "not a valid id" }, queuedAtMs: T0 }], truncated: true },
			{ entries: [{ directive: directive({ id: "d-2" }), queuedAtMs: T0 }], truncated: false },
		];
		const history: SteeringHistorySink = {
			append: async () => {},
			readOpenDirectives: async (options): Promise<SteeringOpenReadResult> => {
				reads.push(options);
				return { ok: true, value: answers[reads.length - 1] ?? { entries: [], truncated: false } };
			},
		};
		const inbox = new SteeringInbox({ history, clock: new ManualClock(T0), policy: { allowlist: [HUMAN], ratePerMin: 10, ackTtlMs: TTL } });
		await inbox.restore([{ directive: held, queuedAtMs: T0 + 2 * TTL }]);

		expect(await inbox.expireStale(T0 + TTL)).toMatchObject({ expired: [], readBackTruncated: true });
		expect(await inbox.expireStale(T0 + 2 * TTL)).toMatchObject({ expired: ["d-2"], readBackTruncated: false });
		expect(reads[1]).toEqual({ limit: STEERING_READ_BACK_LIMIT, after: { createdAtMs: 1_000, directiveId: "d-1" } });
	});

	test("a truncated page that names no cursor restarts the walk from the oldest, is reported, and is not re-read before the interval", async () => {
		const reads: Array<{ limit: number; after?: { createdAtMs: number; directiveId: string } }> = [];
		const held = directive({ id: "d-1" });
		const answers: Array<{ entries: unknown[]; truncated: boolean }> = [
			{ entries: [{ directive: held, queuedAtMs: T0 + TTL }], truncated: true },
			{ entries: [{ directive: { id: "not a valid id" }, queuedAtMs: T0 }, { directive: directive({ id: "d-2", createdAtMs: -1 }), queuedAtMs: T0 }], truncated: true },
		];
		const history: SteeringHistorySink = {
			append: async () => {},
			readOpenDirectives: async (options): Promise<SteeringOpenReadResult> => {
				reads.push(options);
				return { ok: true, value: answers[reads.length - 1] ?? { entries: [], truncated: false } };
			},
		};
		const inbox = new SteeringInbox({ history, clock: new ManualClock(T0), policy: { allowlist: [HUMAN], ratePerMin: 10, ackTtlMs: TTL } });
		await inbox.restore([{ directive: held, queuedAtMs: T0 + TTL }]);

		expect(await inbox.expireStale(T0 + TTL)).toMatchObject({ readBackTruncated: true, readBackErrorCode: null });
		expect(await inbox.expireStale(T0 + 2 * TTL)).toMatchObject({ readBackTruncated: true, readBackErrorCode: STEERING_READ_BACK_NO_CURSOR_CODE });
		await inbox.expireStale(T0 + 2 * TTL + 1);
		expect(reads).toHaveLength(2);
		await inbox.expireStale(T0 + 3 * TTL);
		const cursor = { createdAtMs: 1_000, directiveId: "d-1" };
		expect(reads).toEqual([{ limit: STEERING_READ_BACK_LIMIT }, { limit: STEERING_READ_BACK_LIMIT, after: cursor }, { limit: STEERING_READ_BACK_LIMIT }]);
	});

	test("a sink that ignores the cursor is reported, and the walk restarts from the oldest instead of stalling", async () => {
		const reads: Array<{ limit: number; after?: { createdAtMs: number; directiveId: string } }> = [];
		const held = directive({ id: "d-1" });
		const history: SteeringHistorySink = {
			append: async () => {},
			readOpenDirectives: async (options): Promise<SteeringOpenReadResult> => {
				reads.push(options);
				return { ok: true, value: { entries: [{ directive: held, queuedAtMs: T0 + TTL }], truncated: true } };
			},
		};
		const inbox = new SteeringInbox({ history, clock: new ManualClock(T0), policy: { allowlist: [HUMAN], ratePerMin: 10, ackTtlMs: TTL } });
		await inbox.restore([{ directive: held, queuedAtMs: T0 + TTL }]);

		expect(await inbox.expireStale(T0 + TTL)).toMatchObject({ readBackErrorCode: null });
		expect(await inbox.expireStale(T0 + 2 * TTL)).toMatchObject({ readBackTruncated: true, readBackErrorCode: STEERING_READ_BACK_NO_CURSOR_CODE });
		await inbox.expireStale(T0 + 3 * TTL);
		const cursor = { createdAtMs: 1_000, directiveId: "d-1" };
		expect(reads).toEqual([{ limit: STEERING_READ_BACK_LIMIT }, { limit: STEERING_READ_BACK_LIMIT, after: cursor }, { limit: STEERING_READ_BACK_LIMIT }]);
	});

	test("a truncated page ending before the previous cursor restarts instead of walking backwards or stalling", async () => {
		const reads: Array<{ limit: number; after?: { createdAtMs: number; directiveId: string } }> = [];
		const held = directive({ id: "d-1" });
		const answers: Array<{ entries: unknown[]; truncated: boolean }> = [
			{ entries: [{ directive: held, queuedAtMs: T0 + TTL }], truncated: true },
			{ entries: [{ directive: directive({ id: "d-0", createdAtMs: 500 }), queuedAtMs: T0 }], truncated: true },
		];
		const history: SteeringHistorySink = {
			append: async () => {},
			readOpenDirectives: async (options): Promise<SteeringOpenReadResult> => {
				reads.push(options);
				return { ok: true, value: answers[reads.length - 1] ?? { entries: [], truncated: false } };
			},
		};
		const inbox = new SteeringInbox({ history, clock: new ManualClock(T0), policy: { allowlist: [HUMAN], ratePerMin: 10, ackTtlMs: TTL } });
		await inbox.restore([{ directive: held, queuedAtMs: T0 + TTL }]);
		expect(await inbox.expireStale(T0 + TTL)).toMatchObject({ readBackTruncated: true, readBackErrorCode: null });
		expect(await inbox.expireStale(T0 + 2 * TTL)).toMatchObject({ readBackTruncated: true, readBackErrorCode: STEERING_READ_BACK_NO_CURSOR_CODE });
		await inbox.expireStale(T0 + 2 * TTL + 1);
		expect(reads).toHaveLength(2);
		await inbox.expireStale(T0 + 3 * TTL);
		const cursor = { createdAtMs: 1_000, directiveId: "d-1" };
		expect(reads).toEqual([{ limit: STEERING_READ_BACK_LIMIT }, { limit: STEERING_READ_BACK_LIMIT, after: cursor }, { limit: STEERING_READ_BACK_LIMIT }]);
	});

	test("after a no-cursor stall the restarted walk reaches a due directive beyond the stalled page", async () => {
		const reads: Array<{ limit: number; after?: { createdAtMs: number; directiveId: string } }> = [];
		const held = directive({ id: "d-1" });
		const answers: Array<{ entries: unknown[]; truncated: boolean }> = [
			{ entries: [{ directive: held, queuedAtMs: T0 + TTL }], truncated: true },
			{ entries: [{ directive: { id: "not a valid id" }, queuedAtMs: T0 }], truncated: true },
			{ entries: [{ directive: held, queuedAtMs: T0 + TTL }], truncated: true },
			{ entries: [{ directive: directive({ id: "d-2" }), queuedAtMs: T0 }], truncated: false },
		];
		const history: SteeringHistorySink = {
			append: async () => {},
			readOpenDirectives: async (options): Promise<SteeringOpenReadResult> => {
				reads.push(options);
				return { ok: true, value: answers[reads.length - 1] ?? { entries: [], truncated: false } };
			},
		};
		const inbox = new SteeringInbox({ history, clock: new ManualClock(T0), policy: { allowlist: [HUMAN], ratePerMin: 10, ackTtlMs: TTL } });
		await inbox.restore([{ directive: held, queuedAtMs: T0 + TTL }]);
		expect(await inbox.expireStale(T0 + TTL)).toMatchObject({ readBackTruncated: true, readBackErrorCode: null });
		expect(await inbox.expireStale(T0 + 2 * TTL)).toMatchObject({ readBackTruncated: true, readBackErrorCode: STEERING_READ_BACK_NO_CURSOR_CODE });
		expect(await inbox.expireStale(T0 + 3 * TTL)).toMatchObject({ readBackTruncated: true, readBackErrorCode: null });
		expect(reads[2]).toEqual({ limit: STEERING_READ_BACK_LIMIT });
		expect(await inbox.expireStale(T0 + 4 * TTL)).toMatchObject({ expired: ["d-2"], readBackTruncated: false });
	});

	test("a backwards clock step counts as the read-back interval elapsed, so closing is not delayed by the step", async () => {
		let reads = 0;
		const history: SteeringHistorySink = {
			append: async () => {},
			readOpenDirectives: async (): Promise<SteeringOpenReadResult> => {
				reads += 1;
				return { ok: true, value: { entries: [], truncated: false } };
			},
		};
		const inbox = new SteeringInbox({ history, clock: new ManualClock(T0), policy: { allowlist: [HUMAN], ratePerMin: 10, ackTtlMs: TTL } });
		await inbox.expireStale(T0 + TTL);
		expect(reads).toBe(1);
		// nowMs < lastReadBackMs: the interval is treated as elapsed once for this watermark and the log is read again.
		await inbox.expireStale(T0);
		expect(reads).toBe(2);
		// The watermark never moves backwards, so further stepped-back passes and the restored time within the
		// interval of the watermark are throttled instead of reading on every pass.
		await inbox.expireStale(T0 + 1);
		expect(reads).toBe(2);
		await inbox.expireStale(T0);
		expect(reads).toBe(2);
		await inbox.expireStale(T0 + TTL);
		expect(reads).toBe(2);
		await inbox.expireStale(T0 + 2 * TTL);
		expect(reads).toBe(3);
	});

	test("the next page starts after the last cursor-valid row in returned order (not the page maximum), and a negative queuedAtMs row is never offered but still advances the cursor past it", async () => {
		const reads: Array<{ limit: number; after?: { createdAtMs: number; directiveId: string } }> = [];
		const appended: SteeringAuditEntry[] = [];
		const answers: Array<{ entries: unknown[]; truncated: boolean }> = [
			{
				entries: [
					{ directive: directive({ id: "d-3", createdAtMs: 3_000 }), queuedAtMs: T0 },
					{ directive: directive({ id: "d-2", createdAtMs: 2_000 }), queuedAtMs: T0 },
					{ directive: directive({ id: "d-4", createdAtMs: 4_000 }), queuedAtMs: -1 },
				],
				truncated: true,
			},
			{ entries: [], truncated: false },
		];
		const history: SteeringHistorySink = {
			append: async (entry) => {
				appended.push(entry);
			},
			readOpenDirectives: async (options): Promise<SteeringOpenReadResult> => {
				reads.push(options);
				return { ok: true, value: answers[reads.length - 1] ?? { entries: [], truncated: false } };
			},
		};
		const inbox = new SteeringInbox({ history, clock: new ManualClock(T0), policy: { allowlist: [HUMAN], ratePerMin: 10, ackTtlMs: TTL } });

		const first = await inbox.expireStale(T0 + TTL);
		expect(first).toMatchObject({ expired: ["d-2", "d-3"], readBackTruncated: true });
		expect(inbox.get("d-4")).toBeNull();
		expect(appended.flatMap((entry) => (entry.event === "acknowledged" ? [entry.directiveId] : []))).not.toContain("d-4");

		await inbox.expireStale(T0 + 2 * TTL);
		// Last cursor-valid row in returned order is d-4: queuedAtMs is not part of the cursor order, so its
		// negative queue time drops it from the offer but does not stall the walk (d-3 at 3_000 is the maximum).
		expect(reads[1]).toEqual({ limit: STEERING_READ_BACK_LIMIT, after: { createdAtMs: 4_000, directiveId: "d-4" } });
	});

	test("a page jumping ahead past omitted rows (re-offering a row at the previous cursor) restarts instead of silently skipping the gap", async () => {
		const reads: Array<{ limit: number; after?: { createdAtMs: number; directiveId: string } }> = [];
		const held = directive({ id: "d-1" });
		const answers: Array<{ entries: unknown[]; truncated: boolean }> = [
			{ entries: [{ directive: held, queuedAtMs: T0 + TTL }], truncated: true },
			{
				entries: [
					{ directive: held, queuedAtMs: T0 + TTL },
					{ directive: directive({ id: "d-3", createdAtMs: 3_000 }), queuedAtMs: T0 + 2 * TTL },
				],
				truncated: true,
			},
			{ entries: [], truncated: false },
		];
		const history: SteeringHistorySink = {
			append: async () => {},
			readOpenDirectives: async (options): Promise<SteeringOpenReadResult> => {
				reads.push(options);
				return { ok: true, value: answers[reads.length - 1] ?? { entries: [], truncated: false } };
			},
		};
		const inbox = new SteeringInbox({ history, clock: new ManualClock(T0), policy: { allowlist: [HUMAN], ratePerMin: 10, ackTtlMs: TTL } });
		await inbox.restore([{ directive: held, queuedAtMs: T0 + TTL }]);
		expect(await inbox.expireStale(T0 + TTL)).toMatchObject({ readBackErrorCode: null });
		// Second page re-offers d-1 (at the previous cursor) and jumps to d-3, omitting any row between: advancing would skip the gap.
		expect(await inbox.expireStale(T0 + 2 * TTL)).toMatchObject({ readBackTruncated: true, readBackErrorCode: STEERING_READ_BACK_NO_CURSOR_CODE });
		await inbox.expireStale(T0 + 3 * TTL);
		expect(reads[2]).toEqual({ limit: STEERING_READ_BACK_LIMIT });
	});

	test("a slow fetch superseded by a newer pass cannot regress the cursor the newer pass advanced", async () => {
		let releaseRead: () => void = () => {};
		const gate = new Promise<void>((resolve) => {
			releaseRead = resolve;
		});
		const reads: Array<{ limit: number; after?: { createdAtMs: number; directiveId: string } }> = [];
		const history: SteeringHistorySink = {
			append: async () => {},
			readOpenDirectives: async (options): Promise<SteeringOpenReadResult> => {
				reads.push(options);
				if (reads.length === 1) {
					await gate;
					return { ok: true, value: { entries: [{ directive: directive({ id: "d-1" }), queuedAtMs: T0 + 2 * TTL }], truncated: true } };
				}
				if (reads.length === 2) return { ok: true, value: { entries: [{ directive: directive({ id: "d-9", createdAtMs: 9_000 }), queuedAtMs: T0 + 2 * TTL }], truncated: true } };
				return { ok: true, value: { entries: [], truncated: false } };
			},
		};
		const inbox = new SteeringInbox({ history, clock: new ManualClock(T0), policy: { allowlist: [HUMAN], ratePerMin: 10, ackTtlMs: TTL } });
		const slow = inbox.expireStale(T0 + TTL);
		expect(await inbox.expireStale(T0 + 2 * TTL)).toMatchObject({ readBackTruncated: true, readBackErrorCode: null });
		releaseRead();
		await slow;
		await inbox.expireStale(T0 + 3 * TTL);
		expect(reads[2]).toEqual({ limit: STEERING_READ_BACK_LIMIT, after: { createdAtMs: 9_000, directiveId: "d-9" } });
	});

	test("a read-back error resets the walk cursor, so the next walk restarts from the oldest instead of resuming mid-walk", async () => {
		const reads: Array<{ limit: number; after?: { createdAtMs: number; directiveId: string } }> = [];
		const held = directive({ id: "d-1" });
		let call = 0;
		const history: SteeringHistorySink = {
			append: async () => {},
			readOpenDirectives: async (options): Promise<SteeringOpenReadResult> => {
				reads.push(options);
				call += 1;
				if (call === 1) return { ok: true, value: { entries: [{ directive: held, queuedAtMs: T0 + TTL }], truncated: true } };
				if (call === 2) return { ok: false, error: { code: "ECONNRESET" } };
				return { ok: true, value: { entries: [], truncated: false } };
			},
		};
		const inbox = new SteeringInbox({ history, clock: new ManualClock(T0), policy: { allowlist: [HUMAN], ratePerMin: 10, ackTtlMs: TTL } });
		await inbox.restore([{ directive: held, queuedAtMs: T0 + TTL }]);

		expect(await inbox.expireStale(T0 + TTL)).toMatchObject({ readBackTruncated: true, readBackErrorCode: null });
		expect(await inbox.expireStale(T0 + 2 * TTL)).toMatchObject({ readBackErrorCode: "ECONNRESET" });
		await inbox.expireStale(T0 + 3 * TTL);
		expect(reads[2]).toEqual({ limit: STEERING_READ_BACK_LIMIT });
	});

	test("the read-back fetch does not hold the inbox lock, so enqueue completes while a read is in flight", async () => {
		let releaseRead: () => void = () => {};
		const gate = new Promise<void>((resolve) => {
			releaseRead = resolve;
		});
		let reads = 0;
		const history: SteeringHistorySink = {
			append: async () => {},
			readOpenDirectives: async (): Promise<SteeringOpenReadResult> => {
				reads += 1;
				await gate;
				return { ok: true, value: { entries: [], truncated: false } };
			},
		};
		const inbox = new SteeringInbox({ history, clock: new ManualClock(T0 + TTL), policy: { allowlist: [HUMAN], ratePerMin: 10, ackTtlMs: TTL } });

		const pass = inbox.expireStale(T0 + TTL);
		// The fetch is in flight (outside the lock): an enqueue must not wait for it.
		expect((await inbox.enqueue(directive({ id: "d-9" }))).ok).toBe(true);
		releaseRead();
		await pass;
		expect(reads).toBe(1);
		expect(inbox.get("d-9")?.state).toBe("queued");
	});

	test("a malformed read-back result is reported and the pass still closes what the inbox holds", async () => {
		const shapes: unknown[] = [null, "text", { ok: true, value: { entries: "nope", truncated: false } }, { ok: true, value: null }, { ok: true }];
		for (const shape of shapes) {
			let reads = 0;
			const history: SteeringHistorySink = {
				append: async () => {},
				readOpenDirectives: async (): Promise<SteeringOpenReadResult> => {
					reads += 1;
					return shape as SteeringOpenReadResult;
				},
			};
			const inbox = new SteeringInbox({ history, clock: new ManualClock(T0), policy: { allowlist: [HUMAN], ratePerMin: 10, ackTtlMs: TTL } });
			await inbox.restore([{ directive: directive(), queuedAtMs: T0 }]);
			const report = await inbox.expireStale(T0 + TTL);
			expect(report).toMatchObject({ expired: ["d-1"], readBackErrorCode: "UNKNOWN" });
			await inbox.expireStale(T0 + TTL + 1);
			expect(reads).toBe(1);
		}
	});

	test("two processes expiring one directive write one row; the second sees a same-payload repeat and succeeds", async () => {
		const sql = new DurableSql();
		const clock = new ManualClock(T0);
		await queuedAt(sql, clock);
		const first = processOver(sql, new ManualClock(T0 + 1));
		const second = processOver(sql, new ManualClock(T0 + 2));
		await restoreSteeringInbox(first.inbox, first.sink, { limit: 10 });
		await restoreSteeringInbox(second.inbox, second.sink, { limit: 10 });

		const a = await first.inbox.expireStale(T0 + TTL + 300);
		const b = await second.inbox.expireStale(T0 + TTL + 900);

		expect(a.expired).toEqual(["d-1"]);
		expect(b).toMatchObject({ expired: ["d-1"], adopted: [], failed: [] });
		expect(sql.acknowledgedRows()).toHaveLength(1);
		expect(second.inbox.get("d-1")).toMatchObject({ state: "acknowledged", outcome: "declined", reason: "timeout" });
	});

	test("a human acknowledgement saved elsewhere first is adopted, not overwritten", async () => {
		const sql = new DurableSql();
		await queuedAt(sql, new ManualClock(T0));
		const stale = processOver(sql, new ManualClock(T0 + 1));
		await restoreSteeringInbox(stale.inbox, stale.sink, { limit: 10 });
		const human = processOver(sql, new ManualClock(T0 + 100));
		await restoreSteeringInbox(human.inbox, human.sink, { limit: 10 });
		expect((await human.inbox.acknowledge({ directiveId: "d-1", sessionId: WORKER, outcome: "applied" })).ok).toBe(true);

		const report = await stale.inbox.expireStale(T0 + TTL);

		expect(report).toMatchObject({ expired: [], adopted: ["d-1"], failed: [] });
		expect(stale.inbox.get("d-1")).toMatchObject({ state: "acknowledged", outcome: "applied", acknowledgedAtMs: T0 + 100 });
		expect(stale.inbox.get("d-1")).not.toHaveProperty("reason");
		expect(sql.acknowledgedRows()).toHaveLength(1);
		expect(sql.acknowledgedRows()[0]?.outcome).toBe("applied");
	});

	test("a conflict that cannot be read back leaves the directive pending, and is not retried", async () => {
		const sql = new DurableSql();
		await queuedAt(sql, new ManualClock(T0));
		const human = processOver(sql, new ManualClock(T0 + 100));
		await restoreSteeringInbox(human.inbox, human.sink, { limit: 10 });
		await human.inbox.acknowledge({ directiveId: "d-1", sessionId: WORKER, outcome: "applied" });
		let appends = 0;
		const sink = new SteeringAuditSink(sql);
		const stale = new SteeringInbox({
			history: {
				append: async (entry) => {
					appends += 1;
					await sink.append(entry);
				},
			},
			clock: new ManualClock(T0),
			policy: { allowlist: [HUMAN], ratePerMin: 10, ackTtlMs: TTL },
		});
		await stale.restore([{ directive: directive(), queuedAtMs: T0 }]);

		const report = await stale.expireStale(T0 + TTL);

		expect(report.failed).toEqual([{ directiveId: "d-1", lastErrorCode: "AUDIT_CONFLICT" }]);
		expect(appends).toBe(1);
		expect(stale.get("d-1")?.state).toBe("queued");
	});

	test("one pass closes at most the batch bound, oldest first, and defers the rest", async () => {
		const history = new CountingHistory();
		const inbox = new SteeringInbox({ history, clock: new ManualClock(T0), policy: { allowlist: [HUMAN], ratePerMin: 10, ackTtlMs: TTL } });
		const total = STEERING_EXPIRY_BATCH + 1;
		const entries = Array.from({ length: total }, (_, index) => ({ directive: directive({ id: `d-${String(index).padStart(3, "0")}` }), queuedAtMs: T0 }));
		await inbox.restore(entries);

		const first = await inbox.expireStale(T0 + TTL);
		const second = await inbox.expireStale(T0 + TTL);

		expect(first.expired).toHaveLength(STEERING_EXPIRY_BATCH);
		expect(first.expired[0]).toBe("d-000");
		expect(first.deferred).toBe(1);
		expect(second).toMatchObject({ expired: ["d-100"], deferred: 0 });
		expect(history.appended).toHaveLength(total);
	});

	test("with no TTL in the policy nothing expires and nothing is audited", async () => {
		const history = new CountingHistory();
		const inbox = new SteeringInbox({ history, clock: new ManualClock(T0), policy: { allowlist: [HUMAN], ratePerMin: 10 } });
		await inbox.restore([{ directive: directive(), queuedAtMs: T0 }]);

		expect(await inbox.expireStale(T0 + 10 * TTL)).toEqual({ ttlMs: null, checked: 1, expired: [], adopted: [], failed: [], deferred: 0, readBackTruncated: false, readBackErrorCode: null });
		expect(history.appended).toEqual([]);
	});

	test("a bad clock reading or a bad TTL is refused, not guessed", () => {
		const { inbox } = processOver(new DurableSql(), new ManualClock(T0));
		for (const nowMs of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) expect(() => inbox.expireStale(nowMs)).toThrow(RangeError);
		for (const ackTtlMs of [0, -5, 1.5, Number.NaN]) {
			expect(() => new SteeringInbox({ history: new CountingHistory(), clock: new ManualClock(T0), policy: { allowlist: [], ratePerMin: 1, ackTtlMs } })).toThrow(RangeError);
		}
	});

	test("an expired directive stays visible to its session with the reason, and a restart restores it from the log", async () => {
		const sql = new DurableSql();
		const { inbox } = await queuedAt(sql, new ManualClock(T0));
		await inbox.expireStale(T0 + TTL);
		// This is the inbox/audit-log restore contract, not an authorization fixture.
		expect(inbox.recordsFor(WORKER)).toMatchObject([
			{ directive: { id: "d-1" }, state: "acknowledged", outcome: "declined", reason: "timeout", acknowledgedAtMs: T0 + TTL },
		]);

		const restarted = processOver(sql, new ManualClock(T0 + TTL + 1));
		const recent = await restarted.sink.readRecent({ limit: 10 });
		expect(recent.ok).toBe(true);
		if (!recent.ok) return;
		await restarted.inbox.restore(recent.value.entries);
		expect(restarted.inbox.get("d-1")).toMatchObject({ state: "acknowledged", outcome: "declined", reason: "timeout", acknowledgedAtMs: T0 + TTL });
		expect(await restartedOpen(restarted)).toEqual([]);
	});

	async function restartedOpen(process: ServerProcess): Promise<string[]> {
		const open = await process.sink.readOpenDirectives({ limit: 10 });
		return open.ok ? open.value.entries.map((entry) => String(entry.directive.id)) : ["read failed"];
	}
});

describe("the payload hash covers the reason", () => {
	const ack = (reason?: "timeout"): SteeringAuditEntry => ({
		event: "acknowledged",
		atMs: T0,
		directiveId: "d-1",
		targetSessionId: WORKER,
		outcome: "declined",
		confirmed: false,
		...(reason === undefined ? {} : { reason }),
	});

	async function hashOf(entry: SteeringAuditEntry): Promise<string | undefined> {
		const sql = new DurableSql();
		await new SteeringAuditSink(sql).append(entry);
		return sql.rows[0]?.payloadSha256;
	}

	test("the same entry with and without a reason hashes differently, and the same reason hashes the same", async () => {
		const plain = await hashOf(ack());
		const timeout = await hashOf(ack("timeout"));

		expect(timeout).not.toBe(plain);
		expect(await hashOf(ack("timeout"))).toBe(timeout);
	});

	test("a row without a reason keeps the hash it had before the column existed", async () => {
		const legacy = {
			action: null,
			authorKind: null,
			authorPrincipal: null,
			bodyRedacted: null,
			confirmed: false,
			conflictsWithActivePlan: null,
			directiveCreatedAtMs: null,
			directiveId: "d-1",
			outcome: "declined",
			planPhase: null,
			planPlan: null,
			priority: null,
			recordedAt: new Date(T0).toISOString(),
			targetSessionId: WORKER,
			transition: "acknowledged",
		};

		expect(await hashOf(ack())).toBe(createHash("sha256").update(JSON.stringify(legacy)).digest("hex"));
	});

	test("a changed reason under the same key is a conflict, and the saved row is left alone", async () => {
		const sql = new DurableSql();
		await new SteeringAuditSink(sql).append(ack());

		const result = await new SteeringAuditSink(sql).record(ack("timeout"));

		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.error).toBeInstanceOf(SteeringAuditConflictError);
		expect(sql.rows).toHaveLength(1);
		expect(sql.rows[0]?.reason).toBeNull();
	});

	test("the reason is written to its column, and an applied acknowledgement cannot carry one", async () => {
		const sql = new DurableSql();
		await new SteeringAuditSink(sql).append(ack("timeout"));
		expect(sql.rows[0]?.reason).toBe("timeout");

		const appliedWithReason: SteeringAuditEntry = {
			event: "acknowledged",
			atMs: T0,
			directiveId: "d-1",
			targetSessionId: WORKER,
			outcome: "applied",
			confirmed: false,
			reason: "timeout",
		};
		const applied = await new SteeringAuditSink(new DurableSql()).record(appliedWithReason);
		expect(applied.ok).toBe(false);
	});
});

describe("expiry settings", () => {

	test("set keys are whole seconds within inclusive bounds", () => {
		expect(loadSteeringExpirySettings({ [STEERING_ACK_TTL_ENV]: "3600", [STEERING_EXPIRY_SWEEP_ENV]: "15" })).toEqual({
			ok: true,
			settings: { ackTtlMs: 3_600_000, expirySweepMs: 15_000 },
		});
		expect(loadSteeringExpirySettings({ [STEERING_ACK_TTL_ENV]: String(STEERING_ACK_TTL_BOUNDS_S.min) })).toMatchObject({ ok: true });
		expect(loadSteeringExpirySettings({ [STEERING_ACK_TTL_ENV]: String(STEERING_ACK_TTL_BOUNDS_S.max) })).toMatchObject({ ok: true });
		expect(loadSteeringExpirySettings({ [STEERING_EXPIRY_SWEEP_ENV]: String(STEERING_EXPIRY_SWEEP_BOUNDS_S.max) })).toMatchObject({ ok: true });
	});

	test("malformed and out-of-range values are typed errors naming the key, never echoing the value", () => {
		expect(loadSteeringExpirySettings({ [STEERING_ACK_TTL_ENV]: "soon", [STEERING_EXPIRY_SWEEP_ENV]: "0" })).toEqual({
			ok: false,
			errors: [
				{ key: STEERING_ACK_TTL_ENV, reason: "not-integer" },
				{ key: STEERING_EXPIRY_SWEEP_ENV, reason: "out-of-range", min: STEERING_EXPIRY_SWEEP_BOUNDS_S.min, max: STEERING_EXPIRY_SWEEP_BOUNDS_S.max },
			],
		});
		expect(loadSteeringExpirySettings({ [STEERING_ACK_TTL_ENV]: String(STEERING_ACK_TTL_BOUNDS_S.min - 1) })).toEqual({
			ok: false,
			errors: [{ key: STEERING_ACK_TTL_ENV, reason: "out-of-range", min: STEERING_ACK_TTL_BOUNDS_S.min, max: STEERING_ACK_TTL_BOUNDS_S.max }],
		});
		expect(loadSteeringExpirySettings({ [STEERING_ACK_TTL_ENV]: "" })).toEqual({ ok: false, errors: [{ key: STEERING_ACK_TTL_ENV, reason: "not-integer" }] });
	});
});

const serviceStops: Array<() => void> = [];
afterEach(() => { for (const stop of serviceStops.splice(0)) stop(); });

describe("private durable history through the service boundary", () => {
	async function historyService() {
		const env = { SUBSTRATE_PLANNING_STEERING: "on", SUBSTRATE_PLANNING_STEERING_PRINCIPALS: "omp" };
		const config = loadConfig(env);
		const observability = createObservability(config, env);
		await observability.start(); serviceStops.push(() => observability.stop());
		const authority = createTestLiveSessionAuthority({ nowMs: Date.now() });
		const owner = { surface: "cursor", isOperator: false } as const;
		const row = await issueLiveSession(authority, { caller: owner });
		const sql = new DurableSql();
		const sink = new SteeringAuditSink(sql, sql);
		const audit: LiveSessionAuditPort = { auditCalls: (caller, calls, transport) => auditToolCalls(observability, caller.surface, calls, transport) };
		const substrate = new Substrate(config, { index: null, greptime: null, steering: { history: sink, durable: sink, liveSessions: authority } }, observability.observer, audit);
		for (let n = 0; n <= STEERING_ACKNOWLEDGED_HISTORY_LIMIT; n++) {
			const queued = queuedRow({ directiveId: `history-${n}`, targetSessionId: row.sessionId, bodyRedacted: "PRIVATE-HISTORY-DIRECTION", authorPrincipal: "omp" });
			sql.seed(queued);
			sql.seed({ ...queued, transition: "acknowledged", outcome: "declined", confirmed: false, reason: "timeout", recordedAt: new Date(T0 + n) });
		}
		return { owner, row, sql, sink, substrate, authority };
	}

	test("checked owner gets bounded acknowledged history and truthful truncation, without fabricated hints", async () => {
		const h = await historyService();
		const read = spyOn(h.sql, "readClosed");
		const reply = await h.substrate.readLiveDirectives(h.owner, { sessionId: h.row.sessionId, status: "acknowledged" }, h.row.sessionBinding);
		expect(reply.history).toBe("durable");
		expect(reply.history_truncated).toBe(true);
		expect(reply.directives).toHaveLength(STEERING_ACKNOWLEDGED_HISTORY_LIMIT);
		expect(read).toHaveBeenCalledWith({ sessionId: h.row.sessionId, limit: STEERING_ACKNOWLEDGED_HISTORY_LIMIT + 1 });
		for (const directive of reply.directives) expect(directive).toMatchObject({ status: "acknowledged", outcome: "declined", checkpoint_hint: null });
	});

	test("missing proof is denied before touching durable acknowledged history", async () => {
		const h = await historyService(); const read = spyOn(h.sql, "readClosed");
		await expect(h.substrate.readLiveDirectives(h.owner, { sessionId: h.row.sessionId, status: "all" })).rejects.toMatchObject({ refusal: { status: "refused", error: { code: "not-found" } } });
		expect(read).not.toHaveBeenCalled();
	});

	for (const failure of ["close", "expiry", "outage"] as const) test(`${failure} during awaited history read refuses the entire private result`, async () => {
		const h = await historyService();
		const entered = Promise.withResolvers<void>(); const release = Promise.withResolvers<void>();
		const read = h.sql.readClosed.bind(h.sql);
		spyOn(h.sql, "readClosed").mockImplementation(async query => { entered.resolve(); await release.promise; return read(query); });
		const pending = h.substrate.readLiveDirectives(h.owner, { sessionId: h.row.sessionId, status: "all" }, h.row.sessionBinding);
		await entered.promise;
		if (failure === "close") await h.authority.close(h.row.access);
		if (failure === "expiry") h.authority.advance(3600_000);
		if (failure === "outage") h.authority.unavailable = true;
		release.resolve();
		await expect(pending).rejects.toMatchObject({ refusal: { status: "refused", error: { code: failure === "outage" ? "session-unavailable" : "not-found" } } });
	});
});

describe("keyed replay and delivery sequence across a restart", () => {
	const KEY = "retry-key-0001";
	const keyedFor = (key: string): SteeringKeyedRequest => ({ surface: HUMAN, key, fingerprint: "fp-retry" });

	/**
	 * The inbox keeps idempotency on the audit row, not in a side store: a keyed queue's surface/key/fingerprint are written with the
	 * queued row, and a restart rebuilds the record and its delivery sequence from the log, writing nothing.
	 */
	test("a keyed queue stores its idempotency on the audit row, and a restart restores the record and sequence", async () => {
		const sql = new DurableSql();
		const clock = new ManualClock(T0);
		const writer = processOver(sql, clock).inbox;
		await writer.enqueue(directive({ id: "d-1" }), keyedFor(KEY));
		const attempts = sql.insertAttempts;
		const restarted = processOver(sql, clock);
		expect(await restoreSteeringInboxPaged(restarted.inbox, restarted.sink, { limit: 100 })).toMatchObject({ ok: true, value: { report: { restored: ["d-1"] } } });
		expect(sql.insertAttempts).toBe(attempts);
		expect(restarted.inbox.sequenceOf("d-1")).toBe(1);
		expect(restarted.inbox.get("d-1")).toMatchObject({ state: "queued", directive: { id: "d-1" } });
		const queued = sql.rows.find((row) => row.directiveId === "d-1" && row.transition === "queued");
		expect(queued).toMatchObject({ idempotencySurface: HUMAN, idempotencyKey: KEY, idempotencyFingerprint: "fp-retry" });
	});

	test("after a restart the next distinct command takes the next sequence, and a restored directive keeps its own", async () => {
		const sql = new DurableSql();
		const clock = new ManualClock(T0);
		await processOver(sql, clock).inbox.enqueue(directive({ id: "d-1" }), keyedFor(KEY));
		await processOver(sql, clock).inbox.enqueue(directive({ id: "d-2" }));
		const restarted = processOver(sql, clock);
		expect(await restoreSteeringInboxPaged(restarted.inbox, restarted.sink, { limit: 100 })).toMatchObject({ ok: true, value: { report: { restored: ["d-1", "d-2"] } } });
		expect([restarted.inbox.sequenceOf("d-1"), restarted.inbox.sequenceOf("d-2")]).toEqual([1, 2]);
		const next = await restarted.inbox.enqueue(directive({ id: "d-3" }), keyedFor("retry-key-0002"));
		expect(next.ok ? restarted.inbox.sequenceOf("d-3") : null).toBe(3);
	});

	const queuedIds = (sql: DurableSql): string[] => sql.rows.filter((row) => row.transition === "queued").map((row) => row.directiveId);

	test("an audit refusal holds nothing, so the retry queues once", async () => {
		const sql = new DurableSql();
		const clock = new ManualClock(T0);
		sql.failInsert = new Error("connection reset");
		expect((await processOver(sql, clock).inbox.enqueue(directive({ id: "d-1" }), keyedFor(KEY))).ok).toBe(false);
		sql.failInsert = null;
		expect((await processOver(sql, clock).inbox.enqueue(directive({ id: "d-2" }), keyedFor(KEY))).ok).toBe(true);
		expect(queuedIds(sql)).toEqual(["d-2"]);
	});
});

/** [F-2] Mirrors `indexOverFakeConnection` in steering-wiring.test.ts, plus an inserted row for the audit insert. */
function idempotentAppendSql(): { store: IndexStore; statements: string[] } {
	const statements: string[] = [];
	const store = new IndexStore("postgres://u@localhost/x");
	const internals: { sql: unknown } = store as unknown as { sql: unknown };
	const fakeSql = (((strings: TemplateStringsArray) => {
		statements.push(strings.join("?"));
		return Promise.resolve([{ id: 1 }]);
	}) as unknown) as { begin: (callback: (tx: never) => Promise<unknown>) => Promise<unknown> };
	fakeSql.begin = async (callback) => callback(fakeSql as never);
	internals.sql = fakeSql;
	return { store, statements };
}

describe("the default audit sink over a swapped SQL handle", () => {
	test("default audit sink appends through the new SQL handle", async () => {
		const { store, statements } = idempotentAppendSql();
		await store.steeringAudit().append({ event: "acknowledged", atMs: T0, directiveId: "d-1", targetSessionId: WORKER, outcome: "declined", confirmed: false, reason: "timeout" });
		expect(statements.some((statement) => statement.includes("insert into planning_steering_audit"))).toBe(true);
	});
});
