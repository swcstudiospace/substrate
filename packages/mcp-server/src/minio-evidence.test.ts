// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Unit tests for the MinIO evidence pair core (`minio-evidence.ts`)
 * over an in-memory fake S3 and a recording publisher: provisioning
 * applies the design's storage policy and reads it back, the
 * producer/consumer round trip preserves bytes and hash, verify
 * catches tampered content, and the pair refuses anything outside
 * its two buckets — the `warehouse` boundary is code, not convention.
 */
import { describe, expect, test } from "bun:test";
import type { PubAck } from "./chain-bridge-publisher.ts";
import type { MinioEvent, MinioEventPublisher } from "./minio-evidence-events.ts";
import {
	ARTEFACT_BUCKET,
	EVIDENCE_BUCKET,
	isValidObjectKey,
	MinioEvidencePair,
	parseMinioSettings,
	type S3Like,
} from "./minio-evidence.ts";
import { S3Error, type S3ListedObject, type S3ObjectMeta, sha256Hex } from "./minio-s3.ts";

interface StoredObject {
	bytes: Buffer;
	meta: S3ObjectMeta;
}

class FakeS3 implements S3Like {
	buckets = new Map<string, Map<string, StoredObject>>();
	versioning = new Map<string, string>();
	lifecycle = new Map<string, string>();

	headBucket(bucket: string): Promise<boolean> {
		return Promise.resolve(this.buckets.has(bucket));
	}
	createBucket(bucket: string): Promise<void> {
		this.buckets.set(bucket, new Map());
		return Promise.resolve();
	}
	putBucketVersioning(bucket: string): Promise<void> {
		this.versioning.set(bucket, "Enabled");
		return Promise.resolve();
	}
	getBucketVersioningStatus(bucket: string): Promise<string | null> {
		return Promise.resolve(this.versioning.get(bucket) ?? null);
	}
	putBucketLifecycle(bucket: string, xml: string): Promise<void> {
		this.lifecycle.set(bucket, xml);
		return Promise.resolve();
	}
	getBucketLifecycleXml(bucket: string): Promise<string> {
		const xml = this.lifecycle.get(bucket);
		if (xml === undefined) throw new S3Error(404, "NoSuchLifecycleConfiguration", "none");
		return Promise.resolve(xml);
	}
	putObject(
		bucket: string,
		key: string,
		bytes: Uint8Array,
		options: { contentType: string; metadata: Record<string, string> },
	): Promise<{ etag: string | null }> {
		const store = this.buckets.get(bucket);
		if (!store) throw new S3Error(404, "NoSuchBucket", bucket);
		const copy = Buffer.from(bytes);
		store.set(key, {
			bytes: copy,
			meta: {
				etag: "fake-etag",
				size: copy.length,
				lastModified: null,
				metadata: { ...options.metadata },
			},
		});
		return Promise.resolve({ etag: "fake-etag" });
	}
	headObject(bucket: string, key: string): Promise<S3ObjectMeta> {
		const entry = this.buckets.get(bucket)?.get(key);
		if (!entry) throw new S3Error(404, "NoSuchKey", key);
		return Promise.resolve(entry.meta);
	}
	getObject(bucket: string, key: string): Promise<{ bytes: Buffer; meta: S3ObjectMeta }> {
		const entry = this.buckets.get(bucket)?.get(key);
		if (!entry) throw new S3Error(404, "NoSuchKey", key);
		return Promise.resolve({ bytes: Buffer.from(entry.bytes), meta: entry.meta });
	}
	listObjects(bucket: string, prefix: string): Promise<S3ListedObject[]> {
		const store = this.buckets.get(bucket);
		if (!store) throw new S3Error(404, "NoSuchBucket", bucket);
		const out: S3ListedObject[] = [];
		for (const [key, entry] of store) {
			if (key.startsWith(prefix)) out.push({ key, size: entry.bytes.length, etag: "fake-etag", lastModified: null });
		}
		return Promise.resolve(out);
	}
}

function recordingPublisher(events: MinioEvent[]): MinioEventPublisher {
	return (event) => {
		events.push(event);
		const ack: PubAck = { stream: "CONTINUUM_MACHINES", seq: events.length, duplicate: false };
		return Promise.resolve(ack);
	};
}

function makePair() {
	const s3 = new FakeS3();
	const events: MinioEvent[] = [];
	const pair = new MinioEvidencePair({
		s3,
		publish: recordingPublisher(events),
		principal: "substrate-minio-evidence",
		now: () => new Date("2026-12-25T12:00:00Z"),
	});
	return { s3, events, pair };
}

describe("parseMinioSettings", () => {
	test("defaults the endpoint to the loopback MinIO and requires both credentials", () => {
		const parsed = parseMinioSettings({ MINIO_ACCESS_KEY: "a", MINIO_SECRET_KEY: "s" });
		expect(parsed.ok).toBe(true);
		if (parsed.ok) expect(parsed.value.endpoint).toBe("http://127.0.0.1:19000");
		expect(parseMinioSettings({ MINIO_SECRET_KEY: "s" }).ok).toBe(false);
		expect(parseMinioSettings({ MINIO_ACCESS_KEY: "a" }).ok).toBe(false);
	});

	test("refuses plaintext http to a non-loopback host", () => {
		const parsed = parseMinioSettings({
			MINIO_ENDPOINT: "http://example.com:9000",
			MINIO_ACCESS_KEY: "a",
			MINIO_SECRET_KEY: "s",
		});
		expect(parsed.ok).toBe(false);
	});
});

