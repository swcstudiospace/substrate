/**
 * The embedding service: the real TEI client over a fake server, behind the real read-through cache over a fake
 * Redis. The assertions are about what reaches TEI and what reaches Redis: which texts were sent, which keys were
 * written with which TTL, and that no cache failure ever changes the answer.
 */
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import type { PlaneFetch } from "@substrate/observability";
import { ReadThroughCache, type CacheRedis } from "./cache.ts";
import type { TeiConfig } from "./config.ts";
import { createEmbeddingService, decodeVector, embeddingDigest, encodeVector, type EmbeddingCacheStore, type EmbeddingResult } from "./embed.ts";
import { MAX_TEXTS_PER_CALL, MAX_TEXT_CHARS, createTeiClient, type TeiClient } from "./planes/tei.ts";
import { createEmbedRouter } from "./embed-router.ts";
import { defined } from "./test-support.ts";

const TTL = 1234;
const PINNED: TeiConfig = { url: "http://tei.test:8080", timeoutMs: 10_000, batch: 32, model: "test-model", dim: 4 };
const UNPINNED: TeiConfig = { url: "http://tei.test:8080", timeoutMs: 10_000, batch: 32 };

class FakeRedis implements CacheRedis {
	readonly values = new Map<string, string>();
	readonly sets: Array<{ key: string; ttl: number }> = [];
	mgets = 0;
	fail = false;

	async get(key: string): Promise<string | null> {
		if (this.fail) throw new Error("connect refused");
		return this.values.get(key) ?? null;
	}

	async mget(keys: readonly string[]): Promise<Array<string | null>> {
		this.mgets += 1;
		if (this.fail) throw new Error("connect refused");
		return keys.map((key) => this.values.get(key) ?? null);
	}

	async set(key: string, value: string, ttlSeconds: number): Promise<void> {
		if (this.fail) throw new Error("connect refused");
		this.values.set(key, value);
		this.sets.push({ key, ttl: ttlSeconds });
	}

	async incr(): Promise<number> {
		return 1;
	}
}

function inputsOf(raw: unknown): string[] {
	const body: unknown = typeof raw === "string" ? JSON.parse(raw) : null;
	if (body !== null && typeof body === "object" && "inputs" in body && Array.isArray(body.inputs)) {
		return body.inputs.filter((entry): entry is string => typeof entry === "string");
	}
	return [];
}

interface FakeTei {
	/** The texts of every `/embed` request, in order. */
	embeds: string[][];
	state: { embedStatus: number };
	fetch: PlaneFetch;
}

/** A fake TEI. Vectors are not round numbers, so a Float32 round trip is a real test. */
function fakeTei(options: { model?: string; dim?: number } = {}): FakeTei {
	const dim = options.dim ?? 4;
	const embeds: string[][] = [];
	const state = { embedStatus: 200 };
	const fetchImpl: PlaneFetch = async (input, init) => {
		const path = new URL(String(input)).pathname;
		if (path === "/info") return Response.json({ model_id: options.model ?? "test-model", max_client_batch_size: 64 });
		if (path === "/health") return new Response("", { status: 200 });
		if (path === "/embed") {
			if (state.embedStatus !== 200) return new Response("", { status: state.embedStatus });
			const inputs = inputsOf(init?.body);
			embeds.push(inputs);
			return Response.json(inputs.map((text) => Array.from({ length: dim }, (_, index) => (text.length + index) / 7)));
		}
		return new Response("", { status: 404 });
	};
	return { embeds, state, fetch: fetchImpl };
}

function serviceOf(
	config: TeiConfig | null,
	tei: FakeTei,
	redis: FakeRedis,
	options: { cacheEnabled?: boolean; cache?: EmbeddingCacheStore | null } = {},
) {
	const client = createTeiClient(config, { fetch: tei.fetch, sleep: async () => {}, random: () => 0.5 });
	const cache = options.cache === undefined ? new ReadThroughCache({ redis, enabled: true, log: () => {} }) : options.cache;
	return createEmbeddingService({ client, cache, cacheEnabled: options.cacheEnabled ?? true, ttlS: TTL });
}

