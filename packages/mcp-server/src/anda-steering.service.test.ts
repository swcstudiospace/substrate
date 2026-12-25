/**
 * The steering directives read with the attention switch (v1.17 phase 114, MF15) at the service seam. Off, the read answers
 * exactly what the inbox holds and reads no Nexus attention. On, the session owner's overdue commitment joins the queued answer.
 * Runs against the recording {@link AndaFake} and the live-session test authority; no network.
 */
import { describe, expect, test } from "bun:test";
import { AndaFake } from "./anda-fake.ts";
import { loadConfig } from "./config.ts";
import { createTestLiveSessionAuthority, issueLiveSession, type TestLiveSessionAuthority } from "./planning/live-session.test-support.ts";
import { SteeringAuditSink, SteeringEventCollisionError, type OrderedEventRow, type SteeringAuditReadSql, type SteeringAuditSql, type SteeringSavedRow, type SteeringStoredAckRow, type SteeringStoredDirectiveRow, type SteeringKeyedAckSaved, type SteeringKeyedQueueSaved, type SteeringSessionRow, type SteeringAuditRow } from "./planning/steering-store.ts";
import { acknowledgeSteeringWithState } from "./planning/steering-tools.ts";
import { Substrate } from "./service.ts";

const T0 = 1_800_000_000_000;
const OPERATOR = { surface: "omp", isOperator: true } as const;
const OWNER_SPACE = "sub-omp";

/** An audit store that holds no rows: every insert lands, every read is empty. The inbox answers with nothing queued. */
class EmptySteeringSql implements SteeringAuditSql, SteeringAuditReadSql {
	readonly events: OrderedEventRow[] = [];
	async insertAbsent(row: SteeringAuditRow, event: OrderedEventRow): Promise<boolean> {
		if (typeof event?.eventId !== "string" || event.eventId === "") throw new TypeError("ordered event is required");
		// Verify event content, not just its id: a surface/seq mapping regression in the sink fails here.
		const expectedSurface = row.idempotencySurface !== null ? `keyed:${row.idempotencySurface}` : row.authorKind !== null ? `author:${row.authorKind}` : "steering";
		if (event.eventId !== `steering:${[...row.directiveId].length}:${row.directiveId}:${row.transition}` || event.kind !== `steering.${row.transition}` || event.surface !== expectedSurface || event.graphId !== row.targetSessionId || (event.seq !== null && event.seq !== row.deliverySequence) || event.occurredAt.getTime() !== row.recordedAt.getTime()) throw new Error(`ordered event does not match its audit row: ${event.eventId}`);
		// Mirrors the Bun adapter: resolve a null seq as max(queued seq, graph frontier) + 1 (never store
		// null), collide on an explicit seq held by a different event, and on any held-field mismatch.
		const queuedSeq = row.transition === "queued" ? row.deliverySequence : (this.events.find((saved) => saved.eventId === `steering:${[...row.directiveId].length}:${row.directiveId}:queued`)?.seq ?? null);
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
		if (held === undefined) this.events.push(resolved);
		return true;
	}
	async savedRow(_directiveId: string, _transition: SteeringAuditRow["transition"]): Promise<SteeringSavedRow | null> {
		return null;
	}
	async insertSessionOutcome(_row: SteeringSessionRow): Promise<void> {}
	async targetSessionOf(_directiveId: string): Promise<string | null> {
		return null;
	}
	async readOpen(_query: { limit: number }): Promise<SteeringStoredDirectiveRow[]> {
		return [];
	}
	async readClosed(_query: { limit: number }): Promise<SteeringStoredDirectiveRow[]> {
		return [];
	}
	async savedAcknowledgement(_directiveId: string): Promise<SteeringStoredAckRow | null> {
		return null;
	}
	async savedKeyedQueue(_surface: string, _key: string): Promise<SteeringKeyedQueueSaved | null> {
		return null;
	}
	async savedKeyedAcknowledgement(_surface: string, _key: string): Promise<SteeringKeyedAckSaved | null> {
		return null;
	}
	async maxDeliverySequence(): Promise<number> {
		return 0;
	}
}

function substrateOver(fake: AndaFake, env: Record<string, string>, authority: TestLiveSessionAuthority): Substrate {
	const config = loadConfig({
		ANDA_NEXUS_URL: "http://127.0.0.1:8399",
		SUBSTRATE_ANDA: "shadow",
		SUBSTRATE_PLANNING_STEERING: "on",
		SUBSTRATE_PLANNING_STEERING_PRINCIPALS: "omp",
		SUBSTRATE_PLANNING_STEERING_AUDIT_TABLE: "on",
		...env,
	});
	return new Substrate(
		config,
		{
			index: null,
			greptime: null,
			andaFetch: fake.fetch,
			steering: { liveSessions: authority, history: null, durable: new SteeringAuditSink(new EmptySteeringSql(), new EmptySteeringSql()) },
		},
	);
}

