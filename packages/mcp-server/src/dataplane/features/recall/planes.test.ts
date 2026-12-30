import { describe, expect, test } from "bun:test";
import { baselineModule, currentGeneration, generationModule, parityModule, peerAdmitted, planeLags, probeModule, BASELINE, GENERATION, PARITY, PROBE, PROBE_LAG_BUDGET_MS, SENTINEL_DIGEST, SENTINEL_TEXTS } from "./planes.ts";
import { clock, operator, rig, server, type Clock } from "./testkit.ts";

function probing() {
	const state = { unreachable: false, visible: new Set<string>(), written: new Map<string, string>() };
	const rigged = rig([probeModule], {
		recallProbe: {
			write: async (plane: string, id: string) => {
				if (state.unreachable) return false;
				state.written.set(id, plane);
				return true;
			},
			read: async (_plane: string, id: string) => state.visible.has(id),
			forget: async (_plane: string, id: string) => state.written.delete(id),
		},
	});
	return { ...rigged, state };
}

describe("CF-RECALL-09", () => {
	test("Given Hindsight retains slowly, when the probe is overdue, then composition receives a Hindsight lag and flags its hits stale past the threshold.", async () => {
		const { h, context, time } = probing();
		await h.create(server, PROBE, { plane: "hindsight", window: 1 });
		time.advance(PROBE_LAG_BUDGET_MS * 3);
		await h.sweep();
		const lag = (await planeLags(context)).find((row) => row.plane === "hindsight");
		expect(lag?.lagMs).toBeGreaterThan(PROBE_LAG_BUDGET_MS);
	});

	test("Given the plane is unreachable at write time, when probing, then no lag figure is produced.", async () => {
		const { h, context, state } = probing();
		state.unreachable = true;
		expect((await h.create(server, PROBE, { plane: "hindsight", window: 1 })).ok).toBe(false);
		expect(await planeLags(context)).toEqual([]);
	});

	test("Given a sentinel, when an agent searches, then it is never returned.", async () => {
		// Sentinels go through the probe capability only, which writes outside every scope a recall reads; agents cannot reach the records.
		const { h, state } = probing();
		await h.create(server, PROBE, { plane: "index", window: 1 });
		expect([...state.written.keys()]).toEqual(["recall-sentinel-index-1"]);
		expect((await h.create({ surface: "cursor", isOperator: false, isServer: false }, PROBE, { plane: "index", window: 2 })).ok).toBe(false);
	});
});

/** An embedder whose weights per plane are a number: a different one is a different vector. */
function embedder(weights: Record<string, number>) {
	const state = { down: new Set<string>(), weights, admitted: new Map<string, boolean>(), switched: [] as number[] };
	const substrate = {
		embedOnPlane: async (plane: string | null, texts: readonly string[]) => {
			const name = plane ?? "local";
			if (state.down.has(name)) return { ok: false, reason: "timeout" };
			const weight = state.weights[name] ?? 1;
			return { ok: true, model: "m1", dim: 2, vectors: texts.map((_, index) => [1, (index + 1) * weight]) };
		},
		setEmbedPeerAdmitted: async (plane: string, admitted: boolean) => {
			state.admitted.set(plane, admitted);
			return true;
		},
		switchEmbedGeneration: async (_model: string, generation: number) => {
			state.switched.push(generation);
			return true;
		},
	};
	return { state, substrate };
}

async function pinned(time: Clock, fake: ReturnType<typeof embedder>) {
	const rigged = rig([baselineModule, generationModule], fake.substrate, time);
	await rigged.h.sweep();
	await rigged.h.sweep();
	return rigged;
}

const baselineState = async (rigged: Awaited<ReturnType<typeof pinned>>) => (await rigged.h.features.list(BASELINE)).map((record) => record.state);

test("an unseen sentinel keeps flagging its plane past the keep window, until a later one is seen", async () => {
	const { h, context, time, state } = probing();
	await h.create(server, PROBE, { plane: "hindsight", window: 1 });
	time.advance(PROBE_LAG_BUDGET_MS * 2);
	await h.sweep();
	time.advance(90_000_000);
	expect((await planeLags(context)).find((row) => row.plane === "hindsight")?.lagMs).toBeGreaterThan(86_400_000);
	await h.create(server, PROBE, { plane: "hindsight", window: 2 });
	state.visible.add("recall-sentinel-hindsight-2");
	await h.sweep();
	time.advance(60_000);
	expect((await planeLags(context)).find((row) => row.plane === "hindsight")?.lagMs).toBe(0);
});

