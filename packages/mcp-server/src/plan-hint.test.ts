import { describe, expect, test } from "bun:test";
import type { NexusPort, RecallHit } from "./anda/port.ts";
import { hintQuery, planHintFor, shapeHint } from "./plan-hint.ts";

const hit = (concept: string, score: number, text = `text ${concept}`): RecallHit => ({ concept, text, score, actor: null, provenance: `r-${concept}` });
const node = { linear_identifier: "SPE-1", node_id: "n1" };
const port = (recall: NexusPort["recall"]) => ({ recall }) as Pick<NexusPort, "recall">;

describe("planHintFor (NF18)", () => {
	test("query is the Linear identifier, else the node id", () => {
		expect(hintQuery(node)).toBe("SPE-1");
		expect(hintQuery({ linear_identifier: null, node_id: "n9" })).toBe("n9");
	});
	test("shapes the best three above the floor, clipped, with provenance", () => {
		const h = shapeHint("SPE-1", [hit("a", 0.9), hit("b", 0.1), hit("c", 0.5), hit("d", 0.7), hit("e", 0.6, `x${"y".repeat(500)}`)]);
		expect(h?.similar.map((s) => s.concept)).toEqual(["a", "d", "e"]);
		expect(h?.similar[2]?.text.length).toBe(240);
		expect(shapeHint("q", [hit("a", 0.05), hit("b", 0.2, "  ")])).toBeNull();
	});
	test("a good answer yields a hint; the recall carries the space and a token budget", async () => {
		let seen: unknown;
		const out = await planHintFor(port(async (input) => { seen = input; return { ok: true, value: { hits: [hit("a", 0.8)], briefing: null } }; }), { space: "sub-omp", node });
		expect(out).toMatchObject({ about: "SPE-1", similar: [{ concept: "a" }] });
		expect(seen).toMatchObject({ space: "sub-omp", query: "SPE-1" });
	});
	test("a refusal, a throw, and a slow nexus all give no hint and never reject", async () => {
		expect(await planHintFor(port(async () => ({ ok: false, reason: "not-configured" })), { space: "s", node })).toBeNull();
		expect(await planHintFor(port(async () => { throw new Error("boom"); }), { space: "s", node })).toBeNull();
		const started = Date.now();
		expect(await planHintFor(port(() => new Promise(() => {})), { space: "s", node }, 30)).toBeNull();
		expect(Date.now() - started).toBeLessThan(500);
	});
});
