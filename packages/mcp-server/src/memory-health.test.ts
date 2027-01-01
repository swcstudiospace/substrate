import { describe, expect, test } from "bun:test";
import {
	memoryHealthScorecard,
	parseMemoryHealthFlag,
	readHealthInputs,
	scoreBank,
	validateHealthInputs,
	type BankHealthInputs,
	type BankHealthReading,
	type MemoryHealthPort,
} from "./memory-health.ts";

const DAY_MS = 86_400_000;
const NOW = 1_800_000_000_000;

function bank(overrides: Partial<BankHealthInputs> = {}): BankHealthInputs {
	return {
		bank: "agent-memory",
		nowMs: NOW,
		entryCount: 10,
		newestEntryMs: NOW - 2 * DAY_MS,
		contradictedEntries: 2,
		recallsIssued: 8,
		recallHits: 6,
		feedbackTotal: 4,
		feedbackUseful: 3,
		writeAttempts: 20,
		writeRejections: 5,
		...overrides,
	};
}

function reading(overrides: Partial<BankHealthReading> = {}): BankHealthReading {
	const { bank: _bank, ...fields } = bank(overrides);
	return fields;
}

/** A port that answers from a map; a bank absent from the map rejects. */
function portOf(readings: Record<string, BankHealthReading>, calls: string[] = []): MemoryHealthPort {
	return {
		readBank: async (name) => {
			calls.push(name);
			const found = readings[name];
			if (found === undefined) throw new Error("no such bank");
			return found;
		},
	};
}

describe("scoreBank", () => {
	test("is reproducible: the same inputs give the same scorecard, byte for byte", () => {
		const inputs = bank();
		const first = scoreBank(inputs);
		const second = scoreBank({ ...inputs });
		expect(second).toEqual(first);
		expect(JSON.stringify(second)).toBe(JSON.stringify(first));
		expect(scoreBank(inputs)).toEqual(first);
	});

	test("computes each signal from its own counts", () => {
		const score = scoreBank(bank());
		expect(score).toEqual({
			bank: "agent-memory",
			state: "ok",
			staleness_days: 2,
			contradiction_rate: 0.2,
			hit_rate: 0.75,
			utility: 0.75,
			write_rejection_rate: 0.25,
		});
	});

	test("an empty bank is no-data with every field null, never zero", () => {
		const score = scoreBank(bank({ entryCount: 0, newestEntryMs: null, contradictedEntries: 0 }));
		expect(score).toEqual({
			bank: "agent-memory",
			state: "no-data",
			staleness_days: null,
			contradiction_rate: null,
			hit_rate: null,
			utility: null,
			write_rejection_rate: null,
		});
	});

	test("a zero recall denominator makes hit rate null while the bank still scores", () => {
		const score = scoreBank(bank({ recallsIssued: 0, recallHits: 0 }));
		expect(score.state).toBe("ok");
		expect(score.hit_rate).toBeNull();
		expect(score.contradiction_rate).toBe(0.2);
	});

	test("a zero feedback denominator makes utility null, and zero useful verdicts is 0", () => {
		expect(scoreBank(bank({ feedbackTotal: 0, feedbackUseful: 0 })).utility).toBeNull();
		expect(scoreBank(bank({ feedbackTotal: 5, feedbackUseful: 0 })).utility).toBe(0);
	});

	test("a zero write-attempt denominator makes write rejection rate null, and zero rejections is 0", () => {
		expect(scoreBank(bank({ writeAttempts: 0, writeRejections: 0 })).write_rejection_rate).toBeNull();
		expect(scoreBank(bank({ writeAttempts: 9, writeRejections: 0 })).write_rejection_rate).toBe(0);
	});

	test("contradiction rate is over the entry count, not the recall count", () => {
		expect(scoreBank(bank({ entryCount: 4, contradictedEntries: 1, recallsIssued: 0 })).contradiction_rate).toBe(0.25);
	});

	test("a timestamp ahead of the clock reads staleness 0, never negative", () => {
		expect(scoreBank(bank({ newestEntryMs: NOW + DAY_MS })).staleness_days).toBe(0);
	});

	test("a bank with entries but no newest timestamp reads staleness null", () => {
		expect(scoreBank(bank({ newestEntryMs: null, entryCount: 3 })).staleness_days).toBeNull();
	});
});

