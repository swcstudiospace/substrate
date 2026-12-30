/**
 * The lakehouse on the estate's own catalog plane (phase 130, D6): Apache Polaris as the REST catalog and the S3 bucket its
 * warehouse lives in, instead of Cloudflare R2. Off is unset: with no `SUBSTRATE_ICEBERG_CLIENT_ID` nothing here is built and
 * the opener keeps its R2 wiring.
 *
 * The catalog bearer is never configured directly. A token is minted from the client credential by the OAuth2
 * client-credentials grant against the catalog's own token endpoint, cached until it nears expiry, and minted again after
 * that, so a long operator run never rides an expired token and no static bearer sits in the environment. No error names a
 * URL, a bucket or a credential.
 */
import type { S3Like } from "./blob-store-s3.ts";
import { IcebergError } from "./planes/iceberg.ts";
import { PlaneConfigError, parsePlaneUrl } from "./planes/plane-kit.ts";

export interface PolarisSettings {
	readonly clientId: string;
	readonly clientSecret: string;
	/** The OAuth2 scope asked for, or null to ask for the roles the principal holds. */
	readonly scope: string | null;
	readonly s3Endpoint: string;
	readonly s3AccessKeyId: string;
	readonly s3SecretAccessKey: string;
	readonly s3Region: string;
}

/** One required companion of `SUBSTRATE_ICEBERG_CLIENT_ID`: its trimmed value, or a refusal naming the variable only. */
function required(env: Record<string, string | undefined>, name: string): string {
	const value = env[name]?.trim() ?? "";
	if (value === "") throw new PlaneConfigError(`${name} is required while SUBSTRATE_ICEBERG_CLIENT_ID is set`);
	return value;
}

/**
 * The `SUBSTRATE_ICEBERG_*` Polaris settings, or null while `SUBSTRATE_ICEBERG_CLIENT_ID` is unset. A set client id with a
 * missing companion throws {@link PlaneConfigError} naming the variable only.
 */
export function loadPolarisSettings(env: Record<string, string | undefined>): PolarisSettings | null {
	const clientId = env.SUBSTRATE_ICEBERG_CLIENT_ID?.trim() ?? "";
	if (clientId === "") return null;
	return {
		clientId,
		clientSecret: required(env, "SUBSTRATE_ICEBERG_CLIENT_SECRET"),
		scope: env.SUBSTRATE_ICEBERG_OAUTH_SCOPE?.trim() || null,
		s3Endpoint: parsePlaneUrl("SUBSTRATE_ICEBERG_S3_ENDPOINT", required(env, "SUBSTRATE_ICEBERG_S3_ENDPOINT")),
		s3AccessKeyId: required(env, "SUBSTRATE_ICEBERG_S3_ACCESS_KEY_ID"),
		s3SecretAccessKey: required(env, "SUBSTRATE_ICEBERG_S3_SECRET_ACCESS_KEY"),
		s3Region: env.SUBSTRATE_ICEBERG_S3_REGION?.trim() || "us-east-1",
	};
}

/** The lakehouse's bucket client on the warehouse's own S3 endpoint, signed with the lakehouse's own key pair. */
export function createPolarisS3Client(settings: PolarisSettings, bucket: string): S3Like {
	return new Bun.S3Client({ endpoint: settings.s3Endpoint, bucket, accessKeyId: settings.s3AccessKeyId, secretAccessKey: settings.s3SecretAccessKey, region: settings.s3Region });
}

// ---------------------------------------------------------------------------------------------------------------------
// The token source

/** A fresh token is minted this long before the cached one expires. */
const REFRESH_MARGIN_MS = 30_000;
/** The lifetime a token answer is taken to have when it does not say, or says nothing usable. */
const DEFAULT_TOKEN_TTL_MS = 3_600_000;
const MINT_CALL_MS = 30_000;

export interface PolarisTokenSourceOptions {
	/** The catalog's base URL; its token endpoint hangs below it. */
	readonly catalogUrl: string;
	readonly clientId: string;
	readonly clientSecret: string;
	/** The OAuth2 scope asked for, or null to ask for the roles the principal holds. */
	readonly scope: string | null;
	readonly fetchImpl?: typeof fetch | undefined;
	readonly now?: (() => number) | undefined;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Mints catalog bearer tokens from one client credential and caches each until it nears expiry. Concurrent asks share the
 * one mint in flight. A failed mint is not remembered, so the next ask tries again.
 */
export class PolarisTokenSource {
	readonly #url: string;
	readonly #clientId: string;
	readonly #clientSecret: string;
	readonly #scope: string | null;
	readonly #fetchImpl: typeof fetch;
	readonly #now: () => number;
	#cached: { readonly token: string; readonly expiresAtMs: number } | null = null;
	#minting: Promise<string> | null = null;

	constructor(options: PolarisTokenSourceOptions) {
		this.#url = `${options.catalogUrl.replace(/\/+$/, "")}/v1/oauth/tokens`;
		this.#clientId = options.clientId;
		this.#clientSecret = options.clientSecret;
		this.#scope = options.scope;
		this.#fetchImpl = options.fetchImpl ?? fetch;
		this.#now = options.now ?? Date.now;
	}

	/** A bearer token for the catalog: the cached one while it is fresh, a newly minted one otherwise. */
	async token(): Promise<string> {
		if (this.#cached !== null && this.#now() < this.#cached.expiresAtMs - REFRESH_MARGIN_MS) return this.#cached.token;
		this.#minting ??= this.#mint().finally(() => {
			this.#minting = null;
		});
		return this.#minting;
	}

	/** Forgets the cached token, so the next call mints one: a restarted catalog refuses the tokens it issued before. */
	invalidate(): void {
		this.#cached = null;
	}

	async #mint(): Promise<string> {
		const form = new URLSearchParams({ grant_type: "client_credentials", client_id: this.#clientId, client_secret: this.#clientSecret });
		if (this.#scope !== null) form.set("scope", this.#scope);
		let response: Response;
		try {
			response = await this.#fetchImpl(this.#url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: form.toString(), redirect: "error", signal: AbortSignal.timeout(MINT_CALL_MS) });
		} catch {
			throw new IcebergError("unavailable", "the Iceberg catalog token could not be minted");
		}
		if (!response.ok) throw new IcebergError("unavailable", `the Iceberg catalog token was refused: http ${response.status}`);
		const body: unknown = await response.json().catch(() => null);
		const token = isRecord(body) && typeof body.access_token === "string" && body.access_token !== "" ? body.access_token : null;
		if (token === null) throw new IcebergError("unavailable", "the Iceberg catalog token answer held no token");
		const seconds = isRecord(body) && typeof body.expires_in === "number" && Number.isFinite(body.expires_in) && body.expires_in > 0 ? body.expires_in : DEFAULT_TOKEN_TTL_MS / 1000;
		this.#cached = { token, expiresAtMs: this.#now() + seconds * 1000 };
		return token;
	}
}
