import { describe, expect, test } from "bun:test";
import { failureModesFromEnv, type FailureRow, foldLibrary, normaliseMessage, parseFailure, patternKeyOf, preflight } from "./failure-modes.ts";

describe("normaliseMessage and the pattern key", () => {
	test("what varies between runs is replaced so the same failure reads the same", () => {
		const a = normaliseMessage("Build failed for run 8f3a9c21 at /tmp/work/abc/pkg/a.ts line 42: see https://ci.example.com/run/991");
		const b = normaliseMessage("Build failed for run deadbeef01 at /var/ci/x/pkg/a.ts line 7: see https://ci.example.com/run/12");
		expect(a).toBe(b);
		expect(a).toContain("<id>");
		expect(a).toContain("<n>");
		expect(a).toContain("<url>");
		expect(a).toContain("<path>");
		expect(patternKeyOf("gate-fail", a)).toBe(patternKeyOf("gate-fail", b));
		expect(patternKeyOf("infra", a)).not.toBe(patternKeyOf("gate-fail", a));
	});

	test("a secret in the message never survives into the pattern", () => {
		expect(normaliseMessage("auth failed with token ghp_abcdefghijklmnopqrstuvwxyz0123456789")).not.toContain("ghp_");
	});
});

describe("parseFailure", () => {
	test("a class and a message; optional place and remedy; text is bounded", () => {
		const ok = parseFailure({ class: "gate-fail", message: "ci red on run 12", phase: "execute", tool: "bun", graph_id: "g1", remedy: "rerun" });
		expect(ok).toMatchObject({ ok: true, value: { cls: "gate-fail", phase: "execute", tool: "bun", remedy: "rerun" } });
		const long = parseFailure({ class: "other", message: "x".repeat(900) });
		expect(long.ok && long.value.message.length).toBe(240);
	});

	test("junk is refused with a reason", () => {
		for (const bad of [{ message: "boom here" }, { class: "nope", message: "boom here" }, { class: "other", message: "x" }, { class: "other", message: "12345 67890" }, { class: "other", message: "boom here", phase: "bad phase" }, { class: "other", message: "boom here", graph_id: "bad id" }]) expect(parseFailure(bad as never).ok).toBe(false);
	});
});

const rec = (message: string, over: Record<string, unknown> = {}, atS = 0): FailureRow => {
	const parsed = parseFailure({ class: "gate-fail", message, ...over });
	if (!parsed.ok) throw new Error(parsed.problem);
	const v = parsed.value;
	return { surface: "omp", ts: new Date(Date.UTC(2026, 11, 20, 0, 0, atS)).toISOString(), payload: { action: "failure.record", class: v.cls, pattern: v.pattern, normalised: v.normalised, message: v.message, graph_id: v.graph_id, node_id: v.node_id, phase: v.phase, tool: v.tool, remedy: v.remedy } };
};

describe("foldLibrary", () => {
	test("the same failure from different runs is one pattern with a count, loops, histograms and the latest exemplar", () => {
		const library = foldLibrary([rec("ci red on run 12", { graph_id: "g1", phase: "execute", tool: "bun" }, 0), rec("ci red on run 99", { graph_id: "g2", phase: "execute", tool: "bun" }, 1), rec("ci red on run 7", { graph_id: "g2", node_id: "p2", phase: "verify", tool: "pytest" }, 2)]);
		expect(library).toHaveLength(1);
		expect(library[0]).toMatchObject({ count: 3, loops: 2, phases: { execute: 2, verify: 1 }, tools: { bun: 2, pytest: 1 }, exemplar: "ci red on run 7" });
	});

	test("a retry of the same failure on the same loop and node counts once and can still add a remedy", () => {
		const library = foldLibrary([rec("ci red on run 12", { graph_id: "g1", node_id: "p1" }, 0), rec("ci red on run 13", { graph_id: "g1", node_id: "p1", remedy: "pin the toolchain" }, 1)]);
		expect(library[0]).toMatchObject({ count: 1, remedies: ["pin the toolchain"] });
	});

	test("remedies are newest first, distinct, at most three; different classes are different patterns; junk rows are skipped", () => {
		const rows = ["a", "b", "c", "d"].map((r, i) => rec("ci red on run 5", { graph_id: `g${i}`, remedy: `remedy ${r}` }, i));
		expect(foldLibrary(rows)[0]?.remedies).toEqual(["remedy d", "remedy c", "remedy b"]);
		expect(foldLibrary([rec("ci red", { class: "infra" }), rec("ci red", { class: "stall" }), { surface: "omp", ts: "t", payload: { action: "other" } }])).toHaveLength(2);
	});
});

describe("preflight", () => {
	const library = foldLibrary([
		...[1, 2, 3].map((i) => rec(`migration lock timeout on run ${i}`, { graph_id: `g${i}`, phase: "execute", tool: "psql", class: "infra" }, i)),
		rec("flaky snapshot test in the docs build", { graph_id: "g9", phase: "verify", tool: "bun" }, 9),
		...[1, 2, 3, 4, 5].map((i) => rec(`unrelated disk full on host ${i}`, { graph_id: `h${i}`, phase: "deploy", tool: "rsync", class: "infra" }, 10 + i)),
	]);

	test("nothing known means none", () => {
		expect(preflight({ tool: "bun" }, [])).toEqual({ risk: "none", hits: [], considered: 0 });
	});

	test("a tool and phase match on a pattern that has recurred is high risk, with why", () => {
		const result = preflight({ phase: "execute", tool: "psql", cls: "infra", text: "run the database migration" }, library);
		expect(result.risk).toBe("high");
		expect(result.hits[0]?.pattern.normalised).toContain("migration lock timeout");
		expect(result.hits[0]?.why).toEqual(expect.arrayContaining(["hit with psql", "hit in execute (3x)", "class infra"]));
	});

	test("a pattern that is merely frequent is not returned: relevance comes from tool, phase or wording", () => {
		const result = preflight({ phase: "plan", tool: "git" }, library);
		expect(result.hits).toEqual([]);
		expect(result.risk).toBe("none");
	});

	test("a single occurrence matched by tool is low; recurrence by wording alone can warn", () => {
		expect(preflight({ tool: "bun" }, library)).toMatchObject({ risk: "low", hits: [{ pattern: { normalised: expect.stringContaining("flaky snapshot") } }] });
		expect(preflight({ text: "migration lock timeout on run" }, library).risk).toBe("high");
	});

	test("at most five hits, best first", () => {
		const many = foldLibrary(Array.from({ length: 8 }, (_, i) => rec(`distinct failure number ${"x".repeat(i + 1)} kind${i}`, { graph_id: `g${i}`, tool: "bun" }, i)));
		expect(preflight({ tool: "bun" }, many).hits).toHaveLength(5);
	});
});

describe("settings", () => {
	test("on for 1, true, yes or on; off for anything else", () => {
		expect(failureModesFromEnv(" ON ")).toBe(true);
		for (const on of ["1", "true", "yes"]) expect(failureModesFromEnv(on)).toBe(true);
		for (const off of [undefined, "onn", "enabled", "2", "", "off", "0"]) expect(failureModesFromEnv(off)).toBe(false);
	});
});
