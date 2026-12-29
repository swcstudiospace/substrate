import { describe, expect, test } from "bun:test";
import { composeFallback, consumeWarm, fallbackModule, warmModule, FALLBACK, HIT_RATE_MIN_SAMPLES, WARM } from "./prefetch.ts";
import type { RecallPorts } from "./shared.ts";
import { fakeIndex, rig, server, type Entry } from "./testkit.ts";

function warming() {
	const state = { epoch: 1, cache: new Set<string>(), served: 0 };
	const rigged = rig([warmModule], {
		memoryEpoch: async () => state.epoch,
		warmRecall: async (query: string, caller: string) => {
			const key = `${caller}:${query}:${state.epoch}`;
			if (state.cache.has(key)) state.served += 1;
			state.cache.add(key);
			return { degraded: false };
		},
	});
	const predict = (query: string) => rigged.h.create(server, WARM, { caller: "claude-code", lane: "claude-code", intent: "factual", query, observedTransitions: 4, epoch: state.epoch });
	return { ...rigged, state, predict };
}

const search = { caller: "claude-code", intent: "factual", query: "query b" };

describe("CF-RECALL-06", () => {
	test("Given query B usually follows query A, when A is searched, then B is warmed and a following B is served from cache.", async () => {
		const { context, predict, state, h } = warming();
		await predict("query b");
		expect((await h.features.list(WARM, { state: "warmed" })).length).toBe(1);
		await (context.deps.substrate as unknown as RecallPorts).warmRecall?.("query b", "claude-code", null);
		expect(state.served).toBe(1);
		expect(await consumeWarm(context, search)).toBe(true);
		expect((await h.features.list(WARM, { state: "consumed" })).length).toBe(1);
	});

	test("a prediction for one repository is not consumed by a recall in another", async () => {
		const { context, h, state } = warming();
		await h.create(server, WARM, { caller: "claude-code", lane: "claude-code", intent: "factual", query: "query b", observedTransitions: 4, epoch: state.epoch, repo: "o/r" });
		expect(await consumeWarm(context, { ...search, repo: "o/other" })).toBe(false);
		expect(await consumeWarm(context, { ...search, repo: "o/r" })).toBe(true);
	});

	test("Given a memory write lands between warming and use, when B is searched, then the warmed entry is not served.", async () => {
		const { context, predict, state } = warming();
		await predict("query b");
		state.epoch += 1;
		expect(await consumeWarm(context, search)).toBe(false);
	});

	test("Given the hit rate stays below the floor, when predictions are swept, then warming for that lane stops.", async () => {
		const { h, predict, state, time } = warming();
		for (let n = 0; n < HIT_RATE_MIN_SAMPLES; n += 1) await predict(`query ${n}`);
		time.advance(600_000);
		await h.sweep();
		expect((await h.features.list(WARM, { state: "expired" })).length).toBe(HIT_RATE_MIN_SAMPLES);
		const late = await predict("one more");
		expect(late.ok).toBe(true);
		expect((await h.features.list(WARM, { state: "warmed" })).length).toBe(0);
		expect(state.cache.size).toBe(HIT_RATE_MIN_SAMPLES);
	});
});

const request = { surface: "claude-code" as const, repo: "o/r", briefId: "b1", liveOutcome: "cold" as const };

function snapshots() {
	const entries: Entry[] = [{ id: "mem-1", writer: "claude-code", kind: "fact", text: "x", scope: "", created: "2026-01-01T00:00:00.000Z" }];
	const rigged = rig([fallbackModule], { index: fakeIndex(entries) });
	const snapshot = () => rigged.h.create(server, FALLBACK, { surface: "claude-code", repo: "o/r", bank: "sub-claude-code", snapshotAt: rigged.time.now().toISOString(), lines: [{ text: "deploys retry twice", entryId: "mem-1" }] });
	return { ...rigged, entries, snapshot };
}

describe("CF-RECALL-07", () => {
	test("Given the live fan-out times out and a fresh snapshot exists, when the brief is composed, then it carries the snapshot lines labelled with their age.", async () => {
		const { context, snapshot, time } = snapshots();
		await snapshot();
		time.advance(120_000);
		expect(await composeFallback(context, request)).toEqual(["deploys retry twice (warm snapshot, 120s old)"]);
	});

	test("Given a snapshot line was forgotten after prefetch, when composing, then the fallback is refused.", async () => {
		const { context, snapshot, entries, h } = snapshots();
		await snapshot();
		const [forgotten] = entries;
		if (forgotten !== undefined) forgotten.superseded_by = "forgotten:x";
		expect(await composeFallback(context, request)).toEqual([]);
		expect((await h.features.list(FALLBACK, { state: "refused" })).length).toBe(1);
	});

	test("a line whose entry left the reader's scope is not served", async () => {
		const { context, snapshot, entries } = snapshots();
		await snapshot();
		const [entry] = entries;
		if (entry !== undefined) entry.scope = "agent:cursor";
		expect(await composeFallback(context, request)).toEqual([]);
	});

	test("Given no snapshot, when composing, then the brief is served without a recall section.", async () => {
		const { context } = snapshots();
		expect(await composeFallback(context, request)).toEqual([]);
	});
});
