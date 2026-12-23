/**
 * F20 (SPE-51521): the recall-time quality block, proven against the fake
 * banks server and the pure judge in `memory-quality.ts`.
 *
 * The three acceptance proofs: (a) a newer write on the same subject/scope
 * flags the older memory stale/superseded_by the newer id; (b) a memory
 * older than its kind's lifetime flags stale/lifetime; (c) a memory whose
 * provenance carries a recorded verification recalls as verified with
 * `verified_by` set, and one without recalls as unverified. The flags are
 * read from the recall response itself. Provenance only — no receipt store
 * is configured or read anywhere in this suite.
 */
import { describe, expect, test } from "bun:test";
import { HindsightFake } from "./hindsight-fake.ts";
import { recallMemories, type RecallDeps } from "./memory-recall.ts";
import { MEMORY_KIND_LIFETIME_DAYS, qualityOf, type QualityEvidence } from "./memory-quality.ts";
import type { HindsightConfig } from "./planes/hindsight.ts";

const CONFIG: HindsightConfig = { url: "http://fake", apiKey: "test-bearer", bankPrefix: "sub-" };
const NOW = Date.parse("2026-12-18T00:00:00.000Z");

function deps(fake: HindsightFake, provenance: ReadonlyMap<string, QualityEvidence> = new Map()): RecallDeps {
	return {
		config: CONFIG,
		banks: ["sub-cursor"],
		fetchImpl: fake.fetch,
		budgetMs: 2000,
		quality: async () => provenance,
	};
}

describe("memory_recall quality block (F20)", () => {
	test("(a) a newer write on the same subject and scope flags the older memory superseded", async () => {
		const fake = new HindsightFake();
		fake.seed("sub-cursor", [
			{
				id: "hit_a",
				text: "the deploy window is tuesday",
				document_id: "doc_a",
				tags: ["cursor"],
				score: 0.9,
				metadata: { entry_id: "mem_a", scope: "repo:acme/app", kind: "fact", subject: "deploy-window", created: "2026-12-01T00:00:00.000Z" },
			},
			{
				id: "hit_b",
				text: "the deploy window is thursday",
				document_id: "doc_b",
				tags: ["cursor"],
				score: 0.8,
				metadata: { entry_id: "mem_b", scope: "repo:acme/app", kind: "fact", subject: "deploy-window", created: "2026-12-10T00:00:00.000Z" },
			},
		]);
		const reply = await recallMemories(deps(fake), "deploy window", "cursor");
		const a = reply.results.find((hit) => hit.entry_id === "mem_a");
		const b = reply.results.find((hit) => hit.entry_id === "mem_b");
		expect(a?.quality).toMatchObject({ freshness: "stale", stale_reason: "superseded", superseded_by: "mem_b" });
		expect(b?.quality).toMatchObject({ freshness: "fresh", stale_reason: null, superseded_by: null });
	});

	test("(a2) the index entry's superseded_by provenance link flags the memory, naming the successor entry", async () => {
		const fake = new HindsightFake();
		fake.seed("sub-cursor", [
			{
				id: "hit_a",
				text: "the deploy window is tuesday",
				document_id: "doc_a",
				tags: ["cursor"],
				score: 0.9,
				metadata: { entry_id: "mem_a", scope: "repo:acme/app", kind: "fact", subject: "deploy-window", created: "2026-12-01T00:00:00.000Z" },
			},
		]);
		const provenance = new Map<string, QualityEvidence>([
			["mem_a", { id: "mem_a", kind: "fact", scope: "repo:acme/app", subject: "deploy-window", created: "2026-12-01T00:00:00.000Z", supersededBy: "mem_b", trust: "agent-claimed", writer: "cursor" }],
		]);
		const reply = await recallMemories(deps(fake, provenance), "deploy window", "cursor");
		expect(reply.results[0]?.quality).toMatchObject({ freshness: "stale", stale_reason: "superseded", superseded_by: "mem_b" });
	});

	test("(b) a memory older than its kind's lifetime flags stale/lifetime", async () => {
		const fake = new HindsightFake();
		fake.seed("sub-cursor", [
			{
				id: "hit_old",
				text: "an old handoff note",
				document_id: "doc_old",
				tags: ["cursor"],
				score: 0.9,
				metadata: { entry_id: "mem_old", scope: "repo:acme/app", kind: "handoff", created: "2026-01-01T00:00:00.000Z" },
			},
		]);
		const reply = await recallMemories(deps(fake), "handoff", "cursor");
		expect(reply.results[0]?.quality).toMatchObject({ freshness: "stale", stale_reason: "lifetime", superseded_by: null });
	});

	test("(c) a memory with a recorded verification recalls verified with verified_by; an unverified one does not", async () => {
		const fake = new HindsightFake();
		fake.seed("sub-cursor", [
			{
				id: "hit_v",
				text: "the gate runs the full suite",
				document_id: "doc_v",
				tags: ["cursor"],
				score: 0.9,
				metadata: { entry_id: "mem_v", scope: "repo:acme/app", kind: "fact", created: "2026-12-17T00:00:00.000Z" },
			},
			{
				id: "hit_u",
				text: "someone said the cache is warm",
				document_id: "doc_u",
				tags: ["cursor"],
				score: 0.8,
				metadata: { entry_id: "mem_u", scope: "repo:acme/app", kind: "fact", created: "2026-12-17T00:00:00.000Z" },
			},
		]);
		const provenance = new Map<string, QualityEvidence>([
			["mem_v", { id: "mem_v", kind: "fact", scope: "repo:acme/app", created: "2026-12-17T00:00:00.000Z", trust: "verified-by-test", writer: "claude-code" }],
			["mem_u", { id: "mem_u", kind: "fact", scope: "repo:acme/app", created: "2026-12-17T00:00:00.000Z", trust: "agent-claimed", writer: "cursor" }],
		]);
		const reply = await recallMemories(deps(fake, provenance), "gate", "cursor");
		const v = reply.results.find((hit) => hit.entry_id === "mem_v");
		const u = reply.results.find((hit) => hit.entry_id === "mem_u");
		expect(v?.quality).toMatchObject({ verification: "verified", verified_by: "claude-code", verified_at: "2026-12-17T00:00:00.000Z" });
		expect(u?.quality).toMatchObject({ verification: "unverified", verified_by: null, verified_at: null });
	});

	test("every hit carries a quality block, even with no index entry behind it", async () => {
		const fake = new HindsightFake();
		fake.seed("sub-cursor", [{ id: "hit_x", text: "a plain memory", document_id: "doc_x", tags: ["cursor"], score: 0.5, metadata: {} }]);
		const reply = await recallMemories(deps(fake), "plain", "cursor");
		expect(reply.results[0]?.quality).toEqual({
			freshness: "fresh",
			stale_reason: null,
			superseded_by: null,
			verification: "unverified",
			verified_by: null,
			verified_at: null,
		});
	});
});

