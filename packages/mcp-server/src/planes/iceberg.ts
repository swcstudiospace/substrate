/**
 * The Iceberg lakehouse client (v1.19 phase 130, ADR 0026): the REST catalog, and one table's append, read and maintenance over the
 * archive's own `S3Like` bucket port. R2 Data Catalog in production, `infra/iceberg-twin` in a twin, a fake in tests.
 *
 * Rules:
 * - Iceberg is a derived copy. The ledger and the bucket archive stay the record, and nothing reads this to decide a write to them.
 * - A batch is one snapshot. Its key and content digest are committed with it as a table property, so a repeat of the same batch is
 *   `present`, a different batch under a used key is refused, and expiry or compaction does not forget either.
 * - A commit asserts the table's current snapshot, so a concurrent writer loses with `conflict` and the rerun decides again.
 * - Objects are written before the commit that names them. A failed commit leaves unreferenced objects, never a table that names a
 *   missing one. Nothing here deletes an object: the data plane's orphan collection does, from {@link Lakehouse.references}.
 * - Errors carry a rule and a fixed phrase: no URL, bucket, token or response text.
 */
import { createHash, randomUUID } from "node:crypto";
import type { S3Like } from "../blob-store-s3.ts";
import { canonicalJson } from "../event.ts";
import { type AvroField, type AvroRecord, type AvroSchema, type Column, type ColumnType, type Row, decodeAvro, decodeParquet, encodeAvro, encodeParquet } from "./iceberg-format.ts";
import { type IcebergTable, schemaDiffProblem } from "./iceberg-schema.ts";
import { type PlaneMode, PlaneConfigError, parsePlaneMode, parsePlaneUrl } from "./plane-kit.ts";

export type IcebergRule = "unavailable" | "conflict" | "schema" | "batch" | "unsupported" | "storage";

export class IcebergError extends Error {
	override name = "IcebergError";
	readonly rule: IcebergRule;
	/** The catalog's HTTP status, when it answered one. */
	readonly status: number | undefined;
	constructor(rule: IcebergRule, message: string, status?: number) {
		super(message);
		this.rule = rule;
		this.status = status;
	}
}

/** `off` opens nothing. `shadow` reads and plans, and commits nothing. `enforce` commits. */
export interface IcebergSettings {
	mode: PlaneMode;
	catalogUrl: string | null;
	warehouse: string | null;
}

/** A catalog URL with its path kept, by the plane URL rule. Credentials, a query or a fragment are refused. */
function parseCatalogUrl(raw: string | undefined): string {
	const origin = parsePlaneUrl("SUBSTRATE_ICEBERG_CATALOG_URL", raw);
	const url = new URL((raw ?? "").trim());
	if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") throw new PlaneConfigError("SUBSTRATE_ICEBERG_CATALOG_URL must hold no credentials, query or fragment");
	return `${origin}${url.pathname.replace(/\/+$/, "")}`;
}

/** Throws {@link PlaneConfigError} naming the variable only. Off reads neither of the others. */
export function loadIcebergSettings(env: Record<string, string | undefined>): IcebergSettings {
	const mode = parsePlaneMode("SUBSTRATE_ICEBERG", env.SUBSTRATE_ICEBERG);
	if (mode === "off") return { mode, catalogUrl: null, warehouse: null };
	return { mode, catalogUrl: parseCatalogUrl(env.SUBSTRATE_ICEBERG_CATALOG_URL), warehouse: env.SUBSTRATE_ICEBERG_WAREHOUSE?.trim() || null };
}

// ---------------------------------------------------------------------------------------------------------------------
// The REST catalog

interface Json {
	[key: string]: unknown;
}
const isJson = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const listOfJson = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isJson) : []);

/** A snapshot id is 64 bits wide. It is text in here, read from the JSON source and written back as a bare number. */
const parseWide = (body: string): unknown =>
	JSON.parse(body, (_key: string, value: unknown, context?: { source?: string }) => (typeof value === "number" && !Number.isSafeInteger(value) && context?.source !== undefined && /^-?\d+$/.test(context.source) ? context.source : value));
const wide = (id: string): string => `\u0001${id}`;
const stringifyWide = (value: unknown): string => JSON.stringify(value).replace(/"\\u0001(-?\d+)"/g, "$1");

