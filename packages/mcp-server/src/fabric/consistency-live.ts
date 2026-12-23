/**
 * The live side of the phase 132 checks: how each real store answers the shapes the pure modules judge. Reads only, except
 * the two backfill writers at the end, which run only under `backfill --apply`.
 *
 * A store that is not configured answers `off`; one that cannot be read throws or answers `failed` with a fixed word. No URL,
 * credential or error text leaves here. Databend instants are read as `to_int64(...)` microseconds, so no reading depends on
 * a session time zone.
 */
import type { SQL } from "bun";
import type { CorpusStore } from "../corpus/store.ts";
import { runEmbeddingSync } from "../embedding-sync.ts";
import { eventHash, sha256Hex } from "../event.ts";
import type { ExtraPlanes } from "../extra-planes.ts";
import type { GreptimeClient } from "../greptime.ts";
import type { IndexStore } from "../index-store.ts";
import { dayStartMs } from "../ledger-period-archive.ts";
import { type ExportWindowSource, greptimePeriodReader } from "../ledger-period-archive-greptime.ts";
import { forgetMarker } from "../memory-forget.ts";
import { forgetDocumentId } from "../memory-forget-plane.ts";
import type { ClickHousePlane } from "../planes/clickhouse.ts";
import type { DatabendClient, DatabendRow } from "../planes/databend.ts";
import { INSERT_BATCH_ROWS, type WarehouseRow, assertIdentifier, buildInsertSqlBatches, escapeSqlString, eventWarehouseRow, qualifiedTable } from "../planes/databend-rows.ts";
import { type FetchLike, type HindsightConfig, bankForSurface, getDocument } from "../planes/hindsight.ts";
import type { LightragBulkPlane } from "../planes/lightrag-bulk.ts";
import type { QdrantPlane } from "../planes/qdrant.ts";
import { RECALL_EVENTS_TABLE } from "../recall-telemetry.ts";
import { rowToEvent } from "../service.ts";
import type { TimescaleLedger } from "../timescale-ledger.ts";
import { MEMORY_KINDS, type MemoryEntry, type SubstrateEvent } from "../types.ts";
import { collectionNameForBank, ensureBankCollections } from "../vector-collections.ts";
import type { BackfillItem, BackfillPorts } from "./backfill.ts";
import { type ClockState, clockState } from "./clock-skew.ts";
import type { ManifestRead, ManifestReads, ManifestRow } from "./manifest.ts";
import type { PresenceItem, PresenceProbe, PresenceRead } from "./presence.ts";
import type { PlaneReaders } from "./reconcile-rows.ts";

const DAY_MS = 86_400_000;
/** Rows one manifest may hold. A period past it is read as truncated, never as whole. */
export const MANIFEST_MAX_ROWS = 200_000;
const DATABEND_PAGE = 5_000;
/** A warehouse scan outlasts the client's per-search default. */
const DATABEND_SCAN_MS = 30_000;

type Databend = Pick<DatabendClient, "configured" | "query" | "snapshot">;

async function databendRows(databend: Databend, sql: string): Promise<DatabendRow[]> {
	const answer = await databend.query(sql, DATABEND_SCAN_MS);
	if (!answer.ok) throw new Error(`databend ${answer.reason}`);
	return answer.rows;
}
const numberOf = (value: unknown): number => {
	const parsed = value === null || value === undefined || value === "" ? Number.NaN : Number(value);
	if (!Number.isFinite(parsed)) throw new Error("a count did not read back as a number");
	return parsed;
};
const quoted = (values: readonly string[]): string => values.map((value) => `'${escapeSqlString(value)}'`).join(", ");
/** A failed read is reported by one fixed word; the cause can quote a URL. */
const orFailed = (read: Promise<ManifestRead>): Promise<ManifestRead> => read.catch(() => ({ state: "failed", reason: "unavailable" }));

// ---------------------------------------------------------------------------
// XFD-31 and XFD-36: one period's manifest from each store
// ---------------------------------------------------------------------------

function wholeRow(event: SubstrateEvent): ManifestRow {
	const { hash, ...rest } = event;
	return { id: event.id, tsMs: Date.parse(event.ts), hash, recomputed: eventHash(rest) };
}

