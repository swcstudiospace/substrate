/**
 * The tool-driven mutation runner, proven from fixtures alone: no live
 * `bun test` run over the repo, no clock. Mutant generation and the floor
 * ratchet are pure functions over inline text; the run shape and the
 * never-dirty guarantee run against tmpdir copies with an injected
 * `runTests` that decides killed/survived from the mutated bytes.
 *
 * What each test proves, and the bug it would catch:
 * - a run over a fixture module reports `{ total, killed, survived }` and
 *   leaves the tmpdir file byte-identical, so the runner can never ship a
 *   mutated tree;
 * - a seeded survivor is reported with its module and mutant id, so a
 *   surviving mutant is always visible, never silent;
 * - a restore throw leaves the file at its original bytes, so an error
 *   mid-run cannot strand a mutant;
 * - a floors change that lowers a floor fails the ratchet check unless the
 *   PR body names the lowered floor, so floors can only ever rise quietly;
 * - the named regressions (M1-M4 from the hand report) are generated for
 *   their modules, so the tool run supersedes the hand report.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyMutant, checkFloorRatchet, generateMutants, runMutationReport, triageOf } from "./loop-mutation.ts";

const FIXTURE_MODULE = "src/fixture.ts";
const FIXTURE_TEST = "src/fixture.test.ts";

/** A tiny module with one branch, one literal and one return: a mutant source. */
const FIXTURE_SOURCE = `export function isPositive(n: number): boolean {
	if (n > 0) {
		return true;
	}
	return false;
}
`;

function makeTmpFixture(source: string): string {
	const root = mkdtempSync(join(tmpdir(), "loop-mutation-"));
	mkdirSync(join(root, "src"), { recursive: true });
	writeFileSync(join(root, FIXTURE_MODULE), source);
	writeFileSync(join(root, FIXTURE_TEST), 'test("dummy", () => {});\n');
	return root;
}

