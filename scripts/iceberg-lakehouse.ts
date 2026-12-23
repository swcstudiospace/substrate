#!/usr/bin/env bun
/**
 * The operator's commands over the Iceberg lakehouse (v1.19 phase 130): docs/runbooks/iceberg-lakehouse.md.
 *
 *   bun scripts/iceberg-lakehouse.ts health                 the catalog and the bucket answer (XFD-12)
 *   bun scripts/iceberg-lakehouse.ts write-period DAY       one archived UTC day into ledger_events and ledger_periods (XFD-13)
 *   bun scripts/iceberg-lakehouse.ts export-recall DAY      one closed UTC day of recall telemetry from ClickHouse (XFD-17)
 *   bun scripts/iceberg-lakehouse.ts attribution DAY        recall attribution read by ClickHouse over the Iceberg copy (XFD-17)
 *   bun scripts/iceberg-lakehouse.ts chain-parity DAY       wh_v_ledger_chain over the warehouse and over Iceberg, in Databend (XFD-16)
 *   bun scripts/iceberg-lakehouse.ts maintain --dry-run     snapshots to expire and files to compact; --apply does it (XFD-15)
 *   bun scripts/iceberg-lakehouse.ts drill [--record FILE]  rebuild and verify the manifest index from bucket and catalog (XFD-20)
 *
 * `SUBSTRATE_ICEBERG` off: nothing is opened, and each command says so and exits 0. `shadow`: every command reads and checks, and the
 * two writes report what they would commit. `enforce`: they commit. No output names a URL, a bucket or a key.
 *
 * Exit codes: 0 done or off, 1 a refusal, a mismatch or a failed drill, 2 usage or configuration, 3 a service did not answer.
 */
import { writeFileSync } from "node:fs";
import type { S3Like } from "../packages/mcp-server/src/blob-store-s3.ts";
import { ConfigError, databendFromEnv, loadFabricDataplaneSettings } from "../packages/mcp-server/src/config.ts";
import { chainParity, type DrillReport, exportRecallDay, restoreDrill, writePeriod } from "../packages/mcp-server/src/iceberg-lakehouse.ts";
import { dayStartMs, PeriodReadError } from "../packages/mcp-server/src/ledger-period-archive.ts";
import { S3ArchiveObjectStore } from "../packages/mcp-server/src/ledger-period-archive-s3.ts";
import { S3BlobStore, normalizePrefix } from "../packages/mcp-server/src/blob-store-s3.ts";
import { startClickHousePlane } from "../packages/mcp-server/src/planes/clickhouse.ts";
import { createDatabendClient } from "../packages/mcp-server/src/planes/databend.ts";
import { IcebergFormatError } from "../packages/mcp-server/src/planes/iceberg-format.ts";
import { ICEBERG_TABLES } from "../packages/mcp-server/src/planes/iceberg-schema.ts";
import { createRestCatalog, type IcebergCatalog, IcebergError, Lakehouse, loadIcebergSettings } from "../packages/mcp-server/src/planes/iceberg.ts";
import { PlaneConfigError } from "../packages/mcp-server/src/planes/plane-kit.ts";
import { loadExtraPlaneSettings } from "../packages/mcp-server/src/planes/plane-settings.ts";
import { createR2Client } from "../packages/mcp-server/src/r2.ts";
import { ICEBERG_ATTRIBUTION_SQL, recallAttribution } from "../packages/mcp-server/src/recall-telemetry.ts";

const COMMANDS = ["health", "write-period", "export-recall", "attribution", "chain-parity", "maintain", "drill"] as const;
type Command = (typeof COMMANDS)[number];
const USAGE = "usage: iceberg-lakehouse.ts health | write-period DAY | export-recall DAY | attribution DAY | chain-parity DAY | maintain --dry-run|--apply | drill [--record FILE]\n";

export interface LakehouseRun {
	readonly code: 0 | 1 | 2 | 3;
	readonly stdout: string;
	readonly stderr: string;
}

/** Test seams. Production uses the live clients. */
export interface LakehouseDeps {
	readonly catalog?: IcebergCatalog;
	readonly store?: S3Like;
	readonly fetchImpl?: typeof fetch;
	readonly now?: () => number;
}

interface Parsed {
	readonly command: Command;
	readonly day: string;
	readonly apply: boolean;
	readonly record: string | null;
}

export function parseArgs(argv: readonly string[]): Parsed | null {
	const command = COMMANDS.find((known) => known === argv[0]);
	const rest = argv.slice(1);
	const parsed = { day: "", apply: false, record: null };
	if (command === undefined) return null;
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
		const settings = loadIcebergSettings(env);
		if (settings.mode === "off") return done(0, "SUBSTRATE_ICEBERG is off: nothing was opened\n");
		// loadIcebergSettings already refuses shadow/enforce with no URL; fail closed here too rather
		// than silently no-op if a settings value ever reaches this point without one.
		if (settings.catalogUrl === null) return done(2, "", "SUBSTRATE_ICEBERG_CATALOG_URL is unset; the lakehouse needs a catalog URL\n");
		const commit = settings.mode === "enforce";
		const { r2, ledgerArchiveBucket: bucket, ledgerArchivePrefix } = loadFabricDataplaneSettings(env);
		if (bucket === null) return done(2, "", "SUBSTRATE_LEDGER_ARCHIVE_BUCKET is unset; the lakehouse shares the archive's bucket\n");
		if (r2 === null && deps.store === undefined) return done(2, "", "SUBSTRATE_R2_ENDPOINT is unset; the lakehouse needs the R2 settings\n");
		const store = deps.store ?? (r2 === null ? null : createR2Client(r2, bucket));
		if (store === null) return done(2, "", USAGE);
		const catalog = deps.catalog ?? createRestCatalog({ url: settings.catalogUrl, warehouse: settings.warehouse, token: r2?.apiToken ?? undefined, fetchImpl: deps.fetchImpl });
		const now = deps.now ?? Date.now;
		const lake = new Lakehouse({ catalog, store, bucket, now });
		const prefix = normalizePrefix(ledgerArchivePrefix);
		const archive = {
			objects: new S3ArchiveObjectStore(store, { prefix }),
			blobs: new S3BlobStore(store, { prefix: `${prefix}blobs/` }),
			readPeriod: async () => {
				throw new PeriodReadError("unavailable", "the lakehouse reads the archive, not the ledger");
			},
		};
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
