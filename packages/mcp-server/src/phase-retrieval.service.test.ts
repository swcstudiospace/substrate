/**
 * Phase retrieval (F37, SPE-51555) through the real memory search against a live index: the entries are what F2 close-out and F18 section writes leave behind,
 * and the gates are the search's own, so a fake would test none of it. Skipped unless a database is given:
 *
 *     SUBSTRATE_TEST_PG_URL=postgres://… bun test phase-retrieval.service
 */
import { SQL } from "bun";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { GreptimeClient } from "./greptime.ts";
import { IndexStore } from "./index-store.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

const PG_URL = process.env.SUBSTRATE_TEST_PG_URL?.trim();
const RUN = Date.now().toString(36);
const OPEN = `repo:swcstudiospace/pf-open-${RUN}`;
const GOVERNED = `repo:swcstudiospace/pf-gov-${RUN}`;
const WORD = `quokka${RUN}`;
const describeLive = PG_URL ? describe : describe.skip;

describeLive("phase retrieval against a live index", () => {
	let index: IndexStore;
	let raw: SQL;
	const make = (env: Record<string, string> = {}) => new Substrate(loadConfig({ SUBSTRATE_PHASE_RETRIEVAL: "on", SUBSTRATE_PG_URL: PG_URL as string, ...env }), { index, greptime: new FakeLedger() as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
	const write = (substrate: Substrate, scope: string, subject: string | undefined, text: string, writer: "omp" | "muse" = "omp") => substrate.writeMemory({ scope, kind: "fact", ...(subject === undefined ? {} : { subject }), text: `${text} ${WORD}`, writer }, writer);
	beforeAll(async () => {
		index = new IndexStore(PG_URL as string);
		raw = new SQL(PG_URL as string);
		await index.migrate();
	}, 120_000);
	afterAll(async () => {
		await raw`delete from memory_entries where scope in (${OPEN}, ${GOVERNED})`.catch(() => undefined);
		await raw`delete from memory_writes where idempotency_key like ${`%${WORD}%`}`.catch(() => undefined);
		await raw.end().catch(() => undefined);
		await index.close().catch(() => undefined);
	});

	test("off refuses; no surface is 401; a malformed query is 400", async () => {
		expect((await make({ SUBSTRATE_PHASE_RETRIEVAL: "off" }).phaseFind("omp", { query: WORD })).body).toMatchObject({ error: "phase-retrieval-disabled" });
		expect((await make().phaseFind(null, { query: WORD })).status).toBe(401);
		expect((await make().phaseFind("omp", { query: "ab" })).status).toBe(400);
	});

	test("finds promoted board entries and planning-doc sections by meaning, labelled by programme and phase, and nothing that is not a phase artefact", async () => {
		const sub = make();
		await write(sub, OPEN, `bb:prog-7:retry-policy`, "we settled on exponential backoff with jitter for retries");
		await write(sub, OPEN, undefined, "decided to cap concurrency at four\n\n[from blackboard graph:prog-7, entry m9, by omp]");
		await write(sub, OPEN, "planning-doc:roadmap#phase-4", "phase four ships the blackboards");
		await write(sub, OPEN, "latency", "an ordinary fact that is not a phase");
		const reply = await sub.phaseFind("muse", { query: WORD, limit: 10 });
		expect(reply.status).toBe(200);
		const cards = reply.body.cards as Array<{ subject: string | null; programme: string | null; programme_from: string | null; phase: string | null; source: string }>;
		expect(cards.map((c) => c.subject).sort()).toEqual([null, "bb:prog-7:retry-policy", "planning-doc:roadmap#phase-4"].sort());
		expect(cards.find((c) => c.subject === "bb:prog-7:retry-policy")).toMatchObject({ programme: "prog-7", programme_from: "subject", source: "entry" });
		expect(cards.find((c) => c.subject === null)).toMatchObject({ programme: "prog-7", programme_from: "footer" });
		expect(cards.find((c) => c.subject === "planning-doc:roadmap#phase-4")).toMatchObject({ phase: "roadmap#phase-4" });
		expect(cards.some((c) => c.subject === "latency")).toBe(false);
		const only = await sub.phaseFind("muse", { query: WORD, programme: "PROG-7", limit: 1 });
		expect((only.body.cards as unknown[]).length).toBe(1);
	});

	test("a governed scope the caller holds no grant for is never searched into: its phase entries do not appear, and naming it is a 403", async () => {
		const registry = JSON.stringify({ [GOVERNED]: { kind: "repo", owner: "omp" } });
		const sub = make({ SUBSTRATE_MEMORY_SCOPE_REGISTRY: registry });
		await write(sub, GOVERNED, "bb:secret-prog:plan", "the governed plan");
		const own = await sub.phaseFind("omp", { query: WORD, scope: GOVERNED });
		expect((own.body.cards as Array<{ subject: string }>).map((c) => c.subject)).toContain("bb:secret-prog:plan");
		const other = await sub.phaseFind("muse", { query: WORD, limit: 20 });
		expect(JSON.stringify(other.body)).not.toContain("secret-prog");
		expect((await sub.phaseFind("muse", { query: WORD, scope: GOVERNED })).status).toBe(403);
	});

	test("a forged label does not leak or corroborate: a bb: subject by a non-owner is found only where it may be read and is not corroborated", async () => {
		const registry = JSON.stringify({ "graph:forged-prog": { kind: "programme", owner: "omp" } });
		const sub = make({ SUBSTRATE_MEMORY_SCOPE_REGISTRY: registry });
		await write(sub, OPEN, "bb:forged-prog:claim", "a writer claims to speak for the programme", "muse");
		await write(sub, OPEN, "bb:forged-prog:owner-claim", "the owner's own", "omp");
		const reply = await sub.phaseFind("hermes", { query: WORD, programme: "forged-prog", limit: 10 });
		const cards = reply.body.cards as Array<{ subject: string; corroborated: boolean }>;
		expect(cards.find((c) => c.subject === "bb:forged-prog:claim")?.corroborated).toBe(false);
		expect(cards.find((c) => c.subject === "bb:forged-prog:owner-claim")?.corroborated).toBe(true);
		expect(JSON.stringify(reply.body)).not.toContain("ghp_");
	});
});
