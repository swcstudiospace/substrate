/**
 * The intent route on the memory-search fan-out (MF7): with SUBSTRATE_RECALL_INTENT off, a query reaches Hindsight exactly as
 * it always did; with it on, a source whose share for the query's intent is zero is not called, and a source with a share
 * still answers the same way.
 */
import { describe, expect, test } from "bun:test";
import { ReadThroughCache, type CacheRedis } from "./cache.ts";
import { loadConfig } from "./config.ts";
import { HindsightFake } from "./hindsight-fake.ts";
import { clearEnsuredBanks } from "./planes/hindsight.ts";
import { Substrate } from "./service.ts";

/** Intent `doc`: the Hindsight share is zero. */
const DOC_QUERY = "Which section of the architecture doc covers the outbox?";
/** Intent `factual`: the Hindsight share is positive. */
const FACTUAL_QUERY = "What is the default recall budget in milliseconds?";
const CONFIGURED = ["sub-omp", "sub-hermes"];
const ON = { SUBSTRATE_RECALL_INTENT: "on" };

class FakeRedis implements CacheRedis {
	readonly values = new Map<string, string>();
	async get(key: string): Promise<string | null> {
		return this.values.get(key) ?? null;
	}
	async set(key: string, value: string): Promise<void> {
		this.values.set(key, value);
	}
	async incr(key: string): Promise<number> {
		const next = Number(this.values.get(key) ?? "0") + 1;
		this.values.set(key, String(next));
		return next;
	}
}

/** Point the Hindsight env reads at the fake for one test; restores every touched variable. */
async function withHindsight<T>(body: () => Promise<T>): Promise<T> {
	const names = ["HINDSIGHT_URL", "HINDSIGHT_API_KEY", "HINDSIGHT_BANKS"];
	const saved = new Map(names.map((name) => [name, process.env[name]]));
	process.env.HINDSIGHT_URL = "http://fake";
	process.env.HINDSIGHT_API_KEY = "test-bearer";
	process.env.HINDSIGHT_BANKS = CONFIGURED.join(",");
	clearEnsuredBanks();
	try {
		return await body();
	} finally {
		for (const [name, value] of saved) {
			if (value === undefined) delete process.env[name];
			else process.env[name] = value;
		}
	}
}

/** One memory search with no index and no ledger: the only source in play is Hindsight. */
async function search(env: Record<string, string>, query: string): Promise<{ texts: string[]; recallCalls: number; recallId: string | undefined }> {
	return withHindsight(async () => {
		const fake = new HindsightFake();
		for (const bank of CONFIGURED) {
			fake.seed(bank, [{ id: `${bank}-1`, text: `${bank} note about recall budgets`, document_id: `${bank}-doc`, tags: [], metadata: {}, score: 0.8 }]);
		}
		const cache = new ReadThroughCache({ redis: new FakeRedis(), enabled: true, log: () => {} });
		const substrate = new Substrate(loadConfig(env), { index: null, greptime: null, cache, hindsightFetch: fake.fetch });
		const reply = await substrate.searchMemory(query);
		const recallCalls = fake.requests.filter((request) => request.path.endsWith("/memories/recall")).length;
		return { texts: reply.derived.map((hit) => hit.text).sort(), recallCalls, recallId: reply.recall_id };
	});
}

describe("memory search under the intent route", () => {
	test("flag off: a doc query reaches Hindsight as it always did", async () => {
		const { recallCalls } = await search({}, DOC_QUERY);
		expect(recallCalls).toBeGreaterThan(0);
	});

	test("flag on: a doc query, whose Hindsight share is zero, calls no bank and answers with no Hindsight hits", async () => {
		const { texts, recallCalls } = await search(ON, DOC_QUERY);
		expect(recallCalls).toBe(0);
		expect(texts).toEqual([]);
	});

	test("flag on: a factual query keeps its Hindsight leg", async () => {
		const { recallCalls } = await search(ON, FACTUAL_QUERY);
		expect(recallCalls).toBeGreaterThan(0);
	});

	test("flag on and flag off answer a factual query with the same hits", async () => {
		const off = await search({}, FACTUAL_QUERY);
		const on = await search(ON, FACTUAL_QUERY);
		expect(on.texts).toEqual(off.texts);
		expect(on.recallCalls).toBe(off.recallCalls);
	});

	test("the source bandit with no observed outcomes keeps the static route in shadow and in enforce", async () => {
		const plain = await search(ON, DOC_QUERY);
		const shadow = await search({ ...ON, SUBSTRATE_RECALL_BANDIT: "shadow" }, DOC_QUERY);
		const enforce = await search({ ...ON, SUBSTRATE_RECALL_BANDIT: "enforce" }, DOC_QUERY);
		expect(shadow).toEqual({ ...plain, recallId: undefined });
		expect(enforce.recallCalls).toBe(0);
		expect(enforce.texts).toEqual(plain.texts);
	});

	test("feedback on: a memory search answer carries the recall id its verdict is given with; off it carries none", async () => {
		const off = await search({}, FACTUAL_QUERY);
		const on = await search({ SUBSTRATE_RECALL_FEEDBACK: "on" }, FACTUAL_QUERY);
		expect(off.recallId).toBeUndefined();
		expect(on.recallId).toMatch(/\S/);
	});
});
