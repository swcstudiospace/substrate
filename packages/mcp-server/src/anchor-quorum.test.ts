import { describe, expect, test } from "bun:test";
import { combineAnchorVerdicts } from "./anchor-quorum.ts";
import { CHECKPOINT_VERIFY_STATUSES, type CheckpointVerifyStatus } from "./checkpoint-verify.ts";

// Every unordered pair of verdicts: [a, b, quorum 1, quorum 2].
const TABLE: Array<[CheckpointVerifyStatus, CheckpointVerifyStatus, CheckpointVerifyStatus, CheckpointVerifyStatus]> = [
	["anchored", "anchored", "anchored", "anchored"],
	["anchored", "pending", "anchored", "pending"],
	["anchored", "unanchored", "anchored", "unanchored"],
	["anchored", "unverified", "anchored", "unverified"],
	["anchored", "mismatch", "mismatch", "mismatch"],
	["pending", "pending", "pending", "pending"],
	["pending", "unanchored", "pending", "unanchored"],
	["pending", "unverified", "pending", "unverified"],
	["pending", "mismatch", "mismatch", "mismatch"],
	["unanchored", "unanchored", "unanchored", "unanchored"],
	["unanchored", "unverified", "unverified", "unanchored"],
	["unanchored", "mismatch", "mismatch", "mismatch"],
	["unverified", "unverified", "unverified", "unverified"],
	["unverified", "mismatch", "mismatch", "mismatch"],
	["mismatch", "mismatch", "mismatch", "mismatch"],
];

describe("two-chain verdict", () => {
	test("the table covers every pair", () => {
		const n = CHECKPOINT_VERIFY_STATUSES.length;
		expect(new Set(TABLE.map(([a, b]) => [a, b].sort().join())).size).toBe((n * (n + 1)) / 2);
	});

	test.each(TABLE)("%s + %s", (a, b, one, two) => {
		for (const [x, y] of [
			[a, b],
			[b, a],
		] as const) {
			expect(combineAnchorVerdicts(x, y, 1)).toBe(one);
			expect(combineAnchorVerdicts(x, y, 2)).toBe(two);
		}
	});
});
