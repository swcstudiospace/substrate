/**
 * Wave B service wiring at the service seam (docs/anda-roadmap.md): `memory_search` composes through
 * the nexus behind `SUBSTRATE_ANDA_RECALL` — shadow records and serves nothing extra, enforce serves
 * the composed nexus hits as derived hits — against the recording {@link AndaFake}. No index, no
 * ledger: the composition's evidence row has nowhere to persist here, so what is asserted is the
 * served reply and the wiring's own stats.
 */
import { describe, expect, test } from "bun:test";
import { AndaFake } from "./anda-fake.ts";
import { HindsightFake } from "./hindsight-fake.ts";
import { type CacheRedis, ReadThroughCache } from "./cache.ts";
import { loadConfig } from "./config.ts";
import { loadExtraPlaneSettings } from "./planes/plane-settings.ts";
import { Substrate } from "./service.ts";
import { defined } from "./test-support.ts";

function substrateOver(fake: AndaFake, mode: string): Substrate {
	return new Substrate(loadConfig({ ANDA_NEXUS_URL: "http://127.0.0.1:8399", SUBSTRATE_ANDA: mode }), {
		index: null,
		greptime: null,
		andaFetch: fake.fetch,
	});
}

describe("memory_search Anda composition (Wave B)", () => {
	test("shadow composes and records the run, and the served reply gains nothing", async () => {
		const fake = new AndaFake();
		fake.seed("sub-unattributed", "Deploys happen on Fridays.");
		const substrate = substrateOver(fake, "shadow");
		const reply = await substrate.searchMemory("deploys happen", undefined, 10, false, "unattributed");
		expect(reply.derived).toEqual([]);
		expect(reply.entries).toEqual([]);
		const stats = substrate.andaStats();
		expect(stats).not.toBeNull();
		expect(stats?.recallMode).toBe("shadow");
		expect(stats?.lastRun).not.toBeNull();
		expect(fake.requests.some((request) => request.path === "/kip")).toBe(true);
	});

	test("enforce serves the composed nexus hits as derived hits", async () => {
		const fake = new AndaFake();
		fake.seed("sub-unattributed", "Deploys happen on Fridays.");
		const substrate = substrateOver(fake, "enforce");
		const reply = await substrate.searchMemory("deploys happen", undefined, 10, false, "unattributed");
		const andaHits = reply.derived.filter((hit) => hit.bank === "anda");
		expect(andaHits.length).toBeGreaterThan(0);
		expect(andaHits[0]?.text).toContain("Deploys happen on Fridays.");
		expect(andaHits[0]?.derived).toBe(true);
	});

	test("the feature off constructs no wiring and the reply is the plain one", async () => {
		const fake = new AndaFake();
		const substrate = substrateOver(fake, "off");
		expect(substrate.andaStats()).toBeNull();
		const reply = await substrate.searchMemory("deploys happen", undefined, 10, false, "unattributed");
		expect(reply.derived).toEqual([]);
		expect(fake.requests).toEqual([]);
	});
});

