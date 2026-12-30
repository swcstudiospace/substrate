// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The MinIO wave-evidence producer/consumer pair (W4, resource
 * uplift) — core logic. Design of record:
 * `.planning/phases/w4-minio/W4-RECORD.md` in the programme record.
 *
 * What this is: the estate's used object store for the artefacts
 * that used to scatter across filesystems, starting with the class
 * the plan names first — wave evidence (seats write at wave close,
 * verification reads) — plus build artefacts under an expiry rule.
 * Two buckets, one dedicated bucket-scoped principal, and every
 * operation observable as an event on the estate plane
 * (`minio-evidence-events.ts`).
 *
 * Hard boundaries, enforced here and not just in the CLI: the pair
 * can only ever address its two buckets (the Iceberg `warehouse`
 * bucket is unreachable through this code even if the process were
 * handed a broader credential), and every operation returns a result
 * value — a MinIO or plane outage is a recorded failure for the
 * caller to act on, never a throw that stalls a seat's wider work.
 * Local evidence files stay on disk regardless; MinIO is the shared
 * store, not the only copy.
 */
import type { ParseOutcome } from "./repo-scope.ts";
import {
	buildArtefactLifecycleXml,
	MinioS3Client,
	S3Error,
	type S3ListedObject,
	type S3ObjectMeta,
	sha256Hex,
} from "./minio-s3.ts";
import { buildMinioEvent, type MinioEventPublisher } from "./minio-evidence-events.ts";

export const EVIDENCE_BUCKET = "wave-evidence";
export const ARTEFACT_BUCKET = "build-artefacts";
export const ARTEFACT_EXPIRE_DAYS = 30;
export const ARTEFACT_ABORT_DAYS = 7;
export const MINIO_DEFAULT_ENDPOINT = "http://127.0.0.1:19000";
export const MINIO_REQUEST_TIMEOUT_MS = 10_000;

export interface MinioSettings {
	endpoint: string;
	accessKey: string;
	secretKey: string;
	region: string;
	timeoutMs: number;
}

/**
 * Settings from the pair's own env file (/etc/substrate/
 * substrate-minio.env at runtime): MINIO_ENDPOINT (loopback default),
 * MINIO_ACCESS_KEY and MINIO_SECRET_KEY (both required — the pair
 * never falls back to any other credential source).
 */
export function parseMinioSettings(
	env: Record<string, string | undefined>,
): ParseOutcome<MinioSettings> {
	const endpoint = env.MINIO_ENDPOINT?.trim() || MINIO_DEFAULT_ENDPOINT;
	let url: URL;
	try {
		url = new URL(endpoint);
	} catch {
		return { ok: false, problem: `MINIO_ENDPOINT is not a URL: ${endpoint}` };
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") {
		return { ok: false, problem: `MINIO_ENDPOINT must be http(s): ${endpoint}` };
	}
	const host = url.hostname.replace(/^\[|\]$/g, "");
	const loopback = host === "localhost" || host === "127.0.0.1" || host === "::1";
	if (url.protocol === "http:" && !loopback) {
		return {
			ok: false,
			problem: `MINIO_ENDPOINT over plaintext http must be loopback (got ${host}); use https for a remote endpoint`,
		};
	}
	const accessKey = env.MINIO_ACCESS_KEY?.trim() ?? "";
	if (!accessKey) return { ok: false, problem: "MINIO_ACCESS_KEY is unset" };
	const secretKey = env.MINIO_SECRET_KEY?.trim() ?? "";
	if (!secretKey) return { ok: false, problem: "MINIO_SECRET_KEY is unset" };
	return {
		ok: true,
		value: { endpoint, accessKey, secretKey, region: "us-east-1", timeoutMs: MINIO_REQUEST_TIMEOUT_MS },
	};
}

/** The S3 surface the pair uses — the real client, or a test fake. */
export interface S3Like {
	headBucket(bucket: string): Promise<boolean>;
	createBucket(bucket: string): Promise<void>;
	putBucketVersioning(bucket: string): Promise<void>;
	getBucketVersioningStatus(bucket: string): Promise<string | null>;
	putBucketLifecycle(bucket: string, xml: string): Promise<void>;
	getBucketLifecycleXml(bucket: string): Promise<string>;
	putObject(
		bucket: string,
		key: string,
		bytes: Uint8Array,
		options: { contentType: string; metadata: Record<string, string> },
	): Promise<{ etag: string | null }>;
	headObject(bucket: string, key: string): Promise<S3ObjectMeta>;
	getObject(bucket: string, key: string): Promise<{ bytes: Buffer; meta: S3ObjectMeta }>;
	listObjects(bucket: string, prefix: string): Promise<S3ListedObject[]>;
}

