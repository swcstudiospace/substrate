import { describe, expect, test } from "bun:test";
import type { CacheScriptPort } from "./cache-adaptive.ts";
import {
	PREFETCH_BURST,
	PREFETCH_MAX_SUCCESSORS,
	PREFETCH_OBSERVE_SCRIPT,
	PREFETCH_QUEUE_MAX,
	PREFETCH_RATE_PER_S,
	PREFETCH_SUBJECT,
	PREFETCH_TRANSITION_SCRIPT,
	type PrefetchPublish,
	PredictivePrefetch,
} from "./recall-prefetch.ts";

/**
 * A Dragonfly stand-in for the two prefetch scripts, with their Redis semantics: the observe step reads the previous query and the
 * successor pairs and sets the last query; the transition step adds one to a successor, or adds a new successor only under the cap.
 */
class FakeStore implements CacheScriptPort {
	readonly last = new Map<string, string>();
	readonly successors = new Map<string, Map<string, number>>();
	calls = 0;
	hang = false;
	fail = false;

	private table(key: string): Map<string, number> {
		const existing = this.successors.get(key);
		if (existing !== undefined) return existing;
		const created = new Map<string, number>();
		this.successors.set(key, created);
		return created;
	}

	async script(script: string, keys: readonly string[], args: readonly string[]): Promise<{ ok: true; value: unknown } | { ok: false; reason: string }> {
		this.calls += 1;
		if (this.hang) return Promise.withResolvers<{ ok: true; value: unknown }>().promise;
		if (this.fail) return { ok: false, reason: "cache off" };
		const [first = "", second = ""] = keys;
		if (script === PREFETCH_OBSERVE_SCRIPT) {
			const [query = ""] = args;
			const previous = this.last.get(first) ?? null;
			this.last.set(first, query);
			const flat = [...this.table(second)].flatMap(([field, count]) => [field, String(count)]);
			return { ok: true, value: [previous, flat] };
		}
		if (script === PREFETCH_TRANSITION_SCRIPT) {
			const [next = "", cap = "0"] = args;
			const table = this.table(first);
			const current = table.get(next);
			if (current !== undefined) table.set(next, current + 1);
			else if (table.size < Number(cap)) table.set(next, 1);
			return { ok: true, value: 1 };
		}
		return { ok: false, reason: "unexpected script" };
	}
}

interface Sent {
	subject: string;
	payload: Record<string, unknown>;
	dedupeKey: string;
}

function recordingPublish(accept = true): { sent: Sent[]; publish: PrefetchPublish } {
	const sent: Sent[] = [];
	const publish: PrefetchPublish = async (subject, payload, dedupeKey) => {
		sent.push({ subject, payload, dedupeKey });
		return accept;
	};
	return { sent, publish };
}

function prefetcher(options: { store: FakeStore; clock: { ms: number }; enabled?: boolean; publish: PrefetchPublish | null }): PredictivePrefetch {
	return new PredictivePrefetch({ cache: options.store, enabled: options.enabled ?? true, publish: options.publish, now: () => options.clock.ms });
}

const LANE = "claude";

async function recall(p: PredictivePrefetch, query: string, lane = LANE, intent: "factual" | "procedural" = "factual"): Promise<void> {
	await p.observe({ lane, intent, query });
}

describe("learning and publishing follow-ups", () => {
	test("a recall publishes the query that followed it last time, on the prefetch subject", async () => {
		const store = new FakeStore();
		const clock = { ms: 1_000_000 };
		const { sent, publish } = recordingPublish();
		const p = prefetcher({ store, clock, publish });
		await recall(p, "what is A");
		await recall(p, "what is B");
		expect(sent).toEqual([]);
		await recall(p, "what is A");
		expect(sent.map((item) => ({ subject: item.subject, query: item.payload.query, count: item.payload.count }))).toEqual([
			{ subject: PREFETCH_SUBJECT, query: "what is b", count: 1 },
		]);
	});

	test("transitions stay apart per lane and per intent", async () => {
		const store = new FakeStore();
		const clock = { ms: 1_000_000 };
		const { sent, publish } = recordingPublish();
		const p = prefetcher({ store, clock, publish });
		await recall(p, "what is A");
		await recall(p, "what is B");
		await recall(p, "what is A", "codex");
		await recall(p, "what is A", LANE, "procedural");
		expect(sent).toEqual([]);
		await recall(p, "what is A");
		expect(sent.length).toBe(1);
	});

	test("ranks follow-ups by how often they followed, most frequent first", async () => {
		const store = new FakeStore();
		const clock = { ms: 1_000_000 };
		const { sent, publish } = recordingPublish();
		const p = prefetcher({ store, clock, publish });
		for (const query of ["A", "B", "A", "B", "A", "C"]) await recall(p, query);
		const before = sent.length;
		clock.ms += 10_000;
		await recall(p, "A");
		expect(sent.slice(before).map((item) => [item.payload.query, item.payload.count])).toEqual([
			["b", 2],
			["c", 1],
		]);
	});
});

