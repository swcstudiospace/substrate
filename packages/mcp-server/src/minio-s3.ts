// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Minimal S3 client for the estate MinIO (W4, resource uplift) — the
 * transport half of the wave-evidence producer/consumer pair
 * (`minio-evidence.ts`). Hand-rolled AWS Signature Version 4 signing
 * (node:crypto only, zero new dependencies), path-style addressing
 * against the loopback endpoint, bounded timeouts.
 *
 * Why hand-rolled: the estate's W3 units set the precedent of speaking
 * wire protocols directly (the raw-socket JetStream publishers) rather
 * than adding a client library and its lockfile churn for a handful of
 * operations. The operation set here is exactly what the pair needs —
 * bucket head/create, versioning, lifecycle, put/get/head/list — and
 * nothing else.
 *
 * The secret key is used only as HMAC key material inside this
 * process; it is never transmitted, printed, logged, or placed in an
 * error message. Errors carry the S3 error code and HTTP status only.
 */
import { createHash, createHmac } from "node:crypto";

export interface S3Settings {
	endpoint: string;
	accessKey: string;
	secretKey: string;
	region: string;
	timeoutMs: number;
}

export interface S3ObjectMeta {
	etag: string | null;
	size: number;
	lastModified: string | null;
	/** User metadata (x-amz-meta-*), keys lowercased, prefix stripped. */
	metadata: Record<string, string>;
}

export interface S3ListedObject {
	key: string;
	size: number;
	etag: string | null;
	lastModified: string | null;
}

export class S3Error extends Error {
	readonly status: number;
	readonly code: string;
	constructor(status: number, code: string, message: string) {
		super(message);
		this.name = "S3Error";
		this.status = status;
		this.code = code;
	}
}

/** The fetch shape this client needs; injectable so tests never touch a socket. */
export interface FetchResponseLike {
	status: number;
	headers: { get(name: string): string | null };
	arrayBuffer(): Promise<ArrayBuffer>;
}
export type FetchFn = (
	url: string,
	init: {
		method: string;
		headers: Record<string, string>;
		body?: Uint8Array;
		signal?: AbortSignal;
	},
) => Promise<FetchResponseLike>;

const defaultFetch: FetchFn = (url, init) => fetch(url, init);

/** Base64 MD5 for the config-upload calls whose handlers require a Content-MD5 header (S3 spec for lifecycle; MinIO enforces it). */
function md5Base64(data: Uint8Array): string {
	return createHash("md5").update(data).digest("base64");
}

function sha256Hex(data: Uint8Array | string): string {
	return createHash("sha256").update(data).digest("hex");
}

function hmac(key: Uint8Array | string, data: string): Buffer {
	return createHmac("sha256", key).update(data, "utf8").digest();
}

function signingKey(secretKey: string, dateStamp: string, region: string, service: string): Buffer {
	const kDate = hmac(`AWS4${secretKey}`, dateStamp);
	const kRegion = hmac(kDate, region);
	const kService = hmac(kRegion, service);
	return hmac(kService, "aws4_request");
}

/** RFC 3986 segment encoding for S3 keys: encode each segment, keep the slashes. */
export function encodeKey(key: string): string {
	return key.split("/").map(encodeURIComponent).join("/");
}

export interface SignRequestInput {
	method: string;
	host: string;
	path: string;
	query: Array<[string, string]>;
	headers: Array<[string, string]>;
	body: Uint8Array;
	service: string;
	region: string;
	accessKey: string;
	secretKey: string;
	/** Signing instant; injectable so tests can reproduce the published AWS vector. */
	now: Date;
}

/**
 * Signs one request and returns the full header set to send (the input
 * headers plus host/x-amz-date when absent, plus Authorization).
 * Exported for the signature test, which reproduces AWS's published
 * SigV4 example byte-for-byte.
 */
export function signRequest(input: SignRequestInput): Record<string, string> {
	const amzDate = input.now.toISOString().replace(/[:-]|\.\d{3}/g, "");
	const dateStamp = amzDate.slice(0, 8);
	const payloadHash = sha256Hex(input.body);
	const byLower = new Map<string, string>();
	for (const [name, value] of input.headers) byLower.set(name.toLowerCase(), value.trim());
	if (!byLower.has("host")) byLower.set("host", input.host);
	byLower.set("x-amz-date", amzDate);
	const names = [...byLower.keys()].sort();
	const canonicalHeaders = names.map((n) => `${n}:${byLower.get(n) ?? ""}\n`).join("");
	const signedHeaders = names.join(";");
	const canonicalQuery = [...input.query]
		.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
		.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
		.join("&");
	const canonicalRequest = [
		input.method,
		input.path,
		canonicalQuery,
		canonicalHeaders,
		signedHeaders,
		payloadHash,
	].join("\n");
	const scope = `${dateStamp}/${input.region}/${input.service}/aws4_request`;
	const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonicalRequest)].join("\n");
	const signature = createHmac("sha256", signingKey(input.secretKey, dateStamp, input.region, input.service))
		.update(stringToSign, "utf8")
		.digest("hex");
	const out: Record<string, string> = {};
	for (const n of names) out[n] = byLower.get(n) ?? "";
	out.authorization =
		`AWS4-HMAC-SHA256 Credential=${input.accessKey}/${scope}, ` +
		`SignedHeaders=${signedHeaders}, Signature=${signature}`;
	return out;
}

