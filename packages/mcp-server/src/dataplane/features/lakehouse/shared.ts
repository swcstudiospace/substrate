/** What the lakehouse features reach outside the engine, and the small helpers they share. */
import type { SQL } from "bun";
import { z } from "zod";
import { type LakehouseSeams, openLakehouse, type OpenedLakehouse } from "../../../iceberg-lakehouse-open.ts";
import { createDatabendClient, type DatabendClient, type DatabendRow } from "../../../planes/databend.ts";
import { escapeSqlString } from "../../../planes/databend-rows.ts";
import { IcebergError } from "../../../planes/iceberg.ts";
import { createSupersetPort, type SupersetPort } from "../../../planes/superset.ts";
import type { FeatureDeps, FeatureId } from "../../engine/types.ts";
import type { BlobSource } from "./scrub.ts";
import { CONTRACT_RELEASE, RELEASED_COLUMNS, type ReleasedColumn } from "./released.ts";

export const F = {
	contracts: "CF-LAKEHOUSE-01",
	receipts: "CF-LAKEHOUSE-02",
	expiry: "CF-LAKEHOUSE-03",
	orphans: "CF-LAKEHOUSE-04",
	periods: "CF-LAKEHOUSE-05",
	erasure: "CF-LAKEHOUSE-06",
	sync: "CF-LAKEHOUSE-07",
	freshness: "CF-LAKEHOUSE-08",
	parity: "CF-LAKEHOUSE-09",
	scrub: "CF-LAKEHOUSE-10",
	drift: "CF-LAKEHOUSE-11",
	storage: "CF-LAKEHOUSE-12",
} as const satisfies Record<string, FeatureId>;

/** Everything a test may replace, each at its real client boundary. */
export interface LakehouseOptions {
	/** The HTTP client of Databend and Superset. */
	readonly fetch?: typeof fetch;
	/** Passed to the lakehouse opener: catalog, bucket, lister. */
	readonly lakehouse?: LakehouseSeams;
	/** Lakehouse, archive and legal-hold settings. Default `process.env`. */
	readonly env?: Record<string, string | undefined>;
	readonly superset?: SupersetPort;
	/** The release being run and the columns it declares. */
	readonly release?: string;
	readonly columns?: readonly ReleasedColumn[];
	/** The content-addressed stores the scrub walks. Default: the artefact store and the ledger archive, as configured. */
	readonly blobSources?: readonly BlobSource[];
	/** Byte budgets by `engine:dataset`. */
	readonly budgets?: Readonly<Record<string, number>>;
}

export class Unavailable extends Error {
	override name = "Unavailable";
}

export interface Warehouse {
	readonly database: string;
	/** Rows of one statement. Rejects with {@link Unavailable}: an unanswered statement is never an empty result. */
	rows(sql: string): Promise<DatabendRow[]>;
}

export interface Ports {
	readonly env: Record<string, string | undefined>;
	readonly release: string;
	readonly columns: readonly ReleasedColumn[];
	readonly budgets: Readonly<Record<string, number>>;
	readonly blobSources: readonly BlobSource[] | null;
	/** Null when no warehouse is configured. */
	warehouse(deps: FeatureDeps): Warehouse | null;
	requireWarehouse(deps: FeatureDeps): Warehouse;
	/** Null while the lakehouse is off; rejects when it is on and cannot be opened. */
	lake(): OpenedLakehouse | null;
	requireLake(): OpenedLakehouse;
	/** A lakehouse that may commit: refused in shadow mode. */
	writableLake(): OpenedLakehouse;
	superset(deps: FeatureDeps): SupersetPort | null;
}

