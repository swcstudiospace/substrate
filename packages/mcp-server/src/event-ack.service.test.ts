/**
 * Acknowledgement written back as events (G14, SPE-52831) at the service seam: applied, declined or failed with a reason, as one note on the acknowledged event's
 * own chain; deduplicated, attributed, scoped, and read back as who stands where. Over a fake ledger that answers the by-id read.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import { EVENT_ACK_ACTION } from "./event-ack.ts";
import type { GreptimeClient } from "./greptime.ts";
import { REPO_REGISTRY_ENV, REPO_SCOPES_ENV } from "./repo-scope.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

class AckLedger extends FakeLedger {
	async eventsByIds(positions: ReadonlyArray<string | { id: string }>): Promise<Array<Record<string, unknown>>> {
		const ids = new Set(positions.map((position) => (typeof position === "string" ? position : position.id)));
		return this.events.filter((event) => ids.has(event.id)).map((event) => ({ ...event, ts: Date.parse(event.ts), payload: undefined }));
	}
}

function world(env: Record<string, string> = { SUBSTRATE_EVENT_ACK: "on" }) {
	const ledger = new AckLedger();
	return { substrate: new Substrate(loadConfig(env), { index: null, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } }), ledger };
}

const OMP = { surface: "omp" } as const;
const MUSE = { surface: "muse" } as const;

async function published(substrate: Substrate, repo?: string) {
	const result = await substrate.emit({ surface: "hermes", kind: "note", summary: "deploy requested", session_id: "s-pub-0001", ...(repo === undefined ? {} : { repo }), payload: {} });
	return result.event.id;
}

describe("events_ack", () => {
	test("off: refused typed and nothing written", async () => {
		const { substrate, ledger } = world({});
		expect((await substrate.ackEvent(OMP, { event_id: `evt_${"a".repeat(32)}`, outcome: "applied" })).body).toMatchObject({ error: "event-ack.disabled" });
		expect(ledger.events).toHaveLength(0);
	});

	test("unauthenticated is 401, a malformed request 400, an unknown event the uniform not-found", async () => {
		const { substrate, ledger } = world();
		const id = await published(substrate);
		expect((await substrate.ackEvent({ surface: null }, { event_id: id, outcome: "applied" })).status).toBe(401);
		expect((await substrate.ackEvent(OMP, { event_id: id, outcome: "failed" })).status).toBe(400);
		expect((await substrate.ackEvent(OMP, { event_id: "nope", outcome: "applied" })).status).toBe(400);
		expect(await substrate.ackEvent(OMP, { event_id: `evt_${"b".repeat(32)}`, outcome: "applied" })).toEqual({ status: 404, body: { ok: false, error: "not-found" } });
		expect(ledger.byAction(EVENT_ACK_ACTION)).toHaveLength(0);
	});

	test("an acknowledgement is one attributed note on the event's own chain, and saying the same again writes nothing", async () => {
		const { substrate, ledger } = world();
		const id = await published(substrate, "owner/a");
		const first = await substrate.ackEvent(OMP, { event_id: id, outcome: "applied" });
		expect(first.body).toMatchObject({ ok: true, deduplicated: false, outcome: "applied", consumer: "default" });
		const notes = ledger.byAction(EVENT_ACK_ACTION);
		expect(notes).toHaveLength(1);
		expect(notes[0]).toMatchObject({ surface: "omp", kind: "note", session_id: `ack:${id}`, repo: "owner/a" });
		expect(notes[0]?.payload).toMatchObject({ event_id: id, outcome: "applied", consumer: "default" });
		expect((await substrate.ackEvent(OMP, { event_id: id, outcome: "applied" })).body).toMatchObject({ ok: true, deduplicated: true });
		expect(ledger.byAction(EVENT_ACK_ACTION)).toHaveLength(1);
	});

	test("a change of mind is a new note and the reason is redacted", async () => {
		const { substrate, ledger } = world();
		const id = await published(substrate);
		const secret = `ghp_${"a1B2c3D4e5F6g7H8i9J0".repeat(2)}`;
		await substrate.ackEvent(OMP, { event_id: id, outcome: "failed", reason: `deploy broke with ${secret}` });
		await substrate.ackEvent(OMP, { event_id: id, outcome: "applied", reason: "retried by hand" });
		expect(ledger.byAction(EVENT_ACK_ACTION)).toHaveLength(2);
		expect(JSON.stringify(ledger.events)).not.toContain(secret);
	});
});

describe("events_acks", () => {
	test("who stands where: each surface and consumer at its latest word, with counts; nothing said reads acked false", async () => {
		const { substrate } = world();
		const id = await published(substrate);
		expect((await substrate.eventAcks(OMP, { event_id: id })).body).toMatchObject({ ok: true, acked: false, counts: { applied: 0, declined: 0, failed: 0 }, acks: [] });
		await substrate.ackEvent(OMP, { event_id: id, outcome: "failed", reason: "timeout" });
		await substrate.ackEvent(OMP, { event_id: id, outcome: "applied" });
		await substrate.ackEvent(MUSE, { event_id: id, outcome: "declined", reason: "not my repo" });
		await substrate.ackEvent(MUSE, { event_id: id, outcome: "applied", consumer: "indexer" });
		const read = (await substrate.eventAcks(OMP, { event_id: id })).body as { acked: boolean; counts: Record<string, number>; acks: Array<{ surface: string; consumer: string; outcome: string }> };
		expect(read.acked).toBe(true);
		expect(read.counts).toEqual({ applied: 2, declined: 1, failed: 0 });
		expect(read.acks.map((ack) => `${ack.surface}/${ack.consumer}=${ack.outcome}`).sort()).toEqual(["muse/default=declined", "muse/indexer=applied", "omp/default=applied"]);
	});

	test("a ledger that cannot answer is 503, never an empty list", async () => {
		const { substrate, ledger } = world();
		const id = await published(substrate);
		ledger.failQuery = "ledger down";
		expect((await substrate.eventAcks(OMP, { event_id: id })).status).toBe(503);
		expect((await substrate.ackEvent(OMP, { event_id: id, outcome: "applied" })).status).toBe(503);
		ledger.failQuery = null;
	});
});

describe("repository scope", () => {
	test("an event of a repository outside the caller's grant is not-found for both the ack and the read, and nothing is written", async () => {
		const env = { SUBSTRATE_EVENT_ACK: "on", [REPO_REGISTRY_ENV]: JSON.stringify({ "owner/a": { checkouts: ["/tmp/a"], worktrees: [] }, "owner/b": { checkouts: ["/tmp/b"], worktrees: [] } }), [REPO_SCOPES_ENV]: JSON.stringify({ "claude-code": ["owner/a"], hermes: ["owner/a", "owner/b"] }) };
		const { substrate, ledger } = world(env);
		const inB = await published(substrate, "owner/b");
		const inA = await published(substrate, "owner/a");
		expect(await substrate.ackEvent({ surface: "claude-code" }, { event_id: inB, outcome: "applied" })).toEqual({ status: 404, body: { ok: false, error: "not-found" } });
		expect(await substrate.eventAcks({ surface: "claude-code" }, { event_id: inB })).toEqual({ status: 404, body: { ok: false, error: "not-found" } });
		expect(ledger.byAction(EVENT_ACK_ACTION)).toHaveLength(0);
		expect((await substrate.ackEvent({ surface: "claude-code" }, { event_id: inA, outcome: "applied" })).status).toBe(200);
	});
});