export interface Snapshot {
	readonly id: string;
	readonly sequence: number;
	readonly timestampMs: number;
	readonly manifestList: string;
	readonly operation: string;
}

export interface TableState {
	readonly uuid: string;
	readonly location: string;
	readonly sequence: number;
	readonly schemaId: number;
	readonly columns: readonly Column[];
	readonly currentId: string | null;
	readonly snapshots: readonly Snapshot[];
	/** Snapshots a branch or tag other than `main` holds: never expired here. */
	readonly pinned: ReadonlySet<string>;
	readonly properties: Readonly<Record<string, string>>;
}

const TYPES: readonly ColumnType[] = ["string", "long", "timestamptz"];

function tableState(body: unknown): TableState {
	const meta = isJson(body) && isJson(body.metadata) ? body.metadata : null;
	const unsupported = (what: string): IcebergError => new IcebergError("unsupported", `the catalog's table ${what}`);
	if (meta === null || typeof meta["table-uuid"] !== "string" || typeof meta.location !== "string") throw unsupported("metadata is not readable");
	if (meta["format-version"] !== 2) throw unsupported("is not format version 2");
	if (listOfJson(meta["partition-specs"]).some((spec) => listOfJson(spec.fields).length > 0)) throw unsupported("is partitioned");
	const schemaId = Number(meta["current-schema-id"] ?? 0);
	const schema = listOfJson(meta.schemas).find((entry) => entry["schema-id"] === schemaId);
	const current = meta["current-snapshot-id"];
	return {
		uuid: meta["table-uuid"],
		location: meta.location.replace(/\/+$/, ""),
		sequence: Number(meta["last-sequence-number"] ?? 0),
		schemaId,
		columns: listOfJson(schema?.fields).map((field) => {
			const type = TYPES.find((known) => known === field.type);
			if (type === undefined) throw unsupported("has a column type the substrate does not write");
			return { id: Number(field.id), name: String(field.name), type, required: field.required === true };
		}),
		currentId: current === undefined || current === null || Number(current) === -1 ? null : String(current),
		snapshots: listOfJson(meta.snapshots).map((snapshot) => ({ id: String(snapshot["snapshot-id"]), sequence: Number(snapshot["sequence-number"] ?? 0), timestampMs: Number(snapshot["timestamp-ms"]), manifestList: String(snapshot["manifest-list"]), operation: isJson(snapshot.summary) ? String(snapshot.summary.operation) : "" })),
		pinned: new Set(Object.entries(isJson(meta.refs) ? meta.refs : {}).flatMap(([name, ref]) => (name !== "main" && isJson(ref) ? [String(ref["snapshot-id"])] : []))),
		properties: Object.fromEntries(Object.entries(isJson(meta.properties) ? meta.properties : {}).map(([key, value]) => [key, String(value)])),
	};
}

/** What a table needs from a catalog. The REST client and the test fake both implement it. */
export interface IcebergCatalog {
	/** Resolves when the catalog answered its configuration call. */
	probe(): Promise<void>;
	/** The table, or null when the catalog has none of that name. */
	load(table: string): Promise<TableState | null>;
	create(table: IcebergTable): Promise<TableState>;
	/** Applies `updates` if every requirement holds; `conflict` when one does not. */
	commit(table: string, requirements: readonly Json[], updates: readonly Json[]): Promise<void>;
}

const CALL_MS = 30_000;

export interface RestCatalogOptions {
	url: string;
	warehouse: string | null;
	/** Sent as a bearer token when set. A provider is asked instead when one is given, so a minted token can be refreshed. */
	token?: string | undefined;
	tokenProvider?: (() => Promise<string>) | undefined;
	namespace?: string | undefined;
	fetchImpl?: typeof fetch | undefined;
}

/** The schema as Iceberg's JSON, for a create and for a manifest's header. */
const schemaJson = (columns: readonly Column[], id: number): Json => ({ type: "struct", "schema-id": id, fields: columns.map(({ id: field, name, type, required }) => ({ id: field, name, required, type })) });

