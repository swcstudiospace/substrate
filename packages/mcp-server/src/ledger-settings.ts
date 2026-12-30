/**
 * The event ledger's, index archive's and metrics history's settings and their
 * loaders, apart from `config.ts` so the ledger client can read them without it.
 */
import { ConfigError } from "./config-error.ts";

// uplift-2 R5 — GreptimeDB ledger settings

/** The knobs behind `SUBSTRATE_LEDGER_*` (uplift-2 R5). */
export interface LedgerSettings {
	/** Remember each session's chain tip after one read; `SUBSTRATE_LEDGER_CHAIN_CACHE=0` restores one read per emit. */
	chainCache: boolean;
	/** Sessions whose tip is remembered at once; the least recently used is dropped past this. */
	chainCacheMax: number;
	/** How far back in `ts` the one chain-tip read looks before it falls back to the whole session. */
	chainLookbackDays: number;
	/** Seconds between `/healthz` write probes; 0 never probes, and writability is metadata only. */
	writeProbeS: number;
	/** Retention to apply to `agent_events` and `event_ingest` at boot; `null` alters nothing. */
	ttl: string | null;
	// uplift-3 N6
	/** Uncovered eligible hours `substrate ledger coverage` tolerates before exiting 2 (`SUBSTRATE_LEDGER_MAX_UNCOVERED_HOURS`, default 2). */
	maxUncoveredHours: number;
	/** Where `substrate ledger archive` writes when `--out` is omitted (`SUBSTRATE_LEDGER_ARCHIVE_DIR`); `null` means the command needs `--out`. */
	archiveDir: string | null;
}

export const DEFAULT_LEDGER_SETTINGS: LedgerSettings = {
	chainCache: true,
	chainCacheMax: 10_000,
	chainLookbackDays: 30,
	writeProbeS: 60,
	ttl: null,
	maxUncoveredHours: 2,
	archiveDir: null,
};

/**
 * Whether a string is a GreptimeDB time duration (reference, "Time Durations"):
 * one or more `<integer><unit>` spans, units case-insensitive, singular or plural,
 * spaces between spans allowed — `180d`, `4320h`, `1h 30m`. Decimals, signs and
 * hex are not. `forever` and `instant` are legal TTLs too but are not retention
 * policies, so they are refused here: unset means "leave the table alone".
 */
export function isGreptimeDuration(value: string): boolean {
	// Suffixes are case-insensitive per the reference, so `M` (months) is also
	// reached through the `m` alternative; the alternation lists long forms first
	// so `ms` is not read as `m` + a stray `s`.
	return /^(?:\d+(?:nsec|ns|usec|us|msec|ms|seconds|second|sec|s|minutes|minute|min|m|hours|hour|hr|h|days|day|d|weeks|week|w|months|month|years|year|y)\s*)+$/i.test(
		value,
	);
}

/** A whole number inside `[min, max]`, or `fallback` for anything else. */
export function boundedInt(raw: string | undefined, fallback: number, min: number, max: number): number {
	const n = Number(raw?.trim());
	if (raw === undefined || raw.trim() === "" || !Number.isFinite(n)) return fallback;
	return Math.min(max, Math.max(min, Math.trunc(n)));
}

/**
 * `SUBSTRATE_LEDGER_*` as the client reads them. Out-of-range numbers clamp,
 * unparseable ones fall back — like the breaker settings — except the TTL: a
 * retention that is set but is not a Greptime duration would never be applied
 * and the operator would believe it was, so it refuses to boot with the reason.
 */
