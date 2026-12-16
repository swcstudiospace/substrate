import { describe, expect, test } from "bun:test";
import type { NexusPort, NexusResult, ObserveInput, ObserveReceipt } from "./anda/port.ts";
import { clusterEpisodes, composeSummary, runConsolidation, type EpisodeEntry } from "./episode-consolidation.ts";

const e = (id: string, text: string, vector: number[], createdAt = "2026-12-01T00:00:00Z"): EpisodeEntry => ({ id, text, vector, createdAt });
const near = [e("a", "deploy step one", [1, 0.01]), e("b", "deploy step two", [1, 0.02]), e("c", "deploy step three", [1, 0.03])];
const other = [e("x", "unrelated", [0, 1])];

function port(answer: NexusResult<ObserveReceipt> = { ok: true, value: { receiptId: "r", formed: 1 } }) {
	const calls: ObserveInput[] = [];
	return { calls, observe: async (input: ObserveInput) => { calls.push(input); return answer; } } as Pick<NexusPort, "observe"> & { calls: ObserveInput[] };
}

describe("clusterEpisodes", () => {
	test("alike entries group, the odd one out and small groups are dropped, deterministically", () => {
		const groups = clusterEpisodes([...near, ...other]);
		expect(groups).toHaveLength(1);
		expect(groups[0]?.members.map((m) => m.id)).toEqual(["a", "b", "c"]);
		expect(clusterEpisodes([...near, ...other])).toEqual(groups);
		expect(clusterEpisodes(near, { minMembers: 4 })).toEqual([]);
	});
	test("a group is capped at maxMembers", () => {
		const many = Array.from({ length: 10 }, (_, i) => e(`m${i}`, `t${i}`, [1, 0.001 * i]));
		expect(clusterEpisodes(many, { maxMembers: 4, minMembers: 3 }).map((g) => g.members.length)).toEqual([4, 4]);
	});
});

describe("composeSummary", () => {
	test("names every source id, orders oldest first, and keys by the sorted member ids", () => {
		const g = { members: [e("b", "second", [1], "2026-12-02T00:00:00Z"), e("a", "first", [1], "2026-12-01T00:00:00Z")] };
		const s = composeSummary(g, "sub-omp");
		expect(s?.text).toContain("first | second");
		expect(s?.text).toContain("[sources: a, b]");
		expect(s?.idempotencyKey).toBe(composeSummary({ members: [...g.members].reverse() }, "sub-omp")?.idempotencyKey as string);
		expect(s?.idempotencyKey).not.toBe(composeSummary(g, "sub-hermes")?.idempotencyKey as string);
	});
	test("a secret-shaped string in a member is redacted before the summary leaves for the Nexus", () => {
		const secret = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
		const s = composeSummary({ members: [e("a", `deploy with ${secret}`, [1]), e("b", "second", [1])] }, "s");
		expect(s?.text).not.toContain(secret);
		expect(s?.text).toContain("[sources: a, b]");
	});
	test("no provenance, or no text, means no summary", () => {
		expect(composeSummary({ members: [e("", "x", [1])] }, "s")).toBeNull();
		expect(composeSummary({ members: [e("a", "   ", [1])] }, "s")).toBeNull();
	});
});

describe("runConsolidation", () => {
	test("off does nothing; shadow plans and writes nothing; enforce observes once per group", async () => {
		const p = port();
		expect(await runConsolidation({ mode: "off", entries: near, space: "s", actor: "substrate", port: p })).toEqual({ groups: 0, planned: 0, observed: 0, refused: 0, failed: 0 });
		expect(await runConsolidation({ mode: "shadow", entries: near, space: "s", actor: "substrate", port: p })).toMatchObject({ groups: 1, planned: 1, observed: 0 });
		expect(p.calls).toHaveLength(0);
		expect(await runConsolidation({ mode: "enforce", entries: near, space: "s", actor: "substrate", port: p })).toMatchObject({ planned: 1, observed: 1 });
		expect(p.calls[0]).toMatchObject({ space: "s", actor: "substrate" });
		expect(p.calls[0]?.idempotencyKey).toMatch(/^consolidate:[0-9a-f]{32}$/);
	});
	test("a refusal and an outage are counted, an open breaker stops the round, nothing throws", async () => {
		const groups = [...near, ...near.map((x) => e(`${x.id}2`, x.text, [0, 1, x.vector[1] as number]))];
		const refused = await runConsolidation({ mode: "enforce", entries: groups, space: "s", actor: "a", port: port({ ok: false, reason: "space-refused" }) });
		expect(refused).toMatchObject({ planned: 2, refused: 2, failed: 0 });
		const down = port({ ok: false, reason: "breaker-open" });
		const stopped = await runConsolidation({ mode: "enforce", entries: groups, space: "s", actor: "a", port: down });
		expect(stopped.failed).toBe(1);
		expect(down.calls).toHaveLength(1);
	});
});