export function createRestCatalog(options: RestCatalogOptions): IcebergCatalog {
	const fetchImpl = options.fetchImpl ?? fetch;
	const namespace = options.namespace ?? "substrate";
	let base: Promise<string> | null = null;

	const call = async (method: "GET" | "POST", url: string, body?: unknown): Promise<{ status: number; body: unknown }> => {
		let response: Response;
		let payload: string;
		try {
			const headers: Record<string, string> = { accept: "application/json" };
			if (body !== undefined) headers["content-type"] = "application/json";
			const token = options.tokenProvider !== undefined ? await options.tokenProvider() : options.token;
			if (token !== undefined) headers.authorization = `Bearer ${token}`;
			response = await fetchImpl(url, { method, headers, redirect: "error", signal: AbortSignal.timeout(CALL_MS), ...(body === undefined ? {} : { body: stringifyWide(body) }) });
			payload = await response.text();
		} catch (cause) {
			if (cause instanceof IcebergError) throw cause;
			throw new IcebergError("unavailable", "the Iceberg catalog did not answer");
		}
		if (!response.ok) return { status: response.status, body: null };
		try {
			return { status: response.status, body: payload === "" ? null : parseWide(payload) };
		} catch {
			throw new IcebergError("unavailable", "the Iceberg catalog answered with something that is not JSON");
		}
	};
	const refuse = (status: number): never => {
		throw new IcebergError("unavailable", `the Iceberg catalog answered http ${status}`, status);
	};
	/** `/v1/<prefix>`: the catalog names its prefix once, in the configuration answer. A failed answer is not remembered. */
	const root = (): Promise<string> => {
		base ??= (async () => {
			const answer = await call("GET", `${options.url}/v1/config${options.warehouse === null ? "" : `?warehouse=${encodeURIComponent(options.warehouse)}`}`);
			if (!isJson(answer.body)) return refuse(answer.status);
			const { overrides, defaults } = answer.body;
			const prefix = (isJson(overrides) ? overrides.prefix : undefined) ?? (isJson(defaults) ? defaults.prefix : undefined);
			return `${options.url}/v1${typeof prefix === "string" && prefix !== "" ? `/${prefix.split("/").map(encodeURIComponent).join("/")}` : ""}`;
		})().catch((cause: unknown) => {
			base = null;
			throw cause;
		});
		return base;
	};
	const tables = async (): Promise<string> => `${await root()}/namespaces/${encodeURIComponent(namespace)}/tables`;
	const load = async (table: string): Promise<TableState | null> => {
		const answer = await call("GET", `${await tables()}/${encodeURIComponent(table)}`);
		if (answer.status === 404) return null;
		return answer.body === null ? refuse(answer.status) : tableState(answer.body);
	};
	return {
		async probe() {
			base = null;
			await root();
		},
		load,
		async create(table) {
			const made = await call("POST", `${await root()}/namespaces`, { namespace: [namespace], properties: {} });
			if (made.body === null && made.status !== 409) refuse(made.status);
			const answer = await call("POST", await tables(), { name: table.name, schema: schemaJson(table.columns, 0), "partition-spec": { "spec-id": 0, fields: [] }, "write-order": { "order-id": 0, fields: [] }, "stage-create": false, properties: { "format-version": "2" } });
			if (answer.body !== null) return tableState(answer.body);
			// 409: another writer made it first.
			return (answer.status === 409 ? await load(table.name) : null) ?? refuse(answer.status);
		},
		async commit(table, requirements, updates) {
			const answer = await call("POST", `${await tables()}/${encodeURIComponent(table)}`, { requirements, updates });
			if (answer.status === 409) throw new IcebergError("conflict", `another writer changed ${table} first; nothing was committed, run again`);
			// After a 5xx the commit may or may not stand. The batch property answers that on the next run.
			if (answer.status >= 400) refuse(answer.status);
		},
	};
}

// ---------------------------------------------------------------------------------------------------------------------
// Manifests

const optional = (type: AvroSchema): AvroSchema => ["null", type];
const field = (id: number, name: string, type: AvroSchema): AvroField => ({ name, type, "field-id": id, ...(Array.isArray(type) ? { default: null } : {}) });
const pairs = (key: number, value: number, of: AvroSchema): AvroSchema =>
	optional({ type: "array", logicalType: "map", items: { type: "record", name: `k${key}_v${value}`, fields: [field(key, "key", "int"), field(value, "value", of)] } });