function vectorsOf(result: EmbeddingResult): Float32Array[] {
	if (!result.ok) throw new Error(`embed failed: ${result.reason}`);
	return result.vectors;
}

describe("EmbeddingService with the cache off", () => {
	test("every call goes to TEI and nothing reaches Redis", async () => {
		const tei = fakeTei();
		const redis = new FakeRedis();
		const service = serviceOf(PINNED, tei, redis, { cacheEnabled: false });
		await service.embed(["a"]);
		await service.embed(["a"]);
		expect(tei.embeds).toEqual([["a"], ["a"]]);
		expect(redis.mgets).toBe(0);
		expect(redis.sets).toEqual([]);
	});

	test("with no cache store at all it is the client", async () => {
		const tei = fakeTei();
		const service = serviceOf(PINNED, tei, new FakeRedis(), { cache: null });
		expect(vectorsOf(await service.embed(["a", "bb"]))).toHaveLength(2);
		expect(tei.embeds).toEqual([["a", "bb"]]);
	});

	test("an unconfigured service answers not-configured and touches neither TEI nor Redis", async () => {
		const tei = fakeTei();
		const redis = new FakeRedis();
		const service = serviceOf(null, tei, redis);
		expect(await service.embed(["a"])).toEqual({ ok: false, reason: "not-configured" });
		expect(tei.embeds).toEqual([]);
		expect(redis.mgets).toBe(0);
		expect(redis.sets).toEqual([]);
	});
});

describe("EmbeddingService with the cache on", () => {
	test("a miss embeds and stores under the sha256 key with the TTL, and the next call is a hit that sends nothing", async () => {
		const tei = fakeTei();
		const redis = new FakeRedis();
		const service = serviceOf(PINNED, tei, redis);
		const first = vectorsOf(await service.embed(["alpha"]));
		const key = `substrate:v1:emb:${createHash("sha256").update("test-model\nalpha").digest("hex")}`;
		expect(redis.sets).toEqual([{ key, ttl: TTL }]);
		const stored: unknown = JSON.parse(defined(redis.values.get(key)));
		expect(stored).toEqual({ v: { dim: 4, b64: Buffer.from(defined(first[0]).buffer).toString("base64") } });
		const second = vectorsOf(await service.embed(["alpha"]));
		expect(tei.embeds).toEqual([["alpha"]]);
		expect(second[0]).toEqual(first[0]);
	});

	test("a partial hit embeds only the misses, in one batch, and answers in the caller's order", async () => {
		const tei = fakeTei();
		const redis = new FakeRedis();
		const service = serviceOf(PINNED, tei, redis);
		await service.embed(["a", "b"]);
		const answered = vectorsOf(await service.embed(["a", "ccc", "b", "dddd"]));
		expect(tei.embeds).toEqual([["a", "b"], ["ccc", "dddd"]]);
		expect(answered.map((vector) => Math.round(defined(vector[0]) * 7))).toEqual([1, 3, 1, 4]);
		const fresh = vectorsOf(await createEmbeddingService({ client: createTeiClient(PINNED, { fetch: fakeTei().fetch }), cache: null, cacheEnabled: false, ttlS: TTL }).embed(["a", "ccc", "b", "dddd"]));
		expect(answered).toEqual(fresh);
	});

	test("a text repeated inside one call is embedded once", async () => {
		const tei = fakeTei();
		const service = serviceOf(PINNED, tei, new FakeRedis());
		const answered = vectorsOf(await service.embed(["x", "yy", "x"]));
		expect(tei.embeds).toEqual([["x", "yy"]]);
		expect(answered).toHaveLength(3);
		expect(answered[0]).toEqual(answered[2]);
	});

	test("every write carries the TTL, however many are written", async () => {
		const tei = fakeTei();
		const redis = new FakeRedis();
		const service = serviceOf(PINNED, tei, redis);
		await service.embed(Array.from({ length: 70 }, (_, index) => `text-${index}`));
		expect(redis.sets).toHaveLength(70);
		expect(redis.sets.every((entry) => entry.ttl === TTL)).toBe(true);
		expect(new Set(redis.sets.map((entry) => entry.key)).size).toBe(70);
	});

	test("the key names the model: another model never reads these vectors", async () => {
		const redis = new FakeRedis();
		await serviceOf(PINNED, fakeTei(), redis).embed(["alpha"]);
		const other = fakeTei({ model: "other-model" });
		await serviceOf({ ...PINNED, model: "other-model" }, other, redis).embed(["alpha"]);
		expect(other.embeds).toEqual([["alpha"]]);
		expect(redis.sets).toHaveLength(2);
		expect(embeddingDigest("test-model", "alpha")).not.toBe(embeddingDigest("other-model", "alpha"));
	});

	test("with neither pin set, the first call reads nothing (the key needs the model), still writes, and the second call hits", async () => {
		const tei = fakeTei();
		const redis = new FakeRedis();
		const service = serviceOf(UNPINNED, tei, redis);
		await service.embed(["alpha"]);
		expect(redis.mgets).toBe(0);
		expect(redis.sets).toHaveLength(1);
		await service.embed(["alpha"]);
		expect(redis.mgets).toBe(1);
		expect(tei.embeds).toEqual([["alpha"]]);
	});

	test("a failed TEI call returns its reason and writes nothing", async () => {
		const tei = fakeTei();
		tei.state.embedStatus = 422;
		const redis = new FakeRedis();
		const service = serviceOf(PINNED, tei, redis);
		expect(await service.embed(["a", "b"])).toEqual({ ok: false, reason: "input-refused" });
		expect(redis.sets).toEqual([]);
	});

	test("texts that differ only past the length bound share one entry", async () => {
		const tei = fakeTei();
		const service = serviceOf(PINNED, tei, new FakeRedis());
		const base = "x".repeat(MAX_TEXT_CHARS);
		const answered = vectorsOf(await service.embed([`${base}1`, `${base}2`]));
		expect(tei.embeds).toHaveLength(1);
		expect(defined(tei.embeds[0])).toHaveLength(1);
		expect(answered).toHaveLength(2);
	});
});