async function greptimeManifest(source: ExportWindowSource, period: string): Promise<ManifestRead> {
	try {
		const events = await greptimePeriodReader(source, { maxRows: MANIFEST_MAX_ROWS })(period);
		return { state: "read", rows: events.map(wholeRow), truncated: false };
	} catch (error) {
		// Past the cap the reader refuses rather than returning a part-day: never claim that part as whole.
		const kind = (error as { kind?: unknown; code?: unknown } | null)?.kind ?? (error as { code?: unknown } | null)?.code;
		if (kind === "truncated") return { state: "read", rows: [], truncated: true };
		throw error;
	}
}

/** The Timescale mirror, when the index database holds one. Its reader has no keyset cursor, so pages advance by `ts` and repeat the last instant. */
export async function timescaleManifest(sql: SQL, ledger: Pick<TimescaleLedger, "queryEvents">, period: string): Promise<ManifestRead> {
	const found = (await sql`select to_regclass('agent_events') is not null as mirrored`) as Array<{ mirrored: boolean }>;
	if (found[0]?.mirrored !== true) return { state: "off", reason: "the index database holds no agent_events mirror" };
	const start = dayStartMs(period);
	const until = new Date(start + DAY_MS - 1).toISOString();
	const rows: ManifestRow[] = [];
	const seen = new Set<string>();
	let since = new Date(start).toISOString();
	for (;;) {
		const page = (await ledger.queryEvents({ since, until, order: "asc", limit: 500, includePayload: true })).map((row) => wholeRow(rowToEvent(row)));
		const before = seen.size;
		// Keep colliding ids under different hashes as separate rows: the judge counts them conflicting instead of
		// silently overwriting one, which understated divergence while reporting truncated=false.
		for (const row of page) {
			const key = `${row.id}\u0000${row.hash}\u0000${row.recomputed ?? ""}`;
			if (seen.has(key)) continue;
			seen.add(key);
			rows.push(row);
		}
		const last = page.at(-1);
		if (last === undefined || page.length < 500) return { state: "read", rows, truncated: false };
		// A full page that added nothing is one instant with more events than a page: the rest of the day cannot be reached.
		if (seen.size === before || rows.length > MANIFEST_MAX_ROWS) return { state: "read", rows, truncated: true };
		since = new Date(last.tsMs).toISOString();
	}
}

export async function databendManifest(databend: Databend, period: string): Promise<ManifestRead> {
	if (!databend.configured) return { state: "off", reason: "DATABEND_URL is unset" };
	const { database } = databend.snapshot();
	assertIdentifier(database, "database");
	const start = dayStartMs(period);
	const eventsTable = qualifiedTable(`${database}.wh_events`);
	const chainView = qualifiedTable(`${database}.wh_v_ledger_chain`);
	const window = `ts >= '${new Date(start).toISOString()}' AND ts < '${new Date(start + DAY_MS).toISOString()}'`;
	const rows: ManifestRow[] = [];
	// Keyset (not OFFSET) pagination over the full-precision instant: inserts/prunes elsewhere in the window cannot shift later pages.
	let cursor: { us: number; id: string; hash: string } | null = null;
	for (;;) {
		const after = cursor === null ? "" : ` AND (to_int64(ts), event_id, coalesce(hash, '')) > (${cursor.us}, '${escapeSqlString(cursor.id)}', '${escapeSqlString(cursor.hash)}')`;
		const page = await databendRows(databend, `SELECT event_id, to_int64(ts) AS ts_us, coalesce(hash, '') AS hash FROM ${eventsTable} WHERE ${window}${after} ORDER BY to_int64(ts), event_id, coalesce(hash, '') LIMIT ${DATABEND_PAGE}`);
		for (const row of page) rows.push({ id: String(row.event_id), tsMs: Math.floor(numberOf(row.ts_us) / 1000), hash: String(row.hash ?? "") });
		const last = page.at(-1);
		if (last !== undefined) cursor = { us: numberOf(last.ts_us), id: String(last.event_id), hash: String(last.hash ?? "") };
		if (page.length < DATABEND_PAGE) break;
		if (rows.length >= MANIFEST_MAX_ROWS) return { state: "read", rows, truncated: true };
	}
	// The view orders a session by `(ts, event_id)` and puts every sessionless event in one partition, so it also flags rows that are
	// not broken: a sessionless event (which has no predecessor) and two events of one millisecond. A real break names a predecessor
	// the mirror does not hold.
	// Only a row whose session already appears earlier in this window can be a break: a session's first in-window
	// row legitimately points at a predecessor before the window, which may have been pruned.
	const chainWindow = `c.ts >= '${new Date(start).toISOString()}' AND c.ts < '${new Date(start + DAY_MS).toISOString()}'`;
	const breaks = await databendRows(databend, `SELECT count(*) AS breaks FROM ${chainView} c WHERE ${chainWindow} AND c.session_id <> '' AND coalesce(c.prev, '') <> '' AND c.prev NOT IN (SELECT hash FROM ${eventsTable} WHERE hash <> '') AND EXISTS (SELECT 1 FROM ${eventsTable} p WHERE p.session_id = c.session_id AND to_int64(p.ts) < to_int64(c.ts) AND to_int64(p.ts) >= ${start * 1000})`);
	return { state: "read", rows, truncated: false, viewBreaks: numberOf(breaks[0]?.breaks) };
}

