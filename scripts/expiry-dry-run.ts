#!/usr/bin/env bun
/**
 * XFD-89: what retention would expire, per plane, with the state of each gate. A dry run: it reads the ledger archive
 * directory and nothing else, and no delete path exists.
 *
 * Usage: bun scripts/expiry-dry-run.ts [--archive=DIR] [--from=YYYY-MM-DD]
 *
 * `--archive` defaults to `SUBSTRATE_LEDGER_ARCHIVE_DIR`. Ledger days run from `--from` (else the oldest archived day, else
 * the newest day past the TTL) to the newest day past the TTL; a day is verified only when `verifyArchive` accepts its files.
 * Every other plane is listed once, for all it holds. Exit 0 listed, 2 usage.
 */
import { dryRunExpiry, RETENTION_TABLE, type ExpiryCandidate, type ExpiryRow } from "../packages/mcp-server/src/fabric/governance.ts";
import { archivedDays, dayOf, isDay, verifyArchive } from "../packages/mcp-server/src/ledger-archive.ts";
import { LEDGER_TTL, planRetention, type RetentionPlan } from "../packages/mcp-server/src/loop-retention.ts";

const DAY_MS = 86_400_000;

export interface ExpiryDryRunInput {
	archiveDir: string | null;
	from: string | null;
	now: number;
}

export interface ExpiryDryRun {
	rows: ExpiryRow[];
	ledger: RetentionPlan;
}

export function expiryDryRun({ archiveDir, from, now }: ExpiryDryRunInput): ExpiryDryRun {
	const ttlDays = Number.parseInt(LEDGER_TTL, 10);
	const newest = dayOf(now - (ttlDays + 1) * DAY_MS);
	const archived = archiveDir === null ? [] : archivedDays(archiveDir);
	const first = from ?? archived[0] ?? newest;
	const days: string[] = [];
	for (let ms = Date.parse(`${first}T00:00:00.000Z`); ms <= Date.parse(`${newest}T00:00:00.000Z`); ms += DAY_MS) days.push(dayOf(ms));
	const verifiedDays = archiveDir === null ? [] : archived.filter((day) => days.includes(day) && verifyArchive(archiveDir, day).ok);
	// `verifyArchive` already checks each day's roots against its receipts, so the plan gets no second set of hours.
	const ledger = planRetention({ expiringDays: days, verifiedDays, archived: [], anchored: [] });
	const candidates: ExpiryCandidate[] = days.map((day) => ({ plane: "greptime", id: day, ageDays: Math.floor((now - Date.parse(`${day}T00:00:00.000Z`)) / DAY_MS) }));
	for (const { plane } of RETENTION_TABLE) if (plane !== "greptime") candidates.push({ plane, id: "*", ageDays: 0 });
	// The plan blocks every TTL step while any day is unverified; a day's own gate asks only about that day.
	const verified = new Set(verifiedDays);
	const rows = dryRunExpiry(candidates, { ...ledger, setTtlProposed: verified.size > 0, expiringDays: verifiedDays });
	return { rows, ledger };
}

if (import.meta.main) {
	const usage = (): never => {
		console.error("usage: bun scripts/expiry-dry-run.ts [--archive=DIR] [--from=YYYY-MM-DD]");
		process.exit(2);
	};
	let archiveDir = process.env.SUBSTRATE_LEDGER_ARCHIVE_DIR?.trim() || null;
	let from: string | null = null;
	for (const arg of Bun.argv.slice(2)) {
		if (arg.startsWith("--archive=")) archiveDir = arg.slice("--archive=".length) || usage();
		else if (arg.startsWith("--from=")) from = arg.slice("--from=".length);
		else usage();
	}
	if (from !== null && !isDay(from)) usage();
	console.log(JSON.stringify(expiryDryRun({ archiveDir, from, now: Date.now() }), null, "\t"));
}
