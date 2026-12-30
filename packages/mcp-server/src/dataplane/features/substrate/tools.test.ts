import { describe, expect, test } from "bun:test";
import type { SubstrateConfig } from "../../../config.ts";
import { testHarness } from "../../engine/testing.ts";
import type { FeatureApi, ServerContext, TestHarness } from "../../engine/types.ts";
import { clock, fakeSql, named, OPERATOR, SURFACE } from "./testkit.ts";
import { CONTRACT_MODULE, contractHash, QUARANTINE_MODULE, quarantineFor } from "./tools.ts";

const QUARANTINE = "CF-SUBSTRATE-04";
const CONTRACT = "CF-SUBSTRATE-05";

/** The refusal `actor`'s surface gets for `tool`. */
async function refusalFor(h: TestHarness, tool: string, actor = OPERATOR): Promise<unknown> {
	const outcome = await h.query(actor, QUARANTINE, "check", { tool });
	return outcome.ok ? (outcome.result as { refusal: unknown }).refusal : outcome;
}

/** Receipts of one harness tool name, matched as the database matches the bound pattern. */
const receiptsNamed = (stored: string, row: Record<string, unknown>, count: number) =>
	fakeSql((_text, values) => (new RegExp(String(values[0])).test(stored) ? Array.from({ length: count }, () => row) : []));

describe(QUARANTINE, () => {
	test("Given a quarantined tool, when called, then a closed reason and expiry are returned", async () => {
		const time = clock();
		const h = testHarness([QUARANTINE_MODULE], { now: time.now });
		await h.create(OPERATOR, QUARANTINE, { tool: "docs_search", quarantineId: "q1", ttlSeconds: 60, set: true });
		expect(await refusalFor(h, "docs_search")).toEqual({ reason: "operator", expiresAt: time.at(60_000) });
		expect(named(h.emitted, "substrate.tool.quarantined")).toHaveLength(1);
		expect((await h.create(OPERATOR, QUARANTINE, { tool: "graph_heartbeat", quarantineId: "q2", set: true })).ok).toBe(false);
		expect((await h.create(SURFACE, QUARANTINE, { tool: "docs_search", quarantineId: "q3", set: true })).ok).toBe(false);
	});

	test("Given a quarantine scoped to one surface, when another calls, then it succeeds", async () => {
		const h = testHarness([QUARANTINE_MODULE]);
		await h.create(OPERATOR, QUARANTINE, { tool: "docs_search", surface: "cursor", quarantineId: "q1", set: true });
		expect(await refusalFor(h, "docs_search", SURFACE)).not.toBeNull();
		expect(await refusalFor(h, "docs_search")).toBeNull();
	});

	test("failures receipted under the harness's tool name trip the quarantine", async () => {
		const sql = receiptsNamed("mcp__substrate__docs_search", { surface: "omp", outcome: "error" }, 10);
		const h = testHarness([QUARANTINE_MODULE], { sql });
		await h.create(OPERATOR, QUARANTINE, { tool: "docs_search", quarantineId: "q1" });
		await h.create(OPERATOR, QUARANTINE, { tool: "search", quarantineId: "q2" });
		await h.sweep();
		expect((await h.features.get(QUARANTINE, "docs_search|*|q1"))?.state).toBe("TRIPPED");
		expect((await h.features.get(QUARANTINE, "search|*|q2"))?.state).toBe("ACTIVE");
	});

	test("the last list read applies while the store is unreadable", async () => {
		const deps = { config: {} as SubstrateConfig } as ServerContext["deps"];
		const store = (list: () => Promise<unknown[]>) => ({ deps, features: { list } as unknown as FeatureApi });
		const readable = store(async () => [{ data: { tool: "docs_search", surface: null, reason: "operator", expiresAt: null } }]);
		await quarantineFor(readable, "docs_search", "omp");
		const down = store(() => Promise.reject(new Error("down")));
		expect(await quarantineFor(down, "docs_search", "omp")).toEqual({ reason: "operator", expiresAt: null });
	});

	test("Given concurrent trip and release, when committed, then the higher version wins", async () => {
		const time = clock();
		let probing = false;
		let reads = 0;
		// The release reads only successes; the failing probe lands before the trip reads.
		const sql = fakeSql(() => {
			if (!probing) return [];
			reads += 1;
			const ok = { surface: "omp", outcome: "ok" };
			return reads === 1 ? [ok, ok, ok] : [{ surface: "omp", outcome: "error" }, ok, ok, ok];
		});
		const h = testHarness([QUARANTINE_MODULE], { now: time.now, sql });
		await h.create(OPERATOR, QUARANTINE, { tool: "docs_search", quarantineId: "q1", ttlSeconds: 1, set: true });
		const key = "docs_search|*|q1";
		time.advance(2000);
		await h.features.act(QUARANTINE, key, "probation");
		const before = await h.features.get(QUARANTINE, key);
		probing = true;
		const outcomes = await Promise.all([h.features.act(QUARANTINE, key, "release"), h.features.act(QUARANTINE, key, "fail")]);
		expect(outcomes.filter((outcome) => outcome.ok)).toHaveLength(1);
		expect((await h.features.get(QUARANTINE, key))?.version).toBe((before?.version ?? 0) + 1);
	});
});

const v1 = { tool: "memory_write", version: 1, properties: { text: "string" }, required: ["text"] };
const v2 = { tool: "memory_write", version: 2, properties: { text: "string", scope: "string" }, required: ["text", "scope"] };

describe(CONTRACT, () => {
	test("Given an older client, when it calls a superseded shape, then it works and is told the successor", async () => {
		const h = testHarness([CONTRACT_MODULE]);
		await h.create(OPERATOR, CONTRACT, v1);
		await h.create(OPERATOR, CONTRACT, v2);
		const outcome = await h.query(SURFACE, CONTRACT, "resolve", { tool: "memory_write", args: ["text"] });
		expect(outcome).toMatchObject({ ok: true, result: { accepted: true, successor: { version: 2, inputSchemaSha256: contractHash(v2) } } });
	});

	test("Given a caller seen yesterday, when the removal date passes, then removal is refused", async () => {
		const time = clock();
		const sql = receiptsNamed("substrate_memory_write", { args_keys: ["text"] }, 1);
		const h = testHarness([CONTRACT_MODULE], { now: time.now, sql, config: { toolReceipts: true } });
		await h.create(OPERATOR, CONTRACT, v1);
		await h.create(OPERATOR, CONTRACT, v2);
		const key = `memory_write|${contractHash(v1)}`;
		await h.act(OPERATOR, CONTRACT, key, "deprecate", { removalAfter: time.at(86_400_000) });
		time.advance(2 * 86_400_000);
		expect((await h.act(OPERATOR, CONTRACT, key, "remove")).ok).toBe(false);
		expect((await h.features.get(CONTRACT, key))?.state).toBe("DEPRECATED");
	});

	test("Given an incompatible schema change without a version bump, when released, then the gate fails", async () => {
		const h = testHarness([CONTRACT_MODULE]);
		await h.create(OPERATOR, CONTRACT, v1);
		const outcome = await h.create(OPERATOR, CONTRACT, { ...v2, version: 1 });
		expect(outcome.ok).toBe(false);
		if (!outcome.ok) expect(outcome.error).toContain("scope now required");
	});
});