const MANIFEST_ENTRY: AvroSchema = {
	type: "record",
	name: "manifest_entry",
	fields: [
		field(0, "status", "int"),
		field(1, "snapshot_id", optional("long")),
		field(3, "sequence_number", optional("long")),
		field(4, "file_sequence_number", optional("long")),
		field(2, "data_file", {
			type: "record",
			name: "r2",
			fields: [
				field(134, "content", "int"),
				field(100, "file_path", "string"),
				field(101, "file_format", "string"),
				field(102, "partition", { type: "record", name: "r102", fields: [] }),
				field(103, "record_count", "long"),
				field(104, "file_size_in_bytes", "long"),
				// Written as null: some readers resolve these columns by position in the specification's schema and fail without them.
				field(108, "column_sizes", pairs(117, 118, "long")),
				field(109, "value_counts", pairs(119, 120, "long")),
				field(110, "null_value_counts", pairs(121, 122, "long")),
				field(137, "nan_value_counts", pairs(138, 139, "long")),
				field(125, "lower_bounds", pairs(126, 127, "bytes")),
				field(128, "upper_bounds", pairs(129, 130, "bytes")),
				field(131, "key_metadata", optional("bytes")),
				field(132, "split_offsets", optional({ type: "array", items: "long", "element-id": 133 })),
				field(135, "equality_ids", optional({ type: "array", items: "int", "element-id": 136 })),
				field(140, "sort_order_id", optional("int")),
			],
		}),
	],
};

const MANIFEST_FILE: AvroSchema = {
	type: "record",
	name: "manifest_file",
	fields: [
		field(500, "manifest_path", "string"),
		field(501, "manifest_length", "long"),
		field(502, "partition_spec_id", "int"),
		field(517, "content", "int"),
		field(515, "sequence_number", "long"),
		field(516, "min_sequence_number", "long"),
		field(503, "added_snapshot_id", "long"),
		field(504, "added_files_count", "int"),
		field(505, "existing_files_count", "int"),
		field(506, "deleted_files_count", "int"),
		field(512, "added_rows_count", "long"),
		field(513, "existing_rows_count", "long"),
		field(514, "deleted_rows_count", "long"),
		field(507, "partitions", optional({ type: "array", "element-id": 508, items: { type: "record", name: "r508", fields: [field(509, "contains_null", "boolean"), field(518, "contains_nan", optional("boolean")), field(510, "lower_bound", optional("bytes")), field(511, "upper_bound", optional("bytes"))] } })),
		field(519, "key_metadata", optional("bytes")),
	],
};

const EXISTING = 0;
const ADDED = 1;
const DELETED = 2;

/** One live data file, with the inheritance of a manifest entry already resolved. */
interface DataFile {
	readonly path: string;
	readonly rows: number;
	readonly bytes: number;
	readonly record: AvroRecord;
	readonly snapshotId: unknown;
	readonly sequence: unknown;
	readonly fileSequence: unknown;
}

const dataFileOf = (entry: AvroRecord): AvroRecord => {
	const record = entry["2"];
	if (typeof record !== "object" || record === null) throw new IcebergError("unsupported", "a manifest entry names no data file");
	return record as AvroRecord;
};

// ---------------------------------------------------------------------------------------------------------------------
// Tables

export interface LakehouseOptions {
	catalog: IcebergCatalog;
	/** The bucket port the archive uses, and the bucket's name: a table outside that bucket is refused. */
	store: S3Like;
	bucket: string;
	now?: (() => number) | undefined;
}

export type AppendOutcome = { readonly state: "committed" | "present" | "planned"; readonly rows: number };

/** The property that records one committed batch. */
export const batchProperty = (key: string): string => `substrate.batch.${key}`;
const digestOf = (rows: readonly Row[]): string => createHash("sha256").update(canonicalJson(rows)).digest("hex");
/** 53 random bits, never zero: unique enough for one table, and exact in every JSON reader. */
const newSnapshotId = (): string => String(((crypto.getRandomValues(new BigUint64Array(1))[0] ?? 0n) >> 11n) | 1n);

/** Snapshots older than this are expired, but never the newest {@link KEEP_SNAPSHOTS}. */
export const SNAPSHOT_MAX_AGE_MS = 7 * 86_400_000;
export const KEEP_SNAPSHOTS = 5;
/** Files under this size are compacted together, up to it, once there are at least {@link COMPACT_MIN_FILES}. */
export const COMPACT_TARGET_BYTES = 64 * 1024 * 1024;
export const COMPACT_MIN_FILES = 8;

