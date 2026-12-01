/**
 * `gspl-canary`: the nightly fixture run over the loop pipeline.
 *
 * Proved here against the fixture runtime only (no live services): a green
 * run prints a receipt with all six stores present and exits 0; a planted
 * frontier-oracle failure goes red, names the `lightrag` store, and exits 1;
 * the devnet leg is skipped-with-reason unless `SUBSTRATE_DEVNET=1`.
 */
import { describe, expect, test } from "bun:test";
import {
	CANARY_STORES,
	buildFixtureEvents,
	formatReceipt,
	main,
	runGsplCanary,
	type CanaryReceipt,
} from "./gspl-canary.ts";

function stdoutCapture(): { lines: string[]; stdout: (line: string) => void } {
	const lines: string[] = [];
	return { lines, stdout: (line: string) => void lines.push(line) };
}

describe("runGsplCanary fixture runtime", () => {
	test("green run produces a receipt with all six stores present", async () => {
		const { receipt, exitCode } = await runGsplCanary({ env: {} });
		expect(exitCode).toBe(0);
		expect(receipt.verdict).toBe("green");
		expect(receipt.failedStore).toBeNull();
		for (const store of CANARY_STORES) {
			expect(receipt.stores[store]).toBeDefined();
		}
		expect(Object.keys(receipt.stores).sort()).toEqual([...CANARY_STORES].sort());
		const names = receipt.steps.map((step) => step.name);
		expect(names).toEqual([
			"emit",
			"parse",
			"normalize",
			"project",
			"frontier",
			"aggregate",
			"aggregate",
			"hot-cache-flush-repopulate",
			"batch-prove-in",
			"recall",
			"replay",
		]);
		expect(receipt.steps.every((step) => step.ok && step.durationMs >= 0)).toBe(true);
	});

	test("the receipt formats as a single JSON object carrying the store table", async () => {
		const { receipt } = await runGsplCanary({ env: {} });
		const parsed = JSON.parse(formatReceipt(receipt)) as CanaryReceipt;
		expect(Object.keys(parsed.stores).sort()).toEqual([...CANARY_STORES].sort());
		expect(parsed.verdict).toBe("green");
	});

	test("a wrong frontier oracle names lightrag and exits 1", async () => {
		const { receipt, exitCode } = await runGsplCanary({
			env: {},
			frontierOracle: { ready: ["phase-1"], blocked: [], terminal: ["plan-1"] },
		});
		expect(exitCode).toBe(1);
		expect(receipt.verdict).toBe("red");
		expect(receipt.failedStore).toBe("lightrag");
		expect(receipt.stores["lightrag"]?.status).toBe("failed");
		expect(receipt.stores["lightrag"]?.reason).toMatch(/oracle mismatch/);
		expect(receipt.steps.find((step) => step.name === "frontier")?.ok).toBe(false);
		// The rest of the receipt is still present: failure names the store, not the run.
		expect(Object.keys(receipt.stores).sort()).toEqual([...CANARY_STORES].sort());
	});

	test("devnet is skipped-with-reason without SUBSTRATE_DEVNET and witnessed with it", async () => {
		const skipped = await runGsplCanary({ env: {} });
		expect(skipped.receipt.stores["devnet"]?.status).toBe("skipped");
		expect(skipped.receipt.stores["devnet"]?.reason).toMatch(/SUBSTRATE_DEVNET/);
		expect(skipped.receipt.verdict).toBe("green");

		const witnessed = await runGsplCanary({ env: { SUBSTRATE_DEVNET: "1" } });
		expect(witnessed.receipt.stores["devnet"]?.status).toBe("ok");
		expect(witnessed.receipt.verdict).toBe("green");
	});

	test("the fixture graph itself is contiguous and parseable", () => {
		const events = buildFixtureEvents();
		expect(events.map((event) => event.seq)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
		expect(new Set(events.map((event) => event.node_id)).size).toBe(3);
	});
});

describe("main: stdout receipt and exit code", () => {
	test("green prints the JSON receipt to stdout and returns 0", async () => {
		const capture = stdoutCapture();
		const errLines: string[] = [];
		const code = await main([], { env: {}, stdout: capture.stdout, stderr: (line: string) => void errLines.push(line) });
		expect(code).toBe(0);
		expect(errLines).toEqual([]);
		const receipt = JSON.parse(capture.lines.join("")) as CanaryReceipt;
		expect(receipt.verdict).toBe("green");
		expect(Object.keys(receipt.stores)).toHaveLength(6);
	});

	test("--help prints usage and returns 0 without a receipt", async () => {
		const capture = stdoutCapture();
		const code = await main(["--help"], { env: {}, stdout: capture.stdout, stderr: () => undefined });
		expect(code).toBe(0);
		expect(capture.lines.join("")).toMatch(/usage:/);
	});
});
