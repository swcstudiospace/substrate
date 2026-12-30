#!/usr/bin/env bun
/**
 * The operator's commands over the Iceberg lakehouse (v1.19 phase 130): docs/runbooks/iceberg-lakehouse.md.
 *
 *   bun scripts/iceberg-lakehouse.ts health                 the catalog and the bucket answer (XFD-12)
 *   bun scripts/iceberg-lakehouse.ts write-period DAY       one archived UTC day into ledger_events and ledger_periods (XFD-13)
 *   bun scripts/iceberg-lakehouse.ts write-hours START END  the anchored hours of [START, END) into ledger_periods, devnet only (XFD-68)
 *   bun scripts/iceberg-lakehouse.ts export-recall DAY      one closed UTC day of recall telemetry from ClickHouse (XFD-17)
 *   bun scripts/iceberg-lakehouse.ts attribution DAY        recall attribution read by ClickHouse over the Iceberg copy (XFD-17)
 *   bun scripts/iceberg-lakehouse.ts chain-parity DAY       wh_v_ledger_chain over the warehouse and over Iceberg, in Databend (XFD-16)
 *   bun scripts/iceberg-lakehouse.ts maintain --dry-run     snapshots to expire and files to compact; --apply does it (XFD-15)
 *   bun scripts/iceberg-lakehouse.ts drill [--record FILE]  rebuild and verify the manifest index from bucket and catalog (XFD-20)
 *
 * `SUBSTRATE_ICEBERG` off: nothing is opened, and each command says so and exits 0. `shadow`: every command reads and checks, and the
 * writes report what they would commit. `enforce`: they commit. No output names a URL, a bucket or a key.
 *
 * Exit codes: 0 done or off, 1 a refusal, a mismatch or a failed drill, 2 usage or configuration, 3 a service did not answer.
 */
import { writeFileSync } from "node:fs";
import { databendFromEnv } from "../packages/mcp-server/src/config.ts";
import { ConfigError } from "../packages/mcp-server/src/config-error.ts";
import { chainParity, type DrillReport, exportRecallDay, ledgerPeriodsPort, restoreDrill, writePeriod } from "../packages/mcp-server/src/iceberg-lakehouse.ts";
import { type LakehouseSeams, openHours, openLakehouse } from "../packages/mcp-server/src/iceberg-lakehouse-open.ts";
import { dayStartMs } from "../packages/mcp-server/src/ledger-period-archive.ts";
import { startClickHousePlane } from "../packages/mcp-server/src/planes/clickhouse.ts";
import { createDatabendClient } from "../packages/mcp-server/src/planes/databend.ts";
import { IcebergFormatError } from "../packages/mcp-server/src/planes/iceberg-format.ts";
import { NonDevnetAnchorError, writeLedgerPeriods } from "../packages/mcp-server/src/planes/iceberg-ledger-periods.ts";
import { ICEBERG_TABLES } from "../packages/mcp-server/src/planes/iceberg-schema.ts";
import { type AppendOutcome, IcebergError } from "../packages/mcp-server/src/planes/iceberg.ts";
import { PlaneConfigError } from "../packages/mcp-server/src/planes/plane-kit.ts";
import { loadExtraPlaneSettings } from "../packages/mcp-server/src/planes/plane-settings.ts";
import { ICEBERG_ATTRIBUTION_SQL, recallAttribution } from "../packages/mcp-server/src/recall-telemetry.ts";

const COMMANDS = ["health", "write-period", "write-hours", "export-recall", "attribution", "chain-parity", "maintain", "drill"] as const;
type Command = (typeof COMMANDS)[number];
const USAGE = "usage: iceberg-lakehouse.ts health | write-period DAY | write-hours START END | export-recall DAY | attribution DAY | chain-parity DAY | maintain --dry-run|--apply | drill [--record FILE]\nSTART and END are whole UTC hours, such as 2026-01-31T05:00Z; END is excluded.\n";

export interface LakehouseRun {
	readonly code: 0 | 1 | 2 | 3;
	readonly stdout: string;
	readonly stderr: string;
}

export type LakehouseDeps = LakehouseSeams;

interface Parsed {
	readonly command: Command;
	readonly day: string;
	readonly apply: boolean;
	readonly record: string | null;
	/** The `write-hours` window in epoch ms, end excluded; 0 for every other command. */
	readonly startMs: number;
	readonly endMs: number;
}