export interface MaintenancePlan {
	readonly table: string;
	readonly snapshots: number;
	/** Snapshot ids that expire, oldest first. */
	readonly expire: readonly string[];
	/** Data files that one new file replaces; empty when nothing is worth rewriting. */
	readonly compact: readonly string[];
	/** Objects only the expiring snapshots name. Listed for the operator; never deleted here. */
	readonly unreferenced: readonly string[];
}

/** What a table's retained snapshots name, as bucket keys. */
export interface TableReferences {
	/** The table's own key prefix, with a trailing `/`. */
	readonly prefix: string;
	/** Every manifest list, manifest and data file some retained snapshot names. */
	readonly keys: ReadonlySet<string>;
	/** Bytes of the current snapshot's data files. */
	readonly liveBytes: number;
}

export interface SnapshotRows {
	readonly snapshotId: string;
	readonly timestampMs: number;
	readonly rows: readonly Row[];
}

export class Lakehouse {
	private readonly catalog: IcebergCatalog;
	private readonly store: S3Like;
	private readonly root: string;
	private readonly now: () => number;

	constructor(options: LakehouseOptions) {
		this.catalog = options.catalog;
		this.store = options.store;
		this.root = `s3://${options.bucket}/`;
		this.now = options.now ?? Date.now;
	}

	/** Resolves when the catalog and the bucket both answered. Reads only: the bucket is asked whether one key exists. */
	async health(): Promise<void> {
		await this.catalog.probe();
		await this.storage(() => this.store.exists("substrate-health"));
	}

	private async storage<T>(work: () => Promise<T>): Promise<T> {
		try {
			return await work();
		} catch {
			throw new IcebergError("storage", "the lakehouse bucket did not answer");
		}
	}

	private key(uri: string): string {
		if (!uri.startsWith(this.root)) throw new IcebergError("unsupported", "a table object is outside the configured bucket");
		return uri.slice(this.root.length);
	}

	private async read(uri: string): Promise<Uint8Array> {
		const key = this.key(uri);
		return this.storage(async () => new Uint8Array(await this.store.file(key).arrayBuffer()));
	}

	private async write(uri: string, bytes: Uint8Array): Promise<void> {
		const key = this.key(uri);
		await this.storage(() => this.store.write(key, bytes));
	}

	/** The live table, or null. Refused when its columns are not the ones this release writes. */
	async table(table: IcebergTable): Promise<TableState | null> {
		const state = await this.catalog.load(table.name);
		return state === null ? null : this.checked(table, state);
	}

	private checked(table: IcebergTable, state: TableState): TableState {
		const problem = schemaDiffProblem(state.columns, table.columns) ?? (state.columns.length === table.columns.length ? null : "this release adds a column the live table does not have yet");
		if (problem !== null) throw new IcebergError("schema", `the live ${table.name} table does not match this release: ${problem}`);
		return state;
	}

	private snapshotOf(state: TableState): Snapshot | null {
		if (state.currentId === null) return null;
		const snapshot = state.snapshots.find(({ id }) => id === state.currentId);
		if (snapshot === undefined) throw new IcebergError("unsupported", "the table's current snapshot is not in its metadata");
		return snapshot;
	}

	private async manifests(snapshot: Snapshot): Promise<AvroRecord[]> {
		return decodeAvro(await this.read(snapshot.manifestList));
	}

	private async filesOf(manifest: AvroRecord): Promise<DataFile[]> {
		if (Number(manifest["517"] ?? 0) !== 0) throw new IcebergError("unsupported", "the table has delete files, which the substrate never writes");
		const entries = decodeAvro(await this.read(String(manifest["500"])));
		return entries
			.filter((entry) => entry["0"] !== DELETED)
			.map((entry) => {
				const record = dataFileOf(entry);
				return { path: String(record["100"]), rows: Number(record["103"]), bytes: Number(record["104"]), record, snapshotId: entry["1"] ?? manifest["503"], sequence: entry["3"] ?? manifest["515"], fileSequence: entry["4"] ?? manifest["515"] };
			});
	}

	private async liveFiles(state: TableState): Promise<DataFile[]> {
		const snapshot = this.snapshotOf(state);
		const files: DataFile[] = [];
		if (snapshot !== null) for (const manifest of await this.manifests(snapshot)) files.push(...(await this.filesOf(manifest)));
		return files;
	}

	/** The current snapshot's rows, one data file at a time. A batch is never split over two files. */
	async *batches(table: IcebergTable): AsyncGenerator<Row[]> {
		const state = await this.table(table);
		if (state !== null) for (const file of await this.liveFiles(state)) yield await this.rowsOf(table, file);
	}

