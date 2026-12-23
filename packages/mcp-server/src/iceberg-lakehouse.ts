/**
 * What the lakehouse is for (v1.19 phase 130): archived ledger periods and recall telemetry as Iceberg tables, the two engines' reads
 * over them, and the restore drill. `scripts/iceberg-lakehouse.ts` is the only caller; the server never opens a catalog.
 *
 * Every write here follows a verification: a period is re-verified from its manifest and blob before one row of it is built.
 */
import { createHash } from "node:crypto";
import type { ClickHousePlane } from "./planes/clickhouse.ts";
import { type DatabendClient, ledgerChainSql } from "./planes/databend.ts";
import type { Row } from "./planes/iceberg-format.ts";
import type { IcebergTablePort } from "./planes/iceberg-ledger-periods.ts";
import { LEDGER_EVENTS, LEDGER_PERIODS, RECALL_EVENTS } from "./planes/iceberg-schema.ts";
import { type AppendOutcome, IcebergError, type Lakehouse } from "./planes/iceberg.ts";
import { type ArchiveManifest, type ArchiveObjectStore, dayStartMs, manifestKey, type PeriodArchivePorts, PeriodReadError, type PeriodArchiveRefusal, verifyPeriod } from "./ledger-period-archive.ts";
import { canonicalJson } from "./event.ts";
import { RECALL_EVENTS_TABLE } from "./recall-telemetry.ts";
import type { SubstrateEvent } from "./types.ts";

const DAY_MS = 86_400_000;
const nextDay = (day: string): string => new Date(dayStartMs(day) + DAY_MS).toISOString();
const instant = (iso: string): string => new Date(iso).toISOString();

/** A manifest as its `ledger_periods` row. `first_seq` and `last_seq` are 1 and the count by the manifest's own rule, so they are not stored. */
export function manifestRow(manifest: ArchiveManifest): Row {
	return { period_start: `${manifest.period}T00:00:00.000Z`, period_end: nextDay(manifest.period), grain: "day", root: manifest.chain_head, event_count: manifest.count, tx_sig: null, cluster: null, verdict: null, archive_sha256: manifest.sha256, archived_at: instant(manifest.created_at) };
}

/** The manifest a day row was made from. */
function manifestOf(row: Row): ArchiveManifest {
	const count = Number(row.event_count);
	return { period: String(row.period_start).slice(0, 10), count, first_seq: 1, last_seq: count, sha256: String(row.archive_sha256), chain_head: String(row.root), created_at: String(row.archived_at) };
}

const eventRow = (event: SubstrateEvent): Row => ({ session_id: event.session_id ?? "", ts: instant(event.ts), event_id: event.id, hash: event.hash, prev: event.prev ?? "" });

export type WritePeriodOutcome = { readonly ok: true; readonly events: AppendOutcome; readonly period: AppendOutcome } | { readonly ok: false; readonly refusal: PeriodArchiveRefusal };

/**
 * XFD-13: one archived day into `ledger_events` and `ledger_periods`, one snapshot each. The day row is written last, so a day that
 * `ledger_periods` names is complete; a run that stopped between them finishes on the next one.
 */
export async function writePeriod(ports: PeriodArchivePorts, lake: Lakehouse, day: string, options: { readonly commit: boolean }): Promise<WritePeriodOutcome> {
	const verified = await verifyPeriod(ports, day);
	if (!verified.ok) return verified;
	const events = await lake.append(LEDGER_EVENTS, `events.${day}`, verified.value.events.map(eventRow), options);
	const period = await lake.append(LEDGER_PERIODS, `day.${day}`, [manifestRow(verified.value.manifest)], options);
	return { ok: true, events, period };
}

/** XFD-68's port on the live table: anchored hours as `hour` rows, one batch per window. */
export function ledgerPeriodsPort(lake: Lakehouse, options: { readonly commit: boolean }): IcebergTablePort {
	return {
		async append(table, rows) {
			const first = rows[0];
			const last = rows.at(-1);
			if (table !== LEDGER_PERIODS.name || first === undefined || last === undefined) return;
			await lake.append(LEDGER_PERIODS, `hours.${first.period_start}.${last.period_end}`, rows.map((row) => ({ ...row, grain: "hour", archive_sha256: null, archived_at: null })), options);
		},
	};
}

// ---------------------------------------------------------------------------------------------------------------------
// Recall telemetry (XFD-17)

/** Rows per page. Under the plane's own result cap, which cuts an answer short without saying so. */
const EXPORT_PAGE = 5_000;
const EXPORT_SQL = `SELECT event_id, toUnixTimestamp64Milli(at) AS at_ms, surface, toString(query_hash) AS query_hash, scope_kind, entries, derived, degraded, latency_ms, hybrid FROM ${RECALL_EVENTS_TABLE} FINAL WHERE at >= parseDateTimeBestEffort({since:String}) AND at < parseDateTimeBestEffort({until:String}) AND event_id > {after:String} ORDER BY event_id ASC LIMIT ${EXPORT_PAGE}`;

