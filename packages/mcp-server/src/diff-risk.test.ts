import { describe, expect, test } from "bun:test";
import { adviseStrictness, diffRiskFromEnv, foldObservations, type DiffRiskRow, MIN_SAMPLES, type Observation, parseFiles, parseRecordInput, shapeOf } from "./diff-risk.ts";

const f = (path: string, additions = 5, deletions = 0) => ({ path, additions, deletions });

describe("shapeOf", () => {
	test("size and file buckets and their boundaries", () => {
		expect(shapeOf([f("a.ts", 5, 5)])).toMatchObject({ size: "xs", files: "1", changed_lines: 10 });
		expect(shapeOf([f("a.ts", 6, 5)])).toMatchObject({ size: "s" });
		expect(shapeOf([f("a.ts", 100, 100)])).toMatchObject({ size: "m" });
		expect(shapeOf([f("a.ts", 400, 400)])).toMatchObject({ size: "l" });
		expect(shapeOf([f("a.ts", 400, 401)])).toMatchObject({ size: "xl" });
		expect(shapeOf(Array.from({ length: 5 }, (_, i) => f(`p${i}.ts`)))).toMatchObject({ files: "2-5" });
		expect(shapeOf(Array.from({ length: 6 }, (_, i) => f(`p${i}.ts`)))).toMatchObject({ files: "6-20" });
		expect(shapeOf(Array.from({ length: 21 }, (_, i) => f(`p${i}.ts`)))).toMatchObject({ files: "21+" });
	});

	test("risk classes: migrations, CI, dependencies, configuration, and the all-docs and all-tests classes", () => {
		expect(shapeOf([f("db/migrations/001.sql"), f(".github/workflows/ci.yml"), f("package.json"), f("tsconfig.json"), f("src/a.ts")]).classes).toEqual(["ci", "config", "deps", "migration"]);
		expect(shapeOf([f("docs/a.md"), f("README.md")]).classes).toEqual(["docs-only"]);
		expect(shapeOf([f("src/a.test.ts"), f("tests/x.py")]).classes).toEqual(["tests-only"]);
		expect(shapeOf([f("docs/a.md"), f("src/a.ts")]).classes).toEqual([]);
		expect(shapeOf([f("src/a.ts")]).key).toBe("xs|1|");
		expect(shapeOf([f("package.json")]).coarse_key).toBe("xs|deps");
	});
});

describe("parse", () => {
	test("a file list needs 1 to 500 well-formed entries", () => {
		expect(parseFiles([f("a")]).ok).toBe(true);
		for (const bad of [[], "x", [{ path: "", additions: 1, deletions: 1 }], [{ path: "a", additions: -1, deletions: 0 }], [{ path: "a", additions: 1.5, deletions: 0 }], Array.from({ length: 501 }, () => f("a"))]) expect(parseFiles(bad).ok).toBe(false);
	});

	test("a record needs a ref, a gate, an outcome and files; text is redacted and bounded", () => {
		expect(parseRecordInput({ ref: "https://github.com/o/r/pull/1", gate: "ci", outcome: "fail", files: [f("a.ts")], reason: "x".repeat(500) })).toMatchObject({ ok: true, reason: "x".repeat(200) });
		for (const bad of [{ gate: "ci", outcome: "pass", files: [f("a")] }, { ref: "r", gate: "BAD GATE", outcome: "pass", files: [f("a")] }, { ref: "r", gate: "ci", outcome: "maybe", files: [f("a")] }, { ref: "r", gate: "ci", outcome: "pass", repo: "no-slash", files: [f("a")] }, { ref: "r", gate: "ci", outcome: "pass" }]) expect(parseRecordInput(bad as never).ok).toBe(false);
	});
});

const obs = (n: number, key: string, coarse: string, fail: number, gate = "ci"): Observation[] => Array.from({ length: n }, (_, i) => ({ ref: `${key}-${gate}-${i}`, gate, repo: null, outcome: i < fail ? "fail" : "pass", key, coarse_key: coarse, size: "m", at: "t" }));
const SHAPE = shapeOf([f("package.json", 50, 50), f("src/a.ts", 5, 5)]);