export function loadLedgerSettings(env: Record<string, string | undefined> = process.env): LedgerSettings {
	const ttlRaw = env.SUBSTRATE_LEDGER_TTL?.trim() ?? "";
	if (ttlRaw !== "" && !isGreptimeDuration(ttlRaw)) {
		throw new ConfigError(
			`SUBSTRATE_LEDGER_TTL=${JSON.stringify(ttlRaw)} is not a GreptimeDB time duration; use spans like 180d, 4320h or 1h30m ` +
				"(integer + unit, no decimals), or unset it to leave the tables' retention unchanged",
		);
	}
	// The syntax check above admits digits only inside spans, so a total of zero is
	// exactly a value with no non-zero digit.
	if (ttlRaw !== "" && !/[1-9]/.test(ttlRaw)) {
		throw new ConfigError(
			`SUBSTRATE_LEDGER_TTL=${JSON.stringify(ttlRaw)} totals zero, which is not a retention; use spans of at least one unit, ` +
				"like 180d or 1h30m, or unset it to leave the tables' retention unchanged",
		);
	}
	return {
		chainCache: !/^(0|false|no)$/i.test(env.SUBSTRATE_LEDGER_CHAIN_CACHE?.trim() ?? ""),
		chainCacheMax: boundedInt(env.SUBSTRATE_LEDGER_CHAIN_CACHE_MAX, DEFAULT_LEDGER_SETTINGS.chainCacheMax, 1, 1_000_000),
		chainLookbackDays: boundedInt(env.SUBSTRATE_LEDGER_CHAIN_LOOKBACK_DAYS, DEFAULT_LEDGER_SETTINGS.chainLookbackDays, 1, 3650),
		writeProbeS: boundedInt(env.SUBSTRATE_LEDGER_WRITE_PROBE_S, DEFAULT_LEDGER_SETTINGS.writeProbeS, 0, 86_400),
		ttl: ttlRaw === "" ? null : ttlRaw,
		// uplift-3 N6: the archive dir is a path, taken as given; the archive command
		// itself refuses the repo, the release root and a filesystem below the floor.
		maxUncoveredHours: boundedInt(env.SUBSTRATE_LEDGER_MAX_UNCOVERED_HOURS, DEFAULT_LEDGER_SETTINGS.maxUncoveredHours, 0, 100_000),
		archiveDir: env.SUBSTRATE_LEDGER_ARCHIVE_DIR?.trim() ? env.SUBSTRATE_LEDGER_ARCHIVE_DIR.trim() : null,
	};
}

// uplift-4 S2 — index disaster-recovery archive

/** The knobs behind `SUBSTRATE_INDEX_ARCHIVE_*` and `SUBSTRATE_INDEX_TUNE` (uplift-4 S2). */
export interface IndexArchiveSettings {
	/** Where `substrate index archive` writes when `--out` is omitted (`SUBSTRATE_INDEX_ARCHIVE_DIR`); `null` refuses by name, and the health row is absent. */
	dir: string | null;
	/** Hours the newest archive may be old before `index.archive.age` is breached (`SUBSTRATE_INDEX_ARCHIVE_MAX_AGE_H`); `null` keeps the row report-only. */
	maxAgeHours: number | null;
	/** Seconds one export may run before it is abandoned (`SUBSTRATE_INDEX_ARCHIVE_MAX_SECONDS`, default 900). */
	maxSeconds: number;
	/** Bytes one export may write (`SUBSTRATE_INDEX_ARCHIVE_MAX_BYTES`, default 1 GiB). */
	maxBytes: number;
	/** `SUBSTRATE_INDEX_TUNE=apply` applies the `graph_nodes` storage tune at boot; anything else is `off`. */
	tune: "off" | "apply";
}

export const DEFAULT_INDEX_ARCHIVE_SETTINGS: IndexArchiveSettings = {
	dir: null,
	maxAgeHours: null,
	maxSeconds: 900,
	maxBytes: 1024 * 1024 * 1024,
	tune: "off",
};

/**
 * `SUBSTRATE_INDEX_ARCHIVE_*` as the runner and the health row read them. The
 * directory is a path taken as given (the archive command refuses the repo,
 * the release root, the root filesystem and a disk below the floor); numbers
 * clamp and fall back like the ledger's. An age that is not a positive whole
 * number of hours leaves the SLO row report-only rather than guessing one.
 */
export function loadIndexArchiveSettings(env: Record<string, string | undefined> = process.env): IndexArchiveSettings {
	const dir = env.SUBSTRATE_INDEX_ARCHIVE_DIR?.trim();
	const age = env.SUBSTRATE_INDEX_ARCHIVE_MAX_AGE_H?.trim() ?? "";
	return {
		dir: dir ? dir : null,
		maxAgeHours: /^\d{1,6}$/.test(age) && Number(age) > 0 ? Number(age) : null,
		maxSeconds: boundedInt(env.SUBSTRATE_INDEX_ARCHIVE_MAX_SECONDS, DEFAULT_INDEX_ARCHIVE_SETTINGS.maxSeconds, 10, 86_400),
		maxBytes: boundedInt(env.SUBSTRATE_INDEX_ARCHIVE_MAX_BYTES, DEFAULT_INDEX_ARCHIVE_SETTINGS.maxBytes, 1024 * 1024, 1024 ** 4),
		tune: /^apply$/i.test(env.SUBSTRATE_INDEX_TUNE?.trim() ?? "") ? "apply" : "off",
	};
}

