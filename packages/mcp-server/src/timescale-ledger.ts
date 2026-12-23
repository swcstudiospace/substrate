import { SQL } from "bun";
import {
	EVENT_COLUMNS,
	MAX_RECENT_EVENTS,
	PAYLOAD_KEY_PATTERN,
	PAYLOAD_VALUE_PATTERN,
	QUERYABLE_COLUMNS,
	queryLimit,
	type AnchorRow,
	type CursorPosition,
	type EventQuery,
	type HourLeaf,
	type NewAnchor,
} from "./greptime.ts";
import { typedFieldsOf } from "./event.ts";
import type { SubstrateEvent } from "./types.ts";


export type {
	AnchorRow,
	CursorPosition,
	EventQuery,
	HourLeaf,
	NewAnchor,
} from "./greptime.ts";


const IN_BATCH = 500;

/**
 * The correlation column on the Timescale mirror of `agent_events` (v1.19 phase 133, XFD-43). Expand-only: one nullable column,
 * no row rewritten, and a release that does not know it keeps inserting because every insert names its columns. `down` is the
 * contract step, run by an operator once no writer of this release is left; nothing here runs it. The value is the event's own
 * `trace_id`, which is outside the hash of an event that has none, so the chain is the same with or without the column.
 */
export const TRACE_ID_MIGRATION = {
	phase: "expand",
	sql: `ALTER TABLE "agent_events" ADD COLUMN IF NOT EXISTS "trace_id" text`,
	down: `ALTER TABLE "agent_events" DROP COLUMN IF EXISTS "trace_id"`,
} as const;

function ms(value: unknown): number {
	if (value instanceof Date) return value.getTime();
	if (typeof value === "number") return value;
	const n = Number(value);
	return n;
}

function num(value: unknown): number {
	return typeof value === "number" ? value : Number(value);
}

export interface TimescaleLedgerOptions {
	clock?: () => number;
}

export class TimescaleLedger {
	private readonly sql: SQL;
	private readonly clock: () => number;
	private modeCheckedAt = 0;
	private mode: boolean | null = null;
	/** Whether the mirror has `trace_id` yet, as the last {@link ensureMode} probe saw it. */
	private traceColumn = false;

	constructor(url: string, options: TimescaleLedgerOptions = {}) {
		this.sql = new SQL(url);
		this.clock = options.clock ?? Date.now;
	}

	async close(): Promise<void> {
		await this.sql.close();
	}

	/** Idempotent DDL for the eval's scratch database. Timescale hypertables mirror the ledger's time indexes. */
	async migrate(): Promise<void> {
		await this.sql.unsafe(`CREATE TABLE IF NOT EXISTS "agent_events" (
			"ts" timestamptz NOT NULL,
			"id" text NOT NULL,
			"surface" text,
			"session_id" text,
			"graph_id" text,
			"node_id" text,
			"linear_identifier" text,
			"step" bigint,
			"repo" text,
			"branch" text,
			"actor" text,
			"kind" text,
			"summary" text,
			"payload" text,
			"hash" text,
			"prev" text,
			PRIMARY KEY ("ts", "id")
		)`);
		await this.sql.unsafe(`SELECT create_hypertable('"agent_events"', 'ts', if_not_exists => TRUE)`);
		await this.expandTraceId();
		await this.sql.unsafe(`CREATE TABLE IF NOT EXISTS "event_ingest" (
			"ingested_at" timestamptz NOT NULL,
			"event_id" text NOT NULL,
			"event_ts" timestamptz,
			"graph_id" text
		)`);
		await this.sql.unsafe(`SELECT create_hypertable('"event_ingest"', 'ingested_at', if_not_exists => TRUE)`);
		await this.sql.unsafe(`CREATE TABLE IF NOT EXISTS "anchors" (
			"period_start" timestamptz PRIMARY KEY,
			"period_end" timestamptz NOT NULL,
			"root" text NOT NULL,
			"event_count" bigint NOT NULL,
			"memo" text NOT NULL,
			"tx_sig" text NOT NULL,
			"signer" text NOT NULL,
			"cluster" text NOT NULL,
			"slot" bigint NOT NULL,
			"anchored_at" timestamptz NOT NULL,
			"stale_hashes" bigint
		)`);
		await this.sql.unsafe(`CREATE INDEX IF NOT EXISTS "agent_events_session_ts_idx" ON "agent_events" ("session_id", "ts" DESC)`);
		await this.sql.unsafe(`CREATE INDEX IF NOT EXISTS "agent_events_graph_ts_idx" ON "agent_events" ("graph_id", "ts" DESC)`);
		await this.sql.unsafe(`CREATE INDEX IF NOT EXISTS "agent_events_kind_ts_idx" ON "agent_events" ("kind", "ts" DESC)`);
		await this.sql.unsafe(`CREATE INDEX IF NOT EXISTS "agent_events_id_idx" ON "agent_events" ("id")`);
		await this.sql.unsafe(`CREATE INDEX IF NOT EXISTS "event_ingest_event_idx" ON "event_ingest" ("event_id", "ingested_at")`);
	}