describe("steering directives with the attention switch (phase 114)", () => {
	test("switch off: the queued answer is the inbox's own, and the Nexus attention is never read", async () => {
		const fake = new AndaFake();
		fake.seedCommitment(OWNER_SPACE, { name: "ship the ranking", summary: "ship it", dueAt: "2026-12-15T00:00:00.000Z" });
		const authority = createTestLiveSessionAuthority({ nowMs: T0 });
		const session = await issueLiveSession(authority, { caller: OPERATOR });
		const substrate = substrateOver(fake, {}, authority);

		const reply = await substrate.readLiveDirectives(OPERATOR, { sessionId: session.sessionId, status: "queued" }, session.sessionBinding);

		expect(reply.directives).toEqual([]);
		expect(fake.requests.some((request) => request.path === "/kip")).toBe(false);
	});

	test("switch on: the session owner's overdue commitment joins the queued answer as a nexus annotate directive", async () => {
		const fake = new AndaFake();
		fake.seedCommitment(OWNER_SPACE, { name: "ship the ranking", summary: "ship it", dueAt: "2026-12-15T00:00:00.000Z" });
		const authority = createTestLiveSessionAuthority({ nowMs: T0 });
		const session = await issueLiveSession(authority, { caller: OPERATOR });
		const substrate = substrateOver(fake, { SUBSTRATE_ANDA_ATTENTION: "on" }, authority);

		const reply = await substrate.readLiveDirectives(OPERATOR, { sessionId: session.sessionId, status: "queued" }, session.sessionBinding);

		expect(reply.directives).toHaveLength(1);
		expect(reply.directives[0]).toMatchObject({ session_id: session.sessionId, action: "annotate", status: "queued", author: "nexus", acknowledged_at: null, sequence: null });
		expect(reply.directives[0]?.id).toMatch(/^attention:/);
	});

	test("an attention item whose raw id repeats an inbox id is not delivered a second time", async () => {
		const fake = new AndaFake();
		const elementId = fake.seedCommitment(OWNER_SPACE, { name: "ship the ranking", summary: "ship it", dueAt: "2026-12-15T00:00:00.000Z" });
		const authority = createTestLiveSessionAuthority({ nowMs: T0 });
		const session = await issueLiveSession(authority, { caller: OPERATOR });
		const substrate = substrateOver(fake, { SUBSTRATE_ANDA_ATTENTION: "on" }, authority);
		const inbox = substrate.steering.inbox;
		if (!inbox) throw new Error("the steering inbox is wired when the substrate has a steering store");
		const queued = await inbox.enqueue({
			id: elementId,
			author: { principalId: "omp", kind: "human" },
			createdAtMs: T0,
			priority: "normal",
			targetSessionId: session.sessionId,
			action: "annotate",
			body: "queued by a human",
			conflictsWithActivePlan: false,
		});
		expect(queued.ok).toBe(true);

		const reply = await substrate.readLiveDirectives(OPERATOR, { sessionId: session.sessionId, status: "queued" }, session.sessionBinding);

		expect(reply.directives).toHaveLength(1);
		expect(reply.directives[0]?.id).toBe(elementId);
	});

	test("acknowledging an attention item is refused with its named reason, and no inbox record is written", async () => {
		const fake = new AndaFake();
		fake.seedCommitment(OWNER_SPACE, { name: "ship the ranking", summary: "ship it", dueAt: "2026-12-15T00:00:00.000Z" });
		const authority = createTestLiveSessionAuthority({ nowMs: T0 });
		const session = await issueLiveSession(authority, { caller: OPERATOR });
		const substrate = substrateOver(fake, { SUBSTRATE_ANDA_ATTENTION: "on" }, authority);
		const listed = await substrate.readLiveDirectives(OPERATOR, { sessionId: session.sessionId, status: "queued" }, session.sessionBinding);
		const attentionId = listed.directives[0]?.id ?? "";

		const reply = await acknowledgeSteeringWithState(
			substrate.steering,
			OPERATOR,
			{ directive_id: attentionId, session_id: session.sessionId, outcome: "applied" },
			null,
		);

		expect(reply).toMatchObject({
			status: "refused",
			error: { code: "invalid-acknowledgement", issues: ["attention items are derived and clear when their condition clears"] },
		});
		expect(substrate.steering.inbox?.get(attentionId)).toBeNull();
	});
});
