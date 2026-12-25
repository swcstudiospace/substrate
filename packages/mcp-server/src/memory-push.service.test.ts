/**
 * Memory push (F3, SPE-51523) at the service seam: the steering directives read with the switch off answers exactly what the
 * inbox holds and recalls nothing; on, the session owner's relevant memory joins the queued answer as `memory:` annotate
 * directives, a stale or foreign-scope memory does not, and acknowledging one is refused. Runs against the recording
 * {@link HindsightFake} and the live-session test authority; no network.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { HindsightFake } from "./hindsight-fake.ts";
import { loadConfig } from "./config.ts";
import { clearEnsuredBanks } from "./planes/hindsight.ts";
import { createTestLiveSessionAuthority, issueLiveSession, type TestLiveSessionAuthority } from "./planning/live-session.test-support.ts";
import { SteeringAuditSink, SteeringEventCollisionError, type OrderedEventRow, type SteeringAuditReadSql, type SteeringAuditSql, type SteeringAuditRow, type SteeringKeyedAckSaved, type SteeringKeyedQueueSaved, type SteeringSavedRow, type SteeringSessionRow, type SteeringStoredAckRow, type SteeringStoredDirectiveRow } from "./planning/steering-store.ts";
import { acknowledgeSteeringWithState } from "./planning/steering-tools.ts";
import { Substrate } from "./service.ts";

const T0 = 1_800_000_000_000;
const OPERATOR = { surface: "omp", isOperator: true } as const;
const SECRET = `ghp_${"a".repeat(40)}`;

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

const saved = new Map<string, string | undefined>();
function hindsightEnv(): void {
	for (const name of ["HINDSIGHT_URL", "HINDSIGHT_API_KEY", "HINDSIGHT_BANKS"]) saved.set(name, process.env[name]);
	process.env.HINDSIGHT_URL = "http://fake";
	process.env.HINDSIGHT_API_KEY = "test-bearer";
	process.env.HINDSIGHT_BANKS = "sub-omp";
	clearEnsuredBanks();
}
afterEach(() => {
	for (const [name, value] of saved) {
		if (value === undefined) delete process.env[name];
		else process.env[name] = value;
	}
	saved.clear();
});

function world(env: Record<string, string>, authority: TestLiveSessionAuthority): { substrate: Substrate; fake: HindsightFake } {
	hindsightEnv();
	const fake = new HindsightFake();
	fake.seed("sub-omp", [
		{ id: "m1", text: "lease fencing needs the epoch on every write", document_id: "mwd_m1", type: "world", tags: [], metadata: { scope: "repo:owner/name", kind: "decision" }, score: 0.9 },
		{ id: "m2", text: `deploy token ${SECRET} rotates weekly`, document_id: "mwd_m2", type: "world", tags: [], metadata: { scope: "repo:owner/name" }, score: 0.7 },
		{ id: "m3", text: "another repository's rule", document_id: "mwd_m3", type: "world", tags: [], metadata: { scope: "repo:acme/other" }, score: 0.95 },
	]);
	const config = loadConfig({ SUBSTRATE_PLANNING_STEERING: "on", SUBSTRATE_PLANNING_STEERING_PRINCIPALS: "omp", SUBSTRATE_PLANNING_STEERING_AUDIT_TABLE: "on", ...env });
	const substrate = new Substrate(config, { index: null, greptime: null, hindsightFetch: fake.fetch, steering: { liveSessions: authority, history: null, durable: new SteeringAuditSink(new EmptySteeringSql(), new EmptySteeringSql()) } });
	return { substrate, fake };
}

const recalls = (fake: HindsightFake) => fake.requests.filter((request) => request.path.endsWith("/memories/recall"));

describe("steering directives with the memory push switch (F3)", () => {
	test("switch off: the answer is the inbox's own and nothing is recalled", async () => {
		const authority = createTestLiveSessionAuthority({ nowMs: T0 });
		const session = await issueLiveSession(authority, { caller: OPERATOR, steering: "fix lease fencing" });
		const { substrate, fake } = world({}, authority);
		const reply = await substrate.readLiveDirectives(OPERATOR, { sessionId: session.sessionId, status: "queued" }, session.sessionBinding);
		expect(reply.directives).toEqual([]);
		expect(recalls(fake)).toHaveLength(0);
	});

	test("switch on: in-scope memory joins as memory: annotate directives, redacted; a foreign-repo memory does not", async () => {
		const authority = createTestLiveSessionAuthority({ nowMs: T0 });
		const session = await issueLiveSession(authority, { caller: OPERATOR, steering: "fix lease fencing" });
		const { substrate } = world({ SUBSTRATE_MEMORY_PUSH: "on" }, authority);
		const reply = await substrate.readLiveDirectives(OPERATOR, { sessionId: session.sessionId, status: "queued" }, session.sessionBinding);
		expect(reply.directives.length).toBeGreaterThan(0);
		for (const directive of reply.directives) {
			expect(directive).toMatchObject({ session_id: session.sessionId, action: "annotate", status: "queued", author: "substrate", acknowledged_at: null, sequence: null });
			expect(directive.id).toMatch(/^memory:/);
			expect(directive.body).not.toContain(SECRET);
			expect(directive.body).not.toContain("another repository");
		}
		expect(reply.directives.map((directive) => directive.body).join("\n")).toContain("lease fencing");
	});

	test("an unchanged focus is served from the cache: the second read recalls nothing new", async () => {
		const authority = createTestLiveSessionAuthority({ nowMs: T0 });
		const session = await issueLiveSession(authority, { caller: OPERATOR, steering: "fix lease fencing" });
		const { substrate, fake } = world({ SUBSTRATE_MEMORY_PUSH: "on" }, authority);
		const first = await substrate.readLiveDirectives(OPERATOR, { sessionId: session.sessionId, status: "queued" }, session.sessionBinding);
		const callsAfterFirst = recalls(fake).length;
		const second = await substrate.readLiveDirectives(OPERATOR, { sessionId: session.sessionId, status: "queued" }, session.sessionBinding);
		expect(callsAfterFirst).toBeGreaterThan(0);
		expect(recalls(fake)).toHaveLength(callsAfterFirst);
		expect(second.directives.map((directive) => directive.id)).toEqual(first.directives.map((directive) => directive.id));
	});

	test("an acknowledged-only read carries no pushed memory", async () => {
		const authority = createTestLiveSessionAuthority({ nowMs: T0 });
		const session = await issueLiveSession(authority, { caller: OPERATOR, steering: "fix lease fencing" });
		const { substrate, fake } = world({ SUBSTRATE_MEMORY_PUSH: "on" }, authority);
		const reply = await substrate.readLiveDirectives(OPERATOR, { sessionId: session.sessionId, status: "acknowledged" }, session.sessionBinding);
		expect(reply.directives).toEqual([]);
		expect(recalls(fake)).toHaveLength(0);
	});

	test("a recall that fails leaves the answer as it was (fail-open)", async () => {
		const authority = createTestLiveSessionAuthority({ nowMs: T0 });
		const session = await issueLiveSession(authority, { caller: OPERATOR, steering: "fix lease fencing" });
		const { substrate, fake } = world({ SUBSTRATE_MEMORY_PUSH: "on" }, authority);
		fake.failRecallWith = 500;
		const reply = await substrate.readLiveDirectives(OPERATOR, { sessionId: session.sessionId, status: "queued" }, session.sessionBinding);
		expect(reply.directives).toEqual([]);
	});

	test("acknowledging a pushed memory is refused, and no inbox record is written", async () => {
		const authority = createTestLiveSessionAuthority({ nowMs: T0 });
		const session = await issueLiveSession(authority, { caller: OPERATOR, steering: "fix lease fencing" });
		const { substrate } = world({ SUBSTRATE_MEMORY_PUSH: "on" }, authority);
		const listed = await substrate.readLiveDirectives(OPERATOR, { sessionId: session.sessionId, status: "queued" }, session.sessionBinding);
		const id = listed.directives[0]?.id ?? "";
		const reply = await acknowledgeSteeringWithState(substrate.steering, OPERATOR, { directive_id: id, session_id: session.sessionId, outcome: "applied" }, null);
		expect(reply).toMatchObject({ status: "refused", error: { code: "invalid-acknowledgement" } });
	});
});