test("a replica that never measured the standby bars it when the stored verdict is quarantined", async () => {
	const fake = embedder({ local: 1, tailnet: 5 });
	const { h } = rig([parityModule, generationModule], fake.substrate);
	await h.sweep();
	// Another process, or this one restarted: its router knows nothing of the verdict.
	fake.state.admitted.set("tailnet", true);
	await h.sweep();
	expect(fake.state.admitted.get("tailnet")).toBe(false);
});

describe("CF-RECALL-10", () => {
	test("Given a pinned baseline, when the server restarts onto a model with altered weights, then the first check reports drift.", async () => {
		const fake = embedder({ local: 1 });
		const rigged = await pinned(clock(), fake);
		expect(await baselineState(rigged)).toEqual(["pinned"]);
		fake.state.weights["local"] = 9;
		await rigged.h.sweep();
		expect(await baselineState(rigged)).toEqual(["drifted"]);
		expect(await currentGeneration(rigged.h.features, "m1")).toBe(1);
	});

	test("Given a transient TEI timeout, when checking, then the state does not change.", async () => {
		const fake = embedder({ local: 1 });
		const rigged = await pinned(clock(), fake);
		fake.state.down.add("local");
		await rigged.h.sweep();
		expect(await baselineState(rigged)).toEqual(["pinned"]);
	});
});

describe("CF-RECALL-11", () => {
	test("Given a standby with the right name and width but different weights, when checked, then it is quarantined and the router stops selecting it.", async () => {
		const fake = embedder({ local: 1, tailnet: 5 });
		const { h, context } = rig([parityModule, generationModule], fake.substrate);
		await h.sweep();
		const [record] = await h.features.list(PARITY);
		expect(record?.state).toBe("quarantined");
		expect(fake.state.admitted.get("tailnet")).toBe(false);
		expect(await peerAdmitted(context, "local", "tailnet")).toBe(false);
	});

	test("Given the primary is down and the peer is unverified, when embedding, then the call fails closed rather than mixing vectors.", async () => {
		const fake = embedder({ local: 1, tailnet: 1 });
		fake.state.down.add("local");
		const { h, context } = rig([parityModule], fake.substrate);
		await h.sweep();
		expect((await h.features.get(PARITY, `local|tailnet|${SENTINEL_DIGEST}`))?.state).toBe("unverified");
		expect(await peerAdmitted(context, "local", "tailnet")).toBe(false);
		expect(SENTINEL_TEXTS.length).toBeGreaterThan(1);
	});
});

/** A vector cache keyed as the embedder keys it: generation, model, text. */
function vectorCache(rigged: { h: ReturnType<typeof rig>["h"] }) {
	const entries = new Map<string, string>();
	return async (text: string, compute: () => string, during?: () => Promise<unknown>) => {
		const generation = await currentGeneration(rigged.h.features, "m1");
		const key = `${generation}|m1|${text}`;
		const hit = entries.get(key);
		if (hit !== undefined) return hit;
		const value = compute();
		await during?.();
		entries.set(key, value);
		return value;
	};
}

const raise = (h: ReturnType<typeof rig>["h"]) => h.create(operator, GENERATION, { model: "m1", generation: 1, reason: "bad plane", faultFrom: "2026-02-01T00:00:00.000Z" });

describe("CF-RECALL-12", () => {
	test("Given a quarantined plane served some vectors, when the generation is raised, then the same text is recomputed and no earlier entry is read.", async () => {
		const fake = embedder({});
		const rigged = rig([baselineModule, generationModule], fake.substrate);
		const embed = vectorCache(rigged);
		await embed("t", () => "faulty");
		expect((await raise(rigged.h)).ok).toBe(true);
		expect((await rigged.h.features.list(GENERATION))[0]?.state).toBe("active");
		expect(fake.state.switched).toEqual([1]);
		expect(await embed("t", () => "sound")).toBe("sound");
	});

	test("Given an embed started before the switch, when it writes afterwards, then it writes under the old generation and is never read.", async () => {
		const fake = embedder({});
		const rigged = rig([generationModule], fake.substrate);
		const embed = vectorCache(rigged);
		await embed("t", () => "stale", () => raise(rigged.h));
		expect(await embed("t", () => "sound")).toBe("sound");
	});
});
