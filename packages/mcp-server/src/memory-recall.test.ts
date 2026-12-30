/**
 * `memory_recall` proven against the fake banks server (D26-03, D26-05).
 *
 * Fan-out bound, shared-budget degradation, source-bank attribution, derived
 * framing, redacted hits, empty-plus-reason on outage — and the two negative
 * gates: no shared-bank fallback for unlisted surfaces, and no
 * `planes/hindsight` import in the brief's synchronous compose path.
 */
import { describe, expect, test } from "bun:test";
import { auditMode } from "../../audit/src/policy.ts";
import { HindsightFake } from "./hindsight-fake.ts";
import { forwardRetain } from "./memory-retain.ts";
import {
	clampRecallBudgetMs,
	DEFAULT_RECALL_BUDGET_MS,
	MAX_RECENCY_BOOST,
	MAX_RECALL_BUDGET_MS,
	MIN_RECALL_BUDGET_MS,
	recallMemories,
	recencyBoostForAgeMs,
	resolveRecallBanks,
	UNTRUSTED_MEMORY_NOTICE,
	type RecallDeps,
} from "./memory-recall.ts";
import { mergeDerivedHits } from "./memory-search.ts";
import { normalizeRoute, toolLabel } from "./observe.ts";
import { clearEnsuredBanks, type HindsightConfig } from "./planes/hindsight.ts";
import type { MemoryEntry } from "./types.ts";

const CONFIG: HindsightConfig = { url: "http://fake", apiKey: "test-bearer", bankPrefix: "sub-" };

function deps(fake: HindsightFake, banks: string[] | null = ["sub-hermes"]): RecallDeps {
	return { config: CONFIG, banks, fetchImpl: fake.fetch, budgetMs: 2000 };
}

/** A retainable entry; the join-key tests spread their own ids over it. */
const ENTRY: MemoryEntry = {
	id: "mem_join",
	scope: "repo:acme/app",
	kind: "fact",
	text: "fence the lease before handoff",
	writer: "cursor",
	actor: "agent",
	trust: "agent-claimed",
	ttl: "permanent",
	created: "2026-10-10T00:00:00.000Z",
	version: 1,
	entry_hash: "hash_join",
	needs_reverification: false,
};

function seedTwo(fake: HindsightFake): void {
	fake.seed("sub-cursor", [
		{ id: "c1", text: "fence the lease before handoff", document_id: "mwd_c1", tags: ["cursor"], metadata: {}, score: 0.5 },
	]);
	fake.seed("sub-hermes", [
		{ id: "h1", text: "quote versions in conflicts", document_id: "mwd_h1", tags: ["hermes"], metadata: {}, score: 0.9 },
		{ id: "h2", text: "deploy password: hunter2", document_id: "mwd_h2", tags: ["hermes"], metadata: {}, score: 0.1 },
	]);
}

describe("resolveRecallBanks", () => {
	test("the caller's bank leads the configured set", () => {
		expect(resolveRecallBanks("cursor", ["sub-hermes", "sub-cursor"], "sub-")).toEqual({
			banks: ["sub-cursor", "sub-hermes"],
		});
	});

	test("a caller alone still reads its own bank", () => {
		expect(resolveRecallBanks("cursor", null, "sub-")).toEqual({ banks: ["sub-cursor"] });
	});

	test("muse recalls from sub-claude-code, the bank its memory lives in (SUBSTRATE-351)", () => {
		expect(resolveRecallBanks("muse", ["sub-claude-code"], "sub-")).toEqual({ banks: ["sub-claude-code"] });
		expect(resolveRecallBanks("muse", null, "sub-")).toEqual({ banks: ["sub-claude-code"] });
		expect(resolveRecallBanks("muse", ["sub-muse", "sub-omp"], "sub-")).toEqual({ banks: ["sub-claude-code", "sub-omp"] });
	});

	test("an unlisted surface is refused, never given a shared bank", () => {
		const resolved = resolveRecallBanks("nope", null, "sub-");
		expect("refused" in resolved).toBe(true);
	});

	test("an unknown caller reads an explicit configured set", () => {
		expect(resolveRecallBanks(null, ["sub-hermes"], "sub-")).toEqual({ banks: ["sub-hermes"] });
	});

	test("configured desk banks never enter the fan-out set", () => {
		expect(resolveRecallBanks("cursor", ["sub-hermes", "pd-desk"], "sub-")).toEqual({ banks: ["sub-cursor", "sub-hermes"] });
		expect(resolveRecallBanks(null, ["pd-desk"], "sub-")).toEqual({
			refused: "no recall bank for surface unattributed: configure HINDSIGHT_BANKS",
		});
	});
});