describe("validateHealthInputs", () => {
	test("accepts a complete reading", () => {
		expect(validateHealthInputs("agent-memory", reading())).toEqual(bank());
	});

	test("rejects a numerator above its denominator, a negative count and a non-integer count", () => {
		expect(validateHealthInputs("agent-memory", reading({ contradictedEntries: 11 }))).toBeNull();
		expect(validateHealthInputs("agent-memory", reading({ recallHits: 9 }))).toBeNull();
		expect(validateHealthInputs("agent-memory", reading({ writeRejections: -1 }))).toBeNull();
		expect(validateHealthInputs("agent-memory", reading({ feedbackTotal: 1.5 }))).toBeNull();
	});

	test("rejects a newest timestamp that disagrees with the entry count", () => {
		expect(validateHealthInputs("agent-memory", reading({ entryCount: 0, newestEntryMs: NOW }))).toBeNull();
		expect(validateHealthInputs("agent-memory", reading({ newestEntryMs: null }))).toBeNull();
	});

	test("rejects a non-object reading and an empty bank name", () => {
		expect(validateHealthInputs("agent-memory", null)).toBeNull();
		expect(validateHealthInputs("agent-memory", "nope")).toBeNull();
		expect(validateHealthInputs("", reading())).toBeNull();
	});
});

describe("readHealthInputs", () => {
	test("returns the typed inputs for a valid reading", async () => {
		const read = await readHealthInputs(portOf({ "agent-memory": reading() }), "agent-memory", 500);
		expect(read).toEqual({ state: "ok", inputs: bank() });
	});

	test("a rejecting port is unavailable with reason error, and does not throw", async () => {
		const read = await readHealthInputs(portOf({}), "missing", 500);
		expect(read).toEqual({ state: "unavailable", bank: "missing", reason: "error" });
	});

	test("a port that never settles is unavailable with reason timeout", async () => {
		const hung: MemoryHealthPort = { readBank: () => new Promise<BankHealthReading>(() => {}) };
		const read = await readHealthInputs(hung, "agent-memory", 5);
		expect(read).toEqual({ state: "unavailable", bank: "agent-memory", reason: "timeout" });
	});

	test("a malformed reading is unavailable with reason invalid, never a zero score", async () => {
		const bad: MemoryHealthPort = { readBank: async () => ({ ...reading(), recallHits: 99 }) };
		const read = await readHealthInputs(bad, "agent-memory", 500);
		expect(read).toEqual({ state: "unavailable", bank: "agent-memory", reason: "invalid" });
	});
});

describe("memoryHealthScorecard", () => {
	test("flag off: disabled, the port is never called, and the reply is the same for any port", async () => {
		const calls: string[] = [];
		const off = await memoryHealthScorecard(portOf({ "agent-memory": reading() }, calls), ["agent-memory"], 500, false);
		const unwired = await memoryHealthScorecard(
			{
				readBank: () => {
					throw new Error("must not be read");
				},
			},
			["agent-memory"],
			500,
			false,
		);
		expect(off).toEqual({ state: "disabled" });
		expect(unwired).toEqual({ state: "disabled" });
		expect(calls).toEqual([]);
	});

	test("flag on: scores each bank in name order, de-duplicates names and lists unavailable banks", async () => {
		const port = portOf({ zeta: reading({ entryCount: 0, newestEntryMs: null, contradictedEntries: 0 }), alpha: reading() });
		const scorecard = await memoryHealthScorecard(port, ["zeta", "alpha", "alpha", "gone"], 500, true);
		expect(scorecard).toEqual({
			state: "ok",
			banks: [
				scoreBank(bank({ bank: "alpha" })),
				scoreBank(bank({ bank: "zeta", entryCount: 0, newestEntryMs: null, contradictedEntries: 0 })),
			],
			unavailable: [{ bank: "gone", reason: "error" }],
		});
	});

	test("flag parsing: `1`, `true`, `yes` and `on` turn it on, case- and space-insensitively", () => {
		expect(parseMemoryHealthFlag(" ON ")).toBe(true);
		expect(parseMemoryHealthFlag("off")).toBe(false);
		expect(parseMemoryHealthFlag("1")).toBe(true);
		expect(parseMemoryHealthFlag("enabled")).toBe(false);
		expect(parseMemoryHealthFlag("2")).toBe(false);
		expect(parseMemoryHealthFlag(undefined)).toBe(false);
	});
});
