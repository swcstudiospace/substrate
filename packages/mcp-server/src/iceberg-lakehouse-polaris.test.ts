import { describe, expect, test } from "bun:test";
import { createPolarisS3Client, loadPolarisSettings, PolarisTokenSource } from "./iceberg-lakehouse-polaris.ts";
import { defined } from "./test-support.ts";
import { IcebergError } from "./planes/iceberg.ts";
import { PlaneConfigError } from "./planes/plane-kit.ts";

const ENV = {
	SUBSTRATE_ICEBERG_CLIENT_ID: "lakehouse-id",
	SUBSTRATE_ICEBERG_CLIENT_SECRET: "lakehouse-secret",
	SUBSTRATE_ICEBERG_S3_ENDPOINT: "http://127.0.0.1:19000",
	SUBSTRATE_ICEBERG_S3_ACCESS_KEY_ID: "lakehouse-key",
	SUBSTRATE_ICEBERG_S3_SECRET_ACCESS_KEY: "lakehouse-key-secret",
};

describe("Polaris settings (D6)", () => {
	test("unset is off: no client id, no settings", () => {
		expect(loadPolarisSettings({})).toBeNull();
		expect(loadPolarisSettings({ SUBSTRATE_ICEBERG_CLIENT_ID: "  " })).toBeNull();
	});
	test("a full set parses, with the scope and region defaults", () => {
		expect(loadPolarisSettings(ENV)).toEqual({ clientId: "lakehouse-id", clientSecret: "lakehouse-secret", scope: null, s3Endpoint: "http://127.0.0.1:19000", s3AccessKeyId: "lakehouse-key", s3SecretAccessKey: "lakehouse-key-secret", s3Region: "us-east-1" });
		expect(loadPolarisSettings({ ...ENV, SUBSTRATE_ICEBERG_OAUTH_SCOPE: "PRINCIPAL_ROLE:lakehouse-operator", SUBSTRATE_ICEBERG_S3_REGION: "eu-west-1" })).toMatchObject({ scope: "PRINCIPAL_ROLE:lakehouse-operator", s3Region: "eu-west-1" });
	});
	test("each missing companion is refused by its variable name, and no value is quoted", () => {
		for (const name of ["SUBSTRATE_ICEBERG_CLIENT_SECRET", "SUBSTRATE_ICEBERG_S3_ENDPOINT", "SUBSTRATE_ICEBERG_S3_ACCESS_KEY_ID", "SUBSTRATE_ICEBERG_S3_SECRET_ACCESS_KEY"] as const) {
			const env = { ...ENV, [name]: "" };
			expect(() => loadPolarisSettings(env)).toThrow(name);
			expect(() => loadPolarisSettings(env)).toThrow(PlaneConfigError);
			expect(() => loadPolarisSettings(env)).not.toThrow("lakehouse-secret");
		}
	});
	test("a plaintext non-loopback S3 endpoint is refused", () => {
		expect(() => loadPolarisSettings({ ...ENV, SUBSTRATE_ICEBERG_S3_ENDPOINT: "http://minio.example:9000" })).toThrow("SUBSTRATE_ICEBERG_S3_ENDPOINT");
	});
	test("the S3 client is the bucket port's shape", () => {
		const client = createPolarisS3Client(defined(loadPolarisSettings(ENV)), "warehouse");
		expect(typeof client.write).toBe("function");
		expect(typeof client.file).toBe("function");
		expect(typeof client.exists).toBe("function");
		expect(typeof client.delete).toBe("function");
	});
});

interface Mint {
	readonly url: string;
	readonly body: string;
}

/** A token endpoint that answers `tokens` in order and records every ask. */
function tokenEndpoint(tokens: readonly string[], expiresIn = 3600) {
	const asks: Mint[] = [];
	let served = 0;
	const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
		asks.push({ url: String(input), body: String(init?.body ?? "") });
		const token = tokens[Math.min(served++, tokens.length - 1)];
		return new Response(JSON.stringify({ access_token: token, expires_in: expiresIn }), { status: 200, headers: { "content-type": "application/json" } });
	}) as unknown as typeof fetch;
	return { asks, fetchImpl };
}