export function createPorts(options: LakehouseOptions = {}): Ports {
	const env = options.env ?? process.env;
	const clients = new WeakMap<FeatureDeps, DatabendClient>();
	let opened: OpenedLakehouse | null = null;
	const warehouse = (deps: FeatureDeps): Warehouse | null => {
		const config = deps.config.databend ?? null;
		if (config === null) return null;
		let client = clients.get(deps);
		if (client === undefined) {
			client = createDatabendClient(config, options.fetch === undefined ? {} : { fetch: options.fetch });
			clients.set(deps, client);
		}
		const open = client;
		return {
			database: config.database,
			async rows(sql) {
				const answer = await open.query(sql);
				if (!answer.ok) throw new Unavailable(`the warehouse did not answer (${answer.reason})`);
				return answer.rows;
			},
		};
	};
	const lake = (): OpenedLakehouse | null => {
		if (opened !== null) return opened;
		const result = openLakehouse(env, options.lakehouse ?? {});
		if (typeof result === "string") throw new Unavailable(result);
		opened = result;
		return result;
	};
	const requireLake = (): OpenedLakehouse => {
		const result = lake();
		if (result === null) throw new Unavailable("the lakehouse is off");
		return result;
	};
	return {
		env,
		get release() {
			return options.release ?? CONTRACT_RELEASE;
		},
		get columns() {
			return options.columns ?? RELEASED_COLUMNS;
		},
		budgets: options.budgets ?? {},
		blobSources: options.blobSources ?? null,
		warehouse,
		requireWarehouse(deps) {
			const found = warehouse(deps);
			if (found === null) throw new Unavailable("no warehouse is configured");
			return found;
		},
		lake,
		requireLake,
		writableLake() {
			const result = requireLake();
			if (!result.commit) throw new Unavailable("the lakehouse is in shadow mode; nothing is committed");
			return result;
		},
		superset(deps) {
			if (options.superset !== undefined) return options.superset;
			const settings = deps.config.superset ?? null;
			return settings === null ? null : createSupersetPort(settings, options.fetch ?? fetch);
		},
	};
}

export function sqlOf(deps: FeatureDeps): SQL {
	if (deps.sql === null) throw new Unavailable("the source database is not configured");
	return deps.sql;
}

/** The source database's clock, to the millisecond. Every watermark and lag is read on this one clock. */
export async function sourceNow(sql: SQL): Promise<string> {
	const [row] = (await sql`select date_trunc('milliseconds', now()) as now`) as { now: string | Date }[];
	if (row === undefined) throw new Unavailable("the source database answered no time");
	return new Date(row.now).toISOString();
}

/** A single-quoted Databend list: `'a', 'b'`. */
export function quotedList(values: Iterable<string>): string {
	return Array.from(values, (value) => `'${escapeSqlString(value)}'`).join(", ");
}

export function why(cause: unknown): string {
	// Only our own errors and the lakehouse's carry messages known to hold no URL or credential.
	if (cause instanceof Unavailable || cause instanceof IcebergError) return cause.message;
	return "a dependency did not answer";
}

/** A guard whose dependency failures become refusals, so nothing moves and the caller learns why. */
export function guarded<C>(check: (context: C) => Promise<string | null> | string | null): (context: C) => Promise<string | null> {
	return async (context) => {
		try {
			return await check(context);
		} catch (cause) {
			return why(cause);
		}
	};
}

/** One computation per key object, so a guard and the data it admits read the same answer. */
export function memo<K extends object, V>(compute: (key: K) => Promise<V>): (key: K) => Promise<V> {
	const seen = new WeakMap<K, Promise<V>>();
	return (key) => {
		let value = seen.get(key);
		if (value === undefined) {
			value = compute(key);
			seen.set(key, value);
		}
		return value;
	};
}

export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;
export const EPOCH = new Date(0).toISOString();

export const NoInput = z.object({}).strict().optional();
export const Instant = z.iso.datetime().max(32);
export const HourStart = Instant.refine((value) => Date.parse(value) % HOUR_MS === 0, "must be the start of a UTC hour").transform((value) => new Date(value).toISOString());
export const Digest = z.string().regex(/^[0-9a-f]{64}$/);
export const hourAfter = (hour: string): string => new Date(Date.parse(hour) + HOUR_MS).toISOString();
export const hourOf = (instant: string | number | Date): string => new Date(Math.floor(new Date(instant).getTime() / HOUR_MS) * HOUR_MS).toISOString();
