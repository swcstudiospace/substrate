/** The skip list the server reads to tell a removed file from one the scan chose not to send. */
import { describe, expect, test } from "bun:test";
import { completeSkips } from "./ingest.ts";

describe("completeSkips", () => {
	const listed = [{ repo: "Acme/Alpha", path: "a.bin", reason: "binary" as const }, { repo: "Acme/Alpha", path: "we\\ird.md", reason: "bad-path" as const }];
	const report = { checkouts: 1, repos: [], collapsed: { clones: 0, worktrees: 0, identical: 0, identicalGroups: 0, identicalCopies: [] }, skipped: listed, emptyCollections: 0, notes: [] };

	test("names every nameable skip, and nothing at all when the list was capped", () => {
		expect(completeSkips({ ...report, skippedByReason: { binary: 1, "bad-path": 1 } })).toEqual([{ repo: "Acme/Alpha", path: "a.bin", reason: "binary" }]);
		expect(completeSkips({ ...report, skippedByReason: { binary: 2, "bad-path": 1 } })).toBeUndefined();
	});
});
