import { describe, expect, test } from "bun:test";
import { renderInsight } from "./html.ts";
import { MAX_INSIGHT_ROWS, runInsight } from "./registry.ts";
import { settle } from "./sources.ts";
import { fakeSources, gone, node, ok, run } from "./testkit.ts";
import type { Insight } from "./types.ts";

const many: Insight = {
	id: "many",
	title: "Many <rows>",
	sources: ["fixture"],
	requires: "surface",
	run: async () => ({ state: "ok", columns: ["name"], rows: Array.from({ length: 80 }, (_, i) => ({ name: `<script>alert(${i})</script> token ghp_${"a".repeat(36)}` })), summary: "80 & counting" }),
};

describe("insight authority", () => {
	test("an operator insight is refused to a surface before any source is built", async () => {
		let built = false;
		const answer = await runInsight("skill-roi", {}, { caller: { surface: "omp", isOperator: false }, sources: () => {
			built = true;
			return fakeSources();
		} });
		expect(answer).toMatchObject({ ok: false, status: 403, reason: "operator-required" });
		expect(built).toBe(false);
	});

	test("a caller with no surface is refused", async () => {
		const answer = await runInsight("loop-cost-per-verdict", {}, { caller: { surface: null, isOperator: true }, sources: () => fakeSources() });
		expect(answer).toMatchObject({ ok: false, status: 401, reason: "unauthenticated" });
	});

	test("an ungranted repository is refused", async () => {
		expect(await run("loop-cost-per-verdict", { repoRefusal: async () => "repo-not-granted" }, { repo: "o/private" })).toMatchObject({ ok: false, status: 403, reason: "repo-not-granted" });
	});
});

describe("insight states", () => {
	test("a missing secondary source gives partial rows that name it", async () => {
		const answer = await run("loop-cost-per-verdict", {
			graphs: () => ok([{ graph_id: "g1", repo: "o/r" }]),
			loopHealth: () => ok({ convergence: "progressing", cost_usd: 2, tokens: 10, idle_ms: null }),
			verdicts: () => gone("verdicts.disabled"),
		});
		expect(answer).toMatchObject({ ok: true, state: "partial", reason: "verdicts: verdicts.disabled", rows: [{ graph_id: "g1", cost_usd: 2, verdicts: null }] });
	});

	test("a missing primary source gives unavailable, not an error", async () => {
		expect(await run("skill-roi", { skills: () => gone("index-not-configured") })).toMatchObject({ ok: true, state: "unavailable", rows: [] });
	});

	test("a port that throws or hangs is a typed absence", async () => {
		expect(await settle(() => Promise.reject(new Error("boom")))).toEqual({ ok: false, reason: "boom" });
		expect(await settle(() => new Promise<never>(() => {}), 5)).toEqual({ ok: false, reason: "timeout" });
	});

	test("a run past its deadline is unavailable", async () => {
		const answer = await run("verdict-explain-trail", { verdicts: () => ok([node({ node_kind: "finding", ref: "f", status: "open" })]), memoryTrail: () => new Promise<never>(() => {}) }, {}, { timeoutMs: 5 });
		expect(answer).toMatchObject({ ok: true, state: "unavailable", reason: "timeout" });
	});
});

describe("bounds and rendering", () => {
	test("rows are bounded by the limit, which cannot exceed the cap", async () => {
		const answer = await run("many", {}, { limit: "3" }, { insights: [many] });
		expect(answer).toMatchObject({ ok: true, truncated: true });
		expect(answer.ok && answer.rows.length).toBe(3);
		expect(await run("many", {}, { limit: MAX_INSIGHT_ROWS + 1 }, { insights: [many] })).toMatchObject({ ok: false, status: 400, reason: "invalid-args" });
	});

	test("cells are redacted and the page escapes them", async () => {
		const answer = await run("many", {}, {}, { insights: [many] });
		expect(JSON.stringify(answer)).not.toContain("ghp_aaaa");
		const html = renderInsight(answer);
		expect(html).not.toContain("<script");
		expect(html).toContain("&lt;script&gt;alert(0)");
		expect(html).toContain("Many &lt;rows&gt;");
	});

	test("the page states an unavailable source and an empty result", async () => {
		expect(renderInsight(await run("skill-roi", { skills: () => gone("<off>") }))).toContain("Unavailable: skills: &lt;off&gt;");
		expect(renderInsight(await run("skill-roi"))).toContain("No rows");
	});
});
