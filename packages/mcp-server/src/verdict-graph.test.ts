import { describe, expect, test } from "bun:test";
import { foldVerdicts, integrityProblem, parseRecord, refsFor, repoOfPr, traceFrom, type VerdictRow, verdictsFromEnv } from "./verdict-graph.ts";

const row = (surface: string, fields: Record<string, unknown>, atS = 0): VerdictRow => {
	const parsed = parseRecord(fields);
	if (!parsed.ok) throw new Error(parsed.problem);
	return { surface, ts: new Date(Date.UTC(2026, 11, 20, 0, 0, atS)).toISOString(), payload: { action: "verdict.record", ...parsed.value, targets: parsed.value.targets } };
};
const finding = (ref: string, over: Record<string, unknown> = {}) => ({ node_kind: "finding", ref, severity: "high", summary: "a real problem", ...over });
const fix = (ref: string, fixes: string[], over: Record<string, unknown> = {}) => ({ node_kind: "fix", ref, fixes, change: "abc1234", ...over });
const rereview = (ref: string, of: string[], outcome: string, over: Record<string, unknown> = {}) => ({ node_kind: "rereview", ref, of, outcome, ...over });

describe("parseRecord", () => {
	test("each kind needs its own fields; text is redacted and bounded", () => {
		expect(parseRecord(finding("F-1")).ok).toBe(true);
		expect(parseRecord(fix("X-1", ["F-1"])).ok).toBe(true);
		expect(parseRecord(rereview("R-1", ["F-1"], "resolved")).ok).toBe(true);
		const long = parseRecord(finding("F-2", { summary: "x".repeat(1000) }));
		expect(long.ok && long.value.summary?.length).toBe(240);
	});

	test("junk is refused with a reason", () => {
		for (const bad of [{ node_kind: "nope", ref: "a" }, { node_kind: "finding", ref: "bad ref" }, finding("F", { severity: "huge" }), finding("F", { summary: "x" }), fix("X", []), fix("X", ["a b"]), rereview("R", ["F"], "maybe"), finding("F", { pr_url: "http://x" }), finding("F", { graph_id: "bad id" })]) expect(parseRecord(bad as never).ok).toBe(false);
	});

	test("the repo of a PR url", () => {
		expect(repoOfPr("https://github.com/owner/repo/pull/12")).toBe("owner/repo");
		expect(repoOfPr("https://example.com/x")).toBeNull();
	});
});

describe("foldVerdicts", () => {
	test("a finding walks open, fixed, verified; reopened after an unresolved re-review; fixed again by a new fix", () => {
		const status = (rows: VerdictRow[]) => foldVerdicts(rows).nodes.get("F-1")?.status;
		const f = row("muse", finding("F-1"), 0);
		expect(status([f])).toBe("open");
		expect(status([f, row("omp", fix("X-1", ["F-1"]), 1)])).toBe("fixed");
		expect(status([f, row("omp", fix("X-1", ["F-1"]), 1), row("muse", rereview("R-1", ["F-1"], "resolved"), 2)])).toBe("verified");
		const reopened = [f, row("omp", fix("X-1", ["F-1"]), 1), row("muse", rereview("R-1", ["F-1"], "unresolved"), 2)];
		expect(status(reopened)).toBe("reopened");
		expect(status([...reopened, row("omp", fix("X-2", ["F-1"]), 3)])).toBe("fixed");
		expect(status([f, row("muse", rereview("R-9", ["F-1"], "dismissed"), 1)])).toBe("dismissed");
	});

	test("edges link fixes and re-reviews to their findings, with the writer attributed", () => {
		const graph = foldVerdicts([row("muse", finding("F-1"), 0), row("muse", finding("F-2"), 1), row("omp", fix("X-1", ["F-1", "F-2"]), 2)]);
		expect(graph.edges).toEqual([{ from: "X-1", to: "F-1", kind: "fixes" }, { from: "X-1", to: "F-2", kind: "fixes" }]);
		expect(graph.nodes.get("X-1")?.by).toBe("omp");
	});

	test("a forged or racing note that breaks integrity is skipped: a fix of nothing, a verdict with no fix, a duplicate ref", () => {
		const graph = foldVerdicts([row("muse", finding("F-1"), 0), row("omp", fix("X-1", ["GHOST"]), 1), row("muse", rereview("R-1", ["F-1"], "resolved"), 2), row("muse", finding("F-1", { summary: "second" }), 3)]);
		expect([...graph.nodes.keys()]).toEqual(["F-1"]);
		expect(graph.nodes.get("F-1")).toMatchObject({ status: "open", summary: "a real problem" });
	});
});

