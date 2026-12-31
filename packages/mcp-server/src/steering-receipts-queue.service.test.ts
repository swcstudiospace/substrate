/**
 * ENH-061 (GAP-003): steering_receipts for a directive queued through the steering queue by a human author.
 * The F11 trail knows only agent messages; a queued directive's lifecycle lives in the steering inbox and the
 * durable audit log, so these tests seed the durable log behind the service's back (as a restart would find
 * it) and read the chain back: queued, plus the acknowledgement as applied or declined. Delivered and read
 * have no durable evidence for a queued directive and must stay absent. No database, no network.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { GreptimeClient } from "./greptime.ts";
import { auditToolCalls, createObservability } from "./observe.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";
import { createTestLiveSessionAuthority, issueLiveSession } from "./planning/live-session.test-support.ts";
import type { SessionStateOutcome } from "./planning/steering-delivery.ts";
import type { LiveSessionAuditPort } from "./planning/steering-tools.ts";
import {
	SteeringAuditSink,
	type OrderedEventRow,
	type SteeringAuditReadQuery,
	type SteeringAuditReadSql,
	type SteeringAuditRow,
	type SteeringAuditSql,
	type SteeringAuditTransition,
	type SteeringKeyedAckSaved,
	type SteeringKeyedQueueSaved,
	type SteeringSavedRow,
	type SteeringSessionRow,
	type SteeringStoredAckRow,
	type SteeringStoredDirectiveRow,
} from "./planning/steering-store.ts";
import { Substrate } from "./service.ts";

const T0 = 1_000_000;
const AUTHOR = { surface: "muse", isOperator: false } as const;
const OTHER = { surface: "omp", isOperator: false } as const;
const OPERATOR = { surface: "claude-code", isOperator: true } as const;
const stops: Array<() => void> = [];
afterEach(() => {
	for (const stop of stops.splice(0)) stop();
});

function compare(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

function storedAck(row: SteeringAuditRow, sessions: readonly SteeringSessionRow[]): SteeringStoredAckRow {
	const moved = sessions.some((saved) => saved.directiveId === row.directiveId && saved.sessionStatus === "applied");
	return { outcome: row.outcome, confirmed: row.confirmed, reason: row.reason, recordedAt: row.recordedAt, sessionMoved: moved };
}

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

/** Honours `(directive_id, transition)` uniqueness, and answers the read port from the rows it holds. */
class DurableSql implements SteeringAuditSql, SteeringAuditReadSql {
	readonly rows: SteeringAuditRow[] = [];
	readonly sessions: SteeringSessionRow[] = [];
	readonly events: OrderedEventRow[] = [];

	async insertAbsent(row: SteeringAuditRow, event: OrderedEventRow): Promise<boolean> {
		if (typeof event?.eventId !== "string" || event.eventId === "") throw new TypeError("ordered event is required");
		if (this.find(row.directiveId, row.transition) !== undefined) return false;
		if (this.events.some((saved) => saved.eventId === event.eventId)) throw new Error("ordered event id collision: " + event.eventId);
		this.rows.push({ ...row });
		this.events.push({ ...event });
		return true;
	}

	async savedRow(directiveId: string, transition: SteeringAuditTransition): Promise<SteeringSavedRow | null> {
		const row = this.find(directiveId, transition);
		return row === undefined ? null : { payloadSha256: row.payloadSha256, recordedAt: row.recordedAt };
	}

	async readOpen(query: SteeringAuditReadQuery): Promise<SteeringStoredDirectiveRow[]> {
		const after = query.after ?? null;
		return this.queued(query.sessionId)
			.filter((row) => this.find(row.directiveId, "acknowledged") === undefined)
			.sort((a, b) => (a.directiveCreatedAtMs ?? 0) - (b.directiveCreatedAtMs ?? 0) || compare(a.directiveId, b.directiveId))
			.filter((row) => after === null || (row.directiveCreatedAtMs ?? 0) > after.createdAtMs || ((row.directiveCreatedAtMs ?? 0) === after.createdAtMs && compare(row.directiveId, after.directiveId) > 0))
			.slice(0, query.limit)
			.map((row) => stored(row, null));
	}

	async readClosed(query: SteeringAuditReadQuery): Promise<SteeringStoredDirectiveRow[]> {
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
		const ack = this.find(directiveId, "acknowledged");
		return ack === undefined ? null : storedAck(ack, this.sessions);
	}

	async insertSessionOutcome(row: SteeringSessionRow): Promise<void> {
		if (this.sessions.some((saved) => saved.directiveId === row.directiveId)) return;
		this.sessions.push({ ...row });
	}

	async savedKeyedQueue(surface: string, key: string): Promise<SteeringKeyedQueueSaved | null> {
		const row = this.rows.find((candidate) => candidate.transition === "queued" && candidate.idempotencySurface === surface && candidate.idempotencyKey === key);
		if (row === undefined) return null;
		return { directiveId: row.directiveId, targetSessionId: row.targetSessionId, queuedAtMs: row.recordedAt.getTime(), deliverySequence: row.deliverySequence, fingerprint: row.idempotencyFingerprint ?? "" };
	}

	async savedKeyedAcknowledgement(surface: string, key: string): Promise<SteeringKeyedAckSaved | null> {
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
		return this.rows.reduce((max, row) => Math.max(max, row.deliverySequence ?? 0), 0);
	}

	async maxDeliverySequences(): Promise<ReadonlyMap<string, number>> {
		const floors = new Map<string, number>();
		for (const row of this.rows) {
			if (row.deliverySequence === null) continue;
			floors.set(row.targetSessionId, Math.max(floors.get(row.targetSessionId) ?? 0, row.deliverySequence));
		}
		return floors;
	}