	/** Applies {@link TRACE_ID_MIGRATION}'s expand step. Safe to run again. */
	async expandTraceId(): Promise<void> {
		await this.sql.unsafe(TRACE_ID_MIGRATION.sql);
		this.mode = null;
	}

	/** Empty the eval tables so reruns start from the same state. */
	async reset(): Promise<void> {
		await this.sql.unsafe(`DELETE FROM "event_ingest"`);
		await this.sql.unsafe(`DELETE FROM "agent_events"`);
		await this.sql.unsafe(`DELETE FROM "anchors"`);
	}

	private normalizeEventRow(row: Record<string, unknown>): Record<string, unknown> {
		return {
			...row,
			ts: ms(row.ts),
			step: row.step === null || row.step === undefined ? null : num(row.step),
		};
	}

	private normalizeIngestRow(row: Record<string, unknown>): Record<string, unknown> {
		return { ...row, ingested_at: ms(row.ingested_at), event_ts: row.event_ts === null || row.event_ts === undefined ? null : ms(row.event_ts) };
	}

	async insertEvent(event: SubstrateEvent): Promise<void> {
		await this.ensureMode();
		// Re-derive the trace id the way ingest does (explicit field, then payload), so an event whose
		// trace_id was never promoted onto the envelope still stamps the column it belongs in.
		const traceId = typedFieldsOf(event.payload, { trace_id: event.trace_id }, null, null).trace_id;
		// The expand step is applied by an operator directly in SQL (TRACE_ID_MIGRATION.sql), or here via
		// expandTraceId()/migrate(); this writer never runs DDL itself, and until the column exists an
		// insert simply omits it. Reprobe unconditionally while it is absent: a plain event cannot tell
		// whether the operator expanded under this warm writer since the last probe.
		if (!this.traceColumn) await this.ensureMode(true);
		const attempt = async (withTrace: boolean): Promise<void> => {
			const values: Array<string | number | bigint | null> = [
				event.ts,
				event.id,
				event.surface,
				event.session_id,
				event.graph_id,
				event.node_id,
				event.linear_identifier,
				event.step,
				event.repo,
				event.branch,
				event.actor,
				event.kind,
				event.summary,
				JSON.stringify(event.payload),
				event.hash,
				event.prev,
			];
			const columns: string[] = [...EVENT_COLUMNS];
			// A mirror the expand step has not reached yet takes the insert as before.
			if (withTrace) {
				columns.push("trace_id");
				values.push(traceId ?? null);
			}
			await this.sql.unsafe(
				`INSERT INTO "agent_events" (${columns.map((c) => `"${c}"`).join(", ")}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})`,
				values as Array<string | number | null>,
			);
		};
		try {
			await attempt(this.traceColumn);
		} catch (error) {
			// The contract step may likewise have dropped the column under a warm cache: reprobe and retry once without it.
			if (!this.traceColumn) throw error;
			await this.ensureMode(true);
			if (this.traceColumn) throw error;
			await attempt(false);
		}
		await this.recordIngest(event);
	}

