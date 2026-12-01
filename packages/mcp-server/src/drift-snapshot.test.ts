import { describe, expect, test } from "bun:test";
import {
	formatDriftSnapshot,
	MAX_DRIFT_SNAPSHOT_LINES,
	readDriftSnapshot,
} from "./drift-snapshot.ts";

const NOW = 1_790_186_361_859;

const HEALTHY = {
	readJournal: () => ({ depth: 3, cap: 1000 }),
	readUnsyncedCount: () => 0,
	readLastSyncMs: () => NOW - 60_000,
	readLedgerBehind: () => false,
};

describe("readDriftSnapshot happy path", () => {
	test("reads all four signals", () => {
		const snap = readDriftSnapshot(HEALTHY);
		expect(snap).toEqual({
			journal: { depth: 3, cap: 1000 },
			unsynced: 0,
			lastSyncMs: NOW - 60_000,
			ledgerBehind: false,
		});
	});

	test("absent readers degrade to unknown, never claim consistency", () => {
		expect(readDriftSnapshot({})).toEqual({
			journal: { depth: null, cap: null },
			unsynced: null,
			lastSyncMs: null,
			ledgerBehind: null,
		});
		expect(readDriftSnapshot()).toEqual({
			journal: { depth: null, cap: null },
			unsynced: null,
			lastSyncMs: null,
			ledgerBehind: null,
		});
	});
});

describe("readDriftSnapshot fail-open fault injection", () => {
	test("journal throw degrades only the journal signal", () => {
		const snap = readDriftSnapshot({
			...HEALTHY,
			readJournal: () => {
				throw new Error("store away");
			},
		});
		expect(snap.journal).toEqual({ depth: null, cap: null });
		expect(snap.unsynced).toBe(0);
		expect(snap.lastSyncMs).toBe(NOW - 60_000);
		expect(snap.ledgerBehind).toBe(false);
	});

	test("journal garbage shape degrades to unknown", () => {
		for (const bad of [null, 42, "x", { depth: -1, cap: 1000 }, { depth: 3, cap: 0 }, { depth: 1.5, cap: 10 }]) {
			const snap = readDriftSnapshot({ ...HEALTHY, readJournal: () => bad });
			expect(snap.journal).toEqual({ depth: null, cap: null });
		}
	});

	test("unsynced throw and garbage degrade to unknown", () => {
		expect(readDriftSnapshot({ ...HEALTHY, readUnsyncedCount: () => { throw new Error("boom"); } }).unsynced).toBeNull();
		for (const bad of [-1, 1.5, "0", Number.NaN, null]) {
			expect(readDriftSnapshot({ ...HEALTHY, readUnsyncedCount: () => bad }).unsynced).toBeNull();
		}
	});

	test("last-sync throw and garbage degrade to unknown", () => {
		expect(readDriftSnapshot({ ...HEALTHY, readLastSyncMs: () => { throw new Error("boom"); } }).lastSyncMs).toBeNull();
		for (const bad of [-100, "yesterday", Number.NaN, Number.POSITIVE_INFINITY, null]) {
			expect(readDriftSnapshot({ ...HEALTHY, readLastSyncMs: () => bad }).lastSyncMs).toBeNull();
		}
	});

	test("ledger-behind throw and non-boolean degrade to unknown", () => {
		expect(readDriftSnapshot({ ...HEALTHY, readLedgerBehind: () => { throw new Error("boom"); } }).ledgerBehind).toBeNull();
		for (const bad of ["behind", 1, 0, null]) {
			expect(readDriftSnapshot({ ...HEALTHY, readLedgerBehind: () => bad }).ledgerBehind).toBeNull();
		}
	});
});

describe("formatDriftSnapshot", () => {
	test("healthy snapshot prints fixed machine lines plus a human line, capped in count", () => {
		const lines = formatDriftSnapshot(readDriftSnapshot(HEALTHY), NOW);
		expect(lines.length).toBeLessThanOrEqual(MAX_DRIFT_SNAPSHOT_LINES);
		expect(lines.length).toBe(MAX_DRIFT_SNAPSHOT_LINES);
		expect(lines[0]).toBe("drift-journal: 3/1000");
		expect(lines[1]).toBe("drift-unsynced: 0");
		expect(lines[2]).toStartWith("drift-last-sync: 1m ago (as of ");
		expect(lines[3]).toBe("drift-ledger: current");
		expect(lines[4]).toStartWith("Drift: ");
	});

	test("all-unknown snapshot never claims consistency", () => {
		const lines = formatDriftSnapshot(readDriftSnapshot({}), NOW);
		expect(lines).toEqual([
			"drift-journal: unknown",
			"drift-unsynced: unknown",
			"drift-last-sync: unknown",
			"drift-ledger: unknown",
			"Drift: unknown — live signals unavailable; nothing claims consistency.",
		]);
	});

	test("pressure is human-visible: journal at cap, unsynced, ledger behind", () => {
		const lines = formatDriftSnapshot(
			{
				journal: { depth: 1000, cap: 1000 },
				unsynced: 7,
				lastSyncMs: NOW - 3_600_000,
				ledgerBehind: true,
			},
			NOW,
		);
		expect(lines[0]).toBe("drift-journal: 1000/1000");
		expect(lines[1]).toBe("drift-unsynced: 7");
		expect(lines[3]).toBe("drift-ledger: behind");
		expect(lines[4]).toContain("journal at cap (1000/1000)");
		expect(lines[4]).toContain("7 unsynced");
		expect(lines[4]).toContain("ledger behind");
	});

	test("never throws on junk input", () => {
		const lines = formatDriftSnapshot({ journal: null, unsynced: "x", lastSyncMs: -5, ledgerBehind: 1 } as never, NOW);
		expect(lines.length).toBe(MAX_DRIFT_SNAPSHOT_LINES);
		expect(lines[1]).toBe("drift-unsynced: unknown");
		expect(lines[3]).toBe("drift-ledger: unknown");
	});
});
