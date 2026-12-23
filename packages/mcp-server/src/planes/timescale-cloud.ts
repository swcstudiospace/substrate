/**
 * The hosted TimescaleDB read copy of the index (v1.19 phase 131, XFD-23). The local index stays the system of record; this copy
 * is only ever read, and only when `SUBSTRATE_INDEX_CLOUD_URL` is set.
 *
 * Three locks keep it read-only: the statement guard refuses anything but a plain read before it is sent, every read runs in a
 * `READ ONLY` transaction, and the session starts with `default_transaction_read_only=on`. A refused statement is the caller's
 * mistake, so it is thrown rather than counted against the plane or answered from the local store.
 */
import { SQL } from "bun";
import type { EndpointClass } from "../db-endpoints.ts";
import { IndexStore, indexPoolSettingsFromEnv, indexSqlOptions } from "../index-store.ts";
import { CloudPlane } from "./cloud.ts";
// readOnlySql is exported for the plane's own transaction wrapper below.
import { PlaneArgumentError, type PlaneBreakerSettings, type PlaneCallResult } from "./plane-kit.ts";

/** A statement or client call the read copy refuses to send. Names the rule, never the statement. */
export class CloudWriteRefused extends PlaneArgumentError {
	constructor(problem: string) {
		super(`the hosted index copy is read-only: ${problem}`);
		this.name = "CloudWriteRefused";
	}
}

/** Words that write, lock or leave the transaction, or run another statement. `into` covers `SELECT ... INTO`; `share` and `update` cover the row locks. */
const REFUSED_WORDS = /\b(insert|update|delete|merge|into|create|alter|drop|truncate|grant|revoke|copy|call|do|lock|share|vacuum|analyze|reindex|cluster|refresh|comment|set|reset|notify|listen|unlisten|prepare|execute|begin|commit|rollback|savepoint|nextval|setval|set_config|pg_advisory\w*|pg_try_advisory\w*|pg_terminate_backend|pg_cancel_backend|pg_reload_conf|pg_switch_wal|pg_create_restore_point|pg_create_physical_replication_slot|pg_drop_replication_slot|pg_rotate_logfile|pg_notify\w*|pg_sleep\w*|pg_read\w*|pg_ls\w*|pg_stat_file|dblink\w*|lo_\w+)\b/i;
/** Admin/file functions a READ ONLY transaction does not block (F-51). Matched on normalised identifier tokens, not word boundaries, so underscore-prefixed, schema-qualified and quoted spellings cannot evade it. */
const DANGEROUS_FN = /^(pg_advisory\w*|pg_try_advisory\w*|pg_terminate_backend|pg_cancel_backend|pg_reload_conf|pg_rotate_logfile|pg_switch_wal|pg_create_\w+|pg_drop_\w+|pg_promote|pg_start_backup|pg_stop_backup|pg_wal_replay_\w+|pg_control_\w+|pg_logdir_ls|pg_ls\w*|pg_read\w*|pg_stat_file|pg_stat_reset\w*|pg_sleep\w*|pg_notify\w*|dblink\w*|lo_\w+|set_config|nextval|setval)$/;
function dangerousFunction(raw: string): boolean {
	const parts = raw.toLowerCase().split(".");
	const last = parts[parts.length - 1] ?? "";
	const stripped = last.replace(/^_+/, "");
	const cands = [stripped, last, ...stripped.split("_pg_").slice(1).map((s) => `pg_${s}`), ...last.split("_pg_").slice(1).map((s) => `pg_${s}`)];
	return cands.some((c) => DANGEROUS_FN.test(c));
}
/** Known secret-bearing client properties denied by {@link readOnlySql} (F-3); all other data properties pass through. */
const SECRET_PROPS = new Set(["url", "options", "connection", "password", "connectionString", "dsn"]);