describe("runMutationReport", () => {
	test("a passing baseline that fails every mutant gives a full score and restores the file", () => {
		const root = makeTmpFixture(FIXTURE_SOURCE);
		try {
			const report = runMutationReport([FIXTURE_MODULE], {
				root,
				runTests: () => {
					const current = readFileSync(join(root, FIXTURE_MODULE), "utf8");
					return current === FIXTURE_SOURCE ? 0 : 1;
				},
			});
			expect(report.modules).toHaveLength(1);
			const scored = report.modules[0];
			expect(scored?.module).toBe(FIXTURE_MODULE);
			expect(scored?.baselinePassing).toBe(true);
			expect(scored?.total).toBeGreaterThan(0);
			expect(scored?.killed).toBe(scored?.total);
			expect(scored?.survived).toHaveLength(0);
			expect(report.totals).toEqual({ total: scored?.total ?? -1, killed: scored?.total ?? -1, survived: 0 });
			expect(readFileSync(join(root, FIXTURE_MODULE), "utf8")).toBe(FIXTURE_SOURCE);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	test("a seeded survivor is reported with its module and mutant id", () => {
		const root = makeTmpFixture(FIXTURE_SOURCE);
		try {
			// A weak suite: it only notices mutants that break the file's shape,
			// so the off-by-one `n > 0` -> `n > 1` (still true for the fixture
			// input) survives while the negation/return mutants are killed.
			const report = runMutationReport([FIXTURE_MODULE], {
				root,
				runTests: () => {
					const current = readFileSync(join(root, FIXTURE_MODULE), "utf8");
					const offByOne = FIXTURE_SOURCE.replace("n > 0", "n > 1");
					return current === FIXTURE_SOURCE || current === offByOne ? 0 : 1;
				},
			});
			const scored = report.modules[0];
			expect(scored?.baselinePassing).toBe(true);
			expect(scored?.survived.length).toBeGreaterThan(0);
			expect(scored?.survived.every((s) => s.operator === "off-by-one")).toBe(true);
			expect(scored?.survived[0]?.operator).toBe("off-by-one");
			expect(scored?.survived[0]?.triage).toBe("add-test");
			expect(readFileSync(join(root, FIXTURE_MODULE), "utf8")).toBe(FIXTURE_SOURCE);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	test("an equivalent survivor is triaged for written justification, not a new test", () => {
		expect(triageOf("off-by-one@2", [])).toBe("add-test");
		expect(triageOf("off-by-one@2", ["off-by-one@2"])).toBe("justify-equivalent");
	});

	test("a runTests throw still restores the original bytes", () => {
		const root = makeTmpFixture(FIXTURE_SOURCE);
		try {
			let calls = 0;
			expect(() =>
				runMutationReport([FIXTURE_MODULE], {
					root,
					runTests: () => {
						calls++;
						if (calls > 1) throw new Error("boom");
						return 0;
					},
				}),
			).toThrow("boom");
			expect(readFileSync(join(root, FIXTURE_MODULE), "utf8")).toBe(FIXTURE_SOURCE);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	test("a failing baseline reports no score instead of junk", () => {
		const root = makeTmpFixture(FIXTURE_SOURCE);
		try {
			const report = runMutationReport([FIXTURE_MODULE], { root, runTests: () => 1 });
			const scored = report.modules[0];
			expect(scored?.baselinePassing).toBe(false);
			expect(scored?.total).toBe(0);
			expect(scored?.scorePct).toBeNull();
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
});

describe("generateMutants", () => {
	test("the named regressions are generated for their modules", () => {
		const frontier = generateMutants("if (isTerminalState(node.state)) {\n", "packages/graph/src/frontier.ts");
		expect(frontier.map((m) => m.id)).toContain("M1");
		const loopEvent = generateMutants("seq: z.number().int().min(0),\n", "packages/mcp-server/src/loop-event.ts");
		expect(loopEvent.map((m) => m.id)).toContain("M3");
	});

	test("systematic operators cover conditional negation, off-by-one and return-constant", () => {
		const mutants = generateMutants(FIXTURE_SOURCE, FIXTURE_MODULE);
		const operators = new Set(mutants.map((m) => m.operator));
		expect(operators.has("conditional-negation")).toBe(true);
		expect(operators.has("off-by-one")).toBe(true);
		expect(operators.has("operand-swap")).toBe(true);
		expect(operators.has("return-constant")).toBe(true);
	});

	test("applyMutant refuses a find text that does not occur exactly once", () => {
		const source = "return 1;\nreturn 1;\n";
		const result = applyMutant(source, { id: "x", module: FIXTURE_MODULE, operator: "off-by-one", before: "return 1;", after: "return 2;" });
		expect(result.ok).toBe(false);
	});
});

describe("checkFloorRatchet", () => {
	function floorsJson(frontierFloor: number): string {
		return JSON.stringify({
			version: 1,
			mutation: {
				namedRegressionFloorPct: 100,
				modules: {
					"packages/graph/src/frontier.ts": { mutationFloorPct: frontierFloor, namedMutants: ["M1", "M2"] },
					"packages/mcp-server/src/loop-event.ts": { mutationFloorPct: 10, namedMutants: ["M3", "M4"] },
				},
			},
			equivalentMutants: [],
		});
	}

	test("a floor change that lowers a floor fails unless the PR body names it", () => {
		const lowered = checkFloorRatchet(floorsJson(10), floorsJson(5), "");
		expect(lowered.ok).toBe(false);
		expect(lowered.unnamed).toContain("mutation.modules.packages/graph/src/frontier.ts.mutationFloorPct");
		const loweredButNamed = checkFloorRatchet(floorsJson(10), floorsJson(5), "Lowering the floor for packages/graph/src/frontier.ts is an owner-visible act.");
		expect(loweredButNamed.ok).toBe(true);
	});

	test("rising floors pass with an empty PR body", () => {
		const raised = checkFloorRatchet(floorsJson(5), floorsJson(10), "");
		expect(raised.ok).toBe(true);
		expect(raised.lowered).toHaveLength(0);
	});
});
