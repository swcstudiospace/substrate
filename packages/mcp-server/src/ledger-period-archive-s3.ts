/**
 * `ArchiveObjectStore` over an S3-compatible bucket (catalog MF4, phase 112).
 *
 * The manifest store the period archive writes `archive/<period>/manifest.json` to. Keys are the same paths
 * the in-memory double uses; this adapter only adds the configured key prefix. It is built on the `S3Like`
 * slice `blob-store-s3.ts` defines, so a `Bun.S3Client` or a fake satisfies it, and it imports no client and
 * holds no credential.
 *
 * Failures are typed `ArchiveStoreError`s, never an empty result: a missing object is `null` only when the
 * bucket reports it absent, and every other failure throws. A caller that turns a throw into "no manifest"
 * would let an unreachable bucket look like a period that was never archived.
 */
import { normalizePrefix, S3BlobStore, type S3Like } from "./blob-store-s3.ts";
import type { ArchiveObjectStore } from "./ledger-period-archive.ts";

export type ArchiveStoreRule = "bad_key" | "io";

/** A manifest-store failure. `rule` names what was refused; the message says what to do. */
export class ArchiveStoreError extends Error {
	readonly rule: ArchiveStoreRule;
	constructor(rule: ArchiveStoreRule, message: string, options?: { cause?: unknown }) {
		super(message, options);
		this.name = "ArchiveStoreError";
		this.rule = rule;
	}
}

export interface S3ArchiveObjectStoreOptions {
	/** Key prefix, for instance `ledger-archive/`. Same rules as the blob store's prefix. */
	prefix?: string;
}

/** Relative segments of letters, digits, `. _ -`, joined by `/`. Nothing else reaches the bucket. */
const KEY_RE = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;

export class S3ArchiveObjectStore implements ArchiveObjectStore {
	readonly #client: S3Like;
	readonly #prefix: string;

	constructor(client: S3Like, options: S3ArchiveObjectStoreOptions = {}) {
		this.#client = client;
		this.#prefix = normalizePrefix(options.prefix);
	}

	/** The bucket key for `key`. Validated first, so no input can name a key outside the prefix. */
	#keyFor(key: string): string {
		if (typeof key !== "string" || !KEY_RE.test(key) || key.split("/").some((segment) => segment === "." || segment === "..")) {
			throw new ArchiveStoreError("bad_key", `invalid archive key ${JSON.stringify(key)}: use relative segments of letters, digits, '.', '_' and '-'`);
		}
		return `${this.#prefix}${key}`;
	}

	async write(key: string, bytes: Uint8Array): Promise<void> {
		const full = this.#keyFor(key);
		try {
			await this.#client.write(full, bytes);
		} catch (error) {
			throw new ArchiveStoreError("io", `could not write ${key} to the archive bucket: ${error instanceof Error ? error.message : String(error)}`, {
				cause: error,
			});
		}
	}

	async read(key: string): Promise<Uint8Array | null> {
		const full = this.#keyFor(key);
		try {
			if (!(await this.#client.exists(full))) return null;
			return new Uint8Array(await this.#client.file(full).arrayBuffer());
		} catch (error) {
			throw new ArchiveStoreError("io", `could not read ${key} from the archive bucket: ${error instanceof Error ? error.message : String(error)}`, {
				cause: error,
			});
		}
	}
}

export interface BunS3ArchiveStoreOptions {
	/** The bucket the archive lives in. Required: the gate is on only with a bucket named. */
	bucket: string;
	/** Key prefix, default `ledger-archive/`. Manifests sit under it; event blobs sit under `<prefix>blobs/`. */
	prefix?: string;
}

export interface BunS3ArchiveStores {
	readonly objects: S3ArchiveObjectStore;
	readonly blobs: S3BlobStore;
}

/**
 * The archive's manifest store and blob store over one `Bun.S3Client` for `bucket`. Credentials come from Bun's
 * standard S3 environment, which the client reads itself; nothing here reads, names or logs a credential value.
 * Build it only when `SUBSTRATE_LEDGER_ARCHIVE_GATE` is on.
 */
export function createBunS3ArchiveStore(options: BunS3ArchiveStoreOptions): BunS3ArchiveStores {
	const prefix = normalizePrefix(options.prefix ?? "ledger-archive/");
	const client = new Bun.S3Client({ bucket: options.bucket });
	return {
		objects: new S3ArchiveObjectStore(client, { prefix }),
		blobs: new S3BlobStore(client, { prefix: `${prefix}blobs/` }),
	};
}
