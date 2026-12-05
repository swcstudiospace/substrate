/**
 * `loop-retention`: T6 retention as code, proved with injected values only
 * (no live stores, no network, no live measurement).
 *
 * Proved here: a clean archive verifies and the retention plan proposes
 * `SUBSTRATE_LEDGER_TTL=180d` with the restart honestly marked owner-window;
 * a tampered archive (one row removed) fails verification and no TTL step is
 * proposed; the sweep apply list is identical to the dry-run list and the
 * receipt retains the pre-apply dry-run report verbatim; and the growth
 * projection names the volumes that fill, with dates computed from the
 * injected rates.
 */
import { describe, expect, test } from "bun:test";
import {
	applySweepUnderGuard,
	LEDGER_TTL,
	planRetention,
	projectGrowth,
	renderGrowthHealthSection,
	verifyRetentionArchive,
	type AnchoredHour,
	type ArchivedHour,
} from "./loop-retention.ts";

const ARCHIVED: ArchivedHour[] = [
	{ hour: "2026-06-01T00", root: "root-a", eventCount: 120 },
	{ hour: "2026-06-01T01", root: "root-b", eventCount: 98 },
	{ hour: "2026-06-01T02", root: "root-c", eventCount: 104 },
];

const ANCHORED: AnchoredHour[] = ARCHIVED.map(({ hour, root }) => ({ hour, root }));

describe("verifyRetentionArchive", () => {
	test("a clean archive passes the roots check against the anchored roots", () => {
		expect(verifyRetentionArchive(ARCHIVED, ANCHORED)).toEqual({ ok: true, findings: [] });
	});

	test("a tampered archive with one row removed fails verification", () => {
		const tampered = ARCHIVED.filter((row) => row.hour !== "2026-06-01T01");
		const result = verifyRetentionArchive(tampered, ANCHORED);
		expect(result.ok).toBe(false);
		expect(result.findings).toEqual([
			{ kind: "missing", hour: "2026-06-01T01", detail: "archived row missing for anchored hour" },
		]);
	});
});

describe("planRetention", () => {
	test("a clean archive proposes the TTL step and marks the restart owner-window", () => {
		const plan = planRetention({
			expiringDays: ["2026-06-01"],
			verifiedDays: ["2026-06-01"],
			archived: ARCHIVED,
			anchored: ANCHORED,
		});
		expect(plan.ttl).toBe(LEDGER_TTL);
		expect(plan.setTtlProposed).toBe(true);
		expect(plan.blockedReason).toBeNull();
		expect(plan.steps.map((step) => step.id)).toEqual(["archive", "verify", "set-ttl", "restart"]);
		expect(plan.steps.find((step) => step.id === "set-ttl")?.status).toBe("proposed");
		expect(plan.steps.find((step) => step.id === "restart")?.status).toBe("owner-window");
	});

	test("a tampered archive fails verification before any TTL step is proposed", () => {
		const tampered = ARCHIVED.filter((row) => row.hour !== "2026-06-01T01");
		const plan = planRetention({
			expiringDays: ["2026-06-01"],
			verifiedDays: ["2026-06-01"],
			archived: tampered,
			anchored: ANCHORED,
		});
		expect(plan.verification.ok).toBe(false);
		expect(plan.setTtlProposed).toBe(false);
		expect(plan.steps.find((step) => step.id === "set-ttl")?.status).toBe("blocked");
		expect(plan.steps.some((step) => step.id === "set-ttl" && step.status === "proposed")).toBe(false);
	});
});

describe("applySweepUnderGuard", () => {
	test("the apply list is identical to the dry-run list and the receipt retains the dry-run report", () => {
		const dryRunText = "index sweep dry-run at 2026-12-01T03:17:00.000Z (batch 500)\n";
		const dryRun = {
			at: "2026-12-01T03:17:00.000Z",
			batch: 500,
			classes: [
				{ id: "graphs-terminal", candidates: 3 },
				{ id: "entries-ttl-30d", candidates: 12 },
			],
			text: dryRunText,
		};
		const receipt = applySweepUnderGuard(dryRun, (cls) => cls.candidates);
		expect(receipt.applyList).toEqual(dryRun.classes);
		expect(receipt.dryRunReport).toBe(dryRunText);
		expect(receipt.deletedByClass).toEqual({ "graphs-terminal": 3, "entries-ttl-30d": 12 });
		expect(receipt.at).toBe(dryRun.at);
	});
});

describe("projectGrowth", () => {
	const NOW = "2026-12-05T00:00:00.000Z";
	const volumes = [
		{ name: "ledger", usedGb: 90, capacityGb: 100, growthGbPerMonth: 5 },
		{ name: "index", usedGb: 40, capacityGb: 100, growthGbPerMonth: 0 },
		{ name: "spool+collector", usedGb: 95, capacityGb: 100, growthGbPerMonth: 10 },
		{ name: "hindsight-bank", usedGb: 10, capacityGb: 100, growthGbPerMonth: 10 },
	];

	test("names the volumes projected to fill, with dates from the injected rates", () => {
		const report = projectGrowth(volumes, NOW);
		// ledger: (100-90)/5 = 2 months; spool+collector: (100-95)/10 = 0.5 months.
		expect(report.exhausted).toEqual([
			{ volume: "spool+collector", exhaustionDate: "2026-12-20T00:00:00.000Z" },
			{ volume: "ledger", exhaustionDate: "2027-02-03T00:00:00.000Z" },
			{ volume: "hindsight-bank", exhaustionDate: "2027-09-01T00:00:00.000Z" },
		]);
		const index = report.projections.find((projection) => projection.volume === "index");
		expect(index?.monthsToExhaustion).toBeNull();
		expect(index?.exhaustionDate).toBeNull();
	});

	test("the health-surface section explains the number for each volume", () => {
		const section = renderGrowthHealthSection(projectGrowth(volumes, NOW));
		expect(section).toContain("ledger: 90 / 100 GB, +5 GB/month, projected full 2027-02-03T00:00:00.000Z");
		expect(section).toContain("index: 40 / 100 GB, +0 GB/month, projected full never at this rate");
	});
});