export interface ManifestStores {
	greptime: ExportWindowSource | null;
	timescale: { sql: SQL; ledger: Pick<TimescaleLedger, "queryEvents"> } | null;
	databend: Databend;
	/** Phase 130 (XFD-12, XFD-13) builds the Iceberg plane and gives it a reader. Until then the leg says it is absent. */
	iceberg?: ((period: string) => Promise<ManifestRead>) | undefined;
}

export async function readManifests(stores: ManifestStores, period: string): Promise<ManifestReads> {
	const { greptime, timescale, iceberg } = stores;
	const off = (reason: string): Promise<ManifestRead> => Promise.resolve({ state: "off", reason });
	const [g, t, d, i] = await Promise.all([
		greptime === null ? off("GREPTIME_URL is unset") : orFailed(greptimeManifest(greptime, period)),
		timescale === null ? off("SUBSTRATE_PG_URL is unset") : orFailed(timescaleManifest(timescale.sql, timescale.ledger, period)),
		orFailed(databendManifest(stores.databend, period)),
		iceberg === undefined ? off("no Iceberg plane is built (phase 130)") : orFailed(iceberg(period)),
	]);
	return { greptime: g, timescale: t, databend: d, iceberg: i };
}

// ---------------------------------------------------------------------------
// XFD-37: each plane's own clock
// ---------------------------------------------------------------------------

export interface PlaneClock {
	plane: "index" | "databend" | "clickhouse";
	state: ClockState;
	/** The plane's clock minus ours, ms, taken at the middle of the round trip; null when it was not read. */
	skewMs: number | null;
}

export async function planeClocks(stores: { sql: SQL | null; databend: Databend; clickhouse: Pick<ClickHousePlane, "query"> | null }, now: () => number = Date.now): Promise<PlaneClock[]> {
	const { sql, databend, clickhouse } = stores;
	const reads: Array<[PlaneClock["plane"], () => Promise<number>]> = [];
	if (sql !== null) reads.push(["index", async () => numberOf(((await sql`select extract(epoch from clock_timestamp()) * 1000 as now_ms`) as Array<Record<string, unknown>>)[0]?.now_ms)]);
	if (databend.configured) reads.push(["databend", async () => numberOf((await databendRows(databend, "SELECT to_int64(now()) AS now_us"))[0]?.now_us) / 1000]);
	if (clickhouse !== null) {
		reads.push(["clickhouse", async () => {
			const answer = await clickhouse.query("SELECT toUnixTimestamp64Milli(now64(3)) AS now_ms");
			if (!answer.ok) throw new Error("clickhouse did not answer");
			return numberOf(answer.value[0]?.now_ms);
		}]);
	}
	return Promise.all(
		reads.map(async ([plane, read]): Promise<PlaneClock> => {
			const before = now();
			const source = await read().catch(() => null);
			const observed = (before + now()) / 2;
			return { plane, state: clockState(source, observed), skewMs: source === null ? null : Math.round(source - observed) };
		}),
	);
}

// ---------------------------------------------------------------------------
// XFD-34: what each plane holds
// ---------------------------------------------------------------------------