export function isPairBucket(bucket: string): boolean {
	return bucket === EVIDENCE_BUCKET || bucket === ARTEFACT_BUCKET;
}

const KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

export function isValidObjectKey(key: string): boolean {
	if (!KEY_PATTERN.test(key) || key.includes("//")) return false;
	return !key.split("/").includes("..");
}

export interface EventOutcome {
	seq: number | null;
	duplicate: boolean;
}

export interface BucketEnsure {
	bucket: string;
	created: boolean;
	versioning: string | null;
	lifecycleOk: boolean | null;
}

export type OpResult<T> = { ok: true; value: T } | { ok: false; error: string };

function describeError(cause: unknown): string {
	if (cause instanceof S3Error) return `${cause.code} (http ${cause.status}): ${cause.message}`;
	if (cause instanceof Error) return cause.message;
	return String(cause);
}

export interface MinioPairDeps {
	s3: S3Like;
	publish: MinioEventPublisher;
	/** Principal name carried in events (an identifier, never a secret). */
	principal: string;
	now?: () => Date;
}

export class MinioEvidencePair {
	private readonly s3: S3Like;
	private readonly publish: MinioEventPublisher;
	private readonly principal: string;
	private readonly now: () => Date;

	constructor(deps: MinioPairDeps) {
		this.s3 = deps.s3;
		this.publish = deps.publish;
		this.principal = deps.principal;
		this.now = deps.now ?? (() => new Date());
	}

	static fromSettings(settings: MinioSettings, publish: MinioEventPublisher): MinioEvidencePair {
		return new MinioEvidencePair({
			s3: new MinioS3Client(settings),
			publish,
			principal: settings.accessKey,
		});
	}

	private async emit(
		op: "put" | "get" | "verify" | "ensure" | "health",
		fields: { bucket?: string; key?: string; bytes?: number; sha256?: string; match?: boolean; state?: string },
	): Promise<EventOutcome> {
		try {
			const ack = await this.publish(
				buildMinioEvent(op, { ...fields, principal: this.principal, now: this.now() }),
			);
			return { seq: ack?.seq ?? null, duplicate: ack?.duplicate ?? false };
		} catch {
			return { seq: null, duplicate: false };
		}
	}

	/**
	 * Idempotently creates the pair's buckets and applies the design's
	 * storage policy (evidence versioned + retained; artefacts under
	 * the expiry lifecycle), then reads the policy back — the result
	 * states what the server reports, not what was requested.
	 */
	async ensure(): Promise<OpResult<{ buckets: BucketEnsure[]; event: EventOutcome }>> {
		const buckets: BucketEnsure[] = [];
		try {
			let created = false;
			if (!(await this.s3.headBucket(EVIDENCE_BUCKET))) {
				await this.s3.createBucket(EVIDENCE_BUCKET);
				created = true;
			}
			await this.s3.putBucketVersioning(EVIDENCE_BUCKET);
			const versioning = await this.s3.getBucketVersioningStatus(EVIDENCE_BUCKET);
			buckets.push({ bucket: EVIDENCE_BUCKET, created, versioning, lifecycleOk: null });

			created = false;
			if (!(await this.s3.headBucket(ARTEFACT_BUCKET))) {
				await this.s3.createBucket(ARTEFACT_BUCKET);
				created = true;
			}
			await this.s3.putBucketLifecycle(
				ARTEFACT_BUCKET,
				buildArtefactLifecycleXml(ARTEFACT_EXPIRE_DAYS, ARTEFACT_ABORT_DAYS),
			);
			const lifecycle = await this.s3.getBucketLifecycleXml(ARTEFACT_BUCKET);
			const lifecycleOk =
				lifecycle.includes("build-artefacts-expiry") &&
				lifecycle.includes(`<Days>${ARTEFACT_EXPIRE_DAYS}</Days>`);
			buckets.push({ bucket: ARTEFACT_BUCKET, created, versioning: null, lifecycleOk });
		} catch (cause) {
			return { ok: false, error: describeError(cause) };
		}
		const event = await this.emit("ensure", { state: "up" });
		return { ok: true, value: { buckets, event } };
	}