describe("foldObservations", () => {
	const row = (ref: string, gate: string, outcome: string, atS = 0): DiffRiskRow => ({ surface: "omp", ts: new Date(Date.UTC(2026, 11, 20, 0, 0, atS)).toISOString(), payload: { action: "diff.risk.record", ref, gate, outcome, key: "k", coarse_key: "c", size: "m", repo: "o/r" } });
	test("the first outcome per change and gate counts; a retry does not; malformed rows are skipped", () => {
		const out = foldObservations([row("r1", "ci", "fail", 0), row("r1", "ci", "pass", 1), row("r1", "review", "pass", 2), row("r2", "ci", "pass", 3), { surface: "omp", ts: "t", payload: { action: "other" } }, { surface: "omp", ts: "t", payload: { action: "diff.risk.record", ref: "r3" } }]);
		expect(out.map((o) => [o.ref, o.gate, o.outcome])).toEqual([["r1", "ci", "fail"], ["r1", "review", "pass"], ["r2", "ci", "pass"]]);
	});
});

describe("adviseStrictness", () => {
	test("too few observations of the shape is insufficient and recommends nothing", () => {
		expect(adviseStrictness(SHAPE, obs(MIN_SAMPLES - 1, SHAPE.key, SHAPE.coarse_key, 7)).strictness).toBe("insufficient");
		expect(adviseStrictness(SHAPE, []).strictness).toBe("insufficient");
	});

	test("a shape that fails far more often than the baseline is strict, with the evidence in the reason", () => {
		const observations = [...obs(10, SHAPE.key, SHAPE.coarse_key, 6), ...obs(40, "other", "o", 2)];
		const advice = adviseStrictness(SHAPE, observations);
		expect(advice).toMatchObject({ strictness: "strict", basis: "exact", exact: { samples: 10, failures: 6, rate: 0.6 }, baseline: { samples: 50, failures: 8 } });
		expect(advice.lift).toBeCloseTo(3.75, 2);
		expect(advice.reason).toContain("60 %");
	});

	test("a shape that almost never fails against a real baseline is relaxed; one near the baseline is normal", () => {
		expect(adviseStrictness(SHAPE, [...obs(10, SHAPE.key, SHAPE.coarse_key, 0), ...obs(40, "other", "o", 20)]).strictness).toBe("relaxed");
		expect(adviseStrictness(SHAPE, [...obs(10, SHAPE.key, SHAPE.coarse_key, 3), ...obs(40, "other", "o", 12)]).strictness).toBe("normal");
	});

	test("no failures anywhere is normal, never relaxed (no baseline to compare to)", () => {
		expect(adviseStrictness(SHAPE, obs(12, SHAPE.key, SHAPE.coarse_key, 0)).strictness).toBe("normal");
	});

	test("the coarse key stands in when the exact shape has too few observations, and says so", () => {
		const observations = [...obs(3, SHAPE.key, SHAPE.coarse_key, 3), ...obs(9, "other-files", SHAPE.coarse_key, 6), ...obs(40, "x", "y", 2)];
		expect(adviseStrictness(SHAPE, observations)).toMatchObject({ basis: "coarse", strictness: "strict" });
	});

	test("a gate filter judges that gate alone and the breakdown names each gate", () => {
		const observations = [...obs(10, SHAPE.key, SHAPE.coarse_key, 8, "ci"), ...obs(10, SHAPE.key, SHAPE.coarse_key, 0, "review"), ...obs(30, "x", "y", 3, "ci")];
		expect(adviseStrictness(SHAPE, observations, "ci").strictness).toBe("strict");
		expect(adviseStrictness(SHAPE, observations).by_gate.map((g) => [g.gate, g.rate])).toEqual([["ci", 0.8], ["review", 0]]);
	});
});

describe("settings", () => {
	test("on for 1/true/yes/on, off otherwise", () => {
		for (const spelling of [" ON ", "1", "true", "yes"]) expect(diffRiskFromEnv(spelling)).toBe(true);
		for (const other of ["onn", "enabled", "2", "", "off", "0"]) expect(diffRiskFromEnv(other)).toBe(false);
	});
});