describe("recallMemories", () => {
	test("fans out over the bank set with source attribution and derived framing", async () => {
		const fake = new HindsightFake();
		seedTwo(fake);
		const reply = await recallMemories(deps(fake), "lease", "cursor");
		expect(reply.degraded).toBe(false);
		expect(reply.notice).toBe(UNTRUSTED_MEMORY_NOTICE);
		expect(reply.results.map((hit) => `${hit.bank}:${hit.document_id}`)).toEqual([
			"sub-hermes:mwd_h1",
			"sub-cursor:mwd_c1",
			"sub-hermes:mwd_h2",
		]);
		for (const hit of reply.results) expect(hit.derived).toBe(true);
		const paths = fake.requests.map((request) => request.path);
		expect(paths.filter((path) => path.endsWith("/memories/recall")).length).toBe(2);
		expect(paths[0]).toContain("/banks/sub-cursor/");
	});

	test("hits are redacted before reply", async () => {
		const fake = new HindsightFake();
		seedTwo(fake);
		const reply = await recallMemories(deps(fake), "deploy", "cursor");
		const leaked = reply.results.filter((hit) => hit.text.includes("hunter2"));
		expect(leaked).toEqual([]);
		const redacted = reply.results.find((hit) => hit.document_id === "mwd_h2");
		expect(redacted?.text).toContain("[REDACTED]");
	});

	test("one slow bank degrades to a partial result under the shared budget", async () => {
		const fake = new HindsightFake();
		seedTwo(fake);
		fake.recallDelayMs["sub-hermes"] = 30_000;
		const reply = await recallMemories({ ...deps(fake), budgetMs: 100 }, "lease", "cursor");
		expect(reply.degraded).toBe(true);
		expect(reply.reason).toContain("sub-hermes");
		expect(reply.results.map((hit) => hit.bank)).toEqual(["sub-cursor"]);
	});

	test("the cap applies after the repo filter: a matching hit past four other-repo hits is returned", async () => {
		const fake = new HindsightFake();
		const elsewhere = Array.from({ length: 4 }, (_, index) => ({
			id: `elsewhere${index}`,
			text: `lease note for another repo ${index}`,
			document_id: `mwd_elsewhere${index}`,
			tags: ["hermes"],
			metadata: { scope: "agent:hermes", repo: "acme/elsewhere" },
			score: 0.9,
		}));
		fake.seed("sub-hermes", [
			...elsewhere,
			{ id: "mine", text: "lease fenced for acme", document_id: "mwd_mine", tags: ["hermes"], metadata: { scope: "agent:hermes", repo: "acme/app" }, score: 0.1 },
		]);
		const reply = await recallMemories(deps(fake), "lease", "hermes", "acme/app");
		expect(reply.results.map((hit) => hit.document_id)).toEqual(["mwd_mine"]);
	});

	test("a caller that names no repo sees no agent-scope row", async () => {
		const fake = new HindsightFake();
		fake.seed("sub-hermes", [
			{ id: "a1", text: "agent note for acme", document_id: "mwd_a1", tags: ["hermes"], metadata: { scope: "agent:hermes", repo: "acme/app" }, score: 0.9 },
			{ id: "r1", text: "shared repo lease rule", document_id: "mwd_r1", tags: ["hermes"], metadata: { scope: "repo:acme/app" }, score: 0.5 },
		]);
		const reply = await recallMemories(deps(fake), "lease", "hermes");
		expect(reply.results.map((hit) => hit.document_id)).toEqual(["mwd_r1"]);
	});

	test("join keys in a hit's metadata reach the derived hit; a hit without them, or with non-string ones, carries none", async () => {
		const fake = new HindsightFake();
		fake.seed("sub-hermes", [
			{
				id: "k1",
				text: "lease keyed by graph",
				document_id: "mwd_k1",
				tags: ["hermes"],
				metadata: { scope: "repo:acme/app", graph_id: "ut-1", session_id: "sess-1", node_id: "n2" },
				score: 0.9,
			},
			{ id: "k2", text: "lease with no keys", document_id: "mwd_k2", tags: ["hermes"], metadata: { scope: "repo:acme/app" }, score: 0.5 },
			{
				id: "k3",
				text: "lease with junk keys",
				document_id: "mwd_k3",
				tags: ["hermes"],
				metadata: { scope: "repo:acme/app", graph_id: 7, session_id: null, node_id: { n: 1 } },
				score: 0.4,
			},
		]);
		const reply = await recallMemories(deps(fake), "lease", "hermes");
		const byDoc = new Map(reply.results.map((hit) => [hit.document_id, hit]));
		expect(byDoc.get("mwd_k1")).toMatchObject({ graph_id: "ut-1", session_id: "sess-1", node_id: "n2" });
		for (const id of ["mwd_k2", "mwd_k3"]) {
			const hit = byDoc.get(id);
			expect(hit).toBeDefined();
			expect(hit).not.toHaveProperty("graph_id");
			expect(hit).not.toHaveProperty("session_id");
			expect(hit).not.toHaveProperty("node_id");
		}
	});

	test("an entry retained with graph_id, session_id and node_id comes back from recall with the same values", async () => {
		clearEnsuredBanks();
		const fake = new HindsightFake();
		const retained = await forwardRetain(
			{ config: CONFIG, fetchImpl: fake.fetch, emit: async () => ({ stored: true }) },
			{ source_event: "evt_proof_run", scope: "repo:acme/app", kind: "fact", text: "x", writer: "cursor" },
			{
				outcome: "accepted",
				reason: "stored",
				remedy: "durable",
				verified_persisted: true,
				idempotency_key: "mwd_join",
				writer: "cursor",
				entry: {
					...ENTRY,
					graph_id: "ut-1",
					session_id: "sess-1",
					node_id: "n2",
				} as MemoryEntry,
			},
		);
		expect(retained.forwarded).toBe(true);
		const reply = await recallMemories(deps(fake, null), "lease", "cursor");
		expect(reply.results).toHaveLength(1);
		expect(reply.results[0]).toMatchObject({ document_id: "mwd_join", graph_id: "ut-1", session_id: "sess-1", node_id: "n2" });
	});

	test("a legacy agent row with no repo stays hidden from a repo-scoped read", async () => {
		const fake = new HindsightFake();
		fake.seed("sub-hermes", [
			{ id: "legacy", text: "legacy agent lease note", document_id: "mwd_legacy", tags: ["hermes"], metadata: { scope: "agent:hermes" }, score: 0.9 },
			{ id: "a1", text: "agent note for acme", document_id: "mwd_a1", tags: ["hermes"], metadata: { scope: "agent:hermes", repo: "acme/app" }, score: 0.5 },
		]);
		const reply = await recallMemories(deps(fake), "lease", "hermes", "acme/app");
		expect(reply.results.map((hit) => hit.document_id)).toEqual(["mwd_a1"]);
	});

describe("registration", () => {
	test("the decided fail-open policy covers the new tool and route names", () => {
		expect(toolLabel("memory_recall")).toBe("memory_recall");
		expect(normalizeRoute("/memory/recall")).toBe("/memory/recall");
		expect(auditMode("memory_recall")).toBe("fail-open");
	});
});

	test("an outage yields empty plus reason, never a throw", async () => {
		const fake = new HindsightFake();
		seedTwo(fake);
		fake.failRecallWith = 500;
		const reply = await recallMemories(deps(fake), "lease", "cursor");
		expect(reply).toMatchObject({ results: [], degraded: true });
		expect(typeof reply.reason).toBe("string");
	});

	test("an empty query and a missing plane make no network call", async () => {
		const fake = new HindsightFake();
		seedTwo(fake);
		const empty = await recallMemories(deps(fake), "", "cursor");
		expect(empty).toMatchObject({ results: [], degraded: true });
		const unconfigured = await recallMemories({ ...deps(fake), config: null }, "lease", "cursor");
		expect(unconfigured).toMatchObject({ results: [], degraded: false, reason: "hindsight is not configured" });
		expect(fake.requests.length).toBe(0);
	});

	test("an unlisted surface with no configured set is refused without a call", async () => {
		const fake = new HindsightFake();
		seedTwo(fake);
		const reply = await recallMemories({ ...deps(fake), banks: null }, "lease", "nope");
		expect(reply).toMatchObject({ results: [], degraded: true });
		expect(reply.reason).toContain("nope");
		expect(fake.requests.length).toBe(0);
	});
	test("a guest never sends queries to the plane", async () => {
		const fake = new HindsightFake();
		seedTwo(fake);
		const reply = await recallMemories({ ...deps(fake), vmGuest: true }, "lease", "cursor");
		expect(reply).toMatchObject({ results: [], degraded: true, reason: "vm-guest" });
		expect(fake.requests.length).toBe(0);
	});

});