	async recordIngest(event: Pick<SubstrateEvent, "id" | "ts" | "graph_id">): Promise<void> {
		const ingestedAt = new Date(this.clock()).toISOString();
		await this.sql.unsafe(
			`INSERT INTO "event_ingest" ("ingested_at", "event_id", "event_ts", "graph_id") VALUES ($1, $2, $3, $4)`,
			[ingestedAt, event.id, event.ts, event.graph_id],
		);
		// `GreptimeClient.recordIngest` reads its clock a second time for the
		// closed-hour check after a successful write. Consume the same tick so
		// a fixed evaluation clock produces the identical stamp series here.
		this.clock();
	}

	/** Cached liveness check mirroring `ensureIngestAppendMode`'s shape (one cheap probe, cached 30 s). `force` reprobes now. */
	private async ensureMode(force = false): Promise<boolean> {
		const now = Date.now();
		if (!force && this.mode !== null && now - this.modeCheckedAt < 30_000) return this.mode;
		const found = (await this.sql.unsafe(`SELECT 1 AS ok FROM information_schema.columns WHERE table_schema = ANY(current_schemas(false)) AND table_name = 'agent_events' AND column_name = 'trace_id'`)) as unknown[];
		this.traceColumn = found.length > 0;
		this.mode = true;
		this.modeCheckedAt = now;
		return true;
	}

	async queryEvents(query: EventQuery = {}): Promise<Array<Record<string, unknown>>> {
		await this.ensureMode();
		const columns: string[] = [...(query.includePayload ? EVENT_COLUMNS : EVENT_COLUMNS.filter((c) => c !== "payload"))];
		if (this.traceColumn) columns.push("trace_id");
		const where: string[] = [];
		const params: Array<string | number | null> = [];
		for (const column of QUERYABLE_COLUMNS) {
			const value = query.match?.[column];
			if (value === undefined || value === null) continue;
			params.push(value);
			where.push(`"${column}" = $${params.length}`);
		}
		if (query.since !== undefined) {
			params.push(query.since);
			where.push(`"ts" >= $${params.length}`);
		}
		if (query.until !== undefined) {
			params.push(query.until);
			where.push(`"ts" <= $${params.length}`);
		}
		if (query.payloadPair !== undefined) {
			const { key, value } = query.payloadPair;
			if (!PAYLOAD_KEY_PATTERN.test(key) || !PAYLOAD_VALUE_PATTERN.test(value)) {
				throw new Error("refusing a payload filter that is not a lowercase key and a 40-character lowercase hex value");
			}
			params.push(`%"${key}":"${value}"%`);
			where.push(`"payload" LIKE $${params.length}`);
		}
		const direction = query.order === "asc" ? "ASC" : "DESC";
		const select = (cols: string[]): string =>
			`SELECT ${cols.map((c) => `"${c}"`).join(", ")} FROM "agent_events"` +
			`${where.length > 0 ? ` WHERE ${where.join(" AND ")}` : ""}` +
			` ORDER BY "ts" ${direction}, "id" ${direction} LIMIT ${queryLimit(query.limit)}`;
		let rows: Array<Record<string, unknown>>;
		try {
			rows = (await this.sql.unsafe(select(columns), params)) as Array<Record<string, unknown>>;
		} catch (error) {
			// A contract drop applied directly in SQL leaves a warm cache naming the missing column: reprobe and retry once.
			if (!this.traceColumn) throw error;
			await this.ensureMode(true);
			if (this.traceColumn) throw error;
			rows = (await this.sql.unsafe(select(columns.filter((c) => c !== "trace_id")), params)) as Array<Record<string, unknown>>;
		}
		return rows.map((row) => this.normalizeEventRow(row));
	}

