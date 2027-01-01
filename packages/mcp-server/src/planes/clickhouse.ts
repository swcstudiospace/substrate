/**
 * The ClickHouse OLAP plane (v1.18 phase 119, NF5): columnar analytics for high-cardinality recall telemetry, beside the
 * Databend warehouse. It is derived and rebuildable: the substrate only inserts into `substrate_*` tables and reads with a
 * guarded, capped, read-only SELECT. It is never authoritative and never a second ledger writer.
 *
 * Off (`SUBSTRATE_CLICKHOUSE` unset or `off`) opens nothing and sends nothing.
 */
import { FakeGate, PlaneArgumentError, PlaneCore, type PlaneCallObserver, type PlaneCallResult, type PlaneBreakerSettings, type PlaneMode, parsePlaneMode, parsePlaneUrl, type FakePortHooks } from "./plane-kit.ts";

/** The hard ceiling on one HTTP request. Above any plane deadline or poll timeout; it only bounds a hung connection. */
const HTTP_ABORT_MS = 30_000;

export type ClickHouseMode = PlaneMode;
export const parseClickHouseMode = (raw: string | undefined): ClickHouseMode => parsePlaneMode("SUBSTRATE_CLICKHOUSE", raw);

export const CLICKHOUSE_TABLE_PREFIX = "substrate_";
export const CLICKHOUSE_MAX_RESULT_ROWS = 10_000;
export const CLICKHOUSE_MAX_EXECUTION_SECONDS = 5;

/** A table name, statement or limit the plane refuses to send. Thrown before any mode check. */
export class ClickHouseArgumentError extends PlaneArgumentError {
	constructor(message: string) {
		super(message);
		this.name = "ClickHouseArgumentError";
	}
}

export interface ClickHouseQueryLimits {
	maxResultRows: number;
	maxExecutionSeconds: number;
}

/** The ClickHouse surface the plane needs. The live HTTP adapter and the in-memory fake both implement it. */
export interface ClickHousePort {
	/** Inserts JSONEachRow rows into one table. */
	insert(table: string, rows: readonly Record<string, unknown>[]): Promise<void>;
	/** Runs one read-only statement with typed `{name:Type}` parameters under the limits. */
	query(sql: string, params: Readonly<Record<string, string | number>>, limits: ClickHouseQueryLimits): Promise<Record<string, unknown>[]>;
	probe(): Promise<void>;
	close(): Promise<void>;
}

const FORBIDDEN = ["INSERT", "ALTER", "DROP", "CREATE", "TRUNCATE", "ATTACH", "DETACH", "RENAME", "OPTIMIZE", "SYSTEM", "GRANT", "REVOKE", "KILL", "DELETE", "UPDATE", "EXCHANGE", "UNDROP"];

/**
 * Removes `--` and block comments and the contents of single-quoted string literals, so keywords inside them are not judged.
 * Tokenises in one pass: comment markers inside a literal are literal text, and quotes inside a comment are comment text,
 * so neither can hide a semicolon or a forbidden word that follows outside them.
 */
function stripNoise(sql: string): string {
	let out = "";
	let i = 0;
	while (i < sql.length) {
		const c = sql.charAt(i);
		const next = sql[i + 1] ?? "";
		if (c === "'") {
			out += "''";
			i++;
			while (i < sql.length) {
				const ch = sql.charAt(i);
				if (ch === "\\") {
					i += 2;
					continue;
				}
				if (ch === "'") {
					if (sql[i + 1] === "'") {
						i += 2;
						continue;
					}
					i++;
					break;
				}
				i++;
			}
			continue;
		}
		if (c === "/" && next === "*") {
			out += " ";
			i += 2;
			while (i < sql.length && !(sql[i] === "*" && sql[i + 1] === "/")) i++;
			i = Math.min(i + 2, sql.length);
			continue;
		}
		if (c === "-" && next === "-") {
			out += " ";
			i += 2;
			while (i < sql.length && sql[i] !== "\n") i++;
			continue;
		}
		out += c;
		i++;
	}
	return out;
}

/** Accepts exactly one SELECT/WITH statement with no DDL/DML words outside string literals. Throws {@link ClickHouseArgumentError}. */
export function assertReadOnlyStatement(sql: string): void {
	const bare = stripNoise(sql).trim().replace(/;\s*$/, "");
	if (bare === "") throw new ClickHouseArgumentError("ClickHouse statement must not be empty");
	if (bare.includes(";")) throw new ClickHouseArgumentError("ClickHouse statement must be a single statement");
	if (!/^(SELECT|WITH)\b/i.test(bare)) throw new ClickHouseArgumentError("ClickHouse statement must start with SELECT or WITH");
	for (const word of FORBIDDEN) {
		if (new RegExp(`\\b${word}\\b`, "i").test(bare)) throw new ClickHouseArgumentError("ClickHouse statement must be read-only");
	}
}

