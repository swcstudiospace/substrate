/**
 * The flag-flip planner, proved from the plan shape alone — no live
 * environment is ever touched:
 *
 * - one `set` step per changed flag, in sorted flag-name order, so a flip
 *   changes one flag at a time in a deterministic order;
 * - a trailing `rollback` step is always present, restoring the current
 *   snapshot at the requested percentage;
 * - flags already at their target value and flags absent from `target`
 *   produce no `set` step;
 * - the CLI defaults to `--dry-run` and prints the plan, and `--apply`
 *   without `--confirm` is a usage error (exit 2, nothing applied).
 */
import { describe, expect, test } from "bun:test";
import { main, parseArgs, planFlip } from "./loop-flag-flip.ts";

const CURRENT = { "flag-a": false, "flag-b": true, "flag-c": false };
const TARGET = { "flag-a": true, "flag-b": true, "flag-c": true, "flag-d": true };

function capture() {
	const out: string[] = [];
	const err: string[] = [];
	return {
		io: { stdout: (line: string) => out.push(line), stderr: (line: string) => err.push(line) },
		out,
		err,
	};
}

describe("planFlip ordering", () => {
	test("emits one set step per changed flag in sorted flag order", () => {
		expect(planFlip(CURRENT, TARGET, 25)).toEqual([
			{ kind: "set", flag: "flag-a", from: false, to: true },
			{ kind: "set", flag: "flag-c", from: false, to: true },
			{ kind: "set", flag: "flag-d", from: false, to: true },
			{ kind: "rollback", pct: 25, restore: CURRENT },
		]);
	});

	test("the same plan comes out deterministically on every call", () => {
		expect(planFlip(CURRENT, TARGET, 25)).toEqual(planFlip(CURRENT, TARGET, 25));
	});

	test("flag order does not depend on the target's key insertion order", () => {
		const reordered = { "flag-d": true, "flag-c": true, "flag-b": true, "flag-a": true };
		expect(planFlip(CURRENT, reordered, 25)).toEqual(planFlip(CURRENT, TARGET, 25));
	});
});

describe("planFlip rollback and no-ops", () => {
	test("a rollback step is always present, last, restoring current at rollbackPct", () => {
		const steps = planFlip(CURRENT, TARGET, 10);
		expect(steps.at(-1)).toEqual({ kind: "rollback", pct: 10, restore: CURRENT });
	});

	test("flags already at target produce no set step", () => {
		expect(planFlip(CURRENT, { "flag-b": true }, 5)).toEqual([{ kind: "rollback", pct: 5, restore: CURRENT }]);
	});

	test("a flag turning off flips to false; a flag only in current is untouched", () => {
		expect(planFlip(CURRENT, { "flag-b": false }, 5)).toEqual([
			{ kind: "set", flag: "flag-b", from: true, to: false },
			{ kind: "rollback", pct: 5, restore: CURRENT },
		]);
	});
});

describe("main guard", () => {
	test("--apply without --confirm is a usage error and prints nothing to stdout", () => {
		const { io, out, err } = capture();
		const code = main(["--apply", "--current", JSON.stringify(CURRENT), "--target", JSON.stringify(TARGET)], io);
		expect(code).toBe(2);
		expect(out).toEqual([]);
		expect(err.join("")).toContain("--apply requires --confirm");
	});

	test("the default dry run prints the plan and exits 0", () => {
		const { io, out } = capture();
		const code = main(["--current", JSON.stringify(CURRENT), "--target", JSON.stringify(TARGET), "--rollback-pct", "25"], io);
		expect(code).toBe(0);
		const printed = JSON.parse(out.join(""));
		expect(printed.dryRun).toBe(true);
		expect(printed.applied).toBe(false);
		expect(printed.steps).toEqual(planFlip(CURRENT, TARGET, 25));
	});

	test("--apply --confirm prints the plan marked applied", () => {
		const { io, out } = capture();
		const code = main(["--apply", "--confirm", "--current", JSON.stringify(CURRENT), "--target", JSON.stringify(TARGET)], io);
		expect(code).toBe(0);
		const printed = JSON.parse(out.join(""));
		expect(printed.dryRun).toBe(false);
		expect(printed.applied).toBe(true);
	});

	test("malformed flag maps and out-of-range rollback percentages are usage errors", () => {
		expect(parseArgs(["--current", "not-json", "--target", "{}"])).toBeNull();
		expect(parseArgs(["--current", '{"a":"yes"}', "--target", "{}"])).toBeNull();
		expect(parseArgs(["--current", "{}", "--target", "{}", "--rollback-pct", "101"])).toBeNull();
		expect(parseArgs(["--current", "{}", "--target", "{}"])).not.toBeNull();
	});
});