function xmlEscape(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

function fromCodePointOrRaw(code: number, raw: string): string {
	return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : raw;
}

function xmlUnescape(value: string): string {
	return value
		.replace(/&#x([0-9a-fA-F]+);/g, (raw, hex: string) => fromCodePointOrRaw(Number.parseInt(hex, 16), raw))
		.replace(/&#(\d+);/g, (raw, dec: string) => fromCodePointOrRaw(Number.parseInt(dec, 10), raw))
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&amp;/g, "&");
}

/** First `<tag>…</tag>` text inside a block, or null. Targeted scanner, not a general XML parser. */
function xmlTag(block: string, tag: string): string | null {
	const match = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(block);
	return match ? xmlUnescape(match[1] ?? "") : null;
}

export function parseListObjects(xml: string): S3ListedObject[] {
	const out: S3ListedObject[] = [];
	for (const match of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
		const block = match[1] ?? "";
		const key = xmlTag(block, "Key");
		if (key === null) continue;
		const sizeRaw = xmlTag(block, "Size");
		out.push({
			key,
			size: sizeRaw === null ? 0 : Number.parseInt(sizeRaw, 10) || 0,
			etag: xmlTag(block, "ETag"),
			lastModified: xmlTag(block, "LastModified"),
		});
	}
	return out;
}

export function parseErrorCode(xml: string): { code: string; message: string } {
	return {
		code: xmlTag(xml, "Code") ?? "UnknownError",
		message: xmlTag(xml, "Message") ?? "no message in error body",
	};
}

/** Lifecycle document for the build-artefacts bucket (design D2 in the W4 record). */
export function buildArtefactLifecycleXml(expireDays: number, abortDays: number): string {
	return (
		`<LifecycleConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/">` +
		`<Rule><ID>build-artefacts-expiry</ID><Status>Enabled</Status><Filter><Prefix></Prefix></Filter>` +
		`<Expiration><Days>${expireDays}</Days></Expiration>` +
		`<AbortIncompleteMultipartUpload><DaysAfterInitiation>${abortDays}</DaysAfterInitiation></AbortIncompleteMultipartUpload>` +
		`</Rule></LifecycleConfiguration>`
	);
}

export function buildVersioningXml(): string {
	return (
		`<VersioningConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/">` +
		`<Status>Enabled</Status></VersioningConfiguration>`
	);
}

interface RawResult {
	status: number;
	headers: { get(name: string): string | null };
	body: Buffer;
}

export class MinioS3Client {
	private readonly settings: S3Settings;
	private readonly fetchFn: FetchFn;
	private readonly host: string;
	private readonly basePath: string;

	constructor(settings: S3Settings, fetchFn: FetchFn = defaultFetch) {
		this.settings = settings;
		this.fetchFn = fetchFn;
		const url = new URL(settings.endpoint);
		this.host = url.host;
		this.basePath = url.pathname === "/" ? "" : url.pathname.replace(/\/$/, "");
	}

	private async request(
		method: string,
		bucket: string | null,
		key: string | null,
		query: Array<[string, string]>,
		body: Uint8Array,
		extraHeaders: Array<[string, string]>,
	): Promise<RawResult> {
		const path =
			`${this.basePath}${bucket === null ? "" : `/${encodeURIComponent(bucket)}`}` +
			`${key === null ? "" : `/${encodeKey(key)}`}`;
		const headers = signRequest({
			method,
			host: this.host,
			path,
			query,
			headers: [...extraHeaders, ["x-amz-content-sha256", sha256Hex(body)]],
			body,
			service: "s3",
			region: this.settings.region,
			accessKey: this.settings.accessKey,
			secretKey: this.settings.secretKey,
			now: new Date(),
		});
		const queryString = query
			.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
			.join("&");
		const url = `${this.settings.endpoint}${path}${queryString ? `?${queryString}` : ""}`;
		let response: FetchResponseLike;
		try {
			const init: Parameters<FetchFn>[1] = {
				method,
				headers,
				signal: AbortSignal.timeout(this.settings.timeoutMs),
			};
			if (method !== "GET" && method !== "HEAD") init.body = body;
			response = await this.fetchFn(url, init);
		} catch (cause) {
			const detail = cause instanceof Error ? cause.message : "fetch failed";
			throw new S3Error(0, "TransportError", `${method} ${path}: ${detail}`);
		}
		const buffer = Buffer.from(await response.arrayBuffer());
		if (response.status < 200 || response.status >= 300) {
			const parsed = parseErrorCode(buffer.toString("utf8"));
			throw new S3Error(response.status, parsed.code, `${method} ${path}: ${parsed.message}`);
		}
		return { status: response.status, headers: response.headers, body: buffer };
	}

	/** True when the bucket exists and the credential may head it; false on 404. Other errors throw. */
	async headBucket(bucket: string): Promise<boolean> {
		try {
			await this.request("HEAD", bucket, null, [], new Uint8Array(0), []);
			return true;
		} catch (cause) {
			if (cause instanceof S3Error && cause.status === 404) return false;
			throw cause;
		}
	}

	async createBucket(bucket: string): Promise<void> {
		await this.request("PUT", bucket, null, [], new Uint8Array(0), []);
	}

	async putBucketVersioning(bucket: string): Promise<void> {
		const body = Buffer.from(buildVersioningXml(), "utf8");
		await this.request("PUT", bucket, null, [["versioning", ""]], body, [
			["content-type", "application/xml"],
			["content-md5", md5Base64(body)],
		]);
	}

	async getBucketVersioningStatus(bucket: string): Promise<string | null> {
		const result = await this.request("GET", bucket, null, [["versioning", ""]], new Uint8Array(0), []);
		return xmlTag(result.body.toString("utf8"), "Status");
	}

	async putBucketLifecycle(bucket: string, xml: string): Promise<void> {
		const body = Buffer.from(xml, "utf8");
		await this.request("PUT", bucket, null, [["lifecycle", ""]], body, [
			["content-type", "application/xml"],
			["content-md5", md5Base64(body)],
		]);
	}

	async getBucketLifecycleXml(bucket: string): Promise<string> {
		const result = await this.request("GET", bucket, null, [["lifecycle", ""]], new Uint8Array(0), []);
		return result.body.toString("utf8");
	}

	async putObject(
		bucket: string,
		key: string,
		bytes: Uint8Array,
		options: { contentType: string; metadata: Record<string, string> },
	): Promise<{ etag: string | null }> {
		const headers: Array<[string, string]> = [["content-type", options.contentType]];
		for (const [name, value] of Object.entries(options.metadata)) {
			headers.push([`x-amz-meta-${name.toLowerCase()}`, value]);
		}
		const result = await this.request("PUT", bucket, key, [], bytes, headers);
		return { etag: result.headers.get("etag") };
	}

	async headObject(bucket: string, key: string): Promise<S3ObjectMeta> {
		const result = await this.request("HEAD", bucket, key, [], new Uint8Array(0), []);
		return metaFromHeaders(result.headers);
	}

	async getObject(bucket: string, key: string): Promise<{ bytes: Buffer; meta: S3ObjectMeta }> {
		const result = await this.request("GET", bucket, key, [], new Uint8Array(0), []);
		return { bytes: result.body, meta: metaFromHeaders(result.headers) };
	}

	async listObjects(bucket: string, prefix: string): Promise<S3ListedObject[]> {
		const result = await this.request(
			"GET",
			bucket,
			null,
			[
				["list-type", "2"],
				["prefix", prefix],
			],
			new Uint8Array(0),
			[],
		);
		return parseListObjects(result.body.toString("utf8"));
	}
}

function metaFromHeaders(headers: { get(name: string): string | null }): S3ObjectMeta {
	const metadata: Record<string, string> = {};
	const withMeta = headers as { forEach?: (cb: (value: string, key: string) => void) => void };
	if (typeof withMeta.forEach === "function") {
		withMeta.forEach((value, key) => {
			const lower = key.toLowerCase();
			if (lower.startsWith("x-amz-meta-")) metadata[lower.slice("x-amz-meta-".length)] = value;
		});
	}
	const length = headers.get("content-length");
	return {
		etag: headers.get("etag"),
		size: length === null ? 0 : Number.parseInt(length, 10) || 0,
		lastModified: headers.get("last-modified"),
		metadata,
	};
}

export { sha256Hex, xmlEscape };