	/** Every retained snapshot's rows, one data file at a time. A file two snapshots share is read once and yielded for each. */
	async *history(table: IcebergTable): AsyncGenerator<SnapshotRows> {
		const state = await this.table(table);
		if (state === null) return;
		const cache = new Map<string, Row[]>();
		for (const snapshot of state.snapshots) {
			for (const manifest of await this.manifests(snapshot)) {
				for (const file of await this.filesOf(manifest)) {
					const rows = cache.get(file.path) ?? (await this.rowsOf(table, file));
					cache.set(file.path, rows);
					yield { snapshotId: snapshot.id, timestampMs: snapshot.timestampMs, rows };
				}
			}
		}
	}

	/** Null while the catalog has no such table. Any unreadable object rejects: a partial set would name live objects as orphans. */
	async references(table: IcebergTable): Promise<TableReferences | null> {
		const state = await this.table(table);
		if (state === null) return null;
		const keys = new Set<string>();
		let liveBytes = 0;
		for (const snapshot of state.snapshots) {
			keys.add(this.key(snapshot.manifestList));
			for (const manifest of await this.manifests(snapshot)) {
				const path = this.key(String(manifest["500"]));
				if (keys.has(path) && snapshot.id !== state.currentId) continue;
				keys.add(path);
				for (const file of await this.filesOf(manifest)) {
					keys.add(this.key(file.path));
					if (snapshot.id === state.currentId) liveBytes += file.bytes;
				}
			}
		}
		return { prefix: `${this.key(state.location)}/`, keys, liveBytes };
	}

	/**
	 * Rows `drop` answers true for leave the current snapshot and `add` joins it, as one `replace` snapshot recorded under `key`.
	 * Files holding no dropped row are kept as they are. A repeat of the same `key` and rows is `present`.
	 */
	async rewrite(table: IcebergTable, key: string, drop: (row: Row) => boolean, add: readonly Row[], options: { readonly commit: boolean }): Promise<AppendOutcome> {
		const digest = digestOf(add);
		const known = await this.table(table);
		if (known?.properties[batchProperty(key)] === digest) return { state: "present", rows: add.length };
		const files = known === null ? [] : await this.liveFiles(known);
		const touched = new Set<string>();
		const kept: Row[] = [];
		for (const file of files) {
			const rows = await this.rowsOf(table, file);
			if (!rows.some(drop)) continue;
			touched.add(file.path);
			for (const row of rows) if (!drop(row)) kept.push(row);
		}
		for (const row of add) kept.push(row);
		if (touched.size === 0 && kept.length === 0) return { state: "present", rows: 0 };
		const bytes = kept.length === 0 ? null : encodeParquet(table.columns, kept);
		if (!options.commit) return { state: "planned", rows: add.length };
		const state = known ?? this.checked(table, await this.catalog.create(table));
		const merged = bytes === null ? null : await this.putDataFile(state, kept.length, bytes);
		await this.commitSnapshot(table, state, {
			operation: "replace",
			entries: [...(merged === null ? [] : [{ status: ADDED, record: merged }]), ...files.map((file) => ({ status: touched.has(file.path) ? DELETED : EXISTING, record: file.record, from: file }))],
			carried: [],
			properties: { [batchProperty(key)]: digest },
		});
		return { state: "committed", rows: add.length };
	}

	private async rowsOf(table: IcebergTable, file: DataFile): Promise<Row[]> {
		const rows = decodeParquet(table.columns, await this.read(file.path));
		if (rows.length !== file.rows) throw new IcebergError("unsupported", `a data file of ${table.name} holds ${rows.length} rows where its manifest records ${file.rows}`);
		return rows;
	}

