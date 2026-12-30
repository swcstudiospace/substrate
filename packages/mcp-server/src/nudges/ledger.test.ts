import { describe, expect, test } from "bun:test";
import { NUDGE_FOLLOW_WINDOW_MS, NudgeLedger } from "./ledger.ts";
import type { Nudge, NudgeTool } from "./types.ts";

const nudge = (tool: NudgeTool): Nudge => ({ id: tool, tool, args: {}, why: "w", priority: 1 });

describe("NudgeLedger", () => {
	test("a call from the same surface within ten minutes follows the nudge once", () => {
		const ledger = new NudgeLedger();
		ledger.record("omp", [nudge("memory_recall")], 1_000);
		expect(ledger.observeCall("codex", "memory_recall", 2_000)).toBeNull();
		expect(ledger.observeCall("omp", "steering_list", 2_000)).toBeNull();
		expect(ledger.observeCall("omp", "memory_recall", 1_000 + NUDGE_FOLLOW_WINDOW_MS)?.id).toBe("memory_recall");
		expect(ledger.observeCall("omp", "memory_recall", 3_000)).toBeNull();
		expect(ledger.stats()).toMatchObject({ delivered: 1, followed: 1, expired: 0, pending: 0 });
	});

	test("a late call does not follow and the nudge expires", () => {
		const ledger = new NudgeLedger();
		ledger.record("omp", [nudge("memory_recall")], 0);
		expect(ledger.observeCall("omp", "memory_recall", NUDGE_FOLLOW_WINDOW_MS + 1)).toBeNull();
		expect(ledger.expire(NUDGE_FOLLOW_WINDOW_MS)).toEqual([]);
		expect(ledger.expire(NUDGE_FOLLOW_WINDOW_MS + 1).map((e) => e.tool)).toEqual(["memory_recall"]);
		expect(ledger.stats().byTool.memory_recall).toEqual({ delivered: 1, followed: 0, expired: 1 });
	});

	test("a repeat while pending counts once and restarts the window", () => {
		const ledger = new NudgeLedger();
		ledger.record("omp", [nudge("memory_recall")], 0);
		expect(ledger.record("omp", [nudge("memory_recall")], 60_000).delivered).toEqual([]);
		expect(ledger.observeCall("omp", "memory_recall", NUDGE_FOLLOW_WINDOW_MS + 30_000)).not.toBeNull();
		expect(ledger.stats()).toMatchObject({ delivered: 1, followed: 1 });
	});

	test("the bound evicts the oldest delivery as expired", () => {
		const ledger = new NudgeLedger(2);
		ledger.record("a", [nudge("memory_recall")], 0);
		ledger.record("b", [nudge("memory_recall")], 1);
		expect(ledger.record("c", [nudge("memory_recall")], 2).expired.map((e) => e.surface)).toEqual(["a"]);
		expect(ledger.observeCall("a", "memory_recall", 3)).toBeNull();
		expect(ledger.stats()).toMatchObject({ pending: 2, expired: 1, delivered: 3 });
	});
});
