/**
 * The lakehouse of an environment, for the operator commands (`scripts/iceberg-lakehouse.ts`, `check:resources`): the REST catalog
 * over the archive's own bucket — Cloudflare R2 as first built, or the estate's Polaris catalog and its warehouse bucket while
 * the `SUBSTRATE_ICEBERG_CLIENT_ID` settings are present (D6). The server never calls this.
 */
import type { S3Like } from "./blob-store-s3.ts";
import { normalizePrefix, S3BlobStore } from "./blob-store-s3.ts";
import { loadConfig, loadFabricDataplaneSettings } from "./config.ts";
import { GreptimeClient } from "./greptime.ts";
import { type PeriodArchivePorts, PeriodReadError } from "./ledger-period-archive.ts";
import { S3ArchiveObjectStore } from "./ledger-period-archive-s3.ts";
import { createPolarisS3Client, loadPolarisSettings, PolarisTokenSource } from "./iceberg-lakehouse-polaris.ts";
import { createRestCatalog, type IcebergCatalog, Lakehouse, loadIcebergSettings } from "./planes/iceberg.ts";
import { createR2Client } from "./r2.ts";

/** Test seams. Production uses the live clients. */
export interface LakehouseSeams {
	readonly catalog?: IcebergCatalog | undefined;
	readonly store?: S3Like | undefined;
	readonly fetchImpl?: typeof fetch | undefined;
	readonly now?: (() => number) | undefined;
	readonly ledger?: HoursReader | undefined;
	readonly list?: ObjectLister | undefined;
}

/** Every object under a prefix of the lakehouse bucket. Rejects rather than answer a partial listing. */
export type ObjectLister = (prefix: string) => Promise<{ readonly key: string; readonly bytes: number }[]>;

/** The most pages of 1,000 keys one listing reads; a longer prefix rejects. */
const MAX_LIST_PAGES = 1_000;

function bucketLister(client: Bun.S3Client): ObjectLister {
	return async (prefix) => {
		const objects: { key: string; bytes: number }[] = [];
		let startAfter: string | undefined;
		for (let page = 0; page < MAX_LIST_PAGES; page++) {
			const answer = await client.list({ prefix, maxKeys: 1_000, ...(startAfter === undefined ? {} : { startAfter }) });
			const contents = answer.contents ?? [];
			for (const object of contents) objects.push({ key: object.key, bytes: object.size ?? 0 });
			if (answer.isTruncated !== true) return objects;
			const last = contents.at(-1)?.key;
			if (last === undefined) throw new Error("the lakehouse bucket answered a truncated listing with no key to continue from");
			startAfter = last;
		}
		throw new Error("the lakehouse prefix holds more objects than one listing reads");
	};
}

/** The one ledger read `write-hours` makes: the anchored hours of a window. */
export type HoursReader = Pick<GreptimeClient, "anchorsBetween">;

export interface OpenedHours {
	/** The devnet RPC URL the guard passed. */
	readonly rpcUrl: string;
	readonly ledger: HoursReader;
}

/**
 * The anchored-hours reader of an environment; a string when `SOLANA_RPC_URL` is refused (checked first, so nothing is read) or
 * `GREPTIME_URL` is unset. Nothing is sent: the ledger is first asked by the caller.
 */
export function openHours(env: Record<string, string | undefined>, seams: LakehouseSeams = {}): OpenedHours | string {
	const config = loadConfig(env);
	if (config.solana.problem !== null) return config.solana.problem;
	const ledger = seams.ledger ?? (config.greptime ? new GreptimeClient(config.greptime, { ledger: config.ledger }) : null);
	if (ledger === null) return "GREPTIME_URL is not set; this command reads the ledger's anchored hours";
	return { rpcUrl: config.solana.rpcUrl, ledger };
}

export interface OpenedLakehouse {
	/** `enforce`: writes commit. `shadow`: they are only planned. */
	readonly commit: boolean;
	readonly lake: Lakehouse;
	readonly archive: PeriodArchivePorts;
	/** The bucket the tables live in: what orphan collection deletes from. */
	readonly store: S3Like;
	/** Null when the bucket client was injected without a lister. */
	readonly list: ObjectLister | null;
}

/**
 * Null while `SUBSTRATE_ICEBERG` is off; a string when a setting the lakehouse needs is unset (it names the variable only). A bad
 * value throws `PlaneConfigError` or `ConfigError`. Nothing is sent: the catalog and bucket are first asked by the caller.
 */
export function openLakehouse(env: Record<string, string | undefined>, seams: LakehouseSeams = {}): OpenedLakehouse | string | null {
	const settings = loadIcebergSettings(env);
	if (settings.mode === "off" || settings.catalogUrl === null) return null;
	const { r2, ledgerArchiveBucket: bucket, ledgerArchivePrefix } = loadFabricDataplaneSettings(env);
	if (bucket === null) return "SUBSTRATE_LEDGER_ARCHIVE_BUCKET is unset; the lakehouse shares the archive's bucket";
	// D6: while a Polaris client credential is configured, the bucket client is the warehouse's own S3 and the catalog's
	// bearer is minted from that credential; neither rides the R2 settings. The R2 wiring is unchanged otherwise.
	const polaris = loadPolarisSettings(env);
	const store = seams.store ?? (polaris !== null ? createPolarisS3Client(polaris, bucket) : r2 === null ? null : createR2Client(r2, bucket, undefined, "iceberg"));
	if (store === null) return "SUBSTRATE_R2_ENDPOINT is unset; the lakehouse needs the R2 settings";
	// The ledger archive is read with its own prefix-scoped key when one is set.
	const archived = seams.store ?? (polaris !== null ? store : r2 === null ? store : createR2Client(r2, bucket));
	const tokens = polaris === null ? null : new PolarisTokenSource({ catalogUrl: settings.catalogUrl, clientId: polaris.clientId, clientSecret: polaris.clientSecret, scope: polaris.scope, fetchImpl: seams.fetchImpl });
	const catalog = seams.catalog ?? createRestCatalog({ url: settings.catalogUrl, warehouse: settings.warehouse, ...(tokens !== null ? { tokenProvider: () => tokens.token() } : { token: r2?.apiToken ?? undefined }), fetchImpl: seams.fetchImpl });
	const prefix = normalizePrefix(ledgerArchivePrefix);
	let list = seams.list ?? null;
	if (list === null && seams.store === undefined) {
		if (polaris !== null) list = bucketLister(new Bun.S3Client({ endpoint: polaris.s3Endpoint, bucket, accessKeyId: polaris.s3AccessKeyId, secretAccessKey: polaris.s3SecretAccessKey, region: polaris.s3Region }));
		else if (r2 !== null) list = bucketLister(new Bun.S3Client({ endpoint: r2.endpoint, bucket, ...(r2.icebergKeys ?? { accessKeyId: r2.accessKeyId, secretAccessKey: r2.secretAccessKey }), region: "auto" }));
	}
	return {
		store,
		list,
		commit: settings.mode === "enforce",
		lake: new Lakehouse({ catalog, store, bucket, now: seams.now ?? Date.now }),
		archive: {
			objects: new S3ArchiveObjectStore(archived, { prefix }),
			blobs: new S3BlobStore(archived, { prefix: `${prefix}blobs/` }),
			readPeriod: async () => {
				throw new PeriodReadError("unavailable", "the lakehouse reads the archive, not the ledger");
			},
		},
	};
}