const HOUR = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):00(?::00(?:\.000)?)?Z$/;

/** A whole UTC hour in epoch ms, or NaN. */
function hourMs(value: string): number {
	const [, day, hour] = HOUR.exec(value) ?? [];
	return day === undefined ? Number.NaN : dayStartMs(day) + Number(hour) * 3_600_000;
}

export function parseArgs(argv: readonly string[]): Parsed | null {
	const command = COMMANDS.find((known) => known === argv[0]);
	const rest = argv.slice(1);
	const parsed = { day: "", apply: false, record: null, startMs: 0, endMs: 0 };
	if (command === undefined) return null;
	if (command === "write-hours") {
		const [startMs, endMs] = [hourMs(rest[0] ?? ""), hourMs(rest[1] ?? "")];
		return rest.length === 2 && startMs < endMs ? { command, ...parsed, startMs, endMs } : null;
	}
	if (command === "health") return rest.length === 0 ? { command, ...parsed } : null;
	if (command === "maintain") return rest.length === 1 && (rest[0] === "--dry-run" || rest[0] === "--apply") ? { command, ...parsed, apply: rest[0] === "--apply" } : null;
	if (command === "drill") {
		if (rest.length === 0) return { command, ...parsed };
		return rest.length === 2 && rest[0] === "--record" && rest[1] ? { command, ...parsed, record: rest[1] } : null;
	}
	const day = rest[0] ?? "";
	return rest.length === 1 && !Number.isNaN(dayStartMs(day)) ? { command, ...parsed, day } : null;
}

/** The drill as the page `--record` writes. Counts and times only. */
export function renderDrill(report: DrillReport, at: string): string {
	const lines = [
		"# Iceberg restore drill timings",
		"",
		`Run at ${at}. The manifest index was rebuilt from the Iceberg catalog and the bucket only; the ledger, the bucket's manifests and the host's archive were not read.`,
		"Written by `bun scripts/iceberg-lakehouse.ts drill --record <file>`; see [the runbook](runbooks/iceberg-lakehouse.md).",
		"",
		`Result: **${report.failures.length === 0 ? "every period verified" : `${report.failures.length} failure(s)`}** over ${report.periods} periods and ${report.events} events.`,
		"",
		"| step | ms |",
		"| --- | --- |",
		...report.timings.map(({ step, ms }) => `| ${step} | ${ms} |`),
		`| total | ${report.timings.reduce((sum, { ms }) => sum + ms, 0)} |`,
	];
	if (report.failures.length > 0) lines.push("", ...report.failures.map((failure) => `- ${failure}`));
	return `${lines.join("\n")}\n`;
}

