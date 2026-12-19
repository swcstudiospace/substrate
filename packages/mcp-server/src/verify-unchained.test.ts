/**
 * SPE-51559: `events_verify` failed on a graph holding two or more session-less htil-bus emissions: they were emitted unchained by design, so the session-less
 * bucket held several prev-null heads. Such events are now checked one by one for content and reported as `unchained`; any other session-less event still
 * verifies as a chain, and a tampered htil-bus emission still fails.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import { isUnchainedHtilEmission, normalizeEvent } from "./event.ts";
import { Substrate } from "./service.ts";
import type { EventInput, SubstrateEvent } from "./types.ts";

const GRAPH = "ut-unchained-1";
const htil = (summary: string): SubstrateEvent => normalizeEvent({ surface: "omp", kind: "note", summary, graph_id: GRAPH, payload: { runtime: "htil-bus", action: "loop.htil.ask" } } as EventInput, null);

function service(events: SubstrateEvent[]) {
	const greptime = { readEvents: async (column: string, value: string) => events.filter((event) => (event as unknown as Record<string, unknown>)[column] === value).map((event) => ({ ...event, ts: Date.parse(event.ts), payload: JSON.stringify(event.payload), step: null })) };
	return new Substrate(loadConfig({}), { index: null, greptime: greptime as never });
}

describe("isUnchainedHtilEmission", () => {
	test("only a session-less, predecessor-less event whose payload runtime is htil-bus", () => {
		const base = htil("ask");
		expect(isUnchainedHtilEmission(base)).toBe(true);
		expect(isUnchainedHtilEmission({ ...base, session_id: "htil:q1" })).toBe(false);
		expect(isUnchainedHtilEmission({ ...base, prev: "abc" })).toBe(false);
		expect(isUnchainedHtilEmission({ ...base, payload: { runtime: "other" } })).toBe(false);
	});
});

describe("verifyGraph with unchained htil-bus emissions", () => {
	test("several session-less htil-bus emissions no longer break verification, and are counted", async () => {
		const events = [htil("a"), htil("b"), htil("c")];
		const verdict = await service(events).verifyGraph(GRAPH, { anchors: false });
		expect(verdict.ok).toBe(true);
		expect(verdict.chain).toMatchObject({ ok: true, unchained: { count: 3 } });
	});

	test("an htil-bus emission whose content was altered still fails, naming it", async () => {
		const events = [htil("a"), htil("b")];
		const altered = { ...events[1], summary: "tampered" } as SubstrateEvent;
		const verdict = await service([events[0] as SubstrateEvent, altered]).verifyGraph(GRAPH, { anchors: false });
		expect(verdict).toMatchObject({ ok: false, brokenAt: altered.id, reason: "hash does not match contents" });
	});

	test("other session-less events are still walked as a chain: two prev-null heads without the htil-bus marker still fail", async () => {
		const plain = (summary: string): SubstrateEvent => normalizeEvent({ surface: "omp", kind: "note", summary, graph_id: GRAPH } as EventInput, null);
		const verdict = await service([plain("a"), plain("b")]).verifyGraph(GRAPH, { anchors: false });
		expect(verdict.ok).toBe(false);
	});

	test("a chained session beside unchained emissions verifies, and the unchained count is reported only when there are some", async () => {
		const first = normalizeEvent({ surface: "omp", kind: "note", summary: "one", graph_id: GRAPH, session_id: "s-1" } as EventInput, null);
		const second = normalizeEvent({ surface: "omp", kind: "note", summary: "two", graph_id: GRAPH, session_id: "s-1" } as EventInput, first.hash);
		const clean = await service([first, second]).verifyGraph(GRAPH, { anchors: false });
		expect(clean.ok).toBe(true);
		expect(clean.chain.unchained).toBeUndefined();
		const mixed = await service([first, second, htil("a")]).verifyGraph(GRAPH, { anchors: false });
		expect(mixed).toMatchObject({ ok: true, chain: { unchained: { count: 1 } } });
	});
});
