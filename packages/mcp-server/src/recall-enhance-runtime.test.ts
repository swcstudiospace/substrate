import { describe, expect, test } from "bun:test";
import type { MergedMemoryResults } from "./memory-search.ts";
import { QdrantPlane, createFakeQdrantPort } from "./planes/qdrant.ts";
import { RecallEnhanceRuntime, type RecallEnhanceDeps } from "./recall-enhance-runtime.ts";
import { loadRecallEnhanceSettings, type RecallEnhanceSettings } from "./recall-enhance.ts";
import type { MemoryEntry } from "./types.ts";
import { ensureBankCollections } from "./vector-collections.ts";

const entry = (id: string, text: string, kind: MemoryEntry["kind"] = "fact", created = "2026-12-01T00:00:00Z"): MemoryEntry =>
	({ id, scope: "global", kind, text, writer: "omp", actor: "agent", trust: "verified", ttl: "forever", created, version: 1, entry_hash: `h-${id}`, needs_reverification: false }) as unknown as MemoryEntry;

const merged = (entries: MemoryEntry[]): MergedMemoryResults => ({ entries, derived: [], degraded: false, notice: "n" });
const ctx = (over: Partial<Parameters<RecallEnhanceRuntime["early"]>[0]> = {}) => ({ namespace: "ns", query: "how to deploy", surface: "omp", scope: undefined, includeSuperseded: false, read: { surface: "omp" }, limit: 10, ...over });

async function rig(settings: Partial<RecallEnhanceSettings>, opts: { concepts?: string[]; utility?: Record<string, number>; epoch?: () => number; vectors?: Record<string, number[]> } = {}) {
	const port = createFakeQdrantPort();
	const plane = new QdrantPlane({ mode: "shadow", port, deadlineMs: 50, breaker: { failureThreshold: 50, openMs: 1000 } });
	await ensureBankCollections(plane, ["decision", "fact", "warning", "handoff", "todo"], { size: 2 });
	const store = new Map<string, MemoryEntry>();
	const embedCalls: string[] = [];
	const vectors = opts.vectors ?? {};
	let epoch = 0;
	const deps: RecallEnhanceDeps = {
		settings: { ...loadRecallEnhanceSettings({}), ...settings },
		qdrant: () => plane,
		embed: async (texts) => {
			embedCalls.push(...texts);
			return texts.map((t) => vectors[t] ?? [1, 0]);
		},
		concepts: async () => opts.concepts ?? [],
		resolveEntries: async (ids) => ids.flatMap((id) => (store.has(id) ? [store.get(id) as MemoryEntry] : [])),
		utilityOfKind: (k) => opts.utility?.[k] ?? null,
		epoch: opts.epoch ?? (() => epoch),
		now: () => 1000,
	};
	const rt = new RecallEnhanceRuntime(deps);
	const put = async (e: MemoryEntry, vector: number[]) => {
		store.set(e.id, e);
		await plane.upsert(`substrate_${e.kind}_v1`, [{ id: `p-${e.id}`, vector, payload: { entry_id: e.id, bank: e.kind } }]);
	};
	return { rt, put, drop: (id: string) => { store.delete(id); }, embedCalls, bump: () => { epoch += 1; }, port };
}

describe("hybrid (NF10)", () => {
	test("shadow serves the caller's answer untouched but counts what it would add", async () => {
		const r = await rig({ hybrid: "shadow" });
		await r.put(entry("v1", "vector only fact"), [1, 0]);
		const base = merged([entry("a", "index fact")]);
		const out = await r.rt.finish({ ...ctx(), vector: null, epoch: "0" }, base);
		expect(out.entries.map((e) => e.id)).toEqual(["a"]);
		expect(r.rt.stats().hybrid).toMatchObject({ mode: "shadow", runs: 1, wouldAdd: 1, added: 0 });
	});
	test("enforce appends vector-only entries after the index entries, deduped, bounded", async () => {
		const r = await rig({ hybrid: "enforce" });
		await r.put(entry("a", "index fact"), [1, 0]);
		for (let i = 0; i < 8; i++) await r.put(entry(`v${i}`, `vector ${i}`), [1, 0.01 * (i + 1)]);
		const out = await r.rt.finish({ ...ctx(), vector: null, epoch: "0" }, merged([entry("a", "index fact")]));
		expect(out.entries[0]?.id).toBe("a");
		expect(out.entries).toHaveLength(1 + 5);
		expect(new Set(out.entries.map((e) => e.id)).size).toBe(out.entries.length);
		expect(r.rt.stats().hybrid.added).toBe(5);
	});
	test("an entry the caller may not see is never resolved, so it is never served", async () => {
		const r = await rig({ hybrid: "enforce" });
		await r.put(entry("hidden", "secret agent row"), [1, 0]);
		const runtime = new RecallEnhanceRuntime({ settings: loadRecallEnhanceSettings({ SUBSTRATE_RECALL_HYBRID: "enforce" }), qdrant: () => null, embed: async () => [[1, 0]], concepts: async () => [], resolveEntries: async () => [], utilityOfKind: () => null, epoch: () => 0, now: () => 0 });
		const out = await runtime.finish({ ...ctx(), vector: null, epoch: "0" }, merged([entry("a", "x")]));
		expect(out.entries.map((e) => e.id)).toEqual(["a"]);
		expect(runtime.stats().hybrid.skipped).toBe(1);
	});
	test("Qdrant off or embedding down leaves the answer as it was", async () => {
		const r = await rig({ hybrid: "enforce" });
		const base = merged([entry("a", "x")]);
		const down = new RecallEnhanceRuntime({ settings: loadRecallEnhanceSettings({ SUBSTRATE_RECALL_HYBRID: "enforce" }), qdrant: () => null, embed: async () => null, concepts: async () => [], resolveEntries: async () => [], utilityOfKind: () => null, epoch: () => 0, now: () => 0 });
		expect((await down.finish({ ...ctx(), vector: null, epoch: "0" }, base)).entries).toEqual(base.entries);
		expect(r.rt.stats().hybrid.mode).toBe("enforce");
	});
});

