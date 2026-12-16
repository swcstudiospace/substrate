import { describe, expect, test } from "bun:test";
import { PlaneConfigError } from "./planes/plane-kit.ts";
import {
	NegativeRecallMemory,
	SemanticRecallCache,
	cosine,
	expandQuery,
	explainOrder,
	fuseRrf,
	loadRecallEnhanceSettings,
	lshBucket,
	normalizeQuery,
	rerankHits,
	type RankedHit,
} from "./recall-enhance.ts";

const hit = (key: string, text = `text ${key}`, extra: Partial<RankedHit> = {}): RankedHit => ({ key, text, source: "x", score: 1, ...extra });

describe("settings", () => {
	test("everything defaults off and a bad hybrid mode names the flag", () => {
		expect(loadRecallEnhanceSettings({})).toEqual({ hybrid: "off", rerank: false, expand: false, semanticCache: false, negative: false, explain: false });
		expect(() => loadRecallEnhanceSettings({ SUBSTRATE_RECALL_HYBRID: "yes" })).toThrow(PlaneConfigError);
		expect(loadRecallEnhanceSettings({ SUBSTRATE_RECALL_HYBRID: "Shadow", SUBSTRATE_RECALL_RERANK: " ON " })).toMatchObject({ hybrid: "shadow", rerank: true });
	});
});

describe("NF10 fuseRrf", () => {
	test("a hit in both lists outranks one that is first in only one", () => {
		const fused = fuseRrf([
			{ name: "index", hits: [hit("a"), hit("b"), hit("c")] },
			{ name: "vector", hits: [hit("d"), hit("b"), hit("e")] },
		]);
		expect(fused.map((h) => h.key)).toEqual(["b", "a", "d", "c", "e"]);
		expect(fused[0]?.ranks).toEqual({ index: 2, vector: 2 });
		expect(fused[0]?.sources).toEqual(["index", "vector"]);
		expect(fused[0]?.fused).toBeCloseTo(2 / 62, 10);
	});
	test("the same text under two keys is one hit", () => {
		const fused = fuseRrf([
			{ name: "index", hits: [hit("a", "Use  Bun   ")] },
			{ name: "vector", hits: [hit("zzz", "use bun")] },
		]);
		expect(fused).toHaveLength(1);
		expect(Object.keys(fused[0]?.ranks ?? {})).toEqual(["index", "vector"]);
	});
	test("order is total and deterministic on ties, and the limit applies after fusion", () => {
		const lists = [{ name: "a", hits: [hit("m")] }, { name: "b", hits: [hit("k")] }];
		expect(fuseRrf(lists).map((h) => h.key)).toEqual(["k", "m"]);
		expect(fuseRrf(lists, { limit: 1 })).toHaveLength(1);
	});
	test("weights scale a list's contribution", () => {
		const fused = fuseRrf([{ name: "index", hits: [hit("a")], weight: 0.1 }, { name: "vector", hits: [hit("b")], weight: 1 }]);
		expect(fused.map((h) => h.key)).toEqual(["b", "a"]);
	});
});

describe("NF11 rerankHits", () => {
	const fused = fuseRrf([{ name: "index", hits: [hit("a"), hit("b"), hit("c")] }]);
	test("with no feedback and no recency weight the order is unchanged", () => {
		expect(rerankHits(fused, { utility: () => null, nowMs: 0 }).map((h) => h.key)).toEqual(["a", "b", "c"]);
	});
	test("a high-utility hit overtakes a neighbor and a contradicted one falls", () => {
		const u = new Map([["c", 0.95], ["a", 0.05]]);
		const out = rerankHits(fused, { utility: (h) => u.get(h.key) ?? null, utilityWeight: 4, nowMs: 0 });
		expect(out.map((h) => h.key)).toEqual(["c", "b", "a"]);
		expect(out[0]?.reranked).toBeGreaterThan(out[0]?.fused ?? 0);
	});
	test("the recency prior favors the newer of two otherwise equal hits and ties keep input order", () => {
		const two = fuseRrf([{ name: "x", hits: [hit("old", "o", { createdAt: "2026-01-01T00:00:00Z" })] }, { name: "y", hits: [hit("new", "n", { createdAt: "2026-12-15T00:00:00Z" })] }]);
		const now = Date.parse("2026-12-16T00:00:00Z");
		expect(rerankHits(two, { utility: () => null, recencyWeight: 1, nowMs: now }).map((h) => h.key)).toEqual(["new", "old"]);
		expect(rerankHits(two, { utility: () => null, nowMs: now }).map((h) => h.key)).toEqual(two.map((h) => h.key));
	});
});

describe("NF12 expandQuery", () => {
	test("adds capped, sanitized, new concept terms", () => {
		const r = expandQuery("deploy railway", ["Railway", "Tailscale proxy", "  \u0007 Greptime\n ledger ", "Hindsight", "Anda"]);
		expect(r.added).toEqual(["Tailscale proxy", "Greptime ledger", "Hindsight"]);
		expect(r.query).toBe("deploy railway Tailscale proxy Greptime ledger Hindsight");
	});
	test("no concepts, nothing new, or an overlong result leave the query alone", () => {
		expect(expandQuery("q", [])).toEqual({ query: "q", added: [] });
		expect(expandQuery("deploy railway", ["RAILWAY"])).toEqual({ query: "deploy railway", added: [] });
		expect(expandQuery("x".repeat(235), ["abcdefgh"])).toEqual({ query: "x".repeat(235), added: [] });
	});
});

