/**
 * `loop-anchor-submit`: flag and dry-run gating of anchor submission.
 *
 * Proved here with a fake submitter (no network): with the flag off or
 * `dryRun: true` the submitter is never called and the result is
 * `{ dryRun: true }`; with the flag on exactly one submission runs with
 * the record's `rootHex` and its signature is returned; a throwing
 * submitter yields `{ error }` instead of throwing, so the batch stays
 * in the backlog rather than crashing the loop.
 */
import { describe, expect, test } from "bun:test";
import { LOOP_ANCHOR_FLAG, submitAnchorBatch, type AnchorSubmitter, type SubmitAnchorBatchInput } from "./loop-anchor-submit.ts";
import type { LoopAnchorRecord } from "./loop-notary.ts";

const RECORD: LoopAnchorRecord = {
	graphId: "graph-1",
	gate: "verify",
	startSeq: 1,
	endSeq: 3,
	rootHex: "ab".repeat(32),
};

const SIGNATURE = "5".repeat(88);
const ON = { [LOOP_ANCHOR_FLAG]: "on" } as const;
const OFF = {} as const;

/** A fake submitter that records every call, then runs `behaviour`. */
function fakeSubmitter(behaviour?: (rootHex: string) => Promise<{ signature: string }>): { submitter: AnchorSubmitter; calls: string[] } {
	const calls: string[] = [];
	const submitter: AnchorSubmitter = (rootHex: string) => {
		calls.push(rootHex);
		return behaviour ? behaviour(rootHex) : Promise.resolve({ signature: SIGNATURE });
	};
	return { submitter, calls };
}

function input(overrides: Partial<SubmitAnchorBatchInput> = {}): SubmitAnchorBatchInput {
	return { submitter: fakeSubmitter().submitter, record: RECORD, env: OFF, ...overrides };
}

describe("submitAnchorBatch gating", () => {
	test("flag off (unset) never calls the submitter", async () => {
		const fake = fakeSubmitter();
		const result = await submitAnchorBatch(input({ submitter: fake.submitter }));
		expect(fake.calls).toEqual([]);
		expect(result).toEqual({ dryRun: true });
	});

	test("flag off (anything but 1/true/yes/on) never calls the submitter", async () => {
		for (const value of ["off", "0", "no", "bogus", ""]) {
			const fake = fakeSubmitter();
			const result = await submitAnchorBatch(input({ submitter: fake.submitter, env: { [LOOP_ANCHOR_FLAG]: value } }));
			expect(fake.calls).toEqual([]);
			expect(result).toEqual({ dryRun: true });
		}
	});

	test("dryRun never calls the submitter even with the flag on", async () => {
		const fake = fakeSubmitter();
		const result = await submitAnchorBatch(input({ submitter: fake.submitter, env: ON, dryRun: true }));
		expect(fake.calls).toEqual([]);
		expect(result).toEqual({ dryRun: true });
	});

	test("flag on makes one submission with the record root and returns its signature", async () => {
		const fake = fakeSubmitter();
		const result = await submitAnchorBatch(input({ submitter: fake.submitter, env: ON }));
		expect(fake.calls).toEqual([RECORD.rootHex]);
		expect(result).toEqual({ signature: SIGNATURE, dryRun: false });
	});

	test("flag on accepts every toggle spelling, case-insensitively", async () => {
		for (const value of ["1", "true", "yes", "on", "ON", " True "]) {
			const fake = fakeSubmitter();
			const result = await submitAnchorBatch(input({ submitter: fake.submitter, env: { [LOOP_ANCHOR_FLAG]: value } }));
			expect(fake.calls).toEqual([RECORD.rootHex]);
			expect(result).toEqual({ signature: SIGNATURE, dryRun: false });
		}
	});
});

describe("submitAnchorBatch failures", () => {
	test("a throwing submitter returns { error } instead of throwing", async () => {
		const fake = fakeSubmitter(() => Promise.reject(new Error("send failed: rpc down")));
		await expect(submitAnchorBatch(input({ submitter: fake.submitter, env: ON }))).resolves.toEqual({ error: "send failed: rpc down", dryRun: false });
		const result = await submitAnchorBatch(input({ submitter: fake.submitter, env: ON }));
		expect(result.error).toContain("rpc down");
		expect(result.dryRun).toBe(false);
		expect(result.signature).toBeUndefined();
	});

	test("a non-Error rejection is stringified into { error }", async () => {
		const fake = fakeSubmitter(() => Promise.reject("not an error"));
		const result = await submitAnchorBatch(input({ submitter: fake.submitter, env: ON }));
		expect(result).toEqual({ error: "not an error", dryRun: false });
	});
});