	/**
	 * Adds `rows` as one snapshot under `key`. `commit: false` stops before anything is created or written and answers `planned`.
	 * An empty batch writes nothing.
	 */
	async append(table: IcebergTable, key: string, rows: readonly Row[], options: { readonly commit: boolean }): Promise<AppendOutcome> {
		if (rows.length === 0) return { state: "present", rows: 0 };
		const digest = digestOf(rows);
		const known = await this.table(table);
		const before = known?.properties[batchProperty(key)];
		if (before === digest) return { state: "present", rows: rows.length };
		if (before !== undefined) throw new IcebergError("batch", `batch ${key} is already in ${table.name} with other content; nothing was written`);
		// Encoding first proves the rows fit the columns, so a plan fails where the commit would.
		const bytes = encodeParquet(table.columns, rows);
		if (!options.commit) return { state: "planned", rows: rows.length };
		const state = known ?? this.checked(table, await this.catalog.create(table));
		const parent = this.snapshotOf(state);
		const added = await this.putDataFile(state, rows.length, bytes);
		await this.commitSnapshot(table, state, {
			operation: "append",
			entries: [{ status: ADDED, record: added }],
			carried: parent === null ? [] : await this.manifests(parent),
			properties: { [batchProperty(key)]: digest },
		});
		return { state: "committed", rows: rows.length };
	}

	private async putDataFile(state: TableState, rows: number, bytes: Uint8Array): Promise<AvroRecord> {
		const path = `${state.location}/data/${randomUUID()}.parquet`;
		await this.write(path, bytes);
		return { "134": 0, "100": path, "101": "PARQUET", "102": {}, "103": rows, "104": bytes.byteLength };
	}

	private async commitSnapshot(
		table: IcebergTable,
		state: TableState,
		change: { operation: "append" | "replace"; entries: readonly { status: number; record: AvroRecord; from?: DataFile }[]; carried: readonly AvroRecord[]; properties: Readonly<Record<string, string>> },
	): Promise<void> {
		const id = newSnapshotId();
		const sequence = state.sequence + 1;
		const tally = (status: number): { files: number; rows: number } => {
			const of = change.entries.filter((entry) => entry.status === status);
			return { files: of.length, rows: of.reduce((sum, entry) => sum + Number(entry.record["103"]), 0) };
		};
		const [existing, added, deleted] = [tally(EXISTING), tally(ADDED), tally(DELETED)];
		// An added entry inherits its numbers from the manifest list; the others keep the file's own.
		const entries = change.entries.map(({ status, record, from }) => ({ "0": status, "1": status === EXISTING ? from?.snapshotId : BigInt(id), "3": from?.sequence ?? null, "4": from?.fileSequence ?? null, "2": record }));
		const manifest = encodeAvro(MANIFEST_ENTRY, entries, { schema: JSON.stringify(schemaJson(state.columns, state.schemaId)), "schema-id": String(state.schemaId), "partition-spec": "[]", "partition-spec-id": "0", "format-version": "2", content: "data" });
		const manifestPath = `${state.location}/metadata/${randomUUID()}-m0.avro`;
		await this.write(manifestPath, manifest);
		const oldest = change.entries.reduce((min, { from }) => Math.min(min, from === undefined ? sequence : Number(from.sequence)), sequence);
		const listed: AvroRecord = {
			"500": manifestPath,
			"501": manifest.byteLength,
			"502": 0,
			"517": 0,
			"515": sequence,
			"516": oldest,
			"503": BigInt(id),
			"504": added.files,
			"505": existing.files,
			"506": deleted.files,
			"512": added.rows,
			"513": existing.rows,
			"514": deleted.rows,
			"507": null,
			"519": null,
		};
		const listPath = `${state.location}/metadata/snap-${id}-${randomUUID()}.avro`;
		await this.write(listPath, encodeAvro(MANIFEST_FILE, [...change.carried, listed], { "snapshot-id": id, "parent-snapshot-id": state.currentId ?? "null", "sequence-number": String(sequence), "format-version": "2" }));
		const carriedRows = change.carried.reduce((sum, m) => sum + Number(m["512"]) + Number(m["513"]), 0);
		const carriedFiles = change.carried.reduce((sum, m) => sum + Number(m["504"]) + Number(m["505"]), 0);
		const snapshot = {
			"snapshot-id": wide(id),
			...(state.currentId === null ? {} : { "parent-snapshot-id": wide(state.currentId) }),
			"sequence-number": sequence,
			"timestamp-ms": this.now(),
			"manifest-list": listPath,
			"schema-id": state.schemaId,
			summary: {
				operation: change.operation,
				"added-data-files": String(added.files),
				"added-records": String(added.rows),
				"deleted-data-files": String(deleted.files),
				"deleted-records": String(deleted.rows),
				"total-data-files": String(carriedFiles + existing.files + added.files),
				"total-records": String(carriedRows + existing.rows + added.rows),
			},
		};
		await this.catalog.commit(
			table.name,
			[
				{ type: "assert-table-uuid", uuid: state.uuid },
				{ type: "assert-ref-snapshot-id", ref: "main", "snapshot-id": state.currentId === null ? null : wide(state.currentId) },
			],
			[
				{ action: "add-snapshot", snapshot },
				{ action: "set-snapshot-ref", "ref-name": "main", type: "branch", "snapshot-id": wide(id) },
				...(Object.keys(change.properties).length === 0 ? [] : [{ action: "set-properties", updates: change.properties }]),
			],
		);
	}

