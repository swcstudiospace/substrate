import { describe, expect, test } from "bun:test";
import { ANDA_SLEEP_INTERVAL_MS, ANDA_SLEEP_JOB_NAME, registerAndaSleepJob, runAndaSleepTick, type AndaSleepLedger, type JobScheduler } from "./anda-sleep.ts";
import type { SleepInput } from "./anda/formation.ts";
import type { NexusPort, NexusReason, SettlementReport, SettlementScope } from "./anda/port.ts";
import type { AndaSleepRunRow } from "./greptime.ts";

const notConfigured = async () => ({ ok: false, reason: "not-configured" }) as const;

interface MaintainCall {
	space: string;
	scope: SettlementScope;
}

function makePort(maintain: (space: string, scope: SettlementScope) => Promise<{ ok: true; value: SettlementReport } | { ok: false; reason: NexusReason }>): {
	port: NexusPort;
	calls: MaintainCall[];
} {
	const calls: MaintainCall[] = [];
	const port: NexusPort = {
		configured: true,
		health: notConfigured,
		executeKip: notConfigured,
		observe: notConfigured,
		recall: notConfigured,
		revise: notConfigured,
		forget: notConfigured,
		probe: notConfigured,
		attention: notConfigured,
		maintain: async (space, scope) => {
			calls.push({ space, scope });
			return maintain(space, scope);
		},
		exportDigest: notConfigured,
		exactRead: notConfigured,
	};
	return { port, calls };
}

function makeLedger(failOn?: AndaSleepRunRow["phase"]): { ledger: AndaSleepLedger; rows: AndaSleepRunRow[] } {
	const rows: AndaSleepRunRow[] = [];
	const ledger: AndaSleepLedger = {
		insertAndaSleepRun: async (row) => {
			if (row.phase === failOn) throw new Error("greptime unreachable");
			rows.push(row);
		},
	};
	return { ledger, rows };
}

function fakeScheduler(): { scheduler: JobScheduler; registrations: { name: string; intervalMs: number; run: () => Promise<void> }[] } {
	const registrations: { name: string; intervalMs: number; run: () => Promise<void> }[] = [];
	const scheduler: JobScheduler = {
		register(name, intervalMs, run) {
			registrations.push({ name, intervalMs, run });
			return { cancel: () => undefined };
		},
	};
	return { scheduler, registrations };
}

const SETTLED: SettlementReport = { scope: "quick", formedSinceLast: 50, corrections: 2, commitmentsDue: 1, archived: 5 };

describe("F4 scope mapping through a sleep tick", () => {
	const TABLE: { label: string; input: SleepInput; scope: SettlementScope | null }[] = [
		{ label: "nothing formed, nothing old", input: { formedSinceLastSleep: 0, hoursSinceFull: 0, hasFormed: false }, scope: null },
		{ label: "below daydream", input: { formedSinceLastSleep: 20, hoursSinceFull: 0, hasFormed: true }, scope: null },
		{ label: "daydream at 21", input: { formedSinceLastSleep: 21, hoursSinceFull: 0, hasFormed: true }, scope: "daydream" },
		{ label: "daydream below quick", input: { formedSinceLastSleep: 41, hoursSinceFull: 0, hasFormed: true }, scope: "daydream" },
		{ label: "quick at 42", input: { formedSinceLastSleep: 42, hoursSinceFull: 0, hasFormed: true }, scope: "quick" },
		{ label: "quick below full", input: { formedSinceLastSleep: 167, hoursSinceFull: 0, hasFormed: true }, scope: "quick" },
		{ label: "full at 168", input: { formedSinceLastSleep: 168, hoursSinceFull: 0, hasFormed: true }, scope: "full" },
		{ label: "full once a day old", input: { formedSinceLastSleep: 1, hoursSinceFull: 24, hasFormed: true }, scope: "full" },
		{ label: "not yet a day old", input: { formedSinceLastSleep: 1, hoursSinceFull: 23.9, hasFormed: true }, scope: null },
		{ label: "age alone with nothing formed", input: { formedSinceLastSleep: 1, hoursSinceFull: 100, hasFormed: false }, scope: null },
		{ label: "negative count", input: { formedSinceLastSleep: -1, hoursSinceFull: 0, hasFormed: true }, scope: null },
		{ label: "non-finite count", input: { formedSinceLastSleep: Number.NaN, hoursSinceFull: 0, hasFormed: true }, scope: null },
	];

	for (const row of TABLE) {
		test(`${row.label}: ${row.scope ?? "no settlement"}`, async () => {
			const { port, calls } = makePort(async () => ({ ok: true, value: { ...SETTLED, scope: row.scope ?? "daydream" } }));
			const { ledger, rows } = makeLedger();
			const result = await runAndaSleepTick({ port, space: "sub-shared", readInput: () => row.input, ledger, newRunId: () => "run-1", now: () => 0 });
			if (row.scope === null) {
				expect(result).toBeNull();
				expect(calls).toEqual([]);
				expect(rows).toEqual([]);
				return;
			}
			expect(calls).toEqual([{ space: "sub-shared", scope: row.scope }]);
			expect(rows.map((r) => [r.phase, r.scope])).toEqual([
				["due", row.scope],
				["settled", row.scope],
			]);
		});
	}
});