export async function main(argv: readonly string[], env: Record<string, string | undefined>, deps: LakehouseDeps = {}): Promise<LakehouseRun> {
	const done = (code: LakehouseRun["code"], stdout: string, stderr = ""): LakehouseRun => ({ code, stdout, stderr });
	const args = parseArgs(argv);
	if (args === null) return done(2, "", USAGE);
	try {
		const opened = openLakehouse(env, deps);
		if (opened === null) return done(0, "SUBSTRATE_ICEBERG is off: nothing was opened\n");
		if (typeof opened === "string") return done(2, "", `${opened}\n`);
		const { commit, lake, archive } = opened;
		const now = deps.now ?? Date.now;
		const clickhouse = async () => {
			const { mode, url, user, password } = loadExtraPlaneSettings(env).clickhouse;
			const plane = await startClickHousePlane({ mode, url: url ?? undefined, user, password, fetchImpl: deps.fetchImpl, deadlineMs: 30_000 });
			if (plane === null) throw new PlaneConfigError("SUBSTRATE_CLICKHOUSE is off; this command reads ClickHouse");
			return plane;
		};
		const wrote = (table: string, outcome: { state: string; rows: number }): string => `${table}: ${{ committed: "committed", present: "already there", planned: "would commit (shadow)" }[outcome.state] ?? outcome.state}, ${outcome.rows} rows\n`;

		switch (args.command) {
			case "health":
				await lake.health();
				return done(0, "catalog: ok\nbucket: ok\n");
			case "write-period": {
				const outcome = await writePeriod(archive, lake, args.day, { commit });
				if (!outcome.ok) return done(1, "", `${outcome.refusal.code}: ${args.day} did not verify; nothing was written\n`);
				return done(0, wrote("ledger_events", outcome.events) + wrote("ledger_periods", outcome.period));
			}
			case "write-hours": {
				const hours = openHours(env, deps);
				if (typeof hours === "string") return done(2, "", `${hours}\n`);
				const anchors = await hours.ledger.anchorsBetween(args.startMs, args.endMs);
				const periods = anchors.map((row) => ({ periodStart: row.period_start, periodEnd: row.period_end, root: row.root, eventCount: row.event_count }));
				let outcome: AppendOutcome | undefined;
				const port = ledgerPeriodsPort(lake, { commit, onAppend: (appended) => (outcome = appended) });
				await writeLedgerPeriods({ rpcUrl: hours.rpcUrl, periods, anchors, nowMs: now() }, port);
				return done(0, outcome === undefined ? "ledger_periods: no anchored hour in the window, nothing to write\n" : wrote("ledger_periods", outcome));
			}
			case "export-recall":
				return done(0, wrote("recall_events", await exportRecallDay(await clickhouse(), lake, args.day, { commit, nowMs: now() })));
			case "attribution": {
				const since = new Date(dayStartMs(args.day));
				const report = await recallAttribution(await clickhouse(), { since, until: new Date(since.getTime() + 86_400_000) }, ICEBERG_ATTRIBUTION_SQL);
				return report.ok ? done(0, `${JSON.stringify(report.rows, null, 2)}\n`) : done(3, "", "ClickHouse did not answer\n");
			}
			case "chain-parity": {
				const config = databendFromEnv(env);
				if (config === null) return done(2, "", "DATABEND_URL is unset; this command reads Databend\n");
				const parity = await chainParity(createDatabendClient(config), config.database, args.day);
				return parity === null ? done(3, "", "Databend did not answer, or lacks the substrate_iceberg catalog\n") : done(parity.match ? 0 : 1, `${JSON.stringify(parity, null, 2)}\n`);
			}
			case "maintain": {
				if (args.apply && !commit) return done(2, "", "--apply needs SUBSTRATE_ICEBERG=enforce\n");
				let out = args.apply ? "iceberg maintenance\n" : "iceberg maintenance (DRY RUN: nothing was changed)\n";
				for (const table of ICEBERG_TABLES) {
					const plan = args.apply ? await lake.applyMaintenance(table) : await lake.planMaintenance(table);
					out += `${plan.table}: ${plan.snapshots} snapshots, ${plan.expire.length} to expire, ${plan.compact.length} files to compact, ${plan.unreferenced.length} objects left unreferenced\n`;
					for (const id of plan.expire) out += `  expire   snapshot ${id}\n`;
					// Object names only: the part before the table's own folder names the bucket.
					for (const path of plan.compact) out += `  compact  ${path.split("/").slice(-2).join("/")}\n`;
					for (const path of plan.unreferenced) out += `  unreferenced  ${path.split("/").slice(-2).join("/")}\n`;
				}
				return done(0, out);
			}
			case "drill": {
				const report = await restoreDrill(lake, archive.blobs);
				const page = renderDrill(report, new Date(now()).toISOString());
				if (args.record !== null) writeFileSync(args.record, page);
				return done(report.failures.length === 0 ? 0 : 1, page);
			}
		}
	} catch (cause) {
		if (cause instanceof PlaneConfigError || cause instanceof ConfigError) return done(2, "", `${cause.message}\n`);
		if (cause instanceof IcebergError) return done(cause.rule === "unavailable" || cause.rule === "storage" ? 3 : 1, "", `${cause.rule}: ${cause.message}\n`);
		if (cause instanceof IcebergFormatError) return done(1, "", `format: ${cause.message}\n`);
		if (cause instanceof NonDevnetAnchorError) return done(1, "", `${cause.message}; nothing was written\n`);
		// Any other error's text could quote its input, so only its class is printed.
		return done(3, "", `failed: ${cause instanceof Error ? cause.name : "error"}\n`);
	}
}

if (import.meta.main) {
	const result = await main(process.argv.slice(2), process.env);
	process.stdout.write(result.stdout);
	process.stderr.write(result.stderr);
	process.exit(result.code);
}