	/** What maintenance would do to `table` now. Reads only. */
	async planMaintenance(table: IcebergTable): Promise<MaintenancePlan> {
		const state = await this.table(table);
		if (state === null) return { table: table.name, snapshots: 0, expire: [], compact: [], unreferenced: [] };
		const newestFirst = [...state.snapshots].sort((a, b) => b.sequence - a.sequence);
		const cutoff = this.now() - SNAPSHOT_MAX_AGE_MS;
		const expiring = newestFirst.filter((snapshot, i) => i >= KEEP_SNAPSHOTS && snapshot.timestampMs < cutoff && snapshot.id !== state.currentId && !state.pinned.has(snapshot.id)).reverse();
		return { table: table.name, snapshots: state.snapshots.length, expire: expiring.map(({ id }) => id), compact: this.pickCompaction(await this.liveFiles(state)).map(({ path }) => path), unreferenced: await this.onlyIn(state, expiring) };
	}

	private pickCompaction(files: readonly DataFile[]): DataFile[] {
		const picked: DataFile[] = [];
		let bytes = 0;
		for (const file of files) {
			if (bytes + file.bytes > COMPACT_TARGET_BYTES) continue;
			picked.push(file);
			bytes += file.bytes;
		}
		return picked.length >= COMPACT_MIN_FILES ? picked : [];
	}

	private async onlyIn(state: TableState, expiring: readonly Snapshot[]): Promise<string[]> {
		if (expiring.length === 0) return [];
		const manifestFiles = new Map<string, string[]>();
		const reach = async (snapshots: readonly Snapshot[]): Promise<Set<string>> => {
			const seen = new Set<string>();
			for (const snapshot of snapshots) {
				seen.add(snapshot.manifestList);
				for (const manifest of await this.manifests(snapshot)) {
					const path = String(manifest["500"]);
					const files = manifestFiles.get(path) ?? (await this.filesOf(manifest)).map((file) => file.path);
					manifestFiles.set(path, files);
					for (const each of [path, ...files]) seen.add(each);
				}
			}
			return seen;
		};
		const gone = new Set(expiring);
		const kept = await reach(state.snapshots.filter((snapshot) => !gone.has(snapshot)));
		return [...(await reach(expiring))].filter((path) => !kept.has(path)).sort();
	}

	/** Applies a fresh plan: compaction as one `replace` snapshot, then expiry of the planned snapshots. No object is deleted. */
	async applyMaintenance(table: IcebergTable): Promise<MaintenancePlan> {
		const plan = await this.planMaintenance(table);
		if (plan.compact.length > 0) {
			const state = await this.table(table);
			const files = state === null ? [] : await this.liveFiles(state);
			const picked = new Set(plan.compact);
			if (state === null || files.filter(({ path }) => picked.has(path)).length !== picked.size) throw new IcebergError("conflict", `another writer changed ${table.name} first; nothing was committed, run again`);
			const rows: Row[] = [];
			for (const file of files) if (picked.has(file.path)) for (const row of await this.rowsOf(table, file)) rows.push(row);
			const merged = await this.putDataFile(state, rows.length, encodeParquet(table.columns, rows));
			await this.commitSnapshot(table, state, {
				operation: "replace",
				entries: [{ status: ADDED, record: merged }, ...files.map((file) => ({ status: picked.has(file.path) ? DELETED : EXISTING, record: file.record, from: file }))],
				carried: [],
				properties: {},
			});
		}
		if (plan.expire.length > 0) {
			const state = await this.table(table);
			if (state !== null) await this.catalog.commit(table.name, [{ type: "assert-table-uuid", uuid: state.uuid }], [{ action: "remove-snapshots", "snapshot-ids": plan.expire.map(wide) }]);
		}
		return plan;
	}
}
