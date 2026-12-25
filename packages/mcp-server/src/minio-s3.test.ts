// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Unit tests for `minio-s3.ts`: the SigV4 signer against the AWS
 * published test vector (an external ground truth, not a
 * self-consistency check), the bucket-policy XML builders, the S3
 * XML response parsers, and the client over a fake fetch.
 */
import { describe, expect, test } from "bun:test";
import {
	buildArtefactLifecycleXml,
	buildVersioningXml,
	type FetchFn,
	type FetchResponseLike,
	MinioS3Client,
	parseErrorCode,
	parseListObjects,
	signRequest,
} from "./minio-s3.ts";

const VECTOR = {
	accessKey: "AKIDEXAMPLE",
	// The secret from AWS's published SigV4 documentation examples.
	secretKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
};

describe("signRequest — AWS published test vector", () => {
	test("reproduces the documented signature for the iam ListUsers request", () => {
		const headers = signRequest({
			method: "GET",
			host: "iam.amazonaws.com",
			path: "/",
			query: [
				["Action", "ListUsers"],
				["Version", "2010-05-08"],
			],
			headers: [
				["content-type", "application/x-www-form-urlencoded; charset=utf-8"],
				["host", "iam.amazonaws.com"],
			],
			body: new Uint8Array(0),
			service: "iam",
			region: "us-east-1",
			...VECTOR,
			now: new Date("2015-08-30T12:36:00Z"),
		});
		expect(headers.authorization).toContain(
			"AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/iam/aws4_request",
		);
		expect(headers.authorization).toContain("SignedHeaders=content-type;host;x-amz-date");
		expect(headers.authorization).toContain(
			"Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7",
		);
		expect(headers["x-amz-date"]).toBe("20150830T123600Z");
	});
});

describe("bucket policy XML builders", () => {
	test("versioning enables the bucket", () => {
		expect(buildVersioningXml()).toContain("<Status>Enabled</Status>");
	});

	test("lifecycle carries the expiry and multipart-abort rules", () => {
		const xml = buildArtefactLifecycleXml(30, 7);
		expect(xml).toContain("<ID>build-artefacts-expiry</ID>");
		expect(xml).toContain("<Expiration><Days>30</Days></Expiration>");
		expect(xml).toContain("<AbortIncompleteMultipartUpload><DaysAfterInitiation>7</DaysAfterInitiation>");
	});
});

describe("S3 XML parsers", () => {
	test("list objects parses keys, sizes and etags", () => {
		const xml =
			'<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><IsTruncated>false</IsTruncated>' +
			"<Contents><Key>prog/w4/a.md</Key><Size>12</Size><ETag>&quot;aa&quot;</ETag></Contents>" +
			"<Contents><Key>prog/w4/b.json</Key><Size>34</Size><ETag>&quot;bb&quot;</ETag></Contents></ListBucketResult>";
		expect(parseListObjects(xml)).toEqual([
			{ key: "prog/w4/a.md", size: 12, etag: '"aa"', lastModified: null },
			{ key: "prog/w4/b.json", size: 34, etag: '"bb"', lastModified: null },
		]);
	});

	test("list objects decodes numeric character references in etags (MinIO &#34; form)", () => {
		const xml =
			'<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><IsTruncated>false</IsTruncated>' +
			"<Contents><Key>prog/w4/c.md</Key><Size>56</Size><ETag>&#34;cc&#34;</ETag></Contents>" +
			"<Contents><Key>prog/w4/d.md</Key><Size>78</Size><ETag>&#x22;dd&#x22;</ETag></Contents></ListBucketResult>";
		expect(parseListObjects(xml)).toEqual([
			{ key: "prog/w4/c.md", size: 56, etag: '"cc"', lastModified: null },
			{ key: "prog/w4/d.md", size: 78, etag: '"dd"', lastModified: null },
		]);
	});

	test("error code parses from an S3 error body and tolerates junk", () => {
		expect(parseErrorCode("<Error><Code>NoSuchBucket</Code><Message>gone</Message></Error>")).toEqual({
			code: "NoSuchBucket",
			message: "gone",
		});
		expect(parseErrorCode("not xml at all").code).toBe("UnknownError");
	});
});

