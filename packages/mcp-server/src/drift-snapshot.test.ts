import { describe, expect, test } from "bun:test";
import {
	DRIFT_LAG_BUDGET_MS,
	formatDriftSnapshot,
	MAX_DRIFT_SNAPSHOT_LINES,
	readDriftSnapshot,
} from "./drift-snapshot.ts";
import { composeBrief } from "./brief.ts";
import { analyzeDrift, type DriftInputs } from "./drift.ts";

const NOW = 1_790_186_361_859;

const HEALTHY = {
	readViews: () => [],
	readLastReconcileMs: () => NOW - 60_000,
	readLagMs: () => 30_000,
	readLedgerBehind: () => false,
};

describe("readDriftSnapshot happy path", () => {
	test("reads all four signals", () => {
		const snap = readDriftSnapshot(HEALTHY);
		expect(snap).toEqual({
			views: [],
			lastReconcileMs: NOW - 60_000,
			lagMs: 30_000,
			ledgerBehind: false,
		});
	});

	test("absent readers degrade to unknown, never claim consistency", () => {
		expect(readDriftSnapshot({})).toEqual({
			views: null,
			lastReconcileMs: null,
			lagMs: null,
			ledgerBehind: null,
		});
		expect(readDriftSnapshot()).toEqual({
			views: null,
			lastReconcileMs: null,
			lagMs: null,
			ledgerBehind: null,
		});
	});
});

describe("readDriftSnapshot views coercion (existing reconciler shapes, no new reconciler)", () => {
	test("DriftFinding[] groups by graph id, global when a finding names none", () => {
		const snap = readDriftSnapshot({
			readViews: () => [
				{ kind: "lease.expired", severity: "warn", detail: "a", graph_id: "g-1", evidence: {} },
				{ kind: "lease.idle", severity: "warn", detail: "b", graph_id: "g-1", evidence: {} },
				{ kind: "ledger.silent", severity: "warn", detail: "c", evidence: {} },
			],
		});
		expect(snap.views).toEqual([
			{ view: "g-1", count: 2 },
			{ view: "global", count: 1 },
		]);
	});

	test("a DriftReport's findings group the same way", () => {
		const snap = readDriftSnapshot({
			readViews: () => ({
				findings: [{ kind: "lease.expired", severity: "warn", detail: "a", graph_id: "g-9", evidence: {} }],
			}),
		});
		expect(snap.views).toEqual([{ view: "g-9", count: 1 }]);
	});

	test("direct counts pass through as an array or a record", () => {
		expect(readDriftSnapshot({ readViews: () => [{ view: "g-1", count: 2 }] }).views).toEqual([{ view: "g-1", count: 2 }]);
		expect(readDriftSnapshot({ readViews: () => ({ "g-1": 2, "g-2": 0 }) }).views).toEqual([
			{ view: "g-1", count: 2 },
			{ view: "g-2", count: 0 },
		]);
	});

	test("empty is clean (known); garbage is unknown", () => {
		expect(readDriftSnapshot({ readViews: () => [] }).views).toEqual([]);
		expect(readDriftSnapshot({ readViews: () => ({}) }).views).toEqual([]);
		for (const bad of [42, "x", true, [{ view: "g-1" }], [{ view: "", count: 1 }], [{ view: "g-1", count: -1 }], { "g-1": -1 }, [null]]) {
			expect(readDriftSnapshot({ readViews: () => bad }).views).toBeNull();
		}
	});
});