describe("a cache that misbehaves never changes the answer", () => {
	test("a dead Redis falls through on read and on write", async () => {
		const tei = fakeTei();
		const redis = new FakeRedis();
		redis.fail = true;
		const service = serviceOf(PINNED, tei, redis);
		const answered = vectorsOf(await service.embed(["a", "bb"]));
		expect(answered).toHaveLength(2);
		expect(tei.embeds).toEqual([["a", "bb"]]);
		expect(redis.values.size).toBe(0);
	});

	test("a cache store that throws is treated as a miss and a refused write", async () => {
		const tei = fakeTei();
		const throwing: EmbeddingCacheStore = {
			peekMany: async () => {
				throw new Error("boom");
			},
			putEntry: async () => {
				throw new Error("boom");
			},
		};
		const answered = vectorsOf(await serviceOf(PINNED, tei, new FakeRedis(), { cache: throwing }).embed(["a"]));
		expect(answered).toHaveLength(1);
		expect(tei.embeds).toEqual([["a"]]);
	});

	test("a corrupt entry, one of the wrong shape and one of another dimension are misses, and are replaced by a good one", async () => {
		const tei = fakeTei();
		const redis = new FakeRedis();
		const service = serviceOf(PINNED, tei, redis);
		const keyOf = (text: string) => `substrate:v1:emb:${embeddingDigest("test-model", text)}`;
		const threeValues = Buffer.from(new Float32Array([1, 2, 3]).buffer).toString("base64");
		redis.values.set(keyOf("torn"), '{"v":{"dim":4,"b64":"AAAA"}}');
		redis.values.set(keyOf("alien"), '{"v":"not a vector"}');
		redis.values.set(keyOf("wide"), JSON.stringify({ v: { dim: 3, b64: threeValues } }));
		const answered = vectorsOf(await service.embed(["torn", "alien", "wide"]));
		expect(tei.embeds).toEqual([["torn", "alien", "wide"]]);
		expect(answered.every((vector) => vector.length === 4)).toBe(true);
		const again = vectorsOf(await service.embed(["torn", "alien", "wide"]));
		expect(tei.embeds).toHaveLength(1);
		expect(again).toEqual(answered);
	});
});