function fakeHeaders(map: Record<string, string>): FetchResponseLike["headers"] {
	const lower = new Map(Object.entries(map).map(([k, v]) => [k.toLowerCase(), v]));
	return { get: (name) => lower.get(name.toLowerCase()) ?? null };
}

function fakeResponse(status: number, bodyText: string, headers: Record<string, string>): FetchResponseLike {
	return {
		status,
		headers: fakeHeaders(headers),
		arrayBuffer: () => new Blob([bodyText]).arrayBuffer(),
	};
}

function capturingFetch(
	response: FetchResponseLike,
	seen: { url?: string; headers?: Record<string, string> },
): FetchFn {
	return (url, init) => {
		seen.url = url;
		seen.headers = init.headers;
		return Promise.resolve(response);
	};
}

const SETTINGS = {
	endpoint: "http://127.0.0.1:19000",
	accessKey: "test-access",
	secretKey: "test-secret",
	region: "us-east-1",
	timeoutMs: 1000,
};

describe("MinioS3Client over a fake fetch", () => {
	test("putObject signs the request and sends the metadata headers", async () => {
		const seen: { url?: string; headers?: Record<string, string> } = {};
		const client = new MinioS3Client(
			SETTINGS,
			capturingFetch(fakeResponse(200, "", { etag: '"deadbeef"' }), seen),
		);
		const result = await client.putObject(
			"wave-evidence",
			"prog/w4/a.md",
			new TextEncoder().encode("hello"),
			{ contentType: "text/markdown", metadata: { sha256: "abc123" } },
		);
		expect(result.etag).toBe('"deadbeef"');
		expect(seen.url).toBe("http://127.0.0.1:19000/wave-evidence/prog/w4/a.md");
		expect(seen.headers?.["x-amz-meta-sha256"]).toBe("abc123");
		expect(seen.headers?.authorization).toContain("AWS4-HMAC-SHA256 Credential=test-access/");
		expect(seen.headers?.["x-amz-content-sha256"]).toBeDefined();
	});

	test("headBucket answers false on a 404 and true on a 200", async () => {
		const notFound = new MinioS3Client(SETTINGS, () => Promise.resolve(fakeResponse(404, "", {})));
		expect(await notFound.headBucket("wave-evidence")).toBe(false);
		const found = new MinioS3Client(SETTINGS, () => Promise.resolve(fakeResponse(200, "", {})));
		expect(await found.headBucket("wave-evidence")).toBe(true);
	});

	test("bucket config uploads carry a Content-MD5 header", async () => {
		const seen: { url?: string; headers?: Record<string, string> } = {};
		const client = new MinioS3Client(SETTINGS, capturingFetch(fakeResponse(200, "", {}), seen));
		await client.putBucketLifecycle("build-artefacts", buildArtefactLifecycleXml(30, 7));
		expect(seen.headers?.["content-md5"]).toBeDefined();
		expect(seen.headers?.["content-md5"]?.length).toBeGreaterThan(0);
		await client.putBucketVersioning("wave-evidence");
		expect(seen.headers?.["content-md5"]).toBeDefined();
	});

	test("versioning status parses from the subresource response", async () => {
		const seen: { url?: string; headers?: Record<string, string> } = {};
		const client = new MinioS3Client(
			SETTINGS,
			capturingFetch(
				fakeResponse(
					200,
					'<VersioningConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Status>Enabled</Status></VersioningConfiguration>',
					{},
				),
				seen,
			),
		);
		expect(await client.getBucketVersioningStatus("wave-evidence")).toBe("Enabled");
		expect(seen.url).toContain("versioning");
	});
});