describe("anti-pattern gates", () => {
	test("the brief's compose path, its profiles and the recall snapshot never import the Hindsight client", async () => {
		// The brief reads recall ONLY from the `recall-snapshot` cache class, through a function the
		// service injects; none of the three modules may reach the plane.
		for (const file of ["./brief.ts", "./brief-profile.ts", "./recall-snapshot.ts"]) {
			const body = await Bun.file(new URL(file, import.meta.url)).text();
			const offenders = body.split("\n").filter((line) => /planes\/hindsight/.test(line) && !/^\s*(\/\/|\*|\/\*)/.test(line));
			expect({ file, offenders }).toEqual({ file, offenders: [] });
		}
	});
});

describe("derived merge into memory_search", () => {
	const indexed: MemoryEntry[] = [
		{
			id: "mem_idx",
			scope: "repo:acme/app",
			kind: "fact",
			text: "the index is the governed store",
			writer: "cursor",
			actor: "agent",
			trust: "agent-claimed",
			ttl: "30d",
			created: "2026-10-10T00:00:00.000Z",
			version: 1,
			entry_hash: "hash_idx",
			needs_reverification: false,
		},
	];

	test("attribution survives the merge with index results first and unmarked", async () => {
		const fake = new HindsightFake();
		seedTwo(fake);
		const merged = mergeDerivedHits(indexed, await recallMemories(deps(fake), "lease", "cursor"), undefined, { surface: "cursor", repo: null });
		expect(merged.entries).toEqual(indexed);
		const first = merged.entries.at(0);
		expect(first).toEqual(indexed.at(0));
		expect(first !== undefined && "derived" in first).toBe(false);
		expect(merged.derived.map((hit) => `${hit.bank}:${hit.document_id}`)).toEqual([
			"sub-hermes:mwd_h1",
			"sub-cursor:mwd_c1",
			"sub-hermes:mwd_h2",
		]);
		for (const hit of merged.derived) expect(hit.derived).toBe(true);
		expect(merged.degraded).toBe(false);
	});

	test("an outage degrades to index-only with a reason", async () => {
		const fake = new HindsightFake();
		seedTwo(fake);
		fake.failRecallWith = 500;
		const merged = mergeDerivedHits(indexed, await recallMemories(deps(fake), "lease", "cursor"), undefined, { surface: "cursor", repo: null });
		expect(merged.entries).toEqual(indexed);
		expect(merged.derived).toEqual([]);
		expect(merged.degraded).toBe(true);
		expect(typeof merged.reason).toBe("string");
	});
});

