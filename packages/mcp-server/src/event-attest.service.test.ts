/**
 * Signed envelopes (G12, SPE-52829) at the service seam: an attestation names the event, hash, surface and place in the chain, verifies with the handoff key, is refused
 * for an unknown, out-of-grant or tampered event, and needs the flag and a key.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import { eventHash } from "./event.ts";
import type { GreptimeClient } from "./greptime.ts";
import { verifyHandoff } from "./handoff.ts";
import { REPO_REGISTRY_ENV, REPO_SCOPES_ENV } from "./repo-scope.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

const KEY = "a-very-long-test-signing-key-0123456789";

class AttestLedger extends FakeLedger {
	async eventsByIds(positions: ReadonlyArray<string | { id: string }>, includePayload = false): Promise<Array<Record<string, unknown>>> {
		const ids = new Set(positions.map((position) => (typeof position === "string" ? position : position.id)));
		return this.events.filter((event) => ids.has(event.id)).map((event) => ({ ...event, ts: Date.parse(event.ts), payload: includePayload ? JSON.stringify(event.payload) : undefined }));
	}
}

function world(extra: Record<string, string> = {}) {
	const ledger = new AttestLedger();
	const env = { SUBSTRATE_EVENT_SIGN: "on", SUBSTRATE_HANDOFF_KEY: KEY, SUBSTRATE_HANDOFF_KEY_ID: "k7", ...extra };
	return { substrate: new Substrate(loadConfig(env), { index: null, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } }), ledger };
}

const OMP = { surface: "omp" } as const;
const keys = new Map([["k7", KEY]]);
const publish = async (substrate: Substrate, summary: string, repo?: string) => (await substrate.emit({ surface: "hermes", kind: "note", summary, session_id: "s-pub-0001", ...(repo === undefined ? {} : { repo }), payload: { n: summary } })).event;

describe("events_attest", () => {
	test("off, no key and unauthenticated are refused typed", async () => {
		const off = world({ SUBSTRATE_EVENT_SIGN: "off" });
		expect((await off.substrate.attestEvents(OMP, { event_ids: [`evt_${"a".repeat(32)}`] })).body).toMatchObject({ error: "event-attest.disabled" });
		const noKey = new Substrate(loadConfig({ SUBSTRATE_EVENT_SIGN: "on" }), { index: null, greptime: new AttestLedger() as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
		expect((await noKey.attestEvents(OMP, { event_ids: [`evt_${"a".repeat(32)}`] })).body).toMatchObject({ error: "event-attest.no-key" });
		const { substrate } = world();
		expect((await substrate.attestEvents({ surface: null }, { event_ids: [`evt_${"a".repeat(32)}`] })).status).toBe(401);
		expect((await substrate.attestEvents(OMP, { event_ids: [] })).status).toBe(400);
	});

	test("each attestation names the event and verifies with the handoff key; a changed field does not", async () => {
		const { substrate } = world();
		const first = await publish(substrate, "one");
		const second = await publish(substrate, "two");
		const reply = await substrate.attestEvents(OMP, { event_ids: [first.id, second.id] });
		expect(reply.status).toBe(200);
		const { attestations } = reply.body as { attestations: Array<Record<string, unknown>> };
		expect(attestations).toHaveLength(2);
		expect(attestations[0]).toMatchObject({ type: "event-attestation", event_id: first.id, hash: first.hash, surface: "hermes", session_id: "s-pub-0001", prev: null });
		expect(attestations[1]).toMatchObject({ event_id: second.id, prev: first.hash });
		for (const attestation of attestations) expect(verifyHandoff(attestation, keys)).toEqual({ ok: true, key_id: "k7" });
		expect(verifyHandoff({ ...attestations[0], hash: "0".repeat(64) }, keys)).toMatchObject({ ok: false, reason: "bad-signature" });
	});

	test("an unknown id refuses the whole call as not-found, signing nothing", async () => {
		const { substrate } = world();
		const known = await publish(substrate, "one");
		expect(await substrate.attestEvents(OMP, { event_ids: [known.id, `evt_${"b".repeat(32)}`] })).toEqual({ status: 404, body: { ok: false, error: "not-found" } });
	});

	test("a stored row that no longer matches its hash is refused, not vouched for", async () => {
		const { substrate, ledger } = world();
		const event = await publish(substrate, "one");
		const stored = ledger.events.find((candidate) => candidate.id === event.id);
		if (stored === undefined) throw new Error("event not stored");
		stored.summary = "rewritten after the fact";
		expect(eventHash({ ...stored, hash: undefined } as never)).not.toBe(stored.hash);
		expect(await substrate.attestEvents(OMP, { event_ids: [event.id] })).toMatchObject({ status: 409, body: { error: "event-attest.hash-mismatch", event_id: event.id } });
	});

	test("an event of a repository outside the caller's grant is not-found", async () => {
		const scope = { [REPO_REGISTRY_ENV]: JSON.stringify({ "owner/a": { checkouts: ["/tmp/a"], worktrees: [] }, "owner/b": { checkouts: ["/tmp/b"], worktrees: [] } }), [REPO_SCOPES_ENV]: JSON.stringify({ omp: ["owner/a"] }) };
		const { substrate } = world(scope);
		const inA = await publish(substrate, "in a", "owner/a");
		const inB = await publish(substrate, "in b", "owner/b");
		expect((await substrate.attestEvents(OMP, { event_ids: [inA.id] })).status).toBe(200);
		expect(await substrate.attestEvents(OMP, { event_ids: [inA.id, inB.id] })).toEqual({ status: 404, body: { ok: false, error: "not-found" } });
	});
});
