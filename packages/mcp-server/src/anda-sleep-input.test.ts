import { describe, expect, test } from "bun:test";
import { appendFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ANDA_SLEEP_FORMED_CAP, ANDA_SLEEP_JOURNAL_WINDOW_LINES, readAndaSleepInput, type AndaSleepHistory } from "./anda-sleep.ts";
import { decideSleepScope } from "./anda/formation.ts";

const NOW = Date.parse("2026-12-16T12:00:00.000Z");
const HOUR = 3_600_000;

function journalWith(lines: readonly object[]): string {
	const path = join(mkdtempSync(join(tmpdir(), "anda-sleep-input-")), "queue.jsonl");
	writeFileSync(path, lines.map((line) => JSON.stringify(line)).join("\n") + "\n");
	return path;
}

function resolvedAt(instant: number): object {
	return { id: `e-${instant}`, surface: "claude-code", action: "resolved", at: new Date(instant).toISOString() };
}

function historyWith(settled: string | null, full: string | null): AndaSleepHistory {
	return {
		latestAndaSleepSettled: async (scope) => (scope === "full" ? full : settled),
	};
}

describe("readAndaSleepInput", () => {
	test("counts the resolved formations since the last settled run, and the age since the last full one", async () => {
		const lastFull = NOW - 30 * HOUR;
		const lastSettled = NOW - 2 * HOUR;
		const journalPath = journalWith([
			resolvedAt(lastFull - HOUR),
			resolvedAt(lastFull + HOUR),
			resolvedAt(lastSettled - HOUR),
			resolvedAt(lastSettled + HOUR),
			resolvedAt(lastSettled + 2 * HOUR),
			{ id: "x", surface: "claude-code", action: "enqueued", at: new Date(lastSettled + HOUR).toISOString() },
		]);
		const input = await readAndaSleepInput({
			history: historyWith(new Date(lastSettled).toISOString(), new Date(lastFull).toISOString()),
			journalPath,
			deadlineMs: 2_000,
			now: () => NOW,
		});
		expect(input).toEqual({ formedSinceLastSleep: 2, hoursSinceFull: 30, hasFormed: true });
	});

	test("nothing formed since the last full settlement: hasFormed is false", async () => {
		const lastFull = NOW - 5 * HOUR;
		const journalPath = journalWith([resolvedAt(lastFull - HOUR)]);
		const input = await readAndaSleepInput({
			history: historyWith(null, new Date(lastFull).toISOString()),
			journalPath,
			deadlineMs: 2_000,
			now: () => NOW,
		});
		expect(input).toEqual({ formedSinceLastSleep: 1, hoursSinceFull: 5, hasFormed: false });
	});

	test("a journal not yet written is nothing formed, not a failed read", async () => {
		const journalPath = join(mkdtempSync(join(tmpdir(), "anda-sleep-input-")), "absent.jsonl");
		const input = await readAndaSleepInput({ history: historyWith(null, null), journalPath, deadlineMs: 2_000, now: () => NOW });
		expect(input).toEqual({ formedSinceLastSleep: 0, hoursSinceFull: 0, hasFormed: false });
	});

	test("a failing history read fails open: no input, so no decision", async () => {
		const journalPath = journalWith([resolvedAt(NOW - HOUR)]);
		const history: AndaSleepHistory = {
			latestAndaSleepSettled: async () => {
				throw new Error("greptime unreachable");
			},
		};
		expect(await readAndaSleepInput({ history, journalPath, deadlineMs: 2_000, now: () => NOW })).toBeNull();
	});

	test("a read past its deadline fails open: no input, so no decision", async () => {
		const journalPath = journalWith([resolvedAt(NOW - HOUR)]);
		const history: AndaSleepHistory = { latestAndaSleepSettled: () => new Promise<string | null>(() => undefined) };
		expect(await readAndaSleepInput({ history, journalPath, deadlineMs: 20, now: () => NOW })).toBeNull();
	});

	test("a torn trailing line is an unfinished write: the complete lines count and the fragment does not", async () => {
		const journalPath = journalWith([resolvedAt(NOW - HOUR), resolvedAt(NOW - 2 * HOUR)]);
		appendFileSync(journalPath, '{"id":"torn","surface":"claude-code","action":"reso');
		const input = await readAndaSleepInput({ history: historyWith(new Date(NOW - 3 * HOUR).toISOString(), null), journalPath, deadlineMs: 2_000, now: () => NOW });
		expect(input?.formedSinceLastSleep).toBe(2);
	});

	test("a malformed resolved line is skipped: the remaining lines still decide", async () => {
		const journalPath = journalWith([resolvedAt(NOW - HOUR), { id: "bad", surface: "claude-code", action: "resolved" }]);
		const input = await readAndaSleepInput({ history: historyWith(new Date(NOW - 3 * HOUR).toISOString(), null), journalPath, deadlineMs: 2_000, now: () => NOW });
		expect(input?.formedSinceLastSleep).toBe(1);
	});

	test("a journal with only a malformed resolved line decides with nothing formed", async () => {
		const journalPath = journalWith([{ id: "bad", surface: "claude-code", action: "resolved" }]);
		expect(await readAndaSleepInput({ history: historyWith(null, null), journalPath, deadlineMs: 2_000, now: () => NOW })).toEqual({ formedSinceLastSleep: 0, hoursSinceFull: 0, hasFormed: false });
	});

	test("a journal longer than the window counts at most the cap, inside the deadline, and the scope decision is unchanged", async () => {
		const lines = Array.from({ length: ANDA_SLEEP_JOURNAL_WINDOW_LINES * 3 }, (_, index) => resolvedAt(NOW - (index + 1) * 1_000));
		const journalPath = journalWith(lines);
		const started = performance.now();
		const input = await readAndaSleepInput({ history: historyWith(null, null), journalPath, deadlineMs: 2_000, now: () => NOW });
		const elapsed = performance.now() - started;
		expect(input?.formedSinceLastSleep).toBe(ANDA_SLEEP_FORMED_CAP);
		expect(input?.hasFormed).toBe(true);
		expect(elapsed).toBeLessThan(2_000);
		expect(input === null ? null : decideSleepScope(input)).toBe(decideSleepScope({ formedSinceLastSleep: lines.length, hoursSinceFull: 0, hasFormed: true }));
	});
});