describe("registerAndaSleepJob", () => {
	const input: SleepInput = { formedSinceLastSleep: 50, hoursSinceFull: 0, hasFormed: true };

	test("flag off: no job is registered and the scheduler is never touched", () => {
		const { scheduler, registrations } = fakeScheduler();
		const { port } = makePort(async () => ({ ok: true, value: SETTLED }));
		const { ledger } = makeLedger();
		const registration = registerAndaSleepJob(false, { port, space: "sub-shared", readInput: () => input, ledger, scheduler });
		expect(registration).toBeNull();
		expect(registrations).toHaveLength(0);
	});

	test("flag on: one job is registered at the sleep interval, and its run settles the due scope", async () => {
		const { scheduler, registrations } = fakeScheduler();
		const { port, calls } = makePort(async () => ({ ok: true, value: SETTLED }));
		const { ledger, rows } = makeLedger();
		const registration = registerAndaSleepJob(true, { port, space: "sub-shared", readInput: () => input, ledger, scheduler, newRunId: () => "run-2" });
		expect(registration).not.toBeNull();
		expect(registrations.map((r) => [r.name, r.intervalMs])).toEqual([[ANDA_SLEEP_JOB_NAME, ANDA_SLEEP_INTERVAL_MS]]);
		await registrations[0]?.run();
		expect(calls).toEqual([{ space: "sub-shared", scope: "quick" }]);
		expect(rows.map((r) => r.phase)).toEqual(["due", "settled"]);
	});
});

describe("runAndaSleepTick ledger rows", () => {
	const input: SleepInput = { formedSinceLastSleep: 50, hoursSinceFull: 0, hasFormed: true };

	test("a settled run records its counts under the run id, due row first", async () => {
		const { port } = makePort(async () => ({ ok: true, value: SETTLED }));
		const { ledger, rows } = makeLedger();
		const result = await runAndaSleepTick({ port, space: "sub-shared", readInput: () => input, ledger, newRunId: () => "run-3", now: () => Date.UTC(2026, 11, 16) });
		expect(result).toEqual({
			run_id: "run-3",
			at: "2026-12-16T00:00:00.000Z",
			scope: "quick",
			phase: "settled",
			reason: null,
			formed_since_last: 50,
			corrections: 2,
			archived: 5,
			commitments_due: 1,
		});
		expect(rows.map((r) => [r.run_id, r.phase, r.corrections])).toEqual([
			["run-3", "due", null],
			["run-3", "settled", 2],
		]);
	});

	test("a refused settlement records the nexus's reason and no counts", async () => {
		const { port } = makePort(async () => ({ ok: false, reason: "breaker-open" }));
		const { ledger, rows } = makeLedger();
		await runAndaSleepTick({ port, space: "sub-shared", readInput: () => input, ledger, newRunId: () => "run-4" });
		expect(rows.map((r) => [r.phase, r.reason, r.archived, r.commitments_due])).toEqual([
			["due", null, null, null],
			["refused", "breaker-open", null, null],
		]);
	});

	test("a settlement that throws is a refusal, never a rejected tick", async () => {
		const { port } = makePort(async () => {
			throw new Error("socket reset");
		});
		const { ledger, rows } = makeLedger();
		const result = await runAndaSleepTick({ port, space: "sub-shared", readInput: () => input, ledger, newRunId: () => "run-5" });
		expect(result?.phase).toBe("refused");
		expect(rows.map((r) => r.reason)).toEqual([null, "unavailable"]);
	});

	test("fail-closed: when the due row cannot be recorded, no settlement is requested", async () => {
		const { port, calls } = makePort(async () => ({ ok: true, value: SETTLED }));
		const { ledger, rows } = makeLedger("due");
		const reports: string[] = [];
		const result = await runAndaSleepTick({ port, space: "sub-shared", readInput: () => input, ledger, report: (line) => reports.push(line) });
		expect(result).toBeNull();
		expect(calls).toEqual([]);
		expect(rows).toEqual([]);
		expect(reports).toHaveLength(1);
	});

	test("a failed input read is reported and settles nothing", async () => {
		const { port, calls } = makePort(async () => ({ ok: true, value: SETTLED }));
		const { ledger } = makeLedger();
		const reports: string[] = [];
		const result = await runAndaSleepTick({
			port,
			space: "sub-shared",
			readInput: () => {
				throw new Error("state file unreadable");
			},
			ledger,
			report: (line) => reports.push(line),
		});
		expect(result).toBeNull();
		expect(calls).toEqual([]);
		expect(reports).toHaveLength(1);
	});
});