/** One closed UTC day of `substrate_recall_events` into Iceberg, as one batch. Any failed page writes nothing. */
export async function exportRecallDay(plane: Pick<ClickHousePlane, "query">, lake: Lakehouse, day: string, options: { readonly commit: boolean; readonly nowMs: number }): Promise<AppendOutcome> {
	const start = dayStartMs(day);
	if (!(start + DAY_MS <= options.nowMs)) throw new IcebergError("batch", "recall telemetry is exported for a UTC day that has ended");
	const rows: Row[] = [];
	for (let after = ""; ; ) {
		const page = await plane.query(EXPORT_SQL, { since: new Date(start).toISOString(), until: nextDay(day), after });
		if (!page.ok) throw new IcebergError("unavailable", "ClickHouse did not answer; nothing was written");
		for (const row of page.value) {
			const text = (name: string): string => String(row[name]);
			const count = (name: string): number => Number(row[name]);
			rows.push({ event_id: text("event_id"), at: new Date(count("at_ms")).toISOString(), surface: text("surface"), query_hash: text("query_hash"), scope_kind: text("scope_kind"), entries: count("entries"), derived: count("derived"), degraded: count("degraded"), latency_ms: count("latency_ms"), hybrid: text("hybrid") });
		}
		if (page.value.length < EXPORT_PAGE) break;
		after = String(rows.at(-1)?.event_id);
	}
	return lake.append(RECALL_EVENTS, `recall.${day}`, rows, options);
}

// ---------------------------------------------------------------------------------------------------------------------
// Databend (XFD-16)

/** The Databend catalog an operator creates over the lakehouse, and its table: docs/runbooks/iceberg-lakehouse.md. */
export const DATABEND_LEDGER_EVENTS = "substrate_iceberg.substrate.ledger_events";

export interface ChainParity {
	readonly localRows: number;
	readonly icebergRows: number;
	/** Events on one side only, or with another hash. */
	readonly mismatched: number;
	/** Rows `wh_v_ledger_chain`'s check returns over each side. */
	readonly localBreaks: number;
	readonly icebergBreaks: number;
	readonly match: boolean;
}

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** One UTC day of the warehouse's `wh_events` against the Iceberg copy, both read by Databend. Null when Databend did not answer. */
export async function chainParity(databend: Pick<DatabendClient, "query">, database: string, day: string): Promise<ChainParity | null> {
	const start = dayStartMs(day);
	if (!IDENTIFIER.test(database) || !DAY_RE.test(day) || Number.isNaN(start) || new Date(start).toISOString().slice(0, 10) !== day) throw new IcebergError("unsupported", "the parity check needs a database identifier and a UTC day");
	const of = (table: string): string => `(SELECT session_id, ts, event_id, hash, prev FROM ${table} WHERE ts >= to_timestamp('${day} 00:00:00') AND ts < add_days(to_timestamp('${day} 00:00:00'), 1)) AS day_events`;
	const [local, iceberg] = [of(`${database}.wh_events`), of(DATABEND_LEDGER_EVENTS)];
	const one = async (sql: string): Promise<number | null> => {
		const answer = await databend.query(sql, 60_000);
		const count = answer.ok ? Number(answer.rows[0]?.n) : Number.NaN;
		return Number.isSafeInteger(count) ? count : null;
	};
	const count = (source: string) => one(`SELECT count(*) AS n FROM ${source}`);
	const breaks = (source: string) => one(`SELECT count(*) AS n FROM (${ledgerChainSql(source)}) AS broken`);
	const localRows = await count(local);
	const icebergRows = await count(iceberg);
	const mismatched = await one(`SELECT count(*) AS n FROM (SELECT event_id, hash FROM ${local}) AS l FULL OUTER JOIN (SELECT event_id, hash FROM ${iceberg}) AS i ON l.event_id = i.event_id WHERE coalesce(l.hash, '') <> coalesce(i.hash, '')`);
	const localBreaks = await breaks(local);
	const icebergBreaks = await breaks(iceberg);
	if (localRows === null || icebergRows === null || mismatched === null || localBreaks === null || icebergBreaks === null) return null;
	return { localRows, icebergRows, mismatched, localBreaks, icebergBreaks, match: localRows > 0 && localRows === icebergRows && mismatched === 0 && localBreaks === icebergBreaks };
}

// ---------------------------------------------------------------------------------------------------------------------
// The restore drill (XFD-20)

export interface DrillReport {
	readonly periods: number;
	readonly events: number;
	/** `<day>: <reason>`, reasons only. Empty when every period verified. */
	readonly failures: readonly string[];
	readonly timings: readonly { readonly step: string; readonly ms: number }[];
	/** The rebuilt index: manifest key to manifest. */
	readonly index: ReadonlyMap<string, ArchiveManifest>;
}