/** Accepts one `SELECT` or `WITH` statement made of plain reads. Fails closed: text it cannot tokenise simply (escape strings, dollar quotes) is refused. */
export function assertIndexRead(text: string): void {
	// An escape string is an `e'` not preceded by an identifier character, so a column or alias ending in `e` before a plain string is not mistaken for one.
	if (/(^|[^A-Za-z0-9_$])(e|u&|b|x)'|(^|[^A-Za-z0-9_$])u&"|\$([a-z_][a-z0-9_]*)?\$/i.test(text)) throw new CloudWriteRefused("escape strings and dollar quotes are not accepted");
	// Quoted identifiers are names, not keywords (a column aliased "update" writes nothing), and they are stripped
	// below before the bare-word check, matching how Postgres lexes them (F-8).
	// Strip strings, quoted identifiers and comments the way Postgres lexes them: block comments nest, so a non-greedy `/*...*/` strip would end at the first `*/` and misread the rest.
	let bare = "";
	for (let i = 0; i < text.length; ) {
		const ch = text[i] ?? "";
		if (ch === "'") {
			i += 1;
			while (i < text.length) {
				if ((text[i] ?? "") === "'") {
					if ((text[i + 1] ?? "") === "'") { i += 2; continue; }
					i += 1;
					break;
				}
				i += 1;
			}
			if (i >= text.length) throw new CloudWriteRefused("unterminated string literal");
			bare += " ";
		} else if (ch === '"') {
			const qStart = i;
			i += 1;
			while (i < text.length) {
				if ((text[i] ?? "") === '"') {
					if ((text[i + 1] ?? "") === '"') { i += 2; continue; }
					i += 1;
					break;
				}
				i += 1;
			}
			if (i >= text.length) throw new CloudWriteRefused("unterminated quoted identifier");
			// A quoted administrative function name still executes, so refuse it here (current quoted name only, each dot-part normalised — F-51); other quoted identifiers are names, stripped so their words are not re-matched as bare SQL.
			const quotedName = text.slice(qStart + 1, i - 1).replace(/""/g, '"');
			if (quotedName.split(".").some((p) => dangerousFunction(p)) || dangerousFunction(quotedName)) throw new CloudWriteRefused("the statement writes, locks or changes the session");
			bare += " ";
		} else if (ch === "-" && (text[i + 1] ?? "") === "-") {
			while (i < text.length && (text[i] ?? "") !== "\n") i += 1;
			bare += " ";
		} else if (ch === "/" && (text[i + 1] ?? "") === "*") {
			let depth = 0;
			while (i < text.length) {
				if ((text[i] ?? "") === "/" && (text[i + 1] ?? "") === "*") { depth += 1; i += 2; }
				else if ((text[i] ?? "") === "*" && (text[i + 1] ?? "") === "/") { depth -= 1; i += 2; if (depth === 0) break; }
				else i += 1;
			}
			if (depth !== 0) throw new CloudWriteRefused("unterminated block comment");
			bare += " ";
		} else {
			bare += ch;
			i += 1;
		}
	}
	bare = bare.trim().replace(/;\s*$/, "");
	if (!/^(select|with)\b/i.test(bare)) throw new CloudWriteRefused("a statement must start with SELECT or WITH");
	if (bare.includes(";")) throw new CloudWriteRefused("one statement at a time");
	// Token-level admin-function check (F-51): catches pg_logdir_ls/pg_read_file/pg_ls_* and underscore-prefixed spellings no \b pattern reaches.
	for (const m of bare.matchAll(/[A-Za-z_][A-Za-z0-9_$]*/g)) { if (dangerousFunction(m[0] ?? "")) throw new CloudWriteRefused("the statement writes, locks or changes the session"); }
	if (REFUSED_WORDS.test(bare)) throw new CloudWriteRefused("the statement writes, locks or changes the session");
}

/** Bun SQL value helpers: they build a fragment for a tagged template and send nothing by themselves, so they stay available. */
const SQL_VALUE_HELPERS = new Set(["values", "array"]);

/**
 * A fail-closed client: every statement-sending path is checked or refused. The tagged-template call and `unsafe` are
 * checked with {@link assertIndexRead}; any other function-valued client method (`query`, `file`, `begin`, `reserve`,
 * `close`, or one Bun adds later) is refused rather than passed through unchecked, without waiting on a deny-list. Symbols and
 * non-function metadata pass through: Bun and Node touch `Symbol.toPrimitive` and inspect symbols on a legitimate read.
 */
export function readOnlySql(sql: SQL): SQL {
	// Fail-closed allowlist over a fresh wrapper function, never a proxy of the real client (F-56): the credential-
	// bearing target stays only in this closure, so no property, alias, symbol, own-key or descriptor of the handed-out
	// client can reach its URL/options/connection state. Only the tagged call, `unsafe` and Bun's value helpers exist.
	const isFunctionProp = (property: string): boolean => {
		for (let obj: object | null = sql as unknown as object; obj !== null; obj = Object.getPrototypeOf(obj)) {
			const desc = Object.getOwnPropertyDescriptor(obj, property);
			if (desc !== undefined) return typeof desc.value === "function" || typeof desc.get === "function";
		}
		return false;
	};
	const wrapper = ((...args: unknown[]) => {
		const first = args[0];
		if (Array.isArray(first) && "raw" in first) assertIndexRead(first.join(" $1 "));
		else if (typeof first === "string") assertIndexRead(first);
		// A bare array (no template `raw`) is a direct call, not a tagged template: refusing it here keeps an
		// arbitrary statement array from reaching the real client unchecked (F-68).
		else throw new CloudWriteRefused("the client's call form is not available");
		return Reflect.apply(sql as (...a: unknown[]) => unknown, sql, args);
	}) as unknown as SQL & Record<string, unknown>;
	wrapper.unsafe = (text: string, params?: unknown[]) => {
		if (typeof text !== "string") throw new CloudWriteRefused("the client's call form is not available");
		assertIndexRead(text);
		return sql.unsafe(text, params);
	};
	for (const helper of SQL_VALUE_HELPERS) {
		const fn = (sql as unknown as Record<string, unknown>)[helper];
		if (typeof fn === "function") wrapper[helper] = (...args: unknown[]) => Reflect.apply(fn as (...a: unknown[]) => unknown, sql, args);
	}
	const ALLOWED = new Set<string>(["unsafe", ...SQL_VALUE_HELPERS]);
	return new Proxy(wrapper, {
		get(target, property) {
			if (property === Symbol.toPrimitive) return () => "[object SQL]";
			if (typeof property === "symbol") return property === Symbol.toStringTag ? "SQL" : undefined;
			if (property === "then" || property === "catch" || property === "finally") return undefined;
			if (ALLOWED.has(property)) return Reflect.get(target, property, target);
			if (property === "length" || property === "name") return Reflect.get(target, property, target);
			if (SECRET_PROPS.has(property) || !isFunctionProp(property)) return undefined;
			// Refuse at call time, not access time: Bun/Node probe client methods on a legitimate read (F-3).
			return () => {
				throw new CloudWriteRefused(`the client's ${property} is not available`);
			};
		},
		has(_target, property) {
			return typeof property === "string" && (ALLOWED.has(property) || property === "length" || property === "name");
		},
		ownKeys(target) {
			const own = Reflect.ownKeys(target);
			return own.filter((k) => k === "length" || k === "name" || k === "prototype" || (typeof k === "string" && ALLOWED.has(k)));
		},
		getOwnPropertyDescriptor(target, property) {
			if (typeof property === "string" && (ALLOWED.has(property) || property === "length" || property === "name" || property === "prototype")) return Reflect.getOwnPropertyDescriptor(target, property);
			return undefined;
		},
		getPrototypeOf() {
			return Function.prototype;
		},
		set() {
			throw new CloudWriteRefused("the client is not mutable");
		},
		deleteProperty() {
			throw new CloudWriteRefused("the client is not mutable");
		},
		defineProperty() {
			throw new CloudWriteRefused("the client is not mutable");
		},
	});
}

/** The transport the plane needs: run `work` inside one read-only transaction. */
export interface ReadCopyPort {
	transaction<T>(work: (sql: SQL) => Promise<T>): Promise<T>;
	close(): Promise<void>;
}

/** The live port. Lazy: no connection opens until the first transaction. */
export function sqlReadCopyPort(url: string): ReadCopyPort {
	const options = indexSqlOptions(indexPoolSettingsFromEnv());
	const sql = new SQL(url, { ...options, connection: { ...options.connection, default_transaction_read_only: "on" } });
	return {
		transaction: async <T>(work: (tx: SQL) => Promise<T>): Promise<T> => (await sql.begin("read only", (tx: SQL) => work(tx))) as T,
		close: () => sql.close({ timeout: 1 }),
	};
}

export interface TimescaleCloudOptions {
	port: ReadCopyPort;
	endpointClass: EndpointClass;
	deadlineMs?: number | undefined;
	breaker?: PlaneBreakerSettings | undefined;
	now?: (() => number) | undefined;
	reprobeMs?: number | undefined;
}

export class TimescaleCloudPlane extends CloudPlane {
	private readonly port: ReadCopyPort;

	constructor(options: TimescaleCloudOptions) {
		super({
			...options,
			name: "timescaledb-cloud",
			mode: "enforce",
			// An empty copy answers every read with nothing, which would hide the local rows, so it does not count as up.
			probePort: () =>
				options.port.transaction(async (sql) => {
					const rows: unknown[] = await readOnlySql(sql)`select 1 as present from graph_index limit 1`;
					if (rows.length === 0) throw new Error("the hosted index copy is empty");
				}),
			closePort: () => options.port.close(),
		});
		this.port = options.port;
	}

	/** Runs `work` against only `recentGraphs` (F-4): the sole read ADR 0027 allows from the copy. Any other member throws {@link CloudWriteRefused} at call time. */
	async readIndex<T>(work: (index: Pick<IndexStore, "recentGraphs">) => Promise<T>): Promise<PlaneCallResult<T>> {
		let refused: CloudWriteRefused | null = null;
		const result = await this.read(() =>
			this.port.transaction(async (sql): Promise<T | null> => {
				try {
					const store = new IndexStore("", { sql: readOnlySql(sql) });
					const reader = new Proxy(store, {
						get: (t, p) => (p === "recentGraphs" ? t.recentGraphs.bind(t) : () => { throw new CloudWriteRefused(`the hosted copy allows only recentGraphs, not ${String(p)}`); }),
					}) as Pick<IndexStore, "recentGraphs">;
					return await work(reader);
				} catch (cause) {
					if (!(cause instanceof CloudWriteRefused)) throw cause;
					refused = cause;
					throw cause;
				}
			}),
		);
		if (refused !== null) throw refused;
		return result as PlaneCallResult<T>;
	}
}
