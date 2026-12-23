/**
 * The live side of the archive gate (catalog MF4, phase 112): `livePeriods` and `liveHead` over the Greptime ledger,
 * and the wiring that turns `SUBSTRATE_LEDGER_ARCHIVE_GATE` into the Greptime client's archive option.
 *
 * - `livePeriods(source, range)` lists the distinct UTC days with live `agent_events` rows in `[fromMs, toMs)`. One
 *   `SELECT DISTINCT` with `LIMIT maxDays + 1`: an answer over the cap is a `truncated` refusal, never a partial list.
 * - `liveHead(readPeriod, period)` is the chain head of one day as the ledger holds it. It reads through the same
 *   bounded period reader the export uses and takes the head with `chainHeadOf`, the helper `exportPeriod` writes
 *   into the manifest, so the manifest and the live check cannot drift.
 *
 * Every failure is a `PeriodReadError`. `verifyTtlWindow` turns a rejection from either into a `live_unavailable`
 * refusal, so an unreadable or truncated ledger never lets the TTL through.
 */
import type { BunS3ArchiveStoreOptions, BunS3ArchiveStores } from "./ledger-period-archive-s3.ts";
import { createBunS3ArchiveStore } from "./ledger-period-archive-s3.ts";
import { type ExportWindowSource, type GreptimePeriodReadOptions, greptimePeriodReader } from "./ledger-period-archive-greptime.ts";
import { epochMsAnyUnit } from "./greptime.ts";
import { type R2Counters, type R2Settings, r2RetentionProbe } from "./r2.ts";
import {
	type ArchiveGateWiring,
	chainHeadOf,
	exportPeriod,
	type PeriodArchivePorts,
	type PeriodArchiveRefusal,
	PeriodReadError,
	verifyPeriod,
} from "./ledger-period-archive.ts";

/** The slice of `GreptimeClient` the live adapters use: its export window and its distinct live-day listing. */
export interface LiveLedgerSource extends ExportWindowSource {
	distinctLiveDays(fromMs: number, toMs: number, limit: number, timeoutMs: number): Promise<Array<Record<string, unknown>>>;
}

/** A closed-open instant range `[fromMs, toMs)` over the ledger's `ts`, in epoch milliseconds. */
export interface LiveRange {
	readonly fromMs: number;
	readonly toMs: number;
}

export interface LivePeriodsOptions {
	/** Most distinct days returned before the answer is refused as truncated. Default 10,000. */
	maxDays?: number | undefined;
	/** Milliseconds the statement may take. Default 10,000. */
	timeoutMs?: number;
}

const DEFAULT_MAX_DAYS = 10_000;
const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * The distinct UTC days (`YYYY-MM-DD`, ascending) that hold live events in `range`. A failed statement, a non-timestamp
 * day or an answer over `maxDays` is a `PeriodReadError`, never an empty list.
 */