describe("integrityProblem", () => {
	const graph = foldVerdicts([row("muse", finding("F-1"), 0)]);
	test("a write is checked against the graph as it stands", () => {
		const plan = (fields: Record<string, unknown>) => {
			const parsed = parseRecord(fields);
			return parsed.ok ? integrityProblem(graph, parsed.value) : parsed.problem;
		};
		expect(plan(fix("X-1", ["F-1"]))).toBeNull();
		expect(plan(fix("X-1", ["GHOST"]))).toContain("GHOST is not a recorded finding");
		expect(plan(rereview("R-1", ["F-1"], "resolved"))).toContain("no fix awaiting a verdict");
		expect(plan(rereview("R-1", ["F-1"], "dismissed"))).toBeNull();
		expect(plan(finding("F-1", { node_kind: "finding" }))).toBeNull();
		expect(plan(fix("F-1", ["F-1"]))).toContain("already a finding");
	});
});

describe("traceFrom and refsFor", () => {
	const graph = foldVerdicts([
		row("muse", finding("F-1", { graph_id: "g1", pr_url: "https://github.com/o/r/pull/1" }), 0),
		row("muse", finding("F-2", { graph_id: "g2", severity: "low" }), 1),
		row("omp", fix("X-1", ["F-1"], { graph_id: "g1" }), 2),
		row("muse", rereview("R-1", ["F-1"], "unresolved", { graph_id: "g1" }), 3),
		row("muse", finding("F-9", { graph_id: "other" }), 4),
	]);

	test("a trace follows fixes and re-reviews across loops and PRs, and counts statuses and blockers", () => {
		const trace = traceFrom(graph, ["F-1"]);
		expect(trace.nodes.map((n) => n.ref)).toEqual(["F-1", "R-1", "X-1"]);
		expect(trace.edges).toHaveLength(2);
		expect(trace.summary).toMatchObject({ findings: 1, by_status: { reopened: 1 }, loops: ["g1"], prs: ["https://github.com/o/r/pull/1"], open_blockers: ["F-1"] });
		expect(traceFrom(graph, ["X-1"]).nodes.map((n) => n.ref)).toEqual(["F-1", "R-1", "X-1"]);
	});

	test("start nodes that do not exist trace nothing; refsFor finds the nodes of a loop or PR", () => {
		expect(traceFrom(graph, ["nope"]).nodes).toEqual([]);
		expect(refsFor(graph, { graph_id: "g2" })).toEqual(["F-2"]);
		expect(refsFor(graph, { pr_url: "https://github.com/o/r/pull/1" })).toEqual(["F-1"]);
		expect(refsFor(graph, {})).toEqual([]);
	});

	test("a component larger than the cap is truncated and says so", () => {
		const rows: VerdictRow[] = [row("muse", finding("F-0"), 0)];
		for (let i = 1; i <= 210; i++) rows.push(row("omp", fix(`X-${i}`, ["F-0"]), i));
		const trace = traceFrom(foldVerdicts(rows), ["F-0"]);
		expect(trace.truncated).toBe(true);
		expect(trace.nodes).toHaveLength(200);
	});
});

describe("settings", () => {
	test("on for 1/true/yes/on (any case, trimmed); off otherwise", () => {
		expect(verdictsFromEnv(" ON ")).toBe(true);
		expect(verdictsFromEnv("yes")).toBe(true);
		expect(verdictsFromEnv("1")).toBe(true);
		expect(verdictsFromEnv("True")).toBe(true);
		expect(verdictsFromEnv("onn")).toBe(false);
		expect(verdictsFromEnv("enabled")).toBe(false);
		expect(verdictsFromEnv("2")).toBe(false);
		expect(verdictsFromEnv("0")).toBe(false);
		expect(verdictsFromEnv("")).toBe(false);
	});
});