	async health(): Promise<{ state: string; event: EventOutcome }> {
		let state = "down";
		try {
			state = (await this.s3.headBucket(EVIDENCE_BUCKET)) ? "up" : "missing";
		} catch {
			state = "down";
		}
		const event = await this.emit("health", { state });
		return { state, event };
	}

	async put(input: {
		bucket: string;
		key: string;
		bytes: Uint8Array;
		contentType: string;
		programme: string;
		wave: string;
	}): Promise<OpResult<{ bucket: string; key: string; bytes: number; sha256: string; etag: string | null; event: EventOutcome }>> {
		if (!isPairBucket(input.bucket)) {
			return { ok: false, error: `bucket ${input.bucket} is outside the pair's scope` };
		}
		if (!isValidObjectKey(input.key)) return { ok: false, error: `invalid object key: ${input.key}` };
		const sha256 = sha256Hex(input.bytes);
		try {
			const { etag } = await this.s3.putObject(input.bucket, input.key, input.bytes, {
				contentType: input.contentType,
				metadata: {
					sha256,
					programme: input.programme,
					wave: input.wave,
					principal: this.principal,
				},
			});
			const event = await this.emit("put", {
				bucket: input.bucket,
				key: input.key,
				bytes: input.bytes.length,
				sha256,
			});
			return {
				ok: true,
				value: { bucket: input.bucket, key: input.key, bytes: input.bytes.length, sha256, etag, event },
			};
		} catch (cause) {
			return { ok: false, error: describeError(cause) };
		}
	}

	async get(
		bucket: string,
		key: string,
	): Promise<OpResult<{ bucket: string; key: string; bytes: Buffer; sha256: string; meta: S3ObjectMeta; event: EventOutcome }>> {
		if (!isPairBucket(bucket)) return { ok: false, error: `bucket ${bucket} is outside the pair's scope` };
		if (!isValidObjectKey(key)) return { ok: false, error: `invalid object key: ${key}` };
		try {
			const { bytes, meta } = await this.s3.getObject(bucket, key);
			const sha256 = sha256Hex(bytes);
			const event = await this.emit("get", { bucket, key, bytes: bytes.length, sha256 });
			return { ok: true, value: { bucket, key, bytes, sha256, meta, event } };
		} catch (cause) {
			return { ok: false, error: describeError(cause) };
		}
	}

	/**
	 * The restore-drill operation: downloads the object, recomputes
	 * its hash, and compares it against the hash the producer recorded
	 * in the object metadata (and against a local reference copy when
	 * one is supplied). A completed verification with `match: false`
	 * is a successful operation carrying a failed comparison — the CLI
	 * maps it to its own exit code so callers can tell the difference.
	 */
	async verify(
		bucket: string,
		key: string,
		expected?: Uint8Array,
	): Promise<OpResult<{ bucket: string; key: string; bytes: number; sha256: string; recordedSha256: string | null; match: boolean; event: EventOutcome }>> {
		if (!isPairBucket(bucket)) return { ok: false, error: `bucket ${bucket} is outside the pair's scope` };
		if (!isValidObjectKey(key)) return { ok: false, error: `invalid object key: ${key}` };
		try {
			const head = await this.s3.headObject(bucket, key);
			const recordedSha256 = head.metadata.sha256 ?? null;
			const { bytes } = await this.s3.getObject(bucket, key);
			const sha256 = sha256Hex(bytes);
			let match = recordedSha256 !== null && sha256 === recordedSha256;
			if (expected !== undefined) match = match && sha256Hex(expected) === sha256;
			const event = await this.emit("verify", { bucket, key, bytes: bytes.length, sha256, match });
			return {
				ok: true,
				value: { bucket, key, bytes: bytes.length, sha256, recordedSha256, match, event },
			};
		} catch (cause) {
			return { ok: false, error: describeError(cause) };
		}
	}

	async list(
		bucket: string,
		prefix: string,
	): Promise<OpResult<{ bucket: string; prefix: string; objects: S3ListedObject[] }>> {
		if (!isPairBucket(bucket)) return { ok: false, error: `bucket ${bucket} is outside the pair's scope` };
		try {
			const objects = await this.s3.listObjects(bucket, prefix);
			return { ok: true, value: { bucket, prefix, objects } };
		} catch (cause) {
			return { ok: false, error: describeError(cause) };
		}
	}
}