describe("the stored vector", () => {
	test("round-trips exactly, and is refused for another dimension or a wrong byte count", () => {
		const vector = new Float32Array([0.1, -0.25, 3.5, 1e-7]);
		const stored = encodeVector(vector);
		expect(stored.dim).toBe(4);
		expect(decodeVector(stored, 4)).toEqual(vector);
		expect(decodeVector(stored, 3)).toBeNull();
		expect(decodeVector({ dim: 4, b64: Buffer.from(new Uint8Array(15)).toString("base64") }, 4)).toBeNull();
	});

	test("a view with an offset encodes only its own bytes", () => {
		const backing = new Float32Array([9, 9, 1, 2, 9]);
		const view = backing.subarray(2, 4);
		expect(decodeVector(encodeVector(view), 2)).toEqual(new Float32Array([1, 2]));
	});

	test("the digest is the sha256 of the model, a newline and the text", () => {
		expect(embeddingDigest("m", "t")).toBe(createHash("sha256").update("m\nt").digest("hex"));
	});
});

describe("the input limit does not depend on the cache", () => {
	test("more texts than one call takes are input-refused with the cache on or off, even when every text is cached, and nothing is read or sent", async () => {
		const many = Array.from({ length: MAX_TEXTS_PER_CALL + 1 }, () => "x");
		for (const cacheEnabled of [true, false]) {
			const tei = fakeTei();
			const redis = new FakeRedis();
			const service = serviceOf(PINNED, tei, redis, { cacheEnabled });
			// Warm the cache so that, once duplicates are removed, a single cached text would answer the whole call.
			expect((await service.embed(["x"])).ok).toBe(true);
			const mgets = redis.mgets;
			const sent = tei.embeds.length;
			expect(await service.embed(many)).toEqual({ ok: false, reason: "input-refused" });
			expect(redis.mgets).toBe(mgets);
			expect(tei.embeds).toHaveLength(sent);
		}
	});

	test("exactly the limit is accepted with the cache on", async () => {
		const service = serviceOf(PINNED, fakeTei(), new FakeRedis());
		const result = await service.embed(Array.from({ length: MAX_TEXTS_PER_CALL }, () => "x"));
		expect(result.ok && result.vectors).toHaveLength(MAX_TEXTS_PER_CALL);
	});
});

describe("vectors that are not finite are never served or stored", () => {
	const NAN_BYTES = Buffer.from(new Float32Array([1, Number.NaN, 3, 4]).buffer).toString("base64");

	test("decodeVector refuses bytes of the right length that hold NaN or an infinity", () => {
		for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
			const b64 = Buffer.from(new Float32Array([1, bad, 3, 4]).buffer).toString("base64");
			expect(decodeVector({ dim: 4, b64 }, 4)).toBeNull();
		}
	});

	test("a cached NaN entry is a miss through the real cache: the text is embedded again and the entry replaced by a finite one", async () => {
		const tei = fakeTei();
		const redis = new FakeRedis();
		const service = serviceOf(PINNED, tei, redis);
		const key = `substrate:v1:emb:${embeddingDigest("test-model", "a")}`;
		redis.values.set(key, JSON.stringify({ v: { dim: 4, b64: NAN_BYTES } }));
		const answered = vectorsOf(await service.embed(["a"]));
		expect(tei.embeds).toEqual([["a"]]);
		expect(answered[0]?.every((value) => Number.isFinite(value))).toBe(true);
		const again = vectorsOf(await service.embed(["a"]));
		expect(tei.embeds).toHaveLength(1);
		expect(again).toEqual(answered);
	});

	test("a store that hands back a NaN entry as a hit is still not served", async () => {
		const tei = fakeTei();
		const lying: EmbeddingCacheStore = {
			peekMany: async <T>(_klass: string, digests: readonly string[]) => digests.map((): T | null => ({ dim: 4, b64: NAN_BYTES }) as T),
			putEntry: async () => true,
		};
		const answered = vectorsOf(await serviceOf(PINNED, tei, new FakeRedis(), { cache: lying }).embed(["a"]));
		expect(tei.embeds).toEqual([["a"]]);
		expect(answered[0]?.every((value) => Number.isFinite(value))).toBe(true);
	});

	test("a fresh 1e100 is finite as a double but Infinity as a float: bad-response, and nothing is cached", async () => {
		const redis = new FakeRedis();
		const huge: PlaneFetch = async (input) => {
			const path = new URL(String(input)).pathname;
			if (path === "/info") return Response.json({ model_id: "test-model", max_client_batch_size: 64 });
			return new Response("[[1,1e100,3,4]]", { status: 200 });
		};
		const client = createTeiClient(PINNED, { fetch: huge, sleep: async () => {}, random: () => 0.5 });
		const cache = new ReadThroughCache({ redis, enabled: true, log: () => {} });
		const service = createEmbeddingService({ client, cache, cacheEnabled: true, ttlS: TTL });
		expect(await service.embed(["a"])).toEqual({ ok: false, reason: "bad-response" });
		expect(redis.sets).toEqual([]);
	});
});

