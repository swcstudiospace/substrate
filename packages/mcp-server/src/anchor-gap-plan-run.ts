#!/usr/bin/env bun
/**
 * The anchor gap PLAN runner (XFD-67; `reanchor-plan-run.ts` precedent).
 *
 *   bun packages/mcp-server/src/anchor-gap-plan-run.ts [--json]
 *
 * When the hourly anchor job stops, hours pile up that hold events and have no anchors row. This runner lists them back to the
 * newest anchored hour and says what would anchor each one. READ-ONLY by construction: its one ledger call is
 * `GreptimeClient.anchorCoverage`, a few SELECTs; it makes no chain call and imports no signer, runner or transport. Sending is a
 * separate, operator-run step: see `docs/runbooks/anchor-chain-outage.md`.
 *
 * Exit codes: 0 no hour to anchor, 1 a plan exists, 2 usage or an unset `GREPTIME_URL`, 3 the ledger could not be read, so no plan
 * can be claimed.
 */
import { loadConfig } from "./config.ts";
import { COVERAGE_LOOKBACK_MS, GreptimeClient } from "./greptime.ts";
import { type AnchorGapPlan, planAnchorGap } from "./reanchor-plan.ts";
import { redact } from "./redact.ts";

export const ANCHOR_GAP_USAGE = "usage: anchor-gap-plan-run.ts [--json]\n  read-only: nothing is sent, signed or written; it reads GREPTIME_* only\n";

const TEXT_HOURS_SHOWN = 20;

export interface AnchorGapRunResult {
	code: 0 | 1 | 2 | 3;
	stdout: string;
	stderr: string;
}

export function formatAnchorGapPlan(plan: AnchorGapPlan): string {
	const older = plan.hours.filter((hour) => hour.via === "period-run");
	const lines = [
		`anchor gap plan (DRY RUN: nothing was sent): ${plan.hours.length} hour(s) to anchor`,
		`  newest   ${plan.newest_anchored_hour ?? "never anchored"}${plan.gap_hours === null ? "" : `, ${plan.gap_hours} h ago`}`,
		`  job      ${plan.hours.length - older.length} hour(s) inside the hourly job's lookback: its next runs take them`,
		`  older    ${older.length} hour(s) past the lookback: OPERATOR ONLY, one run each`,
	];
	for (const hour of older.slice(0, TEXT_HOURS_SHOWN)) lines.push(`           bun packages/mcp-server/src/anchor-run.ts --period ${hour.period_start}`);
	if (older.length > TEXT_HOURS_SHOWN) lines.push(`           ... ${older.length - TEXT_HOURS_SHOWN} more: use --json for the whole plan`);
	return `${lines.join("\n")}\n`;
}

/** One run. Never throws for an outage; the result carries the exit code. */
export async function runAnchorGapPlan(argv: readonly string[], deps: { now(): number; ledger: Pick<GreptimeClient, "anchorCoverage"> | null }): Promise<AnchorGapRunResult> {
	const json = argv.length === 1 && argv[0] === "--json";
	if (argv.length > 0 && !json) return { code: 2, stdout: "", stderr: ANCHOR_GAP_USAGE };
	if (deps.ledger === null) return { code: 2, stdout: "", stderr: `GREPTIME_URL is not set\n${ANCHOR_GAP_USAGE}` };
	const nowMs = deps.now();
	let plan: AnchorGapPlan;
	try {
		const coverage = await deps.ledger.anchorCoverage({ now: nowMs, wholeGap: true });
		if (coverage.more) return { code: 3, stdout: "", stderr: "the gap is too large to list completely, so no complete plan can be claimed: narrow the gap (anchor the newest hours first) and re-run\n" };
		plan = planAnchorGap({ newestAnchoredHour: coverage.newestAnchoredHour, uncoveredHours: coverage.uncoveredHours, lookbackMs: COVERAGE_LOOKBACK_MS, nowMs });
	} catch (cause) {
		return { code: 3, stdout: "", stderr: `the ledger could not be read, so no plan can be claimed: ${redact(cause instanceof Error ? cause.message : String(cause)).slice(0, 200)}\n` };
	}
	return { code: plan.hours.length > 0 ? 1 : 0, stdout: json ? `${JSON.stringify(plan, null, 2)}\n` : formatAnchorGapPlan(plan), stderr: "" };
}

if (import.meta.main) {
	const config = loadConfig();
	const result = await runAnchorGapPlan(process.argv.slice(2), { now: Date.now, ledger: config.greptime ? new GreptimeClient(config.greptime, { ledger: config.ledger }) : null });
	process.stdout.write(result.stdout);
	process.stderr.write(result.stderr);
	process.exit(result.code);
}