describe("memory_search Anda composition (phase 136)", () => {
	test("XFD-77: a memory Hindsight serves that the Nexus also returns keeps both planes' provenance", async () => {
		const saved = { url: process.env.HINDSIGHT_URL, key: process.env.HINDSIGHT_API_KEY, banks: process.env.HINDSIGHT_BANKS };
		Object.assign(process.env, { HINDSIGHT_URL: "http://fake", HINDSIGHT_API_KEY: "test-bearer", HINDSIGHT_BANKS: "sub-cursor" });
		try {
			const anda = new AndaFake();
			anda.seed("sub-cursor", "Deploys happen on Fridays.");
			const hindsight = new HindsightFake();
			hindsight.seed("sub-cursor", [{ id: "h1", text: "Deploys happen on Fridays.", document_id: "mwd_h1", tags: ["cursor"], metadata: {}, score: 0.9 }]);
			const substrate = new Substrate(loadConfig({ ANDA_NEXUS_URL: "http://127.0.0.1:8399", SUBSTRATE_ANDA: "enforce" }), { index: null, greptime: null, andaFetch: anda.fetch, hindsightFetch: hindsight.fetch });
			const reply = await substrate.searchMemory("deploys happen", undefined, 10, false, "cursor");
			expect(reply.derived.map((hit) => hit.id)).toEqual(["h1"]);
			expect(reply.recall_provenance?.map(({ id, sources }) => ({ id, planes: sources.map((source) => source.plane).sort() }))).toEqual([{ id: "h1", planes: ["anda", "hindsight"] }]);
		} finally {
			for (const [name, value] of [["HINDSIGHT_URL", saved.url], ["HINDSIGHT_API_KEY", saved.key], ["HINDSIGHT_BANKS", saved.banks]] as const) {
				if (value === undefined) delete process.env[name];
				else process.env[name] = value;
			}
		}
	});

	test("XFD-72: a hung Nexus is cut at the recall deadline, not held until the client timeout", async () => {
		const hung: typeof fetch = ((_input: Parameters<typeof fetch>[0], init?: RequestInit) =>
			new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)))) as typeof fetch;
		const substrate = new Substrate(loadConfig({ ANDA_NEXUS_URL: "http://127.0.0.1:8399", SUBSTRATE_ANDA: "enforce", SUBSTRATE_ANDA_TIMEOUT_MS: "60000" }), { index: null, greptime: null, andaFetch: hung });
		const started = performance.now();
		const reply = await substrate.searchMemory("deploys happen", undefined, 10, false, "unattributed");
		expect(performance.now() - started).toBeLessThan(15_000);
		expect(reply.derived).toEqual([]);
	}, 20_000);
});

describe("recall freshness weighting (XFD-78)", () => {
	const REPO = "swcstudiospace/agent-substrate";
	const SHARED = "Deploys happen on Fridays.";

	/** One search where LightRAG returns a chunk Hindsight also serves and one chunk of its own, with `ageMs` of unreflected change (null: none). */
	async function search(ageMs: number | null) {
		const saved = { url: process.env.HINDSIGHT_URL, key: process.env.HINDSIGHT_API_KEY, banks: process.env.HINDSIGHT_BANKS };
		Object.assign(process.env, { HINDSIGHT_URL: "http://fake", HINDSIGHT_API_KEY: "test-bearer", HINDSIGHT_BANKS: "sub-cursor" });
		try {
			const hindsight = new HindsightFake();
			hindsight.seed("sub-cursor", [{ id: "h1", text: SHARED, document_id: "mwd_h1", tags: ["cursor"], metadata: {}, score: 0.9 }]);
			const substrate = new Substrate(loadConfig({ ANDA_NEXUS_URL: "http://127.0.0.1:8399", SUBSTRATE_ANDA: "enforce", LIGHTRAG_URL: "http://lightrag.test", LIGHTRAG_API_KEY: "k" }), {
				index: null,
				greptime: null,
				andaFetch: new AndaFake().fetch,
				hindsightFetch: hindsight.fetch,
				lightragFetch: async () => Response.json({ data: { chunks: [{ content: SHARED, score: 0.8 }, { content: "The release train leaves on Mondays.", score: 0.8 }] } }),
			});
			if (ageMs !== null) substrate.ingestLagTracker.noteChange(REPO, new Date(Date.now() - ageMs).toISOString());
			return await substrate.searchMemory("deploys happen", undefined, 10, false, "cursor", undefined, REPO);
		} finally {
			for (const [name, value] of [["HINDSIGHT_URL", saved.url], ["HINDSIGHT_API_KEY", saved.key], ["HINDSIGHT_BANKS", saved.banks]] as const) {
				if (value === undefined) delete process.env[name];
				else process.env[name] = value;
			}
		}
	}

	type Reply = Awaited<ReturnType<typeof search>>;
	const lightragScore = (reply: Reply) => defined(reply.derived.find((hit) => hit.bank === "lightrag")).score;
	const lightragProvenance = (reply: Reply) => defined(reply.recall_provenance?.flatMap((entry) => entry.sources).find((source) => source.plane === "lightrag"));

	test("a change waiting two days down-weights the LightRAG hit and flags it stale; with nothing waiting it is neither", async () => {
		const fresh = await search(null);
		const stale = await search(2 * 86_400_000);
		expect(lightragProvenance(fresh)).not.toHaveProperty("stale");
		expect(lightragProvenance(stale).stale).toBe(true);
		expect(defined(lightragScore(stale))).toBeLessThan(defined(lightragScore(fresh)));
	});
});