	async targetSessionOf(directiveId: string): Promise<string | null> {
		return this.find(directiveId, "queued")?.targetSessionId ?? null;
	}

	/** A row written behind the sink's back, as another process or a restart would find it. */
	seed(row: SteeringAuditRow): void {
		this.rows.push(row);
	}

	private find(directiveId: string, transition: SteeringAuditTransition): SteeringAuditRow | undefined {
		return this.rows.find((row) => row.directiveId === directiveId && row.transition === transition);
	}

	private queued(sessionId: string | null): SteeringAuditRow[] {
		return this.rows.filter((row) => row.transition === "queued" && (sessionId === null || row.targetSessionId === sessionId));
	}
}

function queuedRow(overrides: Partial<SteeringAuditRow> = {}): SteeringAuditRow {
	return {
		directiveId: "q-receipt-1",
		transition: "queued",
		outcome: null,
		confirmed: null,
		reason: null,
		authorPrincipal: "muse",
		authorKind: "human",
		targetSessionId: "worker-a",
		bodyRedacted: "Hold the plan until the review lands.",
		action: "annotate",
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

async function harness() {
	const env: Record<string, string> = { SUBSTRATE_PLANNING_STEERING: "on", SUBSTRATE_PLANNING_STEERING_PRINCIPALS: "muse", SUBSTRATE_STEERING_MESSAGING: "on" };
	const config = loadConfig(env);
	const observability = createObservability(config, env);
	await observability.start();
	stops.push(() => observability.stop());
	const authority = createTestLiveSessionAuthority({ nowMs: Date.now() });
	const target = await issueLiveSession(authority, { caller: { surface: "muse", isOperator: false } });
	const sql = new DurableSql();
	const sink = new SteeringAuditSink(sql, sql);
	const audit: LiveSessionAuditPort = { auditCalls: (caller, calls, transport) => auditToolCalls(observability, caller.surface, calls, transport) };
	const substrate = new Substrate(config, { index: null, greptime: new FakeLedger() as unknown as GreptimeClient, steering: { history: sink, durable: sink, liveSessions: authority } }, observability.observer, audit);
	return { substrate, sql, target };
}

describe("steering_receipts for a human-authored queued directive (ENH-061)", () => {
	test("the author surface reads the queued + applied chain; delivered and read stay absent", async () => {
		const h = await harness();
		const queued = queuedRow({ targetSessionId: h.target.sessionId });
		h.sql.seed(queued);
		h.sql.seed({ ...queued, transition: "acknowledged", outcome: "applied", confirmed: true, recordedAt: new Date(T0 + 5_000) });
		const reply = await h.substrate.steeringReceipts(AUTHOR, { directive_id: "q-receipt-1" });
		expect(reply.status).toBe(200);
		const receipt = reply.body["receipt"] as { directive_id: string; from_surface: string; to_session: string; receipts: Array<{ kind: string; at: string }> };
		expect(receipt.directive_id).toBe("q-receipt-1");
		expect(receipt.from_surface).toBe("muse");
		expect(receipt.to_session).toBe(h.target.sessionId);
		expect(receipt.receipts).toEqual([
			{ kind: "queued", at: new Date(T0).toISOString() },
			{ kind: "applied", at: new Date(T0 + 5_000).toISOString() },
		]);
		// delivered and read are absent from the chain — no durable evidence exists for them on a queued directive.
		expect(receipt.receipts.map((entry) => entry.kind)).not.toContain("delivered");
		expect(receipt.receipts.map((entry) => entry.kind)).not.toContain("read");
	});

	test("an operator may ask; another surface and an unknown id get the same not-found", async () => {
		const h = await harness();
		h.sql.seed(queuedRow({ targetSessionId: h.target.sessionId }));
		expect((await h.substrate.steeringReceipts(OPERATOR, { directive_id: "q-receipt-1" })).status).toBe(200);
		expect(await h.substrate.steeringReceipts(OTHER, { directive_id: "q-receipt-1" })).toEqual({ status: 404, body: { ok: false, error: "not-found" } });
		expect(await h.substrate.steeringReceipts(AUTHOR, { directive_id: "q-receipt-unknown" })).toEqual({ status: 404, body: { ok: false, error: "not-found" } });
	});

	test("a still-queued directive answers with the queued receipt alone", async () => {
		const h = await harness();
		h.sql.seed(queuedRow({ targetSessionId: h.target.sessionId }));
		const reply = await h.substrate.steeringReceipts(AUTHOR, { directive_id: "q-receipt-1" });
		expect(reply.status).toBe(200);
		const receipt = reply.body["receipt"] as { receipts: Array<{ kind: string }> };
		expect(receipt.receipts.map((entry) => entry.kind)).toEqual(["queued"]);
	});

	test("a declined acknowledgement (not a system closure) reads as declined", async () => {
		const h = await harness();
		const queued = queuedRow({ targetSessionId: h.target.sessionId });
		h.sql.seed(queued);
		h.sql.seed({ ...queued, transition: "acknowledged", outcome: "declined", confirmed: false, recordedAt: new Date(T0 + 7_000) });
		const reply = await h.substrate.steeringReceipts(AUTHOR, { directive_id: "q-receipt-1" });
		const receipt = reply.body["receipt"] as { receipts: Array<{ kind: string }> };
		expect(receipt.receipts.map((entry) => entry.kind)).toEqual(["queued", "declined"]);
	});

	test("an agent-authored queued directive is not served by the human path", async () => {
		const h = await harness();
		h.sql.seed(queuedRow({ targetSessionId: h.target.sessionId, authorKind: "agent", authorPrincipal: "omp" }));
		expect(await h.substrate.steeringReceipts(OPERATOR, { directive_id: "q-receipt-1" })).toEqual({ status: 404, body: { ok: false, error: "not-found" } });
	});
});