describe("flag and NATS gates", () => {
	test("with the flag off nothing is read, written or published", async () => {
		const store = new FakeStore();
		const clock = { ms: 1_000_000 };
		const { sent, publish } = recordingPublish();
		const p = prefetcher({ store, clock, enabled: false, publish });
		await recall(p, "what is A");
		await recall(p, "what is B");
		await recall(p, "what is A");
		expect({ sent: sent.length, calls: store.calls }).toEqual({ sent: 0, calls: 0 });
	});

	test("with NATS off there is no publish boundary, so nothing is read, written or published", async () => {
		const store = new FakeStore();
		const clock = { ms: 1_000_000 };
		const p = prefetcher({ store, clock, publish: null });
		await recall(p, "what is A");
		await recall(p, "what is B");
		await recall(p, "what is A");
		expect(store.calls).toBe(0);
		expect(p.stats().dispatched).toBe(0);
	});
});

describe("the token budget and the bounded queue", () => {
	/** Teaches `A` three follow-ups, then leaves the bucket full at a new time. */
	async function teachThreeFollowUps(p: PredictivePrefetch, clock: { ms: number }): Promise<void> {
		for (const next of ["B1", "B2", "B3"]) {
			await recall(p, "A");
			await recall(p, next);
		}
		clock.ms += 60_000;
	}

	test("a flood at one instant publishes no more than the burst", async () => {
		const store = new FakeStore();
		const clock = { ms: 1_000_000 };
		const { sent, publish } = recordingPublish();
		const p = prefetcher({ store, clock, publish });
		await teachThreeFollowUps(p, clock);
		const before = sent.length;
		for (let index = 0; index < 50; index += 1) await recall(p, "A");
		expect(sent.length - before).toBe(PREFETCH_BURST);
		expect(p.stats().dispatched).toBe(sent.length);
	});

	test("the bucket refills at the sustained rate for the time that passed", async () => {
		const store = new FakeStore();
		const clock = { ms: 1_000_000 };
		const { sent, publish } = recordingPublish();
		const p = prefetcher({ store, clock, publish });
		await teachThreeFollowUps(p, clock);
		const start = p.stats().dispatched;
		for (let index = 0; index < 50; index += 1) await recall(p, "A");
		expect(p.stats().dispatched - start).toBe(PREFETCH_BURST);
		clock.ms += 2_000;
		await recall(p, "A");
		expect(p.stats().dispatched - start).toBe(PREFETCH_BURST + 2 * PREFETCH_RATE_PER_S);
		expect(sent.length).toBe(p.stats().dispatched);
	});

	test("the queue never holds more than its maximum, and what it drops is counted", async () => {
		const store = new FakeStore();
		const clock = { ms: 1_000_000 };
		const { publish } = recordingPublish();
		const p = prefetcher({ store, clock, publish });
		await teachThreeFollowUps(p, clock);
		for (let index = 0; index < 50; index += 1) await recall(p, "A");
		const stats = p.stats();
		expect(stats.queued).toBe(PREFETCH_QUEUE_MAX);
		expect(stats.dropped).toBeGreaterThan(0);
	});

	test("a publish the plane refuses is counted as failed", async () => {
		const store = new FakeStore();
		const clock = { ms: 1_000_000 };
		const { publish } = recordingPublish(false);
		const p = prefetcher({ store, clock, publish });
		await teachThreeFollowUps(p, clock);
		await recall(p, "A");
		expect(p.stats().failed).toBe(p.stats().dispatched);
		expect(p.stats().dispatched).toBeGreaterThan(0);
	});
});

describe("bounds and failure", () => {
	test("each query keeps at most the successor cap of follow-ups", async () => {
		const store = new FakeStore();
		const clock = { ms: 1_000_000 };
		const { publish } = recordingPublish();
		const p = prefetcher({ store, clock, publish });
		for (let index = 0; index < PREFETCH_MAX_SUCCESSORS * 3; index += 1) {
			await recall(p, "A");
			await recall(p, `follow-${index}`);
		}
		const largest = Math.max(...[...store.successors.values()].map((table) => table.size));
		expect(largest).toBeLessThanOrEqual(PREFETCH_MAX_SUCCESSORS);
	});

	test("a store read that fails publishes nothing and does not throw", async () => {
		const store = new FakeStore();
		const clock = { ms: 1_000_000 };
		const { sent, publish } = recordingPublish();
		const p = prefetcher({ store, clock, publish });
		await recall(p, "what is A");
		await recall(p, "what is B");
		store.fail = true;
		await recall(p, "what is A");
		expect(sent).toEqual([]);
	});

	test("a store read that runs past its deadline publishes nothing and does not hang the recall", async () => {
		const store = new FakeStore();
		const clock = { ms: 1_000_000 };
		const { sent, publish } = recordingPublish();
		const p = prefetcher({ store, clock, publish });
		await recall(p, "what is A");
		await recall(p, "what is B");
		store.hang = true;
		await recall(p, "what is A");
		expect(sent).toEqual([]);
	});
});