// uplift-4 S6
/** The knobs behind `SUBSTRATE_METRICS_HISTORY*`: a durable, TTL-bounded `metric_samples` table fed from the registry. */
export interface MetricsHistorySettings {
	/** The effective flag: `SUBSTRATE_METRICS_HISTORY=on` AND a configured ledger. Anything else is off, so a typo never starts a writer. */
	enabled: boolean;
	/** Seconds between samples (`SUBSTRATE_METRICS_HISTORY_INTERVAL_S`, default 60, floor 15, ceiling 3600). */
	intervalS: number;
	/** The table's retention as it goes into `CREATE TABLE` (`SUBSTRATE_METRICS_HISTORY_TTL`, whole days, `1d` to `90d`, default `14d`). */
	ttl: string;
	/** The same retention in days, for the readback window cap. */
	ttlDays: number;
	/** Which series tier is sampled and served (`SUBSTRATE_METRICS_HISTORY_SERIES`, `core` | `extended`, default `core`). `core` is the original 11 series, byte-identical. */
	series: MetricsHistorySeriesMode;
	/** What was wrong with a set value, for the boot warning; empty when every value was usable. Names the key, never quotes a value. */
	problems: string[];
}

/** The tiers of the metrics-history allow-list (uplift-5 S6); `extended` is opt-in because the table's volume is unsized. */
export type MetricsHistorySeriesMode = "core" | "extended";

export const DEFAULT_METRICS_HISTORY_TTL = "14d";
export const MIN_METRICS_HISTORY_TTL_DAYS = 1;
export const MAX_METRICS_HISTORY_TTL_DAYS = 90;
export const MIN_METRICS_HISTORY_INTERVAL_S = 15;

/**
 * A metrics-history retention, or `null`. Strictly `<1-3 digits>d` inside the
 * day bounds, because this string is interpolated into a `CREATE TABLE` — no
 * other unit, no spaces, no sign, nothing a Greptime duration parser or an
 * attacker's quote could do anything with. Case-sensitive on purpose.
 */
export function parseMetricsHistoryTtl(raw: string): { ttl: string; days: number } | null {
	const match = /^([1-9][0-9]{0,2})d$/.exec(raw);
	if (match === null) return null;
	const days = Number(match[1]);
	if (days < MIN_METRICS_HISTORY_TTL_DAYS || days > MAX_METRICS_HISTORY_TTL_DAYS) return null;
	return { ttl: `${days}d`, days };
}

/**
 * `SUBSTRATE_METRICS_HISTORY*` as the sampler reads them. Never throws: a bad
 * TTL falls back to the default and is carried back as a problem, because a
 * knob on a best-effort history must not stop the substrate from booting.
 *
 * `enabled` is the ONE effective flag: the switch is `on` AND the event ledger
 * is configured (`ledgerConfigured`). The sampler, the route and the drop
 * counter all read it, so with no ledger none of them exists.
 */
export function loadMetricsHistorySettings(env: Record<string, string | undefined> = process.env, ledgerConfigured = true): MetricsHistorySettings {
	const problems: string[] = [];
	const flag = (env.SUBSTRATE_METRICS_HISTORY?.trim() ?? "").toLowerCase();
	if (flag !== "" && flag !== "on" && flag !== "off") {
		problems.push("SUBSTRATE_METRICS_HISTORY is neither `on` nor `off`, so the metrics history stays off");
	}
	const ttlRaw = env.SUBSTRATE_METRICS_HISTORY_TTL?.trim() ?? "";
	const parsed = ttlRaw === "" ? null : parseMetricsHistoryTtl(ttlRaw);
	if (ttlRaw !== "" && parsed === null) {
		problems.push(
			`SUBSTRATE_METRICS_HISTORY_TTL is not a whole number of days from ${MIN_METRICS_HISTORY_TTL_DAYS}d to ${MAX_METRICS_HISTORY_TTL_DAYS}d (for example 14d), so ${DEFAULT_METRICS_HISTORY_TTL} is used`,
		);
	}
	if (flag === "on" && !ledgerConfigured) {
		problems.push("SUBSTRATE_METRICS_HISTORY=on needs the event ledger, which is not configured, so the metrics history stays off");
	}
	const seriesRaw = (env.SUBSTRATE_METRICS_HISTORY_SERIES?.trim() ?? "").toLowerCase();
	if (seriesRaw !== "" && seriesRaw !== "core" && seriesRaw !== "extended") {
		problems.push("SUBSTRATE_METRICS_HISTORY_SERIES is neither `core` nor `extended`, so the core series are used");
	}
	const retention = parsed ?? parseMetricsHistoryTtl(DEFAULT_METRICS_HISTORY_TTL);
	// The default is a literal this module owns, so it always parses; the guard keeps the type honest.
	if (retention === null) throw new Error("the default metrics-history TTL is not a valid retention");
	return {
		enabled: flag === "on" && ledgerConfigured,
		intervalS: boundedInt(env.SUBSTRATE_METRICS_HISTORY_INTERVAL_S, 60, MIN_METRICS_HISTORY_INTERVAL_S, 3600),
		ttl: retention.ttl,
		ttlDays: retention.days,
		series: seriesRaw === "extended" ? "extended" : "core",
		problems,
	};
}