describe("NF13 SemanticRecallCache", () => {
	const v = [0.9, 0.1, 0.3, 0.7, 0.2, 0.5, 0.4, 0.6];
	const near = v.map((x, i) => x + (i % 2 === 0 ? 0.001 : -0.001));
	const far = [-0.9, 0.5, -0.3, 0.1, 0.8, -0.5, 0.2, -0.6];
	test("buckets are deterministic and a tiny perturbation shares one", () => {
		expect(lshBucket(v)).toBe(lshBucket(v));
		expect(lshBucket(near)).toBe(lshBucket(v));
		expect(cosine(v, near)).toBeGreaterThan(0.999);
	});
	test("a near-identical query hits, a different one misses", () => {
		const c = new SemanticRecallCache<string>();
		c.set("surface:a", v, "g1", "answer", 1000);
		expect(c.get("surface:a", near, "g1", 2000)).toBe("answer");
		expect(c.get("surface:a", far, "g1", 2000)).toBeNull();
	});
	test("another namespace, another generation, or an expired entry misses", () => {
		const c = new SemanticRecallCache<string>({ ttlMs: 1000 });
		c.set("surface:a", v, "g1", "answer", 0);
		expect(c.get("surface:b", v, "g1", 10)).toBeNull();
		expect(c.get("surface:a", v, "g2", 10)).toBeNull();
		c.set("surface:a", v, "g1", "answer", 0);
		expect(c.get("surface:a", v, "g1", 5000)).toBeNull();
		expect(c.size).toBe(0);
	});
	test("a bucket collision below the cosine floor is not a hit, and capacity evicts the oldest", () => {
		const c = new SemanticRecallCache<string>({ capacity: 1, minCosine: 0.9999999 });
		c.set("n", v, "g", "A", 0);
		const wobble = v.map((x, i) => x * (1 + (i === 0 ? 0.02 : 0)));
		if (lshBucket(wobble) === lshBucket(v)) expect(c.get("n", wobble, "g", 1)).toBeNull();
		c.set("n", far, "g", "B", 0);
		expect(c.size).toBe(1);
		expect(c.get("n", v, "g", 1)).toBeNull();
	});
});

describe("NF14 NegativeRecallMemory", () => {
	test("a repeat miss is remembered across spellings, per namespace", () => {
		const m = new NegativeRecallMemory();
		m.remember("s", "How do I   Deploy?", "g1", 0);
		expect(m.has("s", "how do i deploy", "g1", 10)).toBe(true);
		expect(m.has("other", "how do i deploy", "g1", 10)).toBe(false);
	});
	test("a write (generation bump) or the ttl ends it; empty queries are never remembered", () => {
		const m = new NegativeRecallMemory({ ttlMs: 100 });
		m.remember("s", "q", "g1", 0);
		expect(m.has("s", "q", "g2", 10)).toBe(false);
		m.remember("s", "q", "g1", 0);
		expect(m.has("s", "q", "g1", 101)).toBe(false);
		m.remember("s", "  ?! ", "g1", 0);
		expect(m.size).toBe(0);
	});
	test("capacity evicts the oldest", () => {
		const m = new NegativeRecallMemory({ capacity: 2 });
		m.remember("s", "a", "g", 0);
		m.remember("s", "b", "g", 0);
		m.remember("s", "c", "g", 0);
		expect(m.has("s", "a", "g", 1)).toBe(false);
		expect(m.has("s", "c", "g", 1)).toBe(true);
		expect(normalizeQuery("A,  b!")).toBe("a b");
	});
});

describe("NF15 explainOrder", () => {
	test("rows follow the served order, contributions sum to the fused score, and moves are attributed", () => {
		const fused = fuseRrf([{ name: "index", hits: [hit("a"), hit("b"), hit("c")] }, { name: "vector", hits: [hit("c"), hit("a")] }]);
		const served = rerankHits(fused, { utility: (h) => (h.key === "b" ? 0.99 : null), utilityWeight: 10, nowMs: 0 });
		const trace = explainOrder(fused, served);
		expect(trace.order).toEqual(served.map((h) => h.key));
		for (const row of trace.rows) {
			expect(row.contributions.reduce((s, c) => s + c.rrf, 0)).toBeCloseTo(row.fused, 12);
			const original = fused.find((h) => h.key === row.key);
			expect(row.fused).toBeCloseTo(original?.fused ?? -1, 12);
		}
		const b = trace.rows.find((r) => r.key === "b");
		expect(b?.moved).toBeGreaterThan(0);
		expect(trace.rows.reduce((s, r) => s + r.moved, 0)).toBe(0);
	});
	test("without rerank, final equals fused and nothing moved", () => {
		const fused = fuseRrf([{ name: "index", hits: [hit("a"), hit("b")] }]);
		const trace = explainOrder(fused, fused);
		expect(trace.rows.every((r) => r.moved === 0 && Math.abs(r.final - r.fused) < 1e-12)).toBe(true);
	});
});