export function planeReaders(stores: { greptime: Pick<GreptimeClient, "capacity"> | null; sql: SQL | null; databend: Databend; planes: Pick<ExtraPlanes, "qdrant" | "redpanda" | "clickhouse"> | null; cdcRelay: boolean }): PlaneReaders {
	const { greptime, sql, databend, planes, cdcRelay } = stores;
	const qdrant = planes?.qdrant ?? null;
	const redpanda = planes?.redpanda ?? null;
	const clickhouse = planes?.clickhouse ?? null;
	const outbox = async (): Promise<{ pending: number; dead: number; oldestAtMs: number | null }> => {
		if (sql === null) throw new Error("the outbox needs the index database");
		const rows = (await sql`
			select (select count(*) from fabric_outbox where published_at is null) as pending,
			       (select extract(epoch from min(created_at)) * 1000 from fabric_outbox where published_at is null) as oldest_ms,
			       (select count(*) from fabric_dlq) as dead`) as Array<Record<string, unknown>>;
		const row = rows[0];
		return { pending: numberOf(row?.pending), dead: numberOf(row?.dead), oldestAtMs: row?.oldest_ms === null || row?.oldest_ms === undefined ? null : numberOf(row.oldest_ms) };
	};
	return {
		ledger: greptime === null ? null : async () => ({ count: (await greptime.capacity()).tables.find((table) => table.name === "agent_events")?.rows ?? null, dlqDepth: null, oldestAtMs: null }),
		index: sql === null ? null : async () => ({ count: numberOf(((await sql`select count(*) as n from memory_entries where superseded_by is null`) as Array<Record<string, unknown>>)[0]?.n), dlqDepth: null, oldestAtMs: null }),
		outbox: sql === null ? null : async () => outbox().then((row) => ({ count: row.pending, dlqDepth: row.dead, oldestAtMs: row.oldestAtMs })),
		databend: databend.configured
			? async () => {
					const { database } = databend.snapshot();
					assertIdentifier(database, "database");
					const counts = await databendRows(databend, `SELECT (SELECT count(*) FROM ${qualifiedTable(`${database}.wh_events`)}) AS events, (SELECT count(*) FROM ${qualifiedTable(`${database}.wh_sync_dlq`)}) AS dead`);
					// Freshness (last sync start) is the lag plane's reading, not a backlog: the warehouse has no pending queue here, so no oldest-unsynced instant.
					return { count: numberOf(counts[0]?.events), dlqDepth: numberOf(counts[0]?.dead), oldestAtMs: null };
				}
			: null,
		redpanda: redpanda === null
			? null
			: async () => {
					if (!(await redpanda.probe()).ok) throw new Error("redpanda did not answer");
					// The proxy has no cheap record count. What waits for Redpanda is what the relay has not published.
					return { count: null, dlqDepth: null, oldestAtMs: cdcRelay ? (await outbox()).oldestAtMs : null };
				},
		qdrant: qdrant === null
			? null
			: async () => {
					let count = 0;
					for (const kind of MEMORY_KINDS) {
						const info = await qdrant.getCollection(collectionNameForBank(kind));
						if (!info.ok) throw new Error("qdrant did not answer");
						count += info.value?.points ?? 0;
					}
					return { count, dlqDepth: null, oldestAtMs: null };
				},
		clickhouse: clickhouse === null
			? null
			: async () => {
					// The operator creates the table (docs/runbooks/clickhouse-telemetry.md). Until then it holds no rows, which is not a failed read.
					const answer = await clickhouse.query("SELECT ifNull(sum(table_rows), 0) AS n FROM information_schema.tables WHERE table_schema = currentDatabase() AND table_name = {table:String}", { table: RECALL_EVENTS_TABLE });
					if (!answer.ok) throw new Error("clickhouse did not answer");
					return { count: numberOf(answer.value[0]?.n), dlqDepth: null, oldestAtMs: null };
				},
	};
}

// ---------------------------------------------------------------------------
// XFD-35 and XFD-38: which ids each derived plane holds
// ---------------------------------------------------------------------------

/** A memory entry as the vector probes need it. `kind` names the Qdrant collection; the sync uses it as the bank. */
export interface EntryItem extends PresenceItem {
	kind: string;
	contentHash?: string;
}

/**
 * Asks Qdrant for each entry. `entry` finds the point written FOR this entry: what a forget must have removed. `content` finds a point
 * with the entry's content hash: what parity wants, because the sync keeps one point for two entries with the same text.
 */
