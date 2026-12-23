/**
 * Artefacts (F12, SPE-51530) at the service seam: the flag, authentication, the F14 scope gate, the size cap and the ledger note.
 * A temp directory and a fake ledger; no network.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "./config.ts";
import type { GreptimeClient } from "./greptime.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

let dir = "";
beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "artefacts-svc-"));
});
afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

function world(extra: Record<string, string> = {}) {
	const ledger = new FakeLedger();
	const env = { SUBSTRATE_ARTEFACTS: "on", SUBSTRATE_ARTEFACT_DIR: dir, ...extra };
	const substrate = new Substrate(loadConfig(env), { index: null, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
	return { substrate, ledger };
}
const b64 = (text: string) => Buffer.from(text).toString("base64");
const REGISTRY = JSON.stringify({ "graph:team": { kind: "programme", owner: "omp" } });

describe("flag and caller", () => {
	test("off: every tool answers artefacts-disabled; unauthenticated is 401", async () => {
		const off = new Substrate(loadConfig({}), { index: null, greptime: new FakeLedger() as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
		expect((await off.artefactPut("omp", { name: "a", media_type: "text/plain", content_base64: b64("x") })).body).toMatchObject({ error: "artefacts-disabled" });
		expect((await off.artefactGet("omp", { digest: "0".repeat(64) })).status).toBe(503);
		expect((await off.artefactList("omp", {})).status).toBe(503);
		expect((await world().substrate.artefactList(null, {})).status).toBe(401);
	});
});

describe("round trip and the ledger note", () => {
	test("a put at the caller's own scope is read back by digest; the note carries the digest and size, never the name or bytes", async () => {
		const { substrate, ledger } = world();
		const put = await substrate.artefactPut("omp", { name: "secret-plan.txt", media_type: "text/plain", content_base64: b64("hello bytes") });
		expect(put).toMatchObject({ status: 200, body: { ok: true, scope: "agent:omp", bytes: 11, deduped: false, noted: true } });
		const digest = put.body.digest as string;
		const got = await substrate.artefactGet("omp", { digest });
		expect(Buffer.from(got.body.content_base64 as string, "base64").toString()).toBe("hello bytes");
		expect(got.body).toMatchObject({ name: "secret-plan.txt", owner: "omp" });
		const notes = ledger.byAction("artefact.stored");
		expect(notes).toHaveLength(1);
		expect(notes[0]?.payload).toMatchObject({ scope: "agent:omp", digest, bytes: 11 });
		expect(JSON.stringify(notes[0])).not.toContain("secret-plan");
		expect(JSON.stringify(notes[0])).not.toContain("hello bytes");
		const again = await substrate.artefactPut("omp", { name: "again", media_type: "text/plain", content_base64: b64("hello bytes") });
		expect(again.body).toEqual({ ok: true, digest, bytes: 11, scope: "agent:omp", deduped: true });
		expect(ledger.byAction("artefact.stored")).toHaveLength(1);
	});
	test("over the cap, bad input and a bad scope store nothing", async () => {
		const { substrate, ledger } = world({ SUBSTRATE_ARTEFACT_MAX_BYTES: "10" });
		expect((await substrate.artefactPut("omp", { name: "a", media_type: "text/plain", content_base64: b64("x".repeat(11)) })).status).toBe(400);
		expect((await substrate.artefactPut("omp", { name: "a", media_type: "nope", content_base64: b64("x") })).status).toBe(400);
		expect((await substrate.artefactPut("omp", { scope: "???", name: "a", media_type: "text/plain", content_base64: b64("x") })).status).toBe(400);
		expect((await substrate.artefactList("omp", {})).body.artefacts).toEqual([]);
		expect(ledger.byAction("artefact.stored")).toHaveLength(0);
	});
});

describe("scopes", () => {
	test("an unregistered scope is open to authenticated surfaces; another surface's default scope is its own", async () => {
		const { substrate } = world();
		const put = await substrate.artefactPut("omp", { scope: "graph:open", name: "a", media_type: "text/plain", content_base64: b64("shared") });
		const digest = put.body.digest as string;
		expect((await substrate.artefactGet("muse", { scope: "graph:open", digest })).status).toBe(200);
		expect((await substrate.artefactGet("muse", { digest })).status).toBe(404);
	});
	test("a registered scope needs a grant: a non-grantee can neither put nor read nor list, and the refusal is the memory-scope one", async () => {
		const { substrate } = world({ SUBSTRATE_MEMORY_SCOPE_REGISTRY: REGISTRY });
		const put = await substrate.artefactPut("omp", { scope: "graph:team", name: "a", media_type: "text/plain", content_base64: b64("team bytes") });
		expect(put.status).toBe(200);
		const digest = put.body.digest as string;
		expect(await substrate.artefactGet("muse", { scope: "graph:team", digest })).toMatchObject({ status: 403, body: { error: "memory-scope-not-granted" } });
		expect((await substrate.artefactList("muse", { scope: "graph:team" })).status).toBe(403);
		expect((await substrate.artefactPut("muse", { scope: "graph:team", name: "b", media_type: "text/plain", content_base64: b64("x") })).status).toBe(403);
		expect((await substrate.artefactList("omp", { scope: "graph:team" })).body.artefacts).toHaveLength(1);
	});
	test("a write-only grantee gets the same answer and ledger note for bytes the scope already holds as for new bytes", async () => {
		const grants = JSON.stringify([{ scope: "graph:team", grantee: "muse", access: "write", granted_by: "omp", granted_at: "2026-12-18T00:00:00.000Z" }]);
		const { substrate, ledger } = world({ SUBSTRATE_MEMORY_SCOPE_REGISTRY: REGISTRY, SUBSTRATE_MEMORY_SCOPE_GRANTS: grants });
		const held = await substrate.artefactPut("omp", { scope: "graph:team", name: "plan", media_type: "text/plain", content_base64: b64("held bytes") });
		const repeat = await substrate.artefactPut("muse", { scope: "graph:team", name: "probe", media_type: "text/plain", content_base64: b64("held bytes") });
		const fresh = await substrate.artefactPut("muse", { scope: "graph:team", name: "probe", media_type: "text/plain", content_base64: b64("new bytes!") });
		expect(repeat).toEqual({ status: 200, body: { ok: true, digest: held.body.digest, bytes: 10, scope: "graph:team", noted: true } });
		expect(fresh).toEqual({ status: 200, body: { ok: true, digest: fresh.body.digest, bytes: 10, scope: "graph:team", noted: true } });
		expect(ledger.byAction("artefact.stored").filter((note) => note.surface === "muse")).toHaveLength(2);
		expect((await substrate.artefactPut("omp", { scope: "graph:team", name: "again", media_type: "text/plain", content_base64: b64("held bytes") })).body).toMatchObject({ deduped: true });
	});
	test("a digest held only by another scope is not-found, indistinguishable from a digest nobody holds", async () => {
		const { substrate } = world();
		const put = await substrate.artefactPut("omp", { name: "a", media_type: "text/plain", content_base64: b64("mine") });
		const miss = await substrate.artefactGet("muse", { scope: "agent:muse", digest: put.body.digest as string });
		const none = await substrate.artefactGet("muse", { scope: "agent:muse", digest: "1".repeat(64) });
		expect(miss).toEqual(none);
		expect(await substrate.artefactGet("muse", { digest: "not-a-digest" })).toMatchObject({ status: 400 });
	});
});
