import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runAnchorGapPlan } from "./anchor-gap-plan-run.ts";
import type { AnchorCoverage } from "./greptime.ts";

const HOUR = 3_600_000;
/** The gap the host read-back of 2026-12-21 found: 83 anchored hours, the newest 2026-11-28T00:00Z. */
const NEWEST = Date.UTC(2026, 10, 28);
const NOW = Date.UTC(2026, 11, 21, 9, 30);
const iso = (ms: number): string => new Date(ms).toISOString();
const gap = Array.from({ length: 560 }, (_, i) => iso(NEWEST + (i + 1) * HOUR));
const coverage = (uncoveredHours: string[]): AnchorCoverage => ({ newestAnchoredHour: iso(NEWEST), lagHours: 561, uncoveredHours, more: false, lastArchiveWindow: null });
const ledger = (answer: () => Promise<AnchorCoverage>) => ({ anchorCoverage: answer });

describe("anchor gap plan runner (XFD-67)", () => {
	test("plans the gap since 2026-11-28 as a dry run and splits it at the job's lookback", async () => {
		const run = await runAnchorGapPlan([], { now: () => NOW, ledger: ledger(async () => coverage(gap)) });
		expect(run.code).toBe(1);
		expect(run.stdout).toContain("DRY RUN: nothing was sent): 560 hour(s) to anchor");
		expect(run.stdout).toContain("newest   2026-11-28T00:00:00.000Z, 561 h ago");
		expect(run.stdout).toContain("anchor-run.ts --period 2026-11-28T01:00:00.000Z");
		const json = await runAnchorGapPlan(["--json"], { now: () => NOW, ledger: ledger(async () => coverage(gap)) });
		const plan = JSON.parse(json.stdout) as { dry_run: boolean; hours: { via: string }[] };
		expect(plan.dry_run).toBe(true);
		expect(plan.hours.filter((h) => h.via === "hourly-job")).toHaveLength(167);
		expect(plan.hours.filter((h) => h.via === "period-run")).toHaveLength(393);
	});
	test("nothing uncovered exits 0; an unreadable ledger claims no plan; a bad flag or no store is usage", async () => {
		expect((await runAnchorGapPlan([], { now: () => NOW, ledger: ledger(async () => coverage([])) })).code).toBe(0);
		const down = await runAnchorGapPlan([], { now: () => NOW, ledger: ledger(async () => { throw new Error("refused"); }) });
		expect([down.code, down.stdout]).toEqual([3, ""]);
		expect((await runAnchorGapPlan(["--send"], { now: () => NOW, ledger: null })).code).toBe(2);
		expect((await runAnchorGapPlan([], { now: () => NOW, ledger: null })).code).toBe(2);
	});
	test("the module has no path that could send: no signer, runner, chain or transport import", () => {
		const importSources = (source: string): string[] => [...source.matchAll(/^import\s+(?:type\s+)?(?:\{[\s\S]*?\}|[\w*\s]+?)\s+from\s+"([^"]+)";/gm)].map((m) => m[1] as string);
		const imports = importSources(readFileSync(new URL("./anchor-gap-plan-run.ts", import.meta.url), "utf8")).sort();
		expect(imports).toEqual(["./config.ts", "./greptime.ts", "./reanchor-plan.ts", "./redact.ts"]);
		expect(importSources('import {\n\trunAnchorJob,\n} from "./anchor.ts";')).toEqual(["./anchor.ts"]);
	});
});