export function assertTable(table: string, prefix: string = CLICKHOUSE_TABLE_PREFIX): void {
	if (!/^[a-z][a-z0-9_]{0,63}$/.test(table) || !table.startsWith(prefix)) {
		throw new ClickHouseArgumentError(`ClickHouse table must match ^[a-z][a-z0-9_]{0,63}$ and start with ${prefix}`);
	}
}

export interface ClickHousePlaneOptions {
	mode: ClickHouseMode;
	port: ClickHousePort;
	deadlineMs?: number | undefined;
	breaker?: PlaneBreakerSettings | undefined;
	now?: (() => number) | undefined;
	observe?: PlaneCallObserver | undefined;
	tablePrefix?: string | undefined;
	maxResultRows?: number | undefined;
	maxExecutionSeconds?: number | undefined;
}

export class ClickHousePlane extends PlaneCore {
	private readonly port: ClickHousePort;
	private readonly prefix: string;
	private readonly limits: ClickHouseQueryLimits;

	constructor(options: ClickHousePlaneOptions) {
		super({ name: "clickhouse", mode: options.mode, probePort: () => options.port.probe(), closePort: () => options.port.close(), deadlineMs: options.deadlineMs, breaker: options.breaker, now: options.now, observe: options.observe });
		this.port = options.port;
		this.prefix = options.tablePrefix ?? CLICKHOUSE_TABLE_PREFIX;
		this.limits = {
			maxResultRows: Math.min(options.maxResultRows ?? CLICKHOUSE_MAX_RESULT_ROWS, CLICKHOUSE_MAX_RESULT_ROWS),
			maxExecutionSeconds: options.maxExecutionSeconds ?? CLICKHOUSE_MAX_EXECUTION_SECONDS,
		};
	}

	/** Inserts rows into one `substrate_*` table. An empty batch is a no-op success. */
	async insertRows(table: string, rows: readonly Record<string, unknown>[]): Promise<PlaneCallResult<number>> {
		assertTable(table, this.prefix);
		return this.run(async () => {
			if (rows.length === 0) return 0;
			await this.port.insert(table, rows);
			return rows.length;
		}, undefined, "insert");
	}

	/** Runs one guarded read-only statement. */
	async query(sql: string, params: Readonly<Record<string, string | number>> = {}): Promise<PlaneCallResult<Record<string, unknown>[]>> {
		assertReadOnlyStatement(sql);
		return this.run(async () => (await this.port.query(sql, params, this.limits)).slice(0, this.limits.maxResultRows), (this.limits.maxExecutionSeconds + 1) * 1000, "query");
	}
}

export interface BatchInserterOptions {
	plane: Pick<ClickHousePlane, "insertRows">;
	maxRows?: number | undefined;
	maxAgeMs?: number | undefined;
	/** Most rows kept per table while the plane is failing; the oldest beyond this are dropped and counted. */
	maxBuffered?: number | undefined;
	now?: (() => number) | undefined;
}

/** Buffers rows per table and flushes on size or age. A failed flush keeps the rows (capped) and never throws. */
export class BatchInserter {
	private readonly buffers = new Map<string, { rows: Record<string, unknown>[]; since: number }>();
	private readonly maxRows: number;
	private readonly maxAgeMs: number;
	private readonly maxBuffered: number;
	private readonly now: () => number;
	private readonly plane: Pick<ClickHousePlane, "insertRows">;
	dropped = 0;

	constructor(options: BatchInserterOptions) {
		this.plane = options.plane;
		this.maxRows = options.maxRows ?? 1_000;
		this.maxAgeMs = options.maxAgeMs ?? 2_000;
		this.maxBuffered = options.maxBuffered ?? 5_000;
		this.now = options.now ?? Date.now;
	}

	/** Queues one row; flushes that table when it reached `maxRows` or its oldest row is `maxAgeMs` old. */
	async add(table: string, row: Record<string, unknown>): Promise<void> {
		assertTable(table);
		const buf = this.buffers.get(table) ?? { rows: [], since: this.now() };
		if (buf.rows.length === 0) buf.since = this.now();
		buf.rows.push(row);
		this.buffers.set(table, buf);
		if (buf.rows.length >= this.maxRows || this.now() - buf.since >= this.maxAgeMs) await this.flushTable(table);
	}

	/** Rows currently buffered across all tables. */
	get buffered(): number {
		let n = 0;
		for (const b of this.buffers.values()) n += b.rows.length;
		return n;
	}

	async flush(): Promise<void> {
		for (const table of [...this.buffers.keys()]) await this.flushTable(table);
	}

