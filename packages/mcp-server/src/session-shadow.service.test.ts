/**
 * Session shadowing (F13, SPE-51525) at the service seam: the gate order (flag, surface, live target, grant), the uniform not-found, the
 * payload-free redacted read with a cursor, and the observed-by note that is never silent. A fake index answers the session registry and a
 * fake ledger holds the events; no network.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { GreptimeClient } from "./greptime.ts";
import type { IndexStore } from "./index-store.ts";
import { Substrate } from "./service.ts";
import { FakeIndex, FakeLedger } from "./session-rollback.testkit.ts";
import type { SubstrateEvent } from "./types.ts";

const SECRET = `ghp_${"a".repeat(40)}`;
const TARGET = "sess-omp-1";

class ShadowIndex extends FakeIndex {
	sessionRegistry() {
		const expires = new Date(Date.now() + 600_000).toISOString();
		return { snapshot: async () => ({ nodes: [], worktrees: [], bindings: [{ session_id: TARGET, owner_surface: "omp", repo_id: "acme/app", expires_at: expires, closed_at: null }] }) };
	}
}

function event(n: number, summary: string): SubstrateEvent {
	return { id: `ev-${n}`, ts: new Date(Date.UTC(2026, 11, 19, 0, 0, n)).toISOString(), surface: "omp", session_id: TARGET, graph_id: null, node_id: null, linear_identifier: null, step: n, repo: "acme/app", branch: null, actor: "agent", kind: "note", summary, payload: { private: "never shown" }, hash: `h${n}`, prev: null };
}

function world(env: Record<string, string>, events: SubstrateEvent[] = []) {
	const ledger = new FakeLedger();
	ledger.events.push(...events);
	const substrate = new Substrate(loadConfig(env), { index: new ShadowIndex() as unknown as IndexStore, steering: { history: null, liveSessions: null }, greptime: ledger as unknown as GreptimeClient });
	return { substrate, ledger };
}

const ON = { SUBSTRATE_SESSION_SHADOW: "on" };
const GRANT = JSON.stringify([{ target_surface: "omp", grantee: "muse", repo: "acme/app", granted_by: "claude-code", granted_at: "2026-12-19T00:00:00.000Z" }]);

describe("flag and surface", () => {
	test("off: both tools answer session-shadow.disabled and read nothing", async () => {
		const { substrate, ledger } = world({}, [event(1, "x")]);
		expect((await substrate.sessionShadowRead("muse", { target_session_id: TARGET })).body).toMatchObject({ error: "session-shadow.disabled" });
		expect((await substrate.sessionShadowGrant("claude-code", true, { target_surface: "omp", grantee: "muse", repo: "acme/app" })).status).toBe(503);
		expect(ledger.queries).toHaveLength(0);
	});
	test("an unauthenticated caller is 401, a malformed target is 400", async () => {
		const { substrate } = world(ON);
		expect((await substrate.sessionShadowRead(null, { target_session_id: TARGET })).status).toBe(401);
		expect((await substrate.sessionShadowRead("muse", { target_session_id: " " })).status).toBe(400);
	});
});

describe("closed until granted", () => {
	test("without a grant, an ungranted grantee, a wrong surface and an unknown session all answer the same not-found, and the ledger is never read or written", async () => {
		const { substrate, ledger } = world({ ...ON, SUBSTRATE_SHADOW_GRANTS: GRANT }, [event(1, "x")]);
		const refusals = [
			await substrate.sessionShadowRead("hermes", { target_session_id: TARGET }),
			await substrate.sessionShadowRead("muse", { target_session_id: "sess-unknown" }),
		];
		const bare = world(ON, [event(1, "x")]);
		refusals.push(await bare.substrate.sessionShadowRead("muse", { target_session_id: TARGET }));
		for (const refusal of refusals) expect(refusal).toEqual({ status: 404, body: { ok: false, error: "not-found" } });
		expect(ledger.queries).toHaveLength(0);
		expect(ledger.events).toHaveLength(1);
		expect(bare.ledger.queries).toHaveLength(0);
	});

	test("grant is operator-only: a non-operator is refused and writes nothing; an operator's grant opens it", async () => {
		const { substrate, ledger } = world(ON, [event(1, "x")]);
		expect((await substrate.sessionShadowGrant("muse", false, { target_surface: "omp", grantee: "muse", repo: "acme/app" })).body).toMatchObject({ reason: "operator-required" });
		expect((await substrate.sessionShadowRead("muse", { target_session_id: TARGET })).status).toBe(404);
		const granted = await substrate.sessionShadowGrant("claude-code", true, { target_surface: "omp", grantee: "muse", repo: "Acme/App" });
		expect(granted.body).toMatchObject({ ok: true, grant: { target_surface: "omp", grantee: "muse", repo: "acme/app", granted_by: "claude-code" } });
		expect(ledger.byAction("session.shadow-granted")).toHaveLength(1);
		expect((await substrate.sessionShadowRead("muse", { target_session_id: TARGET })).status).toBe(200);
		expect((await substrate.sessionShadowGrant("claude-code", true, { target_surface: "omp", grantee: "nobody", repo: "acme/app" })).status).toBe(400);
	});
});

describe("the read", () => {
	test("returns payload-free redacted events in order with a cursor, and notes the observation on the target's chain once", async () => {
		const { substrate, ledger } = world({ ...ON, SUBSTRATE_SHADOW_GRANTS: GRANT }, [event(1, `pushed with ${SECRET}`), event(2, "second"), event(3, "third")]);
		const first = await substrate.sessionShadowRead("muse", { target_session_id: TARGET, limit: 2 });
		expect(first.status).toBe(200);
		const events = first.body.events as Array<Record<string, unknown>>;
		expect(events.map((item) => item.id)).toEqual(["ev-1", "ev-2"]);
		expect(JSON.stringify(first.body)).not.toContain(SECRET);
		expect(JSON.stringify(first.body)).not.toContain("never shown");
		expect(first.body.next_cursor).toBe("ev-2");
		const note = ledger.byAction("session.shadow-observed");
		expect(note).toHaveLength(1);
		expect(note[0]).toMatchObject({ session_id: TARGET, surface: "muse", payload: { observer: "muse", target_surface: "omp", repo: "acme/app" } });
		const second = await substrate.sessionShadowRead("muse", { target_session_id: TARGET, after: "ev-2" });
		// The observed-by note is on the target's own chain, so the shadower sees it arrive after the third event.
		expect((second.body.events as Array<Record<string, unknown>>).map((item) => item.id)).toEqual(["ev-3", note[0]?.id]);
		expect(ledger.byAction("session.shadow-observed")).toHaveLength(1);
	});

	test("the same surface reads its own session without a grant and without an observed-by note", async () => {
		const { substrate, ledger } = world(ON, [event(1, "x")]);
		expect((await substrate.sessionShadowRead("omp", { target_session_id: TARGET })).status).toBe(200);
		expect(ledger.byAction("session.shadow-observed")).toHaveLength(0);
	});

	test("observation is never silent: if the note cannot be stored, nothing is read; the next read retries", async () => {
		const { substrate, ledger } = world({ ...ON, SUBSTRATE_SHADOW_GRANTS: GRANT }, [event(1, "x")]);
		ledger.failInsertFor = (candidate) => candidate.payload["action"] === "session.shadow-observed";
		const refused = await substrate.sessionShadowRead("muse", { target_session_id: TARGET });
		expect(refused).toMatchObject({ status: 503, body: { error: "session-shadow.unavailable" } });
		expect(ledger.queries).toHaveLength(0);
		ledger.failInsertFor = null;
		expect((await substrate.sessionShadowRead("muse", { target_session_id: TARGET })).status).toBe(200);
	});
});