	async cursorPosition(eventId: string): Promise<CursorPosition | null> {
		const rows = (await this.sql.unsafe(
			`SELECT "event_id", "ingested_at" FROM "event_ingest" WHERE "event_id" = $1 ORDER BY "ingested_at" ASC LIMIT 1`,
			[eventId],
		)) as Array<Record<string, unknown>>;
		const row = rows[0];
		if (!row) return null;
		return { id: String(row.event_id), ingestedAt: ms(row.ingested_at) };
	}

	async latestPosition(): Promise<CursorPosition | null> {
		const rows = (await this.sql.unsafe(
			`SELECT "event_id", "ingested_at" FROM "event_ingest" ORDER BY "ingested_at" DESC, "event_id" DESC LIMIT 1`,
		)) as Array<Record<string, unknown>>;
		const row = rows[0];
		if (!row) return null;
		return { id: String(row.event_id), ingestedAt: ms(row.ingested_at) };
	}

	async eventIdsAfter(cursor: CursorPosition, limit: number): Promise<CursorPosition[]> {
		const at = new Date(cursor.ingestedAt).toISOString();
		const lookback = new Date(Math.max(0, cursor.ingestedAt - 3_600_000)).toISOString();
		const rows = (await this.sql.unsafe(
			`SELECT i."event_id", i."ingested_at", i."event_ts" FROM "event_ingest" i
			 WHERE i."ingested_at" >= $1
			   AND NOT EXISTS (
			     SELECT 1 FROM "event_ingest" p
			      WHERE p."event_id" = i."event_id"
			        AND p."ingested_at" >= $2
			        AND (p."ingested_at" < $1 OR (p."ingested_at" = $1 AND p."event_id" <= $3))
			   )
			 ORDER BY i."ingested_at" ASC, i."event_id" ASC
			 LIMIT ${queryLimit(limit)}`,
			[at, lookback, cursor.id],
		)) as Array<Record<string, unknown>>;
		const positions: CursorPosition[] = [];
		const seen = new Set<string>();
		for (const row of rows) {
			const id = String(row.event_id);
			const ingestedAt = ms(row.ingested_at);
			if (!Number.isFinite(ingestedAt) || seen.has(id)) continue;
			seen.add(id);
			const eventTs = row.event_ts === null || row.event_ts === undefined ? Number.NaN : ms(row.event_ts);
			positions.push(Number.isFinite(eventTs) ? { id, ingestedAt, eventTs } : { id, ingestedAt });
			if (positions.length >= limit) break;
		}
		return positions;
	}

	async eventsByIds(positions: ReadonlyArray<string | CursorPosition>, includePayload = false): Promise<Array<Record<string, unknown>>> {
		if (positions.length === 0) return [];
		const columns = (includePayload ? EVENT_COLUMNS : EVENT_COLUMNS.filter((c) => c !== "payload"))
			.map((c) => `"${c}"`)
			.join(", ");
		const ids = positions.map((p) => (typeof p === "string" ? p : p.id));
		const stamps = positions.map((p) => (typeof p === "string" ? Number.NaN : (p.eventTs ?? Number.NaN)));
		const bounded = stamps.every((s) => Number.isFinite(s));
		const params: string[] = [...ids];
		let window = "";
		if (bounded) {
			const lo = new Date(Math.min(...stamps)).toISOString();
			const hi = new Date(Math.max(...stamps)).toISOString();
			params.push(lo, hi);
			window = ` AND "ts" BETWEEN $${params.length - 1} AND $${params.length}`;
		}
		const placeholders = ids.map((_, i) => `$${i + 1}`).join(", ");
		const rows = (await this.sql.unsafe(
			`SELECT ${columns} FROM "agent_events" WHERE "id" IN (${placeholders})${window}`,
			params,
		)) as Array<Record<string, unknown>>;
		return rows.map((row) => this.normalizeEventRow(row));
	}