describe("rerank (NF11) and explain (NF15)", () => {
	test("utility moves a hit up, and the trace attributes the move and matches the served order", async () => {
		const r = await rig({ rerank: true, explain: true }, { utility: { warning: 0.99, fact: 0.01 } });
		const base = merged([entry("a", "first fact", "fact"), entry("b", "second", "fact"), entry("c", "third warning", "warning")]);
		const out = await r.rt.finish({ ...ctx(), vector: null, epoch: "0" }, base);
		expect(out.entries.map((e) => e.id)).toEqual(["c", "a", "b"]);
		expect(out.trace?.order).toEqual(["c", "a", "b"]);
		expect(out.trace?.rows.find((row) => row.key === "c")?.moved).toBe(2);
		expect(r.rt.stats().rerank).toEqual({ runs: 1, moved: 3 });
		expect(r.rt.stats().explain.traces).toBe(1);
	});
	test("duplicate normalized text with hybrid off and rerank on keeps every base entry (NF11)", async () => {
		const r = await rig({ rerank: true });
		const base = merged([entry("a", "Use Bun"), entry("b", "use  bun"), entry("c", "other")]);
		const out = await r.rt.finish({ ...ctx(), vector: null, epoch: "0" }, base);
		expect(out.entries.map((e) => e.id)).toEqual(["a", "b", "c"]);
	});
	test("duplicate normalized text with hybrid on and rerank on keeps every base entry when the vector leg is empty", async () => {
		const r = await rig({ hybrid: "enforce", rerank: true });
		const base = merged([entry("a", "Use Bun"), entry("b", "use  bun"), entry("c", "other")]);
		const out = await r.rt.finish({ ...ctx(), vector: null, epoch: "0" }, base);
		expect(out.entries.map((e) => e.id)).toEqual(["a", "b", "c"]);
	});
	test("duplicate normalized text with hybrid on and rerank on keeps every base entry when vector hits exist", async () => {
		const r = await rig({ hybrid: "enforce", rerank: true });
		await r.put(entry("v1", "vector only fact"), [1, 0]);
		const base = merged([entry("a", "Use Bun"), entry("b", "use  bun"), entry("c", "other")]);
		const out = await r.rt.finish({ ...ctx(), vector: null, epoch: "0" }, base);
		const ids = out.entries.map((e) => e.id);
		expect(ids).toHaveLength(4);
		expect(new Set(ids)).toEqual(new Set(["a", "b", "c", "v1"]));
	});
	test("duplicate normalized text with hybrid on, rerank off and explain traces every served entry", async () => {
		const r = await rig({ hybrid: "enforce", explain: true });
		await r.put(entry("v1", "vector only fact"), [1, 0]);
		const base = merged([entry("a", "Use Bun"), entry("b", "use  bun"), entry("c", "other")]);
		const out = await r.rt.finish({ ...ctx(), vector: null, epoch: "0" }, base);
		expect(out.entries.map((e) => e.id)).toEqual(["a", "b", "c", "v1"]);
		expect(out.trace?.order).toEqual(out.entries.map((e) => e.id));
		expect(out.trace?.rows).toHaveLength(out.entries.length);
	});
	test("no feedback: the order is the caller's order", async () => {
		const r = await rig({ rerank: true });
		const base = merged([entry("a", "1"), entry("b", "2")]);
		expect((await r.rt.finish({ ...ctx(), vector: null, epoch: "0" }, base)).entries.map((e) => e.id)).toEqual(["a", "b"]);
	});
	test("everything off adds nothing and returns the same object", async () => {
		const r = await rig({});
		const base = merged([entry("a", "1")]);
		expect(await r.rt.finish({ ...ctx(), vector: null, epoch: "0" }, base)).toBe(base);
	});
	test("explain alone traces the caller's answer without touching it", async () => {
		const r = await rig({ explain: true });
		const base = merged([entry("a", "1"), entry("b", "2")]);
		const out = await r.rt.finish({ ...ctx(), vector: null, epoch: "0" }, base);
		expect(out.entries.map((e) => e.id)).toEqual(["a", "b"]);
		expect(out.trace?.order).toEqual(["a", "b"]);
		expect(r.rt.stats().explain.traces).toBe(1);
	});
});