export function qdrantEntryProbe(plane: Pick<QdrantPlane, "findIds"> | null, by: "entry" | "content" = "entry", shared?: (item: EntryItem) => Promise<boolean>): PresenceProbe<EntryItem> {
	return {
		plane: "qdrant",
		carries: ["memory"],
		async present(items) {
			if (plane === null) return { state: "off" };
			const present = new Set<string>();
			for (const item of items) {
				const collection = collectionNameForBank(item.kind);
				const byEntry = await plane.findIds(collection, by === "content" ? { content_hash: item.contentHash ?? "" } : { entry_id: item.id }, 1);
				if (!byEntry.ok) return { state: "failed", reason: byEntry.outcome === "skipped" ? "off" : byEntry.reason };
				let found = byEntry.value.length > 0;
				let viaContent = false;
				// Entry mode also looks by content hash: the sync keeps one point per hash under the FIRST entry's id, so when that entry is forgotten first, a later-forgotten duplicate finds nothing by its own id while the orphaned point survives.
				if (!found && by === "entry" && item.contentHash) {
					const byContent = await plane.findIds(collection, { content_hash: item.contentHash }, 1);
					if (!byContent.ok) return { state: "failed", reason: byContent.outcome === "skipped" ? "off" : byContent.reason };
					found = byContent.value.length > 0;
					viaContent = found;
				}
				// The sync keeps one point per content hash, under the first entry's id: a point a live entry sharing this hash owns is that entry's, not a survivor (as in the Hindsight probe).
				// That exemption does NOT apply to a content-hash fallback hit: the point found that way lives under another
				// (possibly forgotten) entry's id, so a live entry merely sharing the hash cannot be shown to own it, and
				// suppressing it would mask this entry's survivor.
				if (found && (by !== "entry" || viaContent || shared === undefined || !(await shared(item)))) present.add(item.id);
			}
			return { state: "read", present };
		},
	};
}

export function databendEntryProbe(databend: Databend): PresenceProbe<EntryItem> {
	return {
		plane: "databend",
		carries: ["memory"],
		async present(items) {
			if (!databend.configured) return { state: "off" };
			if (items.length === 0) return { state: "read", present: new Set() };
			const rows = await databendRows(databend, `SELECT DISTINCT entry_id FROM ${qualifiedTable(`${databend.snapshot().database}.wh_memory`)} WHERE entry_id IN (${quoted(items.map((item) => item.id))})`);
			return { state: "read", present: new Set(rows.map((row) => String(row.entry_id))) };
		},
	};
}

/** The writer's Hindsight document for each entry. A document another live entry owns is that entry's, not a survivor. */
export function hindsightEntryProbe(config: HindsightConfig | null, entries: ReadonlyMap<string, MemoryEntry>, shared: (entry: MemoryEntry) => Promise<boolean>, fetchImpl?: FetchLike): PresenceProbe<EntryItem> {
	return {
		plane: "hindsight",
		carries: ["memory"],
		async present(items) {
			if (config === null) return { state: "off" };
			const present = new Set<string>();
			for (const item of items) {
				const entry = entries.get(item.id);
				const documentId = entry === undefined ? null : forgetDocumentId(entry);
				if (entry === undefined || documentId === null) continue;
				const got = await getDocument(config, bankForSurface(config, entry.writer), documentId, fetchImpl);
				if (!got.ok) return { state: "failed", reason: got.error.kind };
				if (got.value !== null && !(await shared(entry))) present.add(item.id);
			}
			return { state: "read", present };
		},
	};
}

/** The docs plane, by plane document id. A listing that could not decide one id fails the read: "unknown" is not "absent". */
export function lightragDocumentProbe(plane: Pick<LightragBulkPlane, "lookupDocument"> | null): PresenceProbe<EntryItem> {
	return {
		plane: "lightrag",
		carries: ["document"],
		async present(items) {
			if (plane === null) return { state: "off" };
			const present = new Set<string>();
			for (const item of items) {
				const found = await plane.lookupDocument(item.id);
				if (found === "unknown") return { state: "failed", reason: "unknown" };
				if (found === "present") present.add(item.id);
			}
			return { state: "read", present };
		},
	};
}

/** A plane with one fixed answer: the ones that cannot hold an entry, or cannot say. */
export function fixedProbe(plane: string, read: PresenceRead): PresenceProbe<EntryItem> {
	return { plane, carries: ["memory"], present: () => Promise.resolve(read) };
}