	async readEvents(column: "session_id" | "graph_id", value: string): Promise<Array<Record<string, unknown>>> {
		const rows = (await this.sql.unsafe(
			`SELECT ${EVENT_COLUMNS.map((c) => `"${c}"`).join(", ")} FROM "agent_events" WHERE "${column}" = $1 ORDER BY "ts", "id"`,
			[value],
		)) as Array<Record<string, unknown>>;
		return rows.map((row) => this.normalizeEventRow(row));
	}

	async readRecentEvents(column: "session_id" | "graph_id", value: string, limit: number): Promise<Array<Record<string, unknown>>> {
		const whole = Number.isNaN(limit) ? 1 : Math.trunc(limit);
		const rows = Math.min(MAX_RECENT_EVENTS, Math.max(1, whole));
		const found = (await this.sql.unsafe(
			`SELECT "id", "ts", "kind", "surface", "node_id", "summary" FROM "agent_events" WHERE "${column}" = $1 ORDER BY "ts" DESC, "id" DESC LIMIT ${rows}`,
			[value],
		)) as Array<Record<string, unknown>>;
		return found.map((row) => ({ ...row, ts: ms(row.ts) }));
	}

	async hourLeaves(startMs: number): Promise<HourLeaf[]> {
		await this.ensureMode();
		const at = (msValue: number): string => new Date(msValue).toISOString();
		const endMs = startMs + 3_600_000;
		const rows = (await this.sql.unsafe(
			`SELECT "event_id", "ingested_at", "event_ts" FROM "event_ingest" WHERE "ingested_at" >= $1 AND "ingested_at" < $2`,
			[at(startMs), at(endMs)],
		)) as Array<Record<string, unknown>>;
		const first = new Map<string, { at: number; ts: number }>();
		for (const raw of rows) {
			const row = this.normalizeIngestRow(raw);
			const id = String(row.event_id);
			const ingested = num(row.ingested_at);
			const ts = num(row.event_ts);
			if (!Number.isFinite(ingested) || !Number.isFinite(ts)) {
				throw new Error(`hour member ${id} has an ingest record with a time that is not a number`);
			}
			const seen = first.get(id);
			if (!seen || ingested < seen.at) first.set(id, { at: ingested, ts });
		}
		const ids = [...first.keys()];
		for (let i = 0; i < ids.length; i += IN_BATCH) {
			const batch = ids.slice(i, i + IN_BATCH);
			const placeholders = batch.map((_, j) => `$${j + 2}`).join(", ");
			const earlier = (await this.sql.unsafe(
				`SELECT DISTINCT "event_id" FROM "event_ingest" WHERE "ingested_at" < $1 AND "event_id" IN (${placeholders})`,
				[at(startMs), ...batch],
			)) as Array<Record<string, unknown>>;
			for (const row of earlier) first.delete(String(row.event_id));
		}
		const members = [...first]
			.map(([event_id, v]) => ({ event_id, ...v }))
			.sort((a, b) => a.at - b.at || (a.event_id < b.event_id ? -1 : a.event_id > b.event_id ? 1 : 0));
		const hashes = new Map<string, string>();
		for (let i = 0; i < members.length; i += IN_BATCH) {
			const batch = members.slice(i, i + IN_BATCH);
			const lo = at(Math.min(...batch.map((m) => m.ts)));
			const hi = at(Math.max(...batch.map((m) => m.ts)));
			const placeholders = batch.map((_, j) => `$${j + 3}`).join(", ");
			const found = (await this.sql.unsafe(
				`SELECT "id", "hash" FROM "agent_events" WHERE "ts" >= $1 AND "ts" <= $2 AND "id" IN (${placeholders})`,
				[lo, hi, ...batch.map((m) => m.event_id)],
			)) as Array<Record<string, unknown>>;
			for (const row of found) {
				const id = String(row.id);
				const hash = String(row.hash);
				const prior = hashes.get(id);
				if (prior !== undefined && prior !== hash) throw new Error(`hour member ${id} has two stored hashes`);
				hashes.set(id, hash);
			}
		}
		return members.map(({ event_id, at: ingested_at }) => {
			const hash = hashes.get(event_id);
			if (hash === undefined) throw new Error(`hour member ${event_id} has no event row`);
			if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error(`hour member ${event_id} has a hash that is not 64 lowercase hex`);
			return { event_id, ingested_at, hash };
		});
	}