describe("provenance: every answer names where its vectors came from (SB-2)", () => {
	test("a miss through a bare client is stamped with the client's plane (local by default)", async () => {
		const tei = fakeTei();
		const service = serviceOf(PINNED, tei, new FakeRedis(), { cacheEnabled: false });
		const answer = await service.embed(["a"]);
		expect(answer.ok && answer.plane).toBe("local");
	});

	test("a bare client can stand for the tailnet plane when the wiring says so", async () => {
		const tei = fakeTei();
		const client = createTeiClient(PINNED, { fetch: tei.fetch, sleep: async () => {}, random: () => 0.5 });
		const service = createEmbeddingService({ client, cache: null, cacheEnabled: false, ttlS: TTL, clientPlane: "tailnet" });
		const answer = await service.embed(["a"]);
		expect(answer.ok && answer.plane).toBe("tailnet");
	});

	test("an all-hit answer is stamped cache; a partial hit is mixed; a fresh miss keeps the serving plane", async () => {
		const tei = fakeTei();
		const redis = new FakeRedis();
		const service = serviceOf(PINNED, tei, redis);
		const first = await service.embed(["a", "b"]);
		expect(first.ok && first.plane).toBe("local");
		const second = await service.embed(["a", "b"]);
		expect(second.ok && second.plane).toBe("cache");
		const third = await service.embed(["a", "ccc"]);
		expect(third.ok && third.plane).toBe("mixed");
	});

	test("a stamp the client itself set wins over the wiring default", async () => {
		const stamping: TeiClient = {
			configured: true,
			embed: async (texts) => ({ ok: true, vectors: texts.map(() => new Float32Array(4)), model: "test-model", dim: 4, plane: "tailnet" }),
			info: async () => ({ ok: false, reason: "not-configured" }),
			health: async () => ({ ok: false, reason: "not-configured" }),
			probe: async () => ({ ok: false, reason: "not-configured" }),
			snapshot: () => ({ model: "test-model", observedModel: null, modelSource: "pinned", dim: 4, lastLatencyMs: null }),
		};
		const service = createEmbeddingService({ client: stamping, cache: null, cacheEnabled: false, ttlS: TTL });
		const answer = await service.embed(["a"]);
		expect(answer.ok && answer.plane).toBe("tailnet");
	});

	test("planes() is empty for a bare client and passes a router's snapshot through", async () => {
		const bare = serviceOf(PINNED, fakeTei(), new FakeRedis(), { cacheEnabled: false });
		expect(bare.planes()).toEqual([]);
		const router = createEmbedRouter({ members: [{ plane: "local", client: createTeiClient(PINNED, { fetch: fakeTei().fetch }) }] });
		const service = createEmbeddingService({ client: router, cache: null, cacheEnabled: false, ttlS: TTL });
		const planes = service.planes();
		expect(planes).toHaveLength(1);
		expect(planes[0]).toMatchObject({ plane: "local", configured: true, state: "unknown" });
		const answer = await service.embed(["a"]);
		expect(answer.ok && answer.plane).toBe("local");
	});
});