/** Anda recalls by meaning; the pinned Nexus has no read by entry id. The exact read is MF16, an open owner decision. */
export const andaEntryProbe = (configured: boolean): PresenceProbe<EntryItem> => fixedProbe("anda", configured ? { state: "unsupported", reason: "the pinned Nexus has no read by entry id (MF16)" } : { state: "off" });

/** Every derived plane a forget has to clear. */
export function forgetProbes(stores: { hindsight: PresenceProbe<EntryItem>; qdrant: Pick<QdrantPlane, "findIds"> | null; databend: Databend; andaConfigured: boolean; qdrantShared?: (item: EntryItem) => Promise<boolean> }): PresenceProbe<EntryItem>[] {
	return [
		stores.hindsight,
		qdrantEntryProbe(stores.qdrant, "entry", stores.qdrantShared),
		databendEntryProbe(stores.databend),
		andaEntryProbe(stores.andaConfigured),
		fixedProbe("lightrag", { state: "not-held", reason: "the docs plane holds repository documents, not memory entries" }),
		fixedProbe("clickhouse", { state: "not-held", reason: "recall telemetry has no entry id or text column" }),
		fixedProbe("redpanda", { state: "not-held", reason: "the relayed subjects carry lease, ledger-event and alert envelopes, not memory entries" }),
	];
}

/** How young an entry may be and still be left out of the sample: the sync and the ingest need time to carry it. */
const PARITY_SETTLE = "1 hour";

/**
 * A repeatable sample of what is in force: ordered by a hash of the id and `seed`, so one seed always names the same ids and the next
 * names others. Memory entries for the vector and graph planes, manifest documents for the docs plane.
 */
export async function paritySample(sql: SQL, corpus: Pick<CorpusStore, "activeRows"> | null, size: number, seed: string): Promise<EntryItem[]> {
	// Refill loop: rows the JS filter still drops (null/empty hash despite the WHERE) must not shrink the sample
	// below `size` while more eligible rows exist beyond the first page.
	const entries: Array<{ id: string; kind: string; entry_hash: string | null }> = [];
	let fetched = 0;
	for (; size > 0 && entries.length < size;) {
		const remaining = size - entries.length;
		const batch = (await sql`
			select id, kind, entry_hash from memory_entries
			where superseded_by is null and entry_hash is not null and entry_hash <> '' and created < now() - ${PARITY_SETTLE}::interval
			order by md5(id || ${seed}) limit ${remaining} offset ${fetched}`) as Array<{ id: string; kind: string; entry_hash: string | null }>;
		fetched += batch.length;
		entries.push(...batch.filter((row) => row.entry_hash !== null && row.entry_hash !== "").slice(0, remaining));
		if (batch.length === 0) break;
	}
	const active = corpus === null ? [] : (await corpus.activeRows(50_000)).rows;
	const documents = [...new Set(active.flatMap((row) => (row.documentId === null ? [] : [row.documentId])))];
	const picked = documents.map((id) => ({ id, rank: sha256Hex(`${id}${seed}`) })).sort((a, b) => (a.rank < b.rank ? -1 : 1)).slice(0, Math.max(0, size - entries.length));
	return [
		// An entry written before the gate has no hash, so the sync could never have found it by one.
		...entries.flatMap((row): EntryItem[] => (row.entry_hash === null || row.entry_hash === "" ? [] : [{ id: row.id, cls: "memory", kind: row.kind, contentHash: row.entry_hash }])),
		...picked.map(({ id }): EntryItem => ({ id, cls: "document", kind: "document" })),
	];
}

/** The entries a forget tombstoned, read back from the index: the marker it set names them. */
export async function forgottenEntries(sql: SQL, index: Pick<IndexStore, "readEntry">, forgetId: string): Promise<Map<string, MemoryEntry>> {
	const rows = (await sql`select id from memory_entries where superseded_by = ${forgetMarker(forgetId)} order by id`) as Array<{ id: string }>;
	const entries = new Map<string, MemoryEntry>();
	for (const { id } of rows) {
		const entry = await index.readEntry(id);
		if (entry !== null) entries.set(id, entry);
	}
	return entries;
}

// ---------------------------------------------------------------------------
// XFD-39: the two planes with a durable source to backfill from
// ---------------------------------------------------------------------------