const source = (fetchImpl: typeof fetch, now?: () => number) => new PolarisTokenSource({ catalogUrl: "http://catalog.test/api/catalog", clientId: "lakehouse-id", clientSecret: "lakehouse-secret", scope: "PRINCIPAL_ROLE:lakehouse-operator", fetchImpl, ...(now === undefined ? {} : { now }) });

describe("the Polaris token source (D6)", () => {
	test("a token is minted by client credentials from the catalog's own endpoint, then cached", async () => {
		const { asks, fetchImpl } = tokenEndpoint(["tok-1"]);
		const tokens = source(fetchImpl);
		expect(await tokens.token()).toBe("tok-1");
		expect(await tokens.token()).toBe("tok-1");
		expect(asks).toHaveLength(1);
		expect(asks[0]?.url).toBe("http://catalog.test/api/catalog/v1/oauth/tokens");
		const form = new URLSearchParams(asks[0]?.body);
		expect(form.get("grant_type")).toBe("client_credentials");
		expect(form.get("client_id")).toBe("lakehouse-id");
		expect(form.get("client_secret")).toBe("lakehouse-secret");
		expect(form.get("scope")).toBe("PRINCIPAL_ROLE:lakehouse-operator");
	});
	test("concurrent asks share the one mint in flight", async () => {
		const { asks, fetchImpl } = tokenEndpoint(["tok-1"]);
		const tokens = source(fetchImpl);
		expect(await Promise.all([tokens.token(), tokens.token(), tokens.token()])).toEqual(["tok-1", "tok-1", "tok-1"]);
		expect(asks).toHaveLength(1);
	});
	test("a token nearing expiry is minted again", async () => {
		const { asks, fetchImpl } = tokenEndpoint(["tok-1", "tok-2"], 120);
		let now = 1_000_000;
		const tokens = source(fetchImpl, () => now);
		expect(await tokens.token()).toBe("tok-1");
		now += 100_000;
		expect(await tokens.token()).toBe("tok-2");
		expect(asks).toHaveLength(2);
	});
	test("a failed mint is one typed error, is not remembered, and the next ask tries again", async () => {
		let calls = 0;
		const fetchImpl = (async () => {
			calls++;
			if (calls === 1) throw new Error("connection refused at http://catalog.test with lakehouse-secret");
			return new Response(JSON.stringify({ access_token: "tok-2", expires_in: 3600 }), { status: 200 });
		}) as unknown as typeof fetch;
		const tokens = source(fetchImpl);
		const failure = await tokens.token().catch((cause: unknown) => cause);
		expect(failure).toBeInstanceOf(IcebergError);
		expect(failure).toMatchObject({ rule: "unavailable", message: "the Iceberg catalog token could not be minted" });
		expect(await tokens.token()).toBe("tok-2");
		expect(calls).toBe(2);
	});
	test("a refused mint and an answer with no token are typed errors with no detail", async () => {
		const refused = source((async () => new Response("no", { status: 401 })) as unknown as typeof fetch);
		await expect(refused.token()).rejects.toMatchObject({ rule: "unavailable", message: "the Iceberg catalog token was refused: http 401" });
		const empty = source((async () => new Response(JSON.stringify({ expires_in: 3600 }), { status: 200 })) as unknown as typeof fetch);
		await expect(empty.token()).rejects.toMatchObject({ rule: "unavailable", message: "the Iceberg catalog token answer held no token" });
	});
	test("no scope is sent when none is configured", async () => {
		const { asks, fetchImpl } = tokenEndpoint(["tok-1"]);
		const tokens = new PolarisTokenSource({ catalogUrl: "http://catalog.test/api/catalog/", clientId: "id", clientSecret: "secret", scope: null, fetchImpl });
		expect(await tokens.token()).toBe("tok-1");
		expect(new URLSearchParams(asks[0]?.body).has("scope")).toBe(false);
		expect(asks[0]?.url).toBe("http://catalog.test/api/catalog/v1/oauth/tokens");
	});
});