describe("qualityOf (F20 pure judge)", () => {
	test("the lifetime table names a default for every memory kind", () => {
		expect(Object.keys(MEMORY_KIND_LIFETIME_DAYS).sort()).toEqual(["decision", "fact", "handoff", "todo", "warning"]);
		for (const days of Object.values(MEMORY_KIND_LIFETIME_DAYS)) expect(days).toBeGreaterThan(0);
	});

	test("supersession outranks lifetime when both hold", () => {
		const quality = qualityOf({ id: "mem_a", kind: "fact", created: "2020-01-01T00:00:00.000Z", supersededBy: "mem_b" }, NOW);
		expect(quality).toMatchObject({ freshness: "stale", stale_reason: "superseded", superseded_by: "mem_b" });
	});

	test("a forgotten marker in superseded_by is a tombstone, not a successor", () => {
		const quality = qualityOf({ id: "mem_a", kind: "fact", created: "2026-12-17T00:00:00.000Z", supersededBy: "forgotten:mem_a" }, NOW);
		expect(quality).toMatchObject({ freshness: "fresh", stale_reason: null, superseded_by: null });
	});

	test("a ledger-verified hit is verified by its retaining surface", () => {
		const quality = qualityOf({ id: "mem_a", kind: "fact", created: "2026-12-17T00:00:00.000Z", ledgerStatus: "verified", surface: "hermes" }, NOW);
		expect(quality).toMatchObject({ verification: "verified", verified_by: "hermes", verified_at: "2026-12-17T00:00:00.000Z" });
	});

	test("an unknown kind has no lifetime and is never lifetime-stale", () => {
		const quality = qualityOf({ id: "mem_a", kind: "mystery", created: "2020-01-01T00:00:00.000Z" }, NOW);
		expect(quality.freshness).toBe("fresh");
	});
});