describe("object key validation", () => {
	test("accepts slug paths and refuses traversal and junk", () => {
		expect(isValidObjectKey("prog/w4/W4-RECORD.md")).toBe(true);
		expect(isValidObjectKey("../escape")).toBe(false);
		expect(isValidObjectKey("a/../b")).toBe(false);
		expect(isValidObjectKey("a//b")).toBe(false);
		expect(isValidObjectKey("has space")).toBe(false);
	});
});

describe("MinioEvidencePair", () => {
	test("ensure creates both buckets, applies policy, reads it back, and emits", async () => {
		const { pair, events } = makePair();
		const result = await pair.ensure();
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		const evidence = result.value.buckets.find((b) => b.bucket === EVIDENCE_BUCKET);
		const artefacts = result.value.buckets.find((b) => b.bucket === ARTEFACT_BUCKET);
		expect(evidence?.created).toBe(true);
		expect(evidence?.versioning).toBe("Enabled");
		expect(artefacts?.created).toBe(true);
		expect(artefacts?.lifecycleOk).toBe(true);
		expect(result.value.event.seq).toBe(1);
		expect(events[0]?.subject).toBe("continuum.minio.health");
		const again = await pair.ensure();
		expect(again.ok).toBe(true);
		if (again.ok) expect(again.value.buckets[0]?.created).toBe(false);
	});

	test("put then get round-trips the bytes and the hash", async () => {
		const { pair, events } = makePair();
		await pair.ensure();
		const bytes = new TextEncoder().encode("# wave evidence\n");
		const put = await pair.put({
			bucket: EVIDENCE_BUCKET,
			key: "prog/w4/note.md",
			bytes,
			contentType: "text/markdown",
			programme: "prog",
			wave: "w4",
		});
		expect(put.ok).toBe(true);
		if (!put.ok) return;
		expect(put.value.sha256).toBe(sha256Hex(bytes));
		const got = await pair.get(EVIDENCE_BUCKET, "prog/w4/note.md");
		expect(got.ok).toBe(true);
		if (!got.ok) return;
		expect(got.value.bytes.toString("utf8")).toBe("# wave evidence\n");
		expect(got.value.meta.metadata.sha256).toBe(put.value.sha256);
		expect(events.map((e) => e.subject)).toContain("continuum.minio.object.put");
		expect(events.map((e) => e.subject)).toContain("continuum.minio.object.get");
	});

	test("verify matches on intact content and fails on tampered content", async () => {
		const { pair, s3 } = makePair();
		await pair.ensure();
		const bytes = new TextEncoder().encode("original");
		await pair.put({
			bucket: ARTEFACT_BUCKET,
			key: "prog/bundle.js",
			bytes,
			contentType: "text/plain",
			programme: "prog",
			wave: "w4",
		});
		const good = await pair.verify(ARTEFACT_BUCKET, "prog/bundle.js", bytes);
		expect(good.ok).toBe(true);
		if (good.ok) expect(good.value.match).toBe(true);
		const stored = s3.buckets.get(ARTEFACT_BUCKET)?.get("prog/bundle.js");
		if (stored) stored.bytes = Buffer.from("tampered");
		const bad = await pair.verify(ARTEFACT_BUCKET, "prog/bundle.js");
		expect(bad.ok).toBe(true);
		if (bad.ok) expect(bad.value.match).toBe(false);
	});

	test("the pair refuses the warehouse bucket and invalid keys", async () => {
		const { pair } = makePair();
		const put = await pair.put({
			bucket: "warehouse",
			key: "x/y",
			bytes: new Uint8Array(1),
			contentType: "text/plain",
			programme: "p",
			wave: "w",
		});
		expect(put.ok).toBe(false);
		const got = await pair.get("warehouse", "x/y");
		expect(got.ok).toBe(false);
		const badKey = await pair.put({
			bucket: EVIDENCE_BUCKET,
			key: "../escape",
			bytes: new Uint8Array(1),
			contentType: "text/plain",
			programme: "p",
			wave: "w",
		});
		expect(badKey.ok).toBe(false);
	});

	test("an S3 outage is a result value, not a throw", async () => {
		class DownS3 extends FakeS3 {
			override headBucket(): Promise<boolean> {
				return Promise.reject(new Error("connect ECONNREFUSED"));
			}
			override getObject(): Promise<{ bytes: Buffer; meta: S3ObjectMeta }> {
				return Promise.reject(new Error("connect ECONNREFUSED"));
			}
		}
		const events: MinioEvent[] = [];
		const pair = new MinioEvidencePair({
			s3: new DownS3(),
			publish: recordingPublisher(events),
			principal: "substrate-minio-evidence",
		});
		const health = await pair.health();
		expect(health.state).toBe("down");
		const got = await pair.get(EVIDENCE_BUCKET, "a/b");
		expect(got.ok).toBe(false);
	});
});