export async function livePeriods(source: LiveLedgerSource, range: LiveRange, options: LivePeriodsOptions = {}): Promise<string[]> {
	if (!Number.isFinite(range.fromMs) || !Number.isFinite(range.toMs) || range.fromMs >= range.toMs) {
		throw new PeriodReadError("invalid_period", "the live range must have fromMs before toMs, both finite");
	}
	const maxDays = options.maxDays ?? DEFAULT_MAX_DAYS;
	let rows: Array<Record<string, unknown>>;
	try {
		rows = await source.distinctLiveDays(range.fromMs, range.toMs, maxDays + 1, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
	} catch (cause) {
		throw new PeriodReadError("unavailable", `the live days could not be listed: ${cause instanceof Error ? cause.message : String(cause)}`, {
			cause,
		});
	}
	if (rows.length > maxDays) {
		throw new PeriodReadError("truncated", `the ledger holds more than ${maxDays} days with live rows; the list is refused rather than cut short`);
	}
	return rows.map((row) => {
		const ms = epochMsAnyUnit(row.day);
		if (!Number.isFinite(ms)) throw new PeriodReadError("unavailable", "a live day did not read back as a timestamp");
		return new Date(ms).toISOString().slice(0, 10);
	});
}

/**
 * The live chain head of `period`, or null when the ledger holds no rows for it. Read through the bounded period
 * reader (so a truncated or hung day throws) and taken with `chainHeadOf`, the helper `exportPeriod` uses.
 */
export async function liveHead(readPeriod: PeriodArchivePorts["readPeriod"], period: string): Promise<string | null> {
	return chainHeadOf(await readPeriod(period));
}

/** One period command from the runner: `export-period` or `verify-period` over one UTC day. */
export interface PeriodCommand {
	readonly command: "export-period" | "verify-period";
	readonly day: string;
	readonly json: boolean;
}

/** What the runner prints and the code it exits with: 0 done, 2 a refusal. A thrown error is the caller's exit 1. */
export interface PeriodCommandReport {
	readonly code: 0 | 2;
	readonly stdout: string;
	readonly stderr: string;
}

function refusalReport(refusal: PeriodArchiveRefusal): PeriodCommandReport {
	return { code: 2, stdout: "", stderr: `[ledger] ${refusal.code}: ${refusal.message}\n` };
}

/**
 * Run one period command over `ports`. `export-period` writes the day's events and manifest; `verify-period` re-verifies
 * the archive from the manifest and the blob alone. The live comparison runs inside the TTL gate, not here, so a verify
 * after the ledger expired the day still answers. A refusal exits 2; a failing store or read throws to the caller.
 */
export async function runPeriodCommand(command: PeriodCommand, ports: PeriodArchivePorts): Promise<PeriodCommandReport> {
	if (command.command === "export-period") {
		const outcome = await exportPeriod(ports, command.day);
		if (!outcome.ok) return refusalReport(outcome.refusal);
		const manifest = outcome.value;
		const stdout = command.json
			? `${JSON.stringify(manifest)}\n`
			: `archived ${manifest.period}: ${manifest.count} events, chain_head ${manifest.chain_head}, sha256 ${manifest.sha256}\n`;
		return { code: 0, stdout, stderr: "" };
	}
	const verified = await verifyPeriod(ports, command.day, { liveHead: false });
	if (!verified.ok) return refusalReport(verified.refusal);
	const manifest = verified.value.manifest;
	const stdout = command.json
		? `${JSON.stringify({ ok: true, ...manifest })}\n`
		: `verified ${manifest.period}: ${manifest.count} events, chain_head ${manifest.chain_head}, sha256 ${manifest.sha256}\n`;
	return { code: 0, stdout, stderr: "" };
}

/** The archive-gate settings the environment resolves to. */
export interface ArchiveGateSettings {
	/** `SUBSTRATE_LEDGER_ARCHIVE_GATE=on`. */
	readonly gate: boolean;
	/** `SUBSTRATE_LEDGER_ARCHIVE_BUCKET`, or null when unset. */
	readonly bucket: string | null;
	/** `SUBSTRATE_LEDGER_ARCHIVE_PREFIX`. */
	readonly prefix: string;
	/** The `SUBSTRATE_R2_*` settings, or null when the bucket is not on R2. */
	readonly r2?: R2Settings | null;
}

export interface ArchiveGateDeps {
	/** The ledger client, read when a port is used: the client is built after its wiring. Null until it exists. */
	readonly source: () => LiveLedgerSource | null;
	/** Builds the archive stores from the bucket. Default: `createBunS3ArchiveStore`. Tests inject a fake. */
	readonly stores?: (options: BunS3ArchiveStoreOptions) => BunS3ArchiveStores;
	/** Counts the calls sent to R2. */
	readonly counters?: R2Counters;
	/** The Cloudflare API call behind the retention probe. Default: `fetch`. */
	readonly fetchImpl?: typeof fetch;
	/** Options for the bounded period reader. */
	readonly reader?: GreptimePeriodReadOptions;
	/** Clock for the live range's end. Default: wall clock. */
	readonly now?: () => number;
}

/**
 * The Greptime client's archive option for these settings. Gate off returns `{ flag: "off" }` and builds nothing, so the
 * client sends exactly the statements it sends today. Gate on with no bucket returns a wiring that refuses the TTL
 * step and names only the variable. Gate on with a bucket builds the stores and the live ports.
 */
export function archiveGateWiring(settings: ArchiveGateSettings, deps: ArchiveGateDeps): ArchiveGateWiring {
	if (!settings.gate) return { flag: "off" };
	if (settings.bucket === null) {
		return {
			flag: "on",
			unavailable: "SUBSTRATE_LEDGER_ARCHIVE_BUCKET is unset, so the archive cannot be checked and no TTL is applied",
		};
	}
	return { flag: "on", ports: archivePorts(settings.bucket, settings.prefix, settings.r2 ?? null, deps) };
}

/** The archive ports over `bucket`: the stores it builds and the live ports over the ledger client in `deps.source`. */
function archivePorts(bucket: string, prefix: string, r2: R2Settings | null, deps: ArchiveGateDeps): PeriodArchivePorts {
	const { objects, blobs } = (deps.stores ?? createBunS3ArchiveStore)({ bucket, prefix, ...(r2 === null ? {} : { r2, counters: deps.counters }) });
	const requireSource = (): LiveLedgerSource => {
		const source = deps.source();
		if (source === null) throw new PeriodReadError("unavailable", "the ledger client is not configured");
		return source;
	};
	const readPeriod: PeriodArchivePorts["readPeriod"] = async (period) => greptimePeriodReader(requireSource(), deps.reader)(period);
	return {
		readPeriod,
		blobs,
		objects,
		liveHead: (period) => liveHead(readPeriod, period),
		livePeriods: () => livePeriods(requireSource(), { fromMs: 0, toMs: (deps.now ?? Date.now)() }),
		...(r2 === null ? {} : { retentionLocked: r2RetentionProbe(r2, bucket, prefix, { fetchImpl: deps.fetchImpl, now: deps.now }) }),
	};
}

/** The outcome of resolving the ports a period command runs over: the ports, or the one line that says why not. */
export type PeriodPortsOutcome = { readonly ok: true; readonly ports: PeriodArchivePorts } | { readonly ok: false; readonly refusal: string };

/**
 * The bucket-backed ports for `export-period` and `verify-period`. The bucket is required whatever the TTL gate says, and
 * an unset bucket refuses with a message that names only SUBSTRATE_LEDGER_ARCHIVE_BUCKET.
 */
export function periodPorts(settings: Omit<ArchiveGateSettings, "gate">, deps: ArchiveGateDeps): PeriodPortsOutcome {
	if (settings.bucket === null) {
		return { ok: false, refusal: "SUBSTRATE_LEDGER_ARCHIVE_BUCKET is unset; export-period and verify-period need the archive bucket" };
	}
	return { ok: true, ports: archivePorts(settings.bucket, settings.prefix, settings.r2 ?? null, deps) };
}
