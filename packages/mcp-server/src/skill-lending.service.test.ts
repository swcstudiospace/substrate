/**
 * Cross-agent skill lending (F16, SPE-51531) at the service seam: closed until the owner's grant; a granted borrower is delivered the owner's
 * redacted teachable and the use is recorded on the ledger first (the body's sha256, never the body); every refusal about the owner or the skill
 * answers the same not-found. A tiny fake index answers the teachables and a fake ledger holds the events; no network.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { GreptimeClient } from "./greptime.ts";
import type { IndexStore } from "./index-store.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";
import { lentContentSha256, SKILL_LEND_DELIVERIES_PER_MINUTE, SKILL_LEND_MAX_GRANTS, SKILL_LEND_REFUSAL_NOTES_PER_MINUTE } from "./skill-lending.ts";
import type { MemoryEntry } from "./types.ts";

const SECRET = `ghp_${"a".repeat(40)}`;

function teachable(id: string, slug: string, text: string, over: Partial<MemoryEntry> = {}): MemoryEntry {
	return { id, scope: "agent:omp", kind: "fact", subject: `teachable:${slug}`, text, writer: "omp", actor: "agent", trust: "agent-claimed", ttl: "permanent", created: "2026-12-18T00:00:00.000Z", version: 1, entry_hash: "h", needs_reverification: false, ...over } as MemoryEntry;
}

function world(env: Record<string, string>, entries: MemoryEntry[]) {
	const ledger = new FakeLedger();
	const index = { searchMemoryPage: async (query: { writer?: string }) => ({ entries: entries.filter((entry) => entry.writer === query.writer), next: null }) };
	const substrate = new Substrate(loadConfig(env), { index: index as unknown as IndexStore, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
	return { substrate, ledger };
}

const ON = { SUBSTRATE_SKILL_LENDING: "on" };
const GRANT = (skill: string) => JSON.stringify([{ owner: "omp", skill, borrower: "muse", granted_by: "claude-code", granted_at: "2026-12-19T00:00:00.000Z" }]);
const ENTRIES = [teachable("t1", "lease-fencing", `use the epoch on every write; token ${SECRET}`), teachable("t2", "retain-hygiene", "never retain unredacted text")];

describe("flag and surface", () => {
	test("off: every tool answers skill-lending.disabled and nothing is read", async () => {
		const { substrate, ledger } = world({}, ENTRIES);
		expect((await substrate.skillBorrow("muse", { owner: "omp", skill: "lease-fencing" })).body).toMatchObject({ error: "skill-lending.disabled" });
		expect((await substrate.skillLendGrant("claude-code", true, { owner: "omp", skill: "*", borrower: "muse" })).status).toBe(503);
		expect(substrate.skillLendStatus(true).status).toBe(503);
		expect(ledger.events).toHaveLength(0);
	});
	test("an unauthenticated caller is 401", async () => {
		const { substrate } = world(ON, ENTRIES);
		expect((await substrate.skillBorrow(null, { owner: "omp" })).status).toBe(401);
	});
});

describe("closed until granted", () => {
	test("no grant, a grant for another skill, an unknown owner, an unknown skill and self-borrowing all answer the same not-found; each is counted and noted with its reason", async () => {
		const { substrate, ledger } = world({ ...ON, SUBSTRATE_SKILL_LENDING_GRANTS: GRANT("retain-hygiene") }, ENTRIES);
		const refusals = [
			await substrate.skillBorrow("hermes", { owner: "omp", skill: "lease-fencing" }),
			await substrate.skillBorrow("muse", { owner: "omp", skill: "lease-fencing" }),
			await substrate.skillBorrow("muse", { owner: "omp", skill: "no-such" }),
			await substrate.skillBorrow("muse", { owner: "nobody", skill: "lease-fencing" }),
			await substrate.skillBorrow("omp", { owner: "omp", skill: "lease-fencing" }),
		];
		for (const refusal of refusals) expect(refusal).toEqual({ status: 404, body: { ok: false, error: "not-found" } });
		expect(ledger.byAction("skill.lent")).toHaveLength(0);
		expect(ledger.byAction("skill.lend-refused").map((event) => event.payload["reason"])).toEqual(["not-granted", "not-granted", "no-such-skill", "owner-invalid", "owner-invalid"]);
		expect(substrate.skillLendStatus(true).body.refusals).toMatchObject({ "not-granted": 2, "no-such-skill": 1, "owner-invalid": 2 });
	});

	test("refusal notes are capped per borrower: a refusal loop stays counted but stops writing to the ledger", async () => {
		const { substrate, ledger } = world(ON, ENTRIES);
		for (let i = 0; i < SKILL_LEND_REFUSAL_NOTES_PER_MINUTE + 5; i++) expect((await substrate.skillBorrow("hermes", { owner: "omp" })).status).toBe(404);
		expect(await substrate.skillBorrow("muse", { owner: "omp" })).toMatchObject({ status: 404 });
		expect(ledger.byAction("skill.lend-refused").filter((event) => event.payload["borrower"] === "hermes")).toHaveLength(SKILL_LEND_REFUSAL_NOTES_PER_MINUTE);
		expect(ledger.byAction("skill.lend-refused").filter((event) => event.payload["borrower"] === "muse")).toHaveLength(1);
		expect(substrate.skillLendStatus(true).body.refusals).toMatchObject({ "not-granted": SKILL_LEND_REFUSAL_NOTES_PER_MINUTE + 6 });
	});

	test("grant is operator-only: a non-operator writes nothing; an operator's grant opens exactly the skill it names", async () => {
		const { substrate, ledger } = world(ON, ENTRIES);
		expect((await substrate.skillLendGrant("muse", false, { owner: "omp", skill: "lease-fencing", borrower: "muse" })).body).toMatchObject({ reason: "operator-required" });
		expect((await substrate.skillBorrow("muse", { owner: "omp", skill: "lease-fencing" })).status).toBe(404);
		expect((await substrate.skillLendGrant("claude-code", true, { owner: "omp", skill: "lease-fencing", borrower: "muse" })).body).toMatchObject({ ok: true, lasts: "until-restart", grant: { owner: "omp", skill: "lease-fencing", borrower: "muse", granted_by: "claude-code" } });
		expect(ledger.byAction("skill.lend-granted").map((event) => event.payload["lasts"])).toEqual(["until-restart"]);
		expect((await substrate.skillBorrow("muse", { owner: "omp", skill: "lease-fencing" })).status).toBe(200);
		expect((await substrate.skillBorrow("muse", { owner: "omp", skill: "retain-hygiene" })).status).toBe(404);
		expect((await substrate.skillLendGrant("claude-code", true, { owner: "omp", skill: "Bad Name", borrower: "muse" })).status).toBe(400);
		expect(substrate.skillLendStatus(false).status).toBe(403);
	});

	test("a grant that cannot be recorded on the ledger is not written", async () => {
		const { substrate, ledger } = world(ON, ENTRIES);
		ledger.failInsertFor = (event) => event.payload["action"] === "skill.lend-granted";
		expect(await substrate.skillLendGrant("claude-code", true, { owner: "omp", skill: "lease-fencing", borrower: "muse" })).toMatchObject({ status: 503, body: { error: "skill-lending.unavailable" } });
		expect(substrate.skillLendStatus(true).body.grants).toHaveLength(0);
		expect((await substrate.skillBorrow("muse", { owner: "omp", skill: "lease-fencing" })).status).toBe(404);
	});

	test("repeating a held grant answers it with existing: true and writes nothing; the same grant while its note is being written answers skill-lending.pending", async () => {
		const { substrate, ledger } = world(ON, ENTRIES);
		const insert = ledger.insertEvent.bind(ledger);
		const { promise: gate, resolve: release } = Promise.withResolvers<void>();
		ledger.insertEvent = async (event) => {
			if (event.payload["action"] === "skill.lend-granted") await gate;
			return insert(event);
		};
		const input = { owner: "omp", skill: "lease-fencing", borrower: "muse" };
		const first = substrate.skillLendGrant("claude-code", true, input);
		expect(await substrate.skillLendGrant("claude-code", true, input)).toMatchObject({ status: 409, body: { ok: false, error: "skill-lending.pending" } });
		release();
		expect(await first).toMatchObject({ status: 200, body: { ok: true, grant: input } });
		const again = await substrate.skillLendGrant("cursor", true, input);
		expect(again).toMatchObject({ status: 200, body: { ok: true, existing: true, grant: { ...input, granted_by: "claude-code" } } });
		expect(ledger.byAction("skill.lend-granted")).toHaveLength(1);
		expect(substrate.skillLendStatus(true).body.grants).toHaveLength(1);
	});

	test("runtime grants share the seed's cap: past it a grant is refused and nothing is written", async () => {
		const { substrate, ledger } = world({ ...ON, SUBSTRATE_SKILL_LENDING_GRANTS: GRANT("retain-hygiene") }, ENTRIES);
		for (let i = 1; i < SKILL_LEND_MAX_GRANTS; i++) expect((await substrate.skillLendGrant("claude-code", true, { owner: "omp", skill: `skill-${i}`, borrower: "muse" })).status).toBe(200);
		expect(await substrate.skillLendGrant("claude-code", true, { owner: "omp", skill: "lease-fencing", borrower: "muse" })).toMatchObject({ status: 409, body: { ok: false, error: "skill-lending.full" } });
		expect(substrate.skillLendStatus(true).body.grants).toHaveLength(SKILL_LEND_MAX_GRANTS);
		expect(ledger.byAction("skill.lend-granted")).toHaveLength(SKILL_LEND_MAX_GRANTS - 1);
	});
});

describe("borrowing", () => {
	test("delivers the owner's redacted teachable and records the use, with the body's sha256 and never the body", async () => {
		const { substrate, ledger } = world({ ...ON, SUBSTRATE_SKILL_LENDING_GRANTS: GRANT("lease-fencing") }, ENTRIES);
		const reply = await substrate.skillBorrow("muse", { owner: "omp", skill: "lease-fencing" });
		expect(reply.status).toBe(200);
		const skill = reply.body.skill as { name: string; id: string; text: string; content_sha256: string };
		expect(skill).toMatchObject({ name: "lease-fencing", id: "t1" });
		expect(skill.text).toContain("epoch");
		expect(skill.text).not.toContain(SECRET);
		expect(skill.content_sha256).toBe(lentContentSha256(skill.text));
		const used = ledger.byAction("skill.lent");
		expect(used).toHaveLength(1);
		expect(used[0]).toMatchObject({ surface: "muse", payload: { owner: "omp", borrower: "muse", skill: "lease-fencing", memory_id: "t1", content_sha256: skill.content_sha256 } });
		expect(JSON.stringify(used[0])).not.toContain("epoch");
	});

	test("without a skill it lists only what the owner granted; a wildcard grant lists every skill", async () => {
		const one = world({ ...ON, SUBSTRATE_SKILL_LENDING_GRANTS: GRANT("retain-hygiene") }, ENTRIES);
		expect((await one.substrate.skillBorrow("muse", { owner: "omp" })).body).toMatchObject({ ok: true, skills: ["retain-hygiene"] });
		const all = world({ ...ON, SUBSTRATE_SKILL_LENDING_GRANTS: GRANT("*") }, ENTRIES);
		expect(((await all.substrate.skillBorrow("muse", { owner: "omp" })).body.skills as string[]).sort()).toEqual(["lease-fencing", "retain-hygiene"]);
	});

	test("the use must be recorded: if the ledger refuses the note, nothing is delivered and the delivery quota is not spent", async () => {
		const { substrate, ledger } = world({ ...ON, SUBSTRATE_SKILL_LENDING_GRANTS: GRANT("*") }, ENTRIES);
		ledger.failInsertFor = (event) => event.payload["action"] === "skill.lent";
		for (let i = 0; i <= SKILL_LEND_DELIVERIES_PER_MINUTE; i++) expect(await substrate.skillBorrow("muse", { owner: "omp", skill: "lease-fencing" })).toMatchObject({ status: 503, body: { error: "skill-lending.unavailable" } });
		ledger.failInsertFor = null;
		for (let i = 0; i < SKILL_LEND_DELIVERIES_PER_MINUTE; i++) expect((await substrate.skillBorrow("muse", { owner: "omp", skill: "lease-fencing" })).status).toBe(200);
		expect(substrate.skillLendStatus(true).body.refusals).not.toHaveProperty("rate-limited");
	});

	test("deliveries are capped per borrower: past the cap a borrow is refused, counted, writes no skill.lent note and delivers nothing", async () => {
		const { substrate, ledger } = world({ ...ON, SUBSTRATE_SKILL_LENDING_GRANTS: GRANT("*") }, ENTRIES);
		for (let i = 0; i < SKILL_LEND_DELIVERIES_PER_MINUTE; i++) expect((await substrate.skillBorrow("muse", { owner: "omp", skill: "lease-fencing" })).status).toBe(200);
		const limited = await substrate.skillBorrow("muse", { owner: "omp", skill: "lease-fencing" });
		expect(limited).toMatchObject({ status: 429, body: { ok: false, error: "skill-lending.rate-limited" } });
		expect(limited.body.skill).toBeUndefined();
		expect(ledger.byAction("skill.lent")).toHaveLength(SKILL_LEND_DELIVERIES_PER_MINUTE);
		expect(substrate.skillLendStatus(true).body.refusals).toMatchObject({ "rate-limited": 1 });
		expect((await substrate.skillBorrow("muse", { owner: "omp" })).status).toBe(200);
	});

	test("a stale teachable is delivered with its warning flag, never silently", async () => {
		const { substrate } = world({ ...ON, SUBSTRATE_SKILL_LENDING_GRANTS: GRANT("*") }, [teachable("t3", "old-advice", "check the lease", { needs_reverification: true })]);
		const reply = await substrate.skillBorrow("muse", { owner: "omp", skill: "old-advice" });
		expect(reply.body.skill).toMatchObject({ name: "old-advice", needs_reverification: true });
	});
});
