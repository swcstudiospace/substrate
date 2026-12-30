import { describe, expect, test } from "bun:test";
import { actions, HOUR, MINUTE, OPERATOR, read, START, world } from "./fixtures.testkit.ts";
import { EMBED, embedModule, EVICTION, evictionModule, FRESHNESS, freshnessModule, FUNDING, fundingModule, readCopyRoutable } from "./meters.ts";
import type { PlanesPort, SignerReading } from "./port.ts";

function embedding() {
	const zero = () => ({ attempts: 0, served: 0, failures: 0, falloversServed: 0, latencyP95Ms: 20 });
	const stats = { local: zero(), cloud: zero() };
	const substrate = { insightEmbeddingPlanes: () => Object.entries(stats).map(([plane, counted]) => ({ plane, configured: true, stats: { ...counted } })) };
	const w = world([embedModule], { substrate });
	const window = async () => {
		w.advance(5 * MINUTE);
		await w.h.sweep();
	};
	const history = async (): Promise<{ attempts: number; served: number; failures: number; fallovers: number }[]> => {
		const outcome = await w.h.query(OPERATOR, EMBED, "history", { plane: "local" });
		if (!outcome.ok) throw new Error(outcome.error);
		return (outcome.result as { windows: { attempts: number; served: number; failures: number; fallovers: number }[] }).windows;
	};
	return { ...w, stats, window, history };
}

describe("CF-PLANES-13 embedding usage history", () => {
	test("Given fallovers followed by a restart, when history is read, then the failing-over window is still there.", async () => {
		const w = embedding();
		Object.assign(w.stats.local, { attempts: 10, served: 10 });
		await w.window();
		Object.assign(w.stats.local, { attempts: 14, failures: 4 });
		Object.assign(w.stats.cloud, { attempts: 4, served: 4, falloversServed: 4 });
		await w.window();
		expect((await read(w.h, EMBED, "local")).state).toBe("failing_over");
		Object.assign(w.stats.local, { attempts: 0, served: 0, failures: 0 });
		await w.window();
		expect((await w.history()).some((entry) => entry.fallovers === 4)).toBe(true);
	});

	test("Given counters reset by a restart mid window, when the window closes, then no negative delta is stored.", async () => {
		const w = embedding();
		Object.assign(w.stats.local, { attempts: 100, served: 90, failures: 10 });
		await w.window();
		Object.assign(w.stats.local, { attempts: 3, served: 3, failures: 0 });
		await w.window();
		expect((await w.history())[0]).toMatchObject({ attempts: 3, served: 3, failures: 0 });
	});
});

function cache() {
	const state = { evicted: 5 };
	const port: PlanesPort = { cacheEvictions: async () => ({ evictedKeys: state.evicted, usedRatio: 0.9 }) };
	const w = world([evictionModule], { port });
	const probe = async () => {
		w.advance(5 * MINUTE);
		await w.h.sweep();
	};
	return { ...w, state, probe };
}

describe("CF-PLANES-15 eviction episodes", () => {
	test("Given evictions that happen while the server is down, when it restarts and probes, then an episode opens from the stored baseline.", async () => {
		const w = cache();
		await w.probe();
		w.advance(HOUR);
		w.state.evicted = 50;
		await w.probe();
		expect(await read(w.h, EVICTION, "dragonfly")).toMatchObject({ state: "evicting", data: { baseline: 5, episode: { evicted: 45 } } });
	});

	test("Given the cache restarts and the counter drops to zero, when probed, then no episode opens or goes negative.", async () => {
		const w = cache();
		await w.probe();
		w.state.evicted = 0;
		await w.probe();
		expect(await read(w.h, EVICTION, "dragonfly")).toMatchObject({ state: "calm", data: { episode: null } });
		expect(actions(w.h)).not.toContain("planes.eviction.started");
	});
});

function signer() {
	const state: { readings: SignerReading[] } = { readings: [{ chain: "solana", publicKey: "signer-one", balance: "50000", sendCost: "5000" }] };
	const port: PlanesPort = { signers: async () => state.readings };
	return { ...world([fundingModule], { port }), state };
}

describe("CF-PLANES-16 signer funding runway", () => {
	test("Given a balance for ten more hourly sends and a horizon of 72, when sampled, then it is low with the projected hour.", async () => {
		const w = signer();
		await w.h.sweep();
		expect(await read(w.h, FUNDING, "solana/signer-one")).toMatchObject({ state: "low", data: { runway: { sendsLeft: 10, horizonSends: 72, exhaustsAt: new Date(START + 10 * HOUR).toISOString() } } });
	});

	test("Given an RPC outage after a low reading, when sampled, then it stays low and no restored event is emitted.", async () => {
		const w = signer();
		await w.h.sweep();
		w.state.readings = [];
		w.advance(HOUR);
		await w.h.sweep();
		expect((await read(w.h, FUNDING, "solana/signer-one")).state).toBe("low");
		expect(actions(w.h)).not.toContain("planes.funding.restored");
	});
});

function copy() {
	const state = { behindMs: 0, unreadable: false };
	const clock: { now: () => number } = { now: () => START };
	const port: PlanesPort = {
		readCopies: {
			stores: () => ["timescaledb-cloud"],
			measure: async () => {
				if (state.unreadable) throw new Error("no watermark");
				return { sourceWatermark: new Date(clock.now()).toISOString(), copyWatermark: new Date(clock.now() - state.behindMs).toISOString() };
			},
		},
	};
	const w = world([freshnessModule], { port });
	clock.now = w.now;
	const answeredBy = async () => ((await readCopyRoutable({ features: w.h.features, deps: { now: () => new Date(w.now()) } as never }, "timescaledb-cloud")) ? "copy" : "local");
	return { ...w, state, answeredBy };
}

describe("CF-PLANES-17 read copy freshness", () => {
	test("Given a copy an hour behind a five minute budget, when a placed read runs, then the local store answers.", async () => {
		const w = copy();
		w.state.behindMs = HOUR;
		await w.h.sweep();
		expect((await read(w.h, FRESHNESS, "timescaledb-cloud")).state).toBe("stale");
		expect(await w.answeredBy()).toBe("local");
	});

	test("Given the copy watermark cannot be read, when a read runs, then it is served locally and the state is unmeasured, never fresh.", async () => {
		const w = copy();
		await w.h.sweep();
		expect(await w.answeredBy()).toBe("copy");
		w.state.unreadable = true;
		w.advance(MINUTE);
		await w.h.sweep();
		expect((await read(w.h, FRESHNESS, "timescaledb-cloud")).state).toBe("unmeasured");
		expect(await w.answeredBy()).toBe("local");
	});
});