describe("readDriftSnapshot fail-open fault injection", () => {
	test("views throw degrades only the views signal", () => {
		const snap = readDriftSnapshot({
			...HEALTHY,
			readViews: () => {
				throw new Error("store away");
			},
		});
		expect(snap.views).toBeNull();
		expect(snap.lastReconcileMs).toBe(NOW - 60_000);
		expect(snap.lagMs).toBe(30_000);
		expect(snap.ledgerBehind).toBe(false);
	});

	test("last-reconcile throw and garbage degrade to unknown", () => {
		expect(readDriftSnapshot({ ...HEALTHY, readLastReconcileMs: () => { throw new Error("boom"); } }).lastReconcileMs).toBeNull();
		for (const bad of [-100, "yesterday", Number.NaN, Number.POSITIVE_INFINITY, null]) {
			expect(readDriftSnapshot({ ...HEALTHY, readLastReconcileMs: () => bad }).lastReconcileMs).toBeNull();
		}
	});

	test("lag throw and garbage degrade to unknown", () => {
		expect(readDriftSnapshot({ ...HEALTHY, readLagMs: () => { throw new Error("boom"); } }).lagMs).toBeNull();
		for (const bad of [-1, "soon", Number.NaN, null]) {
			expect(readDriftSnapshot({ ...HEALTHY, readLagMs: () => bad }).lagMs).toBeNull();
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
	test("clean and fresh renders exactly one line", () => {
		const lines = formatDriftSnapshot(readDriftSnapshot(HEALTHY), NOW);
		expect(lines).toEqual(["Drift: none detected — reconciled 1m ago, lag under a minute."]);
	});

	test("the one-line budget holds: a clean known snapshot never exceeds it", () => {
		expect(DRIFT_LAG_BUDGET_MS).toBe(15 * 60_000);
		const fresh = formatDriftSnapshot(
			{ views: [], lastReconcileMs: NOW - DRIFT_LAG_BUDGET_MS, lagMs: DRIFT_LAG_BUDGET_MS, ledgerBehind: false },
			NOW,
		);
		expect(fresh.length).toBe(1);
		const stale = formatDriftSnapshot(
			{ views: [], lastReconcileMs: NOW - DRIFT_LAG_BUDGET_MS - 1, lagMs: DRIFT_LAG_BUDGET_MS + 1, ledgerBehind: false },
			NOW,
		);
		expect(stale.length).toBe(MAX_DRIFT_SNAPSHOT_LINES);
		expect(stale[0]).toBe("drift-views: none");
	});

	test("all-unknown snapshot never claims consistency, still capped", () => {
		const lines = formatDriftSnapshot(readDriftSnapshot({}), NOW);
		expect(lines).toEqual([
			"drift-views: unknown",
			"drift-reconciled: unknown",
			"drift-lag: unknown",
			"drift-ledger: unknown",
			"Drift: unknown — live signals unavailable; nothing claims consistency.",
		]);
	});

	test("drift is machine-visible per view, with reconcile time and lag", () => {
		const lines = formatDriftSnapshot(
			{
				views: [
					{ view: "g-1", count: 2 },
					{ view: "g-2", count: 1 },
				],
				lastReconcileMs: NOW - 3_600_000,
				lagMs: 120_000,
				ledgerBehind: true,
			},
			NOW,
		);
		expect(lines.length).toBeLessThanOrEqual(MAX_DRIFT_SNAPSHOT_LINES);
		expect(lines.length).toBe(MAX_DRIFT_SNAPSHOT_LINES);
		expect(lines[0]).toBe("drift-views: g-1=2, g-2=1");
		expect(lines[1]).toStartWith("drift-reconciled: 1h ago (as of ");
		expect(lines[2]).toBe("drift-lag: 2m");
		expect(lines[3]).toBe("drift-ledger: behind");
		expect(lines[4]).toContain("3 drifted (g-1=2, g-2=1)");
		expect(lines[4]).toContain("ledger behind");
	});

	test("A4: the views line lists the top 3 counts, largest first, folding the rest", () => {
		const lines = formatDriftSnapshot(
			{
				views: [
					{ view: "v-a", count: 1 },
					{ view: "v-b", count: 9 },
					{ view: "v-c", count: 3 },
					{ view: "v-d", count: 7 },
					{ view: "v-e", count: 2 },
				],
				lastReconcileMs: NOW - 60_000,
				lagMs: 30_000,
				ledgerBehind: false,
			},
			NOW,
		);
		expect(lines[0]).toBe("drift-views: v-b=9, v-d=7, v-c=3, +2 more");
	});

	test("never throws on junk input", () => {
		const lines = formatDriftSnapshot({ views: "x", lastReconcileMs: -5, lagMs: "soon", ledgerBehind: 1 } as never, NOW);
		expect(lines.length).toBe(MAX_DRIFT_SNAPSHOT_LINES);
		expect(lines[0]).toBe("drift-views: unknown");
		expect(lines[3]).toBe("drift-ledger: unknown");
	});
});

describe("seeded drift in the composed brief (existing analyzeDrift shapes)", () => {
	const TIP = "0123456789abcdef0123456789abcdef01234567";
	function inputs(overrides: Partial<DriftInputs>): DriftInputs {
		return {
			repo: "r",
			now: NOW,
			git: {
				sha: TIP,
				short_sha: TIP.slice(0, 7),
				subject: "feat: something",
				committed_at: new Date(NOW - 60_000).toISOString(),
				branch: "main",
				knows_ledger_commit: true,
			},
			events: [],
			claims: [],
			nodes: [],
			edges: [],
			sources: { git: true, ledger: true, index: true },
			...overrides,
		};
	}

	function driftedReport() {
		const report = analyzeDrift(inputs({ tip_logged: false }));
		expect(report.ok).toBe(false);
		expect(report.findings.length).toBeGreaterThan(0);
		return report;
	}

	function cleanReport() {
		const report = analyzeDrift(
			inputs({
				events: [
					{
						id: "evt_1",
						ts: new Date(NOW - 60_000).toISOString(),
						surface: "hermes",
						session_id: null,
						kind: "commit",
						summary: "commit feat: something",
						graph_id: null,
						node_id: null,
						sha: TIP,
					},
				],
			}),
		);
		expect(report.findings).toEqual([]);
		expect(report.ok).toBe(true);
		return report;
	}

	function briefWith(findings: unknown) {
		return composeBrief({ repo: "r", surface: "omp" }, { index: null, greptime: null }, undefined, undefined, {
			now: () => NOW,
			drift: {
				readViews: () => findings,
				readLastReconcileMs: () => NOW - 60_000,
				readLagMs: () => 30_000,
			},
		});
	}

	function driftLines(brief: string): string[] {
		return brief.split("\n").filter((line) => line.startsWith("drift-") || line.startsWith("Drift:"));
	}

	test("a seeded finding appears in the next composed brief", async () => {
		const brief = await briefWith(driftedReport().findings);
		expect(brief).toContain("drift-views: global=1");
		expect(brief).toContain("1 drifted (global=1)");
		expect(driftLines(brief).length).toBe(MAX_DRIFT_SNAPSHOT_LINES);
	});

	test("after reconcile reports clean the finding is gone and the section is one line", async () => {
		const brief = await briefWith(cleanReport().findings);
		expect(brief).not.toContain("global=1");
		expect(brief).not.toContain("drifted");
		expect(driftLines(brief)).toEqual(["Drift: none detected — reconciled 1m ago, lag under a minute."]);
	});

	test("the section is never silently absent: all-unknown renders unknown lines", async () => {
		const brief = await composeBrief({ repo: "r", surface: "omp" }, { index: null, greptime: null }, undefined, undefined, {
			now: () => NOW,
			drift: {},
		});
		expect(brief).toContain("drift-views: unknown");
		expect(driftLines(brief).length).toBe(MAX_DRIFT_SNAPSHOT_LINES);
	});
});
