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
	return {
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