describe("scoped merge", () => {
	test("a requested scope filters the plane leg to retained scopes", async () => {
		const fake = new HindsightFake();
		fake.seed("sub-cursor", [
			{ id: "c1", text: "fence the lease", document_id: "mwd_c1", tags: ["cursor"], metadata: { scope: "repo:acme/app" }, score: 0.5 },
		]);
		fake.seed("sub-hermes", [
			{ id: "h1", text: "another repo rule", document_id: "mwd_h1", tags: ["hermes"], metadata: { scope: "repo:other" }, score: 0.9 },
		]);
		const reply = await recallMemories(deps(fake), "rule", "cursor");
		expect(reply.results.map((hit) => hit.bank)).toEqual(["sub-hermes", "sub-cursor"]);
		const scoped = mergeDerivedHits([], reply, "repo:acme/app", { surface: "cursor", repo: null });
		expect(scoped.derived.map((hit) => `${hit.bank}:${hit.scope}`)).toEqual(["sub-cursor:repo:acme/app"]);
		const unscoped = mergeDerivedHits([], reply, undefined, { surface: "cursor", repo: null });
		expect(unscoped.derived.length).toBe(2);
	});

	test("an agent's derived hit reaches only its own surface, in the repo it was retained for", async () => {
		const fake = new HindsightFake();
		fake.seed("sub-hermes", [
			{ id: "h1", text: "hermes private note", document_id: "mwd_h1", tags: ["hermes"], metadata: { scope: "agent:hermes", repo: "acme/app" }, score: 0.9 },
			{ id: "h2", text: "shared repo rule", document_id: "mwd_h2", tags: ["hermes"], metadata: { scope: "repo:acme/app" }, score: 0.8 },
			{ id: "h3", text: "hermes note from another repo", document_id: "mwd_h3", tags: ["hermes"], metadata: { scope: "agent:hermes", repo: "other/repo" }, score: 0.7 },
		]);
		const texts = (hits: Array<{ text: string }>) => hits.map((hit) => hit.text).sort();
		const reply = await recallMemories(deps(fake), "rule", "cursor");
		expect(texts(mergeDerivedHits([], reply, undefined, { surface: "omp", repo: "acme/app" }).derived)).toEqual(["shared repo rule"]);
		expect(mergeDerivedHits([], reply, "agent:hermes", { surface: "omp", repo: "acme/app" }).derived).toEqual([]);
		const asHermes = await recallMemories(deps(fake), "rule", "hermes", "acme/app");
		expect(texts(mergeDerivedHits([], asHermes, undefined, { surface: "hermes", repo: "acme/app" }).derived)).toEqual([
			"hermes private note",
			"shared repo rule",
		]);
		const noRepo = await recallMemories(deps(fake), "rule", "hermes");
		expect(texts(mergeDerivedHits([], noRepo, undefined, { surface: "hermes", repo: null }).derived)).toEqual(["shared repo rule"]);
	});

	test("a private copy that outscores a shared one does not hide the shared one", async () => {
		const fake = new HindsightFake();
		fake.seed("sub-hermes", [
			{ id: "p1", text: "fence the lease", document_id: "mwd_p1", tags: ["hermes"], metadata: { scope: "agent:hermes" }, score: 0.9 },
			{ id: "s1", text: "fence the lease", document_id: "mwd_s1", tags: ["hermes"], metadata: { scope: "repo:acme/app" }, score: 0.5 },
		]);
		const reply = await recallMemories(deps(fake), "lease", "cursor");
		expect(reply.results.map((hit) => hit.scope)).toEqual(["repo:acme/app"]);
	});
});