type CursorPorts = Pick<BackfillPorts<never>, "loadCursor" | "saveCursor">;

/** Ledger events of `[from, to)` into `wh_events`, as the scheduled sync writes them: same builder, same content hash. */
export function databendBackfill(source: ExportWindowSource, databend: Databend, range: { from: string; to: string }, cursor: CursorPorts, now: () => string = () => new Date().toISOString()): BackfillPorts<WarehouseRow> {
	const table = qualifiedTable(`${databend.snapshot().database}.wh_events`);
	return {
		...cursor,
		async page(at, limit) {
			const after = at === null ? undefined : { ts: at.slice(0, at.indexOf("|")), id: at.slice(at.indexOf("|") + 1) };
			const { events } = await source.exportWindow({ ...range, ...(after === undefined ? {} : { after }), limit });
			const items = events.map((event): BackfillItem<WarehouseRow> => {
				const row = eventWarehouseRow(event as WarehouseRow, now());
				// The cursor carries the SOURCE ts verbatim when it is a string, not the warehouse-normalized one:
				// normalizing (epoch fallback, millisecond truncation) would repeat or skip rows at the resume boundary.
				const sourceTs = (event as { ts?: unknown }).ts;
				return { contentHash: String(row.content_hash), at: typeof sourceTs === "string" && sourceTs !== "" ? sourceTs : String(row.ts), row };
			});
			const last = items.at(-1);
			return { items, cursor: last === undefined ? null : `${last.at}|${String(last.row.event_id)}` };
		},
		async existing(items) {
			const rows = await databendRows(databend, `SELECT DISTINCT content_hash FROM ${table} WHERE content_hash IN (${quoted(items.map((item) => item.contentHash))})`);
			return new Set(rows.map((row) => String(row.content_hash)));
		},
		async write(items) {
			for (const statement of buildInsertSqlBatches(table, items.map((item) => item.row), INSERT_BATCH_ROWS)) await databendRows(databend, statement);
			return items.length;
		},
	};
}

/** Memory entries into Qdrant. The write is one step of the embedding sync itself, so redaction, the payload check and the point ids are its own. */
export function qdrantBackfill(index: Pick<IndexStore, "memoryEntriesAfterCursor">, plane: QdrantPlane, embed: Parameters<typeof runEmbeddingSync>[0]["embed"], cursor: CursorPorts): BackfillPorts<MemoryEntry> {
	return {
		...cursor,
		async page(at, limit) {
			const read = await index.memoryEntriesAfterCursor(at, limit);
			// Unhashed entries are excluded here, not marked held: they are skipped-invalid source data, and counting
			// them as duplicates hid that. The cursor still advances past them via nextCursor.
			return { items: read.entries.filter((entry) => entry.entry_hash).map((entry) => ({ contentHash: `${collectionNameForBank(entry.kind)}:${entry.entry_hash}`, at: entry.created, row: entry })), cursor: read.nextCursor };
		},
		async existing(items) {
			const held = new Set<string>();
			for (const { contentHash, row } of items) {
				// An entry written before the gate has no hash. Nothing could tell its point from another's, so it is never written.
				if (!row.entry_hash) continue;
				const found = await plane.findIds(collectionNameForBank(row.kind), { content_hash: row.entry_hash }, 1);
				if (!found.ok) throw new Error("qdrant did not answer");
				if (found.value.length > 0) held.add(contentHash);
			}
			return held;
		},
		async write(items) {
			const entries = items.map(({ row }) => ({ id: row.id, bank: row.kind, body: row.text, contentHash: row.entry_hash, createdAt: row.created }));
			// The engine keeps the cursor. Each batch is handed to the sync as a source of its own.
			let taken = 0;
			for (let start = 0; start < entries.length; start += 64) {
				const report = await runEmbeddingSync({
					plane,
					embed,
					readBatch: async () => ({ entries: entries.slice(start, start + 64), nextCursor: "batch" }),
					loadCursor: async () => null,
					saveCursor: async () => {},
					prepare: async (banks, size) => (await ensureBankCollections(plane, banks, { size })).entries.every((entry) => entry.status === "created" || entry.status === "present"),
				});
				if (report.status !== "synced" && report.status !== "caught-up") throw new Error(`embedding sync ${report.status}`);
				taken += report.upserted;
			}
			return taken;
		},
	};
}
