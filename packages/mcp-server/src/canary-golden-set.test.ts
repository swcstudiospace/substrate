import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GOLDEN_SET_MAX_BYTES, GOLDEN_SET_MAX_IDS, GOLDEN_SET_MAX_ROWS, loadGoldenSet, parseGoldenSet } from "./canary-golden-set.ts";

describe("parseGoldenSet (MF28)", () => {
	test("accepts a set whose anda rows name a surface, and trims what it keeps", () => {
		const set = parseGoldenSet({
			surface: " substrate ",
			rows: [
				{ query: " deploy window ", expected: { anda: [" m1 "], hindsight: ["h1"] } },
				{ query: "project codename", expected: { lightrag: ["docs/a.md"] } },
			],
		});
		expect(set).toEqual({
			surface: "substrate",
			rows: [
				{ query: "deploy window", expected: { anda: ["m1"], hindsight: ["h1"] } },
				{ query: "project codename", expected: { lightrag: ["docs/a.md"] } },
			],
		});
	});

	test("a set with no anda expectation needs no surface", () => {
		expect(parseGoldenSet({ rows: [{ query: "q", expected: { hindsight: ["h1"] } }] })).toEqual({
			surface: null,
			rows: [{ query: "q", expected: { hindsight: ["h1"] } }],
		});
	});

	test("refuses anything outside the shape rather than guessing", () => {
		const oneRow = (expected: unknown, query: unknown = "q") => ({ surface: "substrate", rows: [{ query, expected }] });
		const bad: unknown[] = [
			null,
			[],
			{ rows: [] },
			{ rows: [{ query: "q", expected: { hindsight: ["h1"] } }], surface: 7 },
			oneRow({ hindsight: [] }),
			oneRow({ hindsight: [""] }),
			oneRow({ hindsight: ["h1", 2] }),
			oneRow({ hindsight: "h1" }),
			oneRow({ openai: ["x"] }),
			oneRow({}),
			oneRow({ hindsight: ["h1"] }, ""),
			oneRow({ hindsight: ["h1"] }, 9),
			{ rows: [{ query: "q", expected: { anda: ["m1"] } }] },
			{ rows: Array.from({ length: GOLDEN_SET_MAX_ROWS + 1 }, () => ({ query: "q", expected: { hindsight: ["h"] } })) },
			oneRow({ hindsight: Array.from({ length: GOLDEN_SET_MAX_IDS + 1 }, (_, i) => `h${i}`) }),
		];
		for (const value of bad) expect(parseGoldenSet(value)).toBeNull();
	});
});

describe("loadGoldenSet (MF28)", () => {
	const dir = mkdtempSync(join(tmpdir(), "canary-golden-"));
	const write = (name: string, text: string): string => {
		const path = join(dir, name);
		writeFileSync(path, text);
		return path;
	};

	test("a missing file is null, never a guessed set", () => {
		expect(loadGoldenSet(join(dir, "absent.json"))).toBeNull();
	});

	test("a directory is not a golden set, never read as a file", () => {
		expect(loadGoldenSet(dir)).toBeNull();
	});

	test("a valid file loads; invalid JSON and an oversized file are null", () => {
		const valid = write("valid.json", JSON.stringify({ surface: "substrate", rows: [{ query: "q", expected: { hindsight: ["h1"] } }] }));
		expect(loadGoldenSet(valid)).toEqual({ surface: "substrate", rows: [{ query: "q", expected: { hindsight: ["h1"] } }] });
		expect(loadGoldenSet(write("broken.json", "{ not json"))).toBeNull();
		expect(loadGoldenSet(write("large.json", "x".repeat(GOLDEN_SET_MAX_BYTES + 1)))).toBeNull();
	});

	test("the temporary directory is removed", () => {
		rmSync(dir, { recursive: true, force: true });
		expect(loadGoldenSet(join(dir, "gone.json"))).toBeNull();
	});
});

describe("golden-set intent labels (MF8)", () => {
	test("a row may carry a recall intent; an unknown intent refuses the whole set; no intent means no key", () => {
		expect(parseGoldenSet({ surface: "substrate", rows: [{ query: "q", intent: "procedural", expected: { hindsight: ["h1"] } }] })).toEqual({
			surface: "substrate",
			rows: [{ query: "q", intent: "procedural", expected: { hindsight: ["h1"] } }],
		});
		expect(parseGoldenSet({ rows: [{ query: "q", intent: "astrology", expected: { hindsight: ["h1"] } }] })).toBeNull();
		expect(parseGoldenSet({ rows: [{ query: "q", expected: { hindsight: ["h1"] } }] })?.rows[0]).not.toHaveProperty("intent");
	});
});