// ── phase 105 F6: single recall entry, provenance, recency, budget ────────────

describe("phase 105 F6 provenance (bank + document/entry + freshness)", () => {
	test("every served hit names its bank and document, and carries a freshness anchor", async () => {
		const fake = new HindsightFake();
		fake.seed("sub-cursor", [{ id: "c1", text: "fence the lease", document_id: "mwd_c1", tags: ["cursor"], metadata: { entry_id: "mem_c1" }, score: 0.5 }]);
		fake.seed("sub-hermes", [{ id: "h1", text: "rotate the key", document_id: "mwd_h1", tags: ["hermes"], metadata: {}, score: 0.9 }]);
		const before = Date.now();
		const reply = await recallMemories(deps(fake), "lease", "cursor");
		expect(reply.degraded).toBe(false);
		expect(reply.results.length).toBe(2);
		// Caller-first ordering is preserved: the own bank's hit leads on ties is covered above; here the bank is named per hit.
		for (const hit of reply.results) {
			expect(hit.bank).toMatch(/^sub-/);
			expect(hit.document_id ?? hit.id).toBeTruthy();
			expect(hit.asOf).toBeDefined();
			const age = before - Date.parse(hit.asOf ?? "");
			expect(Number.isFinite(age)).toBe(true);
		}
		expect(reply.results.find((hit) => hit.document_id === "mwd_c1")).toMatchObject({ bank: "sub-cursor", entry_id: "mem_c1" });
		expect(reply.results.find((hit) => hit.document_id === "mwd_h1")).toMatchObject({ bank: "sub-hermes" });
		expect(reply.results.find((hit) => hit.document_id === "mwd_h1")?.entry_id).toBeUndefined();
	});
});