describe("the recall router over memory_search (XFD-65)", () => {
	const tripAnda = (substrate: Substrate): void => {
		const breaker = defined(substrate.planes.gate("anda").breaker);
		for (let i = 0; i < substrate.config.breaker.failureThreshold; i += 1) breaker.onFailure("anda 503");
	};

	test("router on: a Nexus whose breaker is open is skipped with its reason and never called, then asked again once it is closed", async () => {
		const fake = new AndaFake();
		fake.seed("sub-unattributed", "Deploys happen on Fridays.");
		const substrate = substrateOver(fake, "enforce");
		await substrate.startExtraPlanes(loadExtraPlaneSettings({ SUBSTRATE_DATAPLANE_ROUTER: "on" }));
		tripAnda(substrate);
		const down = await substrate.searchMemory("deploys happen", undefined, 10, false, "unattributed");
		expect(down.skipped_stores).toEqual([{ store: "lightrag", reason: "unconfigured" }, { store: "anda", reason: "unavailable" }]);
		expect(down.derived).toEqual([]);
		expect(fake.requests).toEqual([]);
		defined(substrate.planes.gate("anda").breaker).onSuccess();
		const up = await substrate.searchMemory("deploys happen", undefined, 10, false, "unattributed");
		expect(up.skipped_stores).toEqual([{ store: "lightrag", reason: "unconfigured" }]);
		expect(up.derived.map((hit) => hit.bank)).toContain("anda");
		expect(up.derived.every((hit) => hit.id !== "" && hit.derived)).toBe(true);
	});

	test("an answer that skipped a store for an outage is not cached; one that only lacks an unconfigured store is", async () => {
		const values = new Map<string, string>();
		const redis: CacheRedis = {
			get: async (key) => values.get(key) ?? null,
			set: async (key, value) => void values.set(key, value),
			incr: async (key) => {
				const next = Number(values.get(key) ?? "0") + 1;
				values.set(key, String(next));
				return next;
			},
		};
		const fake = new AndaFake();
		fake.seed("sub-unattributed", "Deploys happen on Fridays.");
		const substrate = new Substrate(loadConfig({ ANDA_NEXUS_URL: "http://127.0.0.1:8399", SUBSTRATE_ANDA: "enforce" }), { index: null, greptime: null, andaFetch: fake.fetch, cache: new ReadThroughCache({ redis, enabled: true, log: () => {} }) });
		await substrate.startExtraPlanes(loadExtraPlaneSettings({ SUBSTRATE_DATAPLANE_ROUTER: "on" }));
		const ask = () => substrate.searchMemory("deploys happen", undefined, 10, false, "unattributed");
		tripAnda(substrate);
		expect((await ask()).skipped_stores).toContainEqual({ store: "anda", reason: "unavailable" });
		defined(substrate.planes.gate("anda").breaker).onSuccess();
		expect((await ask()).derived).not.toEqual([]);
		const asked = fake.requests.length;
		expect((await ask()).skipped_stores).toEqual([{ store: "lightrag", reason: "unconfigured" }]);
		expect(fake.requests).toHaveLength(asked);
	});

	test("router off: the answer names no skipped store", async () => {
		const substrate = substrateOver(new AndaFake(), "enforce");
		tripAnda(substrate);
		expect(await substrate.searchMemory("deploys happen", undefined, 10, false, "unattributed")).not.toHaveProperty("skipped_stores");
	});
});