	private async flushTable(table: string): Promise<void> {
		const buf = this.buffers.get(table);
		if (buf === undefined || buf.rows.length === 0) return;
		const batch = buf.rows.splice(0, buf.rows.length);
		const result = await this.plane.insertRows(table, batch);
		if (result.ok) return;
		// off: nothing was sent and nothing will be; failed: keep the rows for the next flush, capped.
		if (result.outcome === "skipped") {
			this.dropped += batch.length;
			return;
		}
		buf.rows.unshift(...batch);
		const over = buf.rows.length - this.maxBuffered;
		if (over > 0) {
			buf.rows.splice(0, over);
			this.dropped += over;
		}
	}
}

export interface FakeClickHousePort extends ClickHousePort, FakePortHooks {
	/** Rows inserted, by table. */
	readonly tables: Map<string, Record<string, unknown>[]>;
	/** Canned rows a `query` returns. */
	queryResult: Record<string, unknown>[];
	/** The last statement and limits the port saw. */
	lastQuery: { sql: string; params: Readonly<Record<string, string | number>>; limits: ClickHouseQueryLimits } | null;
}

export function createFakeClickHousePort(): FakeClickHousePort {
	const gate = new FakeGate();
	const fake: FakeClickHousePort = {
		tables: new Map(),
		queryResult: [],
		lastQuery: null,
		failNext: (n) => gate.failNext(n),
		hangNext: () => gate.hangNext(),
		get calls() {
			return gate.calls;
		},
		async insert(table, rows) {
			await gate.gate();
			const list = fake.tables.get(table) ?? [];
			list.push(...rows);
			fake.tables.set(table, list);
		},
		async query(sql, params, limits) {
			await gate.gate();
			fake.lastQuery = { sql, params, limits };
			return fake.queryResult;
		},
		probe: () => gate.gate(),
		close: async () => {},
	};
	return fake;
}

/** One JSONEachRow line must be an object; anything else is a malformed response and a port failure. */
function asRow(value: unknown): Record<string, unknown> {
	if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("clickhouse returned a row that is not an object");
	return value as Record<string, unknown>;
}

/** The live adapter over the ClickHouse HTTP interface. Credentials are applied at call time and never logged. */
export function createClickHousePort(url: string, auth: { user?: string | undefined; password?: string | undefined}, fetchImpl: typeof fetch = fetch): ClickHousePort {
	/** Every request is aborted after the hard ceiling, so a hung server never leaves a socket open past the plane deadline's bookkeeping. */
	const http = (target: string, init: RequestInit = {}): Promise<Response> => fetchImpl(target, { ...init, signal: AbortSignal.timeout(HTTP_ABORT_MS) });
	const headers: Record<string, string> = {};
	if (auth.user !== undefined && auth.user !== "") headers.authorization = `Basic ${btoa(`${auth.user}:${auth.password ?? ""}`)}`;
	const ok = async (response: Response): Promise<Response> => {
		if (!response.ok) throw new Error(`clickhouse http ${response.status}`);
		return response;
	};
	return {
		async insert(table, rows) {
			const query = encodeURIComponent(`INSERT INTO ${table} FORMAT JSONEachRow`);
			await ok(await http(`${url}/?query=${query}`, { method: "POST", headers, body: rows.map((r) => JSON.stringify(r)).join("\n") }));
		},
		async query(sql, params, limits) {
			const search = new URLSearchParams({ default_format: "JSONEachRow", readonly: "1", max_result_rows: String(limits.maxResultRows), result_overflow_mode: "break", max_execution_time: String(limits.maxExecutionSeconds) });
			for (const [k, v] of Object.entries(params)) search.set(`param_${k}`, String(v));
			const response = await ok(await http(`${url}/?${search.toString()}`, { method: "POST", headers, body: sql }));
			const text = (await response.text()).trim();
			return text === "" ? [] : text.split("\n").map((line) => asRow(JSON.parse(line) as unknown));
		},
		// A query, not `/ping`: ClickHouse answers `/ping` without checking the credentials.
		async probe() {
			await ok(await http(`${url}/?query=${encodeURIComponent("SELECT 1")}`, { headers }));
		},
		async close() {},
	};
}

/** Builds the plane from flag values. Returns null when off: nothing is constructed and nothing is opened. */
export async function startClickHousePlane(options: { mode: ClickHouseMode; url: string | undefined; user?: string | undefined; password?: string | undefined; fetchImpl?: typeof fetch | undefined; deadlineMs?: number | undefined; observe?: PlaneCallObserver | undefined }): Promise<ClickHousePlane | null> {
	if (options.mode === "off") return null;
	const url = parsePlaneUrl("SUBSTRATE_CLICKHOUSE_URL", options.url);
	return new ClickHousePlane({ mode: options.mode, port: createClickHousePort(url, { user: options.user, password: options.password }, options.fetchImpl), deadlineMs: options.deadlineMs, observe: options.observe });
}