describe("phase 105 F6 ledger status (surfaced, never promoted)", () => {
	test("known statuses pass through, unknown stays absent, and score order stands", async () => {
		const fake = new HindsightFake();
		fake.seed("sub-cursor", [
			{ id: "low", text: "verified but weak", document_id: "mwd_low", tags: [], metadata: { ledger_status: "verified" }, score: 0.1 },
			{ id: "high", text: "strong but untrusted", document_id: "mwd_high", tags: [], metadata: { ledger_status: "untrusted" }, score: 0.9 },
			{ id: "odd", text: "unknown status stays absent", document_id: "mwd_odd", tags: [], metadata: { ledger_status: "anchored" }, score: 0.5 },
			{ id: "plain", text: "no status stays absent", document_id: "mwd_plain", tags: [], metadata: {}, score: 0.4 },
		]);
		const reply = await recallMemories({ config: CONFIG, banks: null, fetchImpl: fake.fetch, budgetMs: 2000 }, "ledger", "cursor");
		const byDoc = new Map(reply.results.map((hit) => [hit.document_id, hit]));
		expect(byDoc.get("mwd_low")).toMatchObject({ ledgerStatus: "verified" });
		expect(byDoc.get("mwd_high")).toMatchObject({ ledgerStatus: "untrusted" });
		expect(byDoc.get("mwd_odd")?.ledgerStatus).toBeUndefined();
		expect(byDoc.get("mwd_plain")?.ledgerStatus).toBeUndefined();
		// F6 never promotes: the verified-but-weak hit still ranks last.
		expect(reply.results.map((hit) => hit.document_id)).toEqual(["mwd_high", "mwd_odd", "mwd_plain", "mwd_low"]);
	});
});

describe("phase 105 F6 recency boost (Timescale leg, fail-open)", () => {
	const NOW_MS = Date.parse("2026-11-28T12:00:00.000Z");
	const signalOf = (nowMs: number) => ({
		nowMs,
		ageMsOf: (hit: { metadata: Record<string, unknown> }): number | null => {
			const raw = hit.metadata.updated_at;
			if (typeof raw !== "string") return null;
			const age = nowMs - Date.parse(raw);
			return Number.isFinite(age) ? age : null;
		},
	});

	test("a bounded boost lifts the fresher hit; without the leg score order stands", async () => {
		const fake = new HindsightFake();
		fake.seed("sub-cursor", [
			{ id: "stale", text: "older strong match", document_id: "mwd_stale", tags: [], metadata: { updated_at: "2026-10-01T00:00:00.000Z" }, score: 0.9 },
			{ id: "fresh", text: "newer close match", document_id: "mwd_fresh", tags: [], metadata: { updated_at: "2026-11-28T00:00:00.000Z" }, score: 0.85 },
		]);
		const plain = await recallMemories({ config: CONFIG, banks: null, fetchImpl: fake.fetch, budgetMs: 2000 }, "match", "cursor");
		expect(plain.results.map((hit) => hit.document_id)).toEqual(["mwd_stale", "mwd_fresh"]);
		const boosted = await recallMemories({ config: CONFIG, banks: null, fetchImpl: fake.fetch, budgetMs: 2000, recency: signalOf(NOW_MS) }, "match", "cursor");
		expect(boosted.results.map((hit) => hit.document_id)).toEqual(["mwd_fresh", "mwd_stale"]);
	});

	test("the boost is bounded and unknown ages gain nothing", async () => {
		expect(recencyBoostForAgeMs(0)).toBe(MAX_RECENCY_BOOST);
		expect(recencyBoostForAgeMs(-5)).toBe(0);
		expect(recencyBoostForAgeMs(Number.NaN)).toBe(0);
		const yearOld = recencyBoostForAgeMs(365 * 86_400_000);
		expect(yearOld).toBeGreaterThanOrEqual(0);
		expect(yearOld).toBeLessThan(0.01);
		// 0.1 + MAX_RECENCY_BOOST still loses to 0.9: recency never buries a strong match.
		const fake = new HindsightFake();
		fake.seed("sub-cursor", [
			{ id: "strong", text: "strong stale match", document_id: "mwd_strong", tags: [], metadata: { updated_at: "2026-01-01T00:00:00.000Z" }, score: 0.9 },
			{ id: "weak", text: "weak fresh match", document_id: "mwd_weak", tags: [], metadata: {}, score: 0.1 },
		]);
		const boosted = await recallMemories({ config: CONFIG, banks: null, fetchImpl: fake.fetch, budgetMs: 2000, recency: signalOf(NOW_MS) }, "match", "cursor");
		expect(boosted.results.map((hit) => hit.document_id)).toEqual(["mwd_strong", "mwd_weak"]);
	});
});