describe("expansion (NF12)", () => {
	test("the vector leg embeds the expanded query; Nexus down embeds the original", async () => {
		const a = await rig({ hybrid: "shadow", expand: true }, { concepts: ["Tailscale proxy"] });
		await a.rt.finish({ ...ctx(), vector: null, epoch: "0" }, merged([]));
		expect(a.embedCalls).toEqual(["how to deploy Tailscale proxy"]);
		expect(a.rt.stats().expand).toEqual({ runs: 1, termsAdded: 1 });
		const b = await rig({ hybrid: "shadow", expand: true }, { concepts: [] });
		await b.rt.finish({ ...ctx(), vector: null, epoch: "0" }, merged([]));
		expect(b.embedCalls).toEqual(["how to deploy"]);
	});
});

describe("semantic cache (NF13) and negative memory (NF14)", () => {
	test("a near-identical query is served from cache; a write (epoch bump) misses; another namespace misses", async () => {
		const r = await rig({ semanticCache: true });
		const first = await r.rt.early(ctx());
		expect(first.served).toBeNull();
		// The cached entry is still servable: a hit is re-checked against the index before it is returned.
		await r.put(entry("a", "cached answer"), [1, 0]);
		const answer = merged([entry("a", "cached answer")]);
		if (first.served === null) r.rt.remember(first.context, answer);
		const again = await r.rt.early(ctx({ query: "how to deploy?" }));
		expect(again.served).toMatchObject({ entries: [{ id: "a" }], degraded: false });
		expect((await r.rt.early(ctx({ namespace: "other-surface" }))).served).toBeNull();
		r.bump();
		expect((await r.rt.early(ctx())).served).toBeNull();
		expect(r.rt.stats().semanticCache).toMatchObject({ hits: 1 });
	});
	test("a cached entry the caller can no longer be served (expired, superseded, hidden) is a miss, not a stale hit", async () => {
		const r = await rig({ semanticCache: true });
		const first = await r.rt.early(ctx());
		await r.put(entry("a", "cached answer"), [1, 0]);
		if (first.served === null) r.rt.remember(first.context, merged([entry("a", "cached answer")]));
		expect((await r.rt.early(ctx())).served).not.toBeNull();
		r.drop("a");
		expect((await r.rt.early(ctx())).served).toBeNull();
		expect(r.rt.stats().semanticCache).toMatchObject({ hits: 1, misses: 2 });
	});
	test("an empty answer is remembered and a repeat skips the fan-out until a write", async () => {
		const r = await rig({ negative: true });
		const first = await r.rt.early(ctx());
		if (first.served === null) r.rt.remember(first.context, merged([]));
		const repeat = await r.rt.early(ctx({ query: "How to   deploy!" }));
		expect(repeat.served).toMatchObject({ entries: [], derived: [], degraded: false });
		r.bump();
		expect((await r.rt.early(ctx())).served).toBeNull();
		expect(r.rt.stats().negative).toMatchObject({ hits: 1, remembered: 1 });
	});
	test("a degraded or non-empty answer is never remembered as a miss", async () => {
		const r = await rig({ negative: true });
		const first = await r.rt.early(ctx());
		if (first.served === null) {
			r.rt.remember(first.context, { ...merged([]), degraded: true });
			r.rt.remember(first.context, merged([entry("a", "x")]));
		}
		expect(r.rt.stats().negative.remembered).toBe(0);
		expect((await r.rt.early(ctx())).served).toBeNull();
		const sem = await rig({ semanticCache: true });
		const s1 = await sem.rt.early(ctx());
		if (s1.served === null) sem.rt.remember(s1.context, { ...merged([entry("a", "x")]), degraded: true });
		expect((await sem.rt.early(ctx())).served).toBeNull();
	});
	test("everything off: early proceeds with no embedding and remember stores nothing", async () => {
		const r = await rig({});
		const out = await r.rt.early(ctx());
		expect(out.served).toBeNull();
		expect(r.embedCalls).toEqual([]);
		expect(r.rt.stats().semanticCache.size + r.rt.stats().negative.size).toBe(0);
	});
});