/** The archived events' ids and hashes in `(ts, id)` order as one digest, so a day is compared without holding two copies of it. */
function chainDigest(events: readonly { ts: string; id: string; hash: string }[]): string {
	const sha = createHash("sha256");
	for (const event of [...events].sort((a, b) => (a.ts === b.ts ? (a.id < b.id ? -1 : 1) : a.ts < b.ts ? -1 : 1))) sha.update(`${event.id} ${event.hash}\n`);
	return sha.digest("hex");
}

/**
 * Rebuilds the manifest index from `ledger_periods` alone, then proves each period from the bucket: the events blob is read and
 * verified against the rebuilt manifest, and the `ledger_events` rows must be the same events with the same hashes. The bucket's own
 * manifests, the ledger and the host are never read. Writes nothing.
 */
export async function restoreDrill(lake: Lakehouse, blobs: PeriodArchivePorts["blobs"], clock: () => number = () => performance.now()): Promise<DrillReport> {
	const timings: { step: string; ms: number }[] = [];
	const timed = async (step: string, work: () => Promise<void>): Promise<void> => {
		const start = clock();
		await work();
		timings.push({ step, ms: Math.round(clock() - start) });
	};
	const failures: string[] = [];
	const index = new Map<string, ArchiveManifest>();
	const digests = new Map<string, string>();
	const zeroDays = new Set<string>();
	let events = 0;
	await timed("rebuild manifest index", async () => {
		for await (const rows of lake.batches(LEDGER_PERIODS)) {
			for (const row of rows) {
				if (row.grain !== "day") continue;
				const manifest = manifestOf(row);
				const key = manifestKey(manifest.period);
				if (index.has(key)) failures.push(`${manifest.period}: listed twice`);
				index.set(key, manifest);
			}
		}
	});
	const objects: ArchiveObjectStore = {
		read: async (key) => {
			const manifest = index.get(key);
			return manifest === undefined ? null : new TextEncoder().encode(canonicalJson(manifest));
		},
		write: async () => {
			throw new Error("the drill writes nothing");
		},
	};
	const ports: PeriodArchivePorts = {
		objects,
		blobs,
		readPeriod: async () => {
			throw new PeriodReadError("unavailable", "the drill has no ledger");
		},
	};
	await timed("verify each period from the bucket", async () => {
		for (const { period } of index.values()) {
			const verified = await verifyPeriod(ports, period);
			if (!verified.ok) {
				failures.push(`${period}: ${verified.refusal.code}`);
				continue;
			}
			events += verified.value.events.length;
			if (verified.value.events.length === 0) zeroDays.add(period);
			digests.set(period, chainDigest(verified.value.events.map((event) => ({ ts: instant(event.ts), id: event.id, hash: event.hash }))));
		}
	});
	// Accumulate one day across every data file, then digest and release it as soon as its expected count is seen:
	// compaction carry or any split of a day over several files (one batches() entry per file) must not mismatch the
	// full-day digest, and memory tracks a day rather than the whole archive. A row arriving after its day compared is
	// unexpected, recorded without retaining it. Outcomes are emitted in digests order, as before.
	const seen = new Map<string, { ts: string; id: string; hash: string }[]>();
	const outcomes = new Map<string, string>();
	const compared = new Set<string>();
	const compareDay = (day: string, got: { ts: string; id: string; hash: string }[]): void => {
		compared.add(day);
		seen.delete(day);
		const manifest = index.get(manifestKey(day));
		// A verified zero-event day writes no batch, so an empty comparison passes; any row for it is unexpected.
		if (got.length === 0 && zeroDays.has(day)) return;
		if (got.length === 0) outcomes.set(day, `${day}: iceberg_events_missing`);
		else if (manifest !== undefined && got.length !== manifest.count) outcomes.set(day, `${day}: iceberg_events_unexpected`);
		else if (chainDigest(got) !== digests.get(day)) outcomes.set(day, `${day}: iceberg_events_mismatch`);
	};
	await timed("compare the Iceberg events", async () => {
		for await (const rows of lake.batches(LEDGER_EVENTS)) {
			for (const row of rows) {
				const day = String(row.ts).slice(0, 10);
				// A day with events and no period row is a write that has not finished; it is not part of the index.
				// A day whose blob did not verify is already listed; its events are not compared again.
				if (!index.has(manifestKey(day)) || !digests.has(day)) continue;
				if (compared.has(day)) {
					outcomes.set(day, `${day}: iceberg_events_unexpected`);
					continue;
				}
				const got = seen.get(day) ?? [];
				got.push({ ts: String(row.ts), id: String(row.event_id), hash: String(row.hash) });
				seen.set(day, got);
				const manifest = index.get(manifestKey(day));
				if (manifest !== undefined && got.length >= manifest.count) compareDay(day, got);
			}
		}
		for (const [day] of digests) if (!compared.has(day)) compareDay(day, seen.get(day) ?? []);
		for (const day of digests.keys()) {
			const outcome = outcomes.get(day);
			if (outcome !== undefined) failures.push(outcome);
		}
	});
	if (index.size === 0) failures.push("no period is in the table");
	return { periods: index.size, events, failures, timings, index };
}