describe("phase 105 F6 single tunable budget", () => {
	test("the ad-hoc budget defaults to 1.5s and clamps to the shared range", () => {
		expect(DEFAULT_RECALL_BUDGET_MS).toBe(1500);
		expect(clampRecallBudgetMs(undefined)).toBe(1500);
		expect(clampRecallBudgetMs(Number.NaN)).toBe(1500);
		expect(clampRecallBudgetMs("1500" as unknown as number)).toBe(1500);
		expect(clampRecallBudgetMs(50)).toBe(MIN_RECALL_BUDGET_MS);
		expect(clampRecallBudgetMs(30_000)).toBe(MAX_RECALL_BUDGET_MS);
		expect(clampRecallBudgetMs(2000)).toBe(2000);
	});
});

describe("phase 105 F6 degradation ladder (Hindsight-only, then empty-with-reason)", () => {
	test("a forgotten-check that misses the budget still serves entry-free hits with a named gap", async () => {
		const fake = new HindsightFake();
		fake.seed("sub-cursor", [
			{ id: "c1", text: "names an entry", document_id: "mwd_c1", tags: [], metadata: { entry_id: "mem_c1" }, score: 0.9 },
			{ id: "c2", text: "names no entry", document_id: "mwd_c2", tags: [], metadata: {}, score: 0.5 },
		]);
		const hanging = async (): Promise<ReadonlySet<string>> => {
			await new Promise((resolve) => setTimeout(resolve, 5000));
			return new Set();
		};
		const reply = await recallMemories({ config: CONFIG, banks: null, fetchImpl: fake.fetch, budgetMs: 2000, forgotten: hanging }, "lease", "cursor");
		expect(reply.degraded).toBe(true);
		expect(reply.results.map((hit) => hit.document_id)).toEqual(["mwd_c2"]);
		expect(reply.reason).toContain("withheld");
	});

	test("a failed forgotten-check withholds entry hits fail-closed, keeping the rest", async () => {
		const fake = new HindsightFake();
		fake.seed("sub-cursor", [
			{ id: "c1", text: "names an entry", document_id: "mwd_c1", tags: [], metadata: { entry_id: "mem_c1" }, score: 0.9 },
			{ id: "c2", text: "names no entry", document_id: "mwd_c2", tags: [], metadata: {}, score: 0.5 },
		]);
		const failing = async (): Promise<ReadonlySet<string>> => {
			throw new Error("index down");
		};
		const reply = await recallMemories({ config: CONFIG, banks: null, fetchImpl: fake.fetch, budgetMs: 2000, forgotten: failing }, "lease", "cursor");
		expect(reply.degraded).toBe(true);
		expect(reply.results.map((hit) => hit.document_id)).toEqual(["mwd_c2"]);
		expect(reply.reason).toContain("withheld");
	});
});
