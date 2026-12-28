import { describe, expect, test } from "bun:test";
import { parseBankName } from "../memory-banks.ts";
import { BANK_TREE, bankLineage, hierarchyEdges, surfaceEdges, treeBankName, treeProblems, type TreeNode } from "./bank-tree.ts";

describe("the ct2 bank tree", () => {
	test("is 27 valid topic banks with one top", () => {
		expect(treeProblems(BANK_TREE, "sub-")).toEqual([]);
		expect(BANK_TREE.length).toBe(27);
		expect(["top", "area", "leaf"].map((level) => BANK_TREE.filter((node) => node.level === level).length)).toEqual([1, 5, 21]);
		expect(bankLineage("facts")).toEqual(["facts", "area-knowledge", "continuum"]);
		for (const node of BANK_TREE) expect(parseBankName(treeBankName("sub-", node.key), "sub-")).toMatchObject({ kind: "topic" });
	});

	test("links a leaf to its area and the top, and an area to the top", () => {
		const from = (bank: string) => hierarchyEdges("sub-").filter((edge) => edge.from_bank === bank).map((edge) => [edge.to_bank, edge.weight]);
		expect(from("sub-topic-ct2-tools")).toEqual([["sub-topic-ct2-area-execution", 1], ["sub-topic-ct2-continuum", 0.5]]);
		expect(from("sub-topic-ct2-area-execution")).toEqual([["sub-topic-ct2-continuum", 1]]);
		expect(from("sub-topic-ct2-continuum")).toEqual([]);
	});

	test("gives each surface bank no more links than one recall follows", () => {
		expect(surfaceEdges("sub-", ["omp"]).map((edge) => edge.to_bank)).toEqual([
			"sub-topic-ct2-lessons-learnt",
			"sub-topic-ct2-decisions",
			"sub-topic-ct2-tools",
			"sub-topic-ct2-continuum",
		]);
	});

	test("refuses a second top, a duplicate and a parent that is missing or of the wrong level", () => {
		const top = BANK_TREE[0] as TreeNode;
		const problems = (extra: TreeNode) => treeProblems([...BANK_TREE, extra], "sub-").join(";");
		expect(problems({ ...top, key: "docs" })).toContain("one top bank");
		expect(problems(top)).toContain("duplicate bank continuum");
		expect(treeProblems([top, { key: "docs", level: "leaf", parent: "area-knowledge", mission: "" }], "sub-").join(";")).toContain("found missing");
		expect(treeProblems([top, { key: "docs", level: "leaf", parent: "continuum", mission: "" }], "sub-").join(";")).toContain("found top");
	});
});
