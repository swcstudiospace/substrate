/**
 * Loop hotstate cache (Phase 4, unit U1): frontier hints with event
 * invalidation, staleness ages, flush proof, and gate/presence TTL semantics
 * over a fake `CacheLike` with a fake clock. No server, no Redis.
 */
import { describe, expect, test } from "bun:test";
import type { Frontier } from "../../graph/src/frontier.ts";
import {
	cacheFrontier,
	frontierCacheKey,
	frontierInvalidator,
	gatePendingKey,
	onLoopTransition,
	presenceKey,
	readFrontierCache,
	readGatePending,
	readPresence,
	refreshPresence,
	setGatePending,
	setPresence,
	type CacheLike,
} from "./loop-hotstate.ts";

const T0 = 1_000_000;

const FRONTIER: Frontier = {
	ready: ["a"],
	blocked: [{ node: "b", blockers: [{ node: "c", state: "running", ageMs: 42 }] }],
	terminal: ["d"],
};

/** An in-memory `CacheLike` whose TTL expiry follows a fake clock in ms. `flush()` deletes every key. */
class FakeHotCache implements CacheLike {
	readonly values = new Map<string, string>();
	readonly expiresAt = new Map<string, number>();
	nowMs = T0;

	private live(key: string): boolean {
		const at = this.expiresAt.get(key);
		if (at === undefined) return this.values.has(key);
		if (at <= this.nowMs) {
			this.expiresAt.delete(key);
			this.values.delete(key);
			return false;
		}
		return this.values.has(key);
	}

	async get(key: string): Promise<string | null> {
		return this.live(key) ? (this.values.get(key) ?? null) : null;
	}

	async set(key: string, value: string, ttlSeconds: number): Promise<void> {
		this.values.set(key, value);
		this.expiresAt.set(key, this.nowMs + ttlSeconds * 1000);
	}

	async del(key: string): Promise<number> {
		const had = this.live(key);
		this.values.delete(key);
		this.expiresAt.delete(key);
		return had ? 1 : 0;
	}

	flush(): void {
		this.values.clear();
		this.expiresAt.clear();
	}
}

describe("loop hotstate key shapes", () => {
	test("frontier, gate and presence keys", () => {
		expect(frontierCacheKey("g1")).toBe("loop:frontier:g1");
		expect(gatePendingKey("g1", "n1")).toBe("loop:gate:g1:n1");
		expect(presenceKey("s1")).toBe("loop:presence:s1");
	});
});

describe("frontier cache with event invalidation", () => {
	test("cache then invalidate-via-event => miss; other graphs untouched", async () => {
		const fake = new FakeHotCache();
		await cacheFrontier(fake, "g1", FRONTIER, 60_000, T0);
		await cacheFrontier(fake, "g2", FRONTIER, 60_000, T0);

		const event = { graph_id: "g1", kind: "loop.transition" };
		await onLoopTransition(fake, event);

		const gone = await readFrontierCache(fake, "g1", T0, 5_000);
		expect(gone.frontier).toBeNull();
		expect(gone.stale).toBe(true);

		const kept = await readFrontierCache(fake, "g2", T0, 5_000);
		expect(kept.frontier).toEqual(FRONTIER);
		expect(kept.stale).toBe(false);
	});

	test("a direct invalidator deletes the key, and a graph-less event deletes nothing", async () => {
		const fake = new FakeHotCache();
		await cacheFrontier(fake, "g1", FRONTIER, 60_000, T0);

		await onLoopTransition(fake, { graph_id: null });
		expect((await readFrontierCache(fake, "g1", T0, 5_000)).frontier).toEqual(FRONTIER);

		await frontierInvalidator(fake, "g1");
		expect((await readFrontierCache(fake, "g1", T0, 5_000)).frontier).toBeNull();
	});

	test("stale flag flips past maxStaleMs", async () => {
		const fake = new FakeHotCache();
		await cacheFrontier(fake, "g1", FRONTIER, 60_000, T0);

		const fresh = await readFrontierCache(fake, "g1", T0 + 5_000, 5_000);
		expect(fresh.frontier).toEqual(FRONTIER);
		expect(fresh.ageMs).toBe(5_000);
		expect(fresh.stale).toBe(false);

		const stale = await readFrontierCache(fake, "g1", T0 + 5_001, 5_000);
		expect(stale.frontier).toEqual(FRONTIER);
		expect(stale.ageMs).toBe(5_001);
		expect(stale.stale).toBe(true);
	});
});

describe("flush proof", () => {
	test("flush misses every reader; explicit re-cache reproduces the identical frontier", async () => {
		const fake = new FakeHotCache();
		await cacheFrontier(fake, "g1", FRONTIER, 60_000, T0);
		await setGatePending(fake, "g1", "n1", "pending", 60_000, T0);
		await setPresence(fake, "s1", "active", 60_000, T0);

		const before = await readFrontierCache(fake, "g1", T0, 5_000);
		expect(before.frontier).toEqual(FRONTIER);
		expect(await readGatePending<string>(fake, "g1", "n1", T0)).not.toBeNull();
		expect(await readPresence<string>(fake, "s1", T0)).not.toBeNull();

		fake.flush();

		const flushed = await readFrontierCache(fake, "g1", T0, 5_000);
		expect(flushed.frontier).toBeNull();
		expect(flushed.stale).toBe(true);
		expect(await readGatePending<string>(fake, "g1", "n1", T0)).toBeNull();
		expect(await readPresence<string>(fake, "s1", T0)).toBeNull();

		await cacheFrontier(fake, "g1", FRONTIER, 60_000, T0);
		const after = await readFrontierCache(fake, "g1", T0, 5_000);
		expect(after.frontier).toEqual(before.frontier);
		expect(after.frontier).toEqual(FRONTIER);
		expect(after.ageMs).toBe(0);
		expect(after.stale).toBe(false);
	});
});

describe("gate and presence TTL semantics (fake clock)", () => {
	test("gate pending is served within its TTL and misses after it", async () => {
		const fake = new FakeHotCache();
		await setGatePending(fake, "g1", "n1", "pending", 2_000, T0);

		const hit = await readGatePending<string>(fake, "g1", "n1", T0 + 1_999);
		expect(hit).toEqual({ value: "pending", setAtMs: T0, ageMs: 1_999 });

		fake.nowMs = T0 + 2_000;
		expect(await readGatePending<string>(fake, "g1", "n1", T0 + 2_000)).toBeNull();
	});

	test("presence is served within its TTL, misses after it, and refresh extends the lifetime", async () => {
		const fake = new FakeHotCache();
		await setPresence(fake, "s1", "active", 2_000, T0);

		expect((await readPresence<string>(fake, "s1", T0 + 1_999))?.value).toBe("active");

		fake.nowMs = T0 + 2_000;
		expect(await readPresence<string>(fake, "s1", T0 + 2_000)).toBeNull();

		fake.nowMs = T0;
		await setPresence(fake, "s1", "active", 2_000, T0);
		fake.nowMs = T0 + 1_500;
		await refreshPresence(fake, "s1", "active", 2_000, T0 + 1_500);

		expect((await readPresence<string>(fake, "s1", T0 + 2_500))?.value).toBe("active");

		fake.nowMs = T0 + 3_500;
		expect(await readPresence<string>(fake, "s1", T0 + 3_500)).toBeNull();
	});
});