	async anchorForPeriod(periodStartMs: number): Promise<AnchorRow | null> {
		const rows = (await this.sql.unsafe(`SELECT ${anchorColumns()} FROM "anchors" WHERE "period_start" = $1`, [
			new Date(periodStartMs).toISOString(),
		])) as Array<Record<string, unknown>>;
		const first = rows[0];
		return first === undefined ? null : parseRow(first);
	}

	async insertAnchor(row: NewAnchor): Promise<void> {
		await this.sql.unsafe(
			`INSERT INTO "anchors" ("period_start", "period_end", "root", "event_count", "memo", "tx_sig", "signer", "cluster", "slot", "anchored_at", "stale_hashes") VALUES ` +
				`($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NULL)`,
			[
				row.period_start,
				row.period_end,
				row.root,
				row.event_count,
				row.memo,
				row.tx_sig,
				row.signer,
				row.cluster,
				row.slot,
				row.anchored_at,
			],
		);
	}

	/** Store-side footprint of the eval tables. */
	async capacity(): Promise<{ bytes: number; rows: number; tables: Array<{ name: string; bytes: number; rows: number }> }> {
		const tables: Array<{ name: string; bytes: number; rows: number }> = [];
		for (const name of ["agent_events", "event_ingest", "anchors"] as const) {
			const sizeRows = (await this.sql.unsafe(`SELECT pg_total_relation_size('"${name}"') AS bytes`)) as Array<
				Record<string, unknown>
			>;
			const countRows = (await this.sql.unsafe(`SELECT count(*) AS n FROM "${name}"`)) as Array<Record<string, unknown>>;
			tables.push({ name, bytes: num(sizeRows[0]?.bytes), rows: num(countRows[0]?.n) });
		}
		return { bytes: tables.reduce((sum, t) => sum + t.bytes, 0), rows: tables.reduce((sum, t) => sum + t.rows, 0), tables };
	}

	async databaseBytes(): Promise<number> {
		const rows = (await this.sql.unsafe(`SELECT pg_database_size(current_database()) AS bytes`)) as Array<Record<string, unknown>>;
		return num(rows[0]?.bytes);
	}
}

function anchorColumns(): string {
	return `"period_start", "period_end", "root", "event_count", "memo", "tx_sig", "signer", "cluster", "slot", "anchored_at", "stale_hashes"`;
}

function isoTime(value: unknown): string {
	const v = value instanceof Date ? value.getTime() : Number(value);
	if (Number.isFinite(v)) return new Date(v).toISOString();
	const parsed = Date.parse(String(value));
	if (!Number.isFinite(parsed)) throw new Error("anchors row holds a time that is not a number");
	return new Date(parsed).toISOString();
}

function parseRow(row: Record<string, unknown>): AnchorRow {
	return {
		period_start: isoTime(row.period_start),
		period_end: isoTime(row.period_end),
		root: String(row.root),
		event_count: num(row.event_count),
		memo: String(row.memo),
		tx_sig: String(row.tx_sig),
		signer: String(row.signer),
		cluster: String(row.cluster),
		slot: num(row.slot),
		anchored_at: isoTime(row.anchored_at),
		stale_hashes: row.stale_hashes === null || row.stale_hashes === undefined ? null : num(row.stale_hashes),
	};
}
