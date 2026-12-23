/**
 * Cloudflare R2 behind the archive's `S3Like` port (v1.19 phase 130): the endpoint settings (XFD-11), the retention-lock probe
 * (XFD-18), and the operation counters with their free-tier budget (XFD-19).
 *
 * Off is unset: with no `SUBSTRATE_R2_ENDPOINT` nothing here is built. No error, row or log line names a bucket, an account or a key.
 */
import { z } from "zod";
import type { S3Like } from "./blob-store-s3.ts";
import { type ArchiveManifest, manifestKey } from "./ledger-period-archive.ts";
import { PlaneConfigError, parsePlaneUrl } from "./planes/plane-kit.ts";

export interface R2Settings {
	readonly endpoint: string;
	readonly accessKeyId: string;
	readonly secretAccessKey: string;
	/** A Cloudflare API token that reads bucket locks and, for the lakehouse, uses R2 Data Catalog. Null when unset. */
	readonly apiToken: string | null;
}

/**
 * The `SUBSTRATE_R2_*` settings, or null while `SUBSTRATE_R2_ENDPOINT` is unset. The endpoint is https, or http on loopback for the twin.
 * Throws {@link PlaneConfigError} naming the variable only.
 */
export function loadR2Settings(env: Record<string, string | undefined>): R2Settings | null {
	if (!env.SUBSTRATE_R2_ENDPOINT?.trim()) return null;
	const endpoint = parsePlaneUrl("SUBSTRATE_R2_ENDPOINT", env.SUBSTRATE_R2_ENDPOINT);
	const accessKeyId = env.SUBSTRATE_R2_ACCESS_KEY_ID?.trim() ?? "";
	const secretAccessKey = env.SUBSTRATE_R2_SECRET_ACCESS_KEY?.trim() ?? "";
	if (accessKeyId === "") throw new PlaneConfigError("SUBSTRATE_R2_ACCESS_KEY_ID is required while SUBSTRATE_R2_ENDPOINT is set");
	if (secretAccessKey === "") throw new PlaneConfigError("SUBSTRATE_R2_SECRET_ACCESS_KEY is required while SUBSTRATE_R2_ENDPOINT is set");
	return { endpoint, accessKeyId, secretAccessKey, apiToken: env.SUBSTRATE_R2_API_TOKEN?.trim() || null };
}

/** The archive's bucket client on R2, counted. A failure keeps only its error code: the client's own message can name the bucket. */
export function createR2Client(settings: R2Settings, bucket: string, counters?: R2Counters): S3Like {
	const { endpoint, accessKeyId, secretAccessKey } = settings;
	return countedR2Client(new Bun.S3Client({ endpoint, bucket, accessKeyId, secretAccessKey, region: "auto" }), counters ?? new R2Counters());
}

/** `client` with each call counted in its R2 class and each failure reduced to its code. */
export function countedR2Client(client: S3Like, counters: R2Counters): S3Like {
	const call = async <T>(kind: "a" | "b" | "free", work: () => Promise<T>): Promise<T> => {
		counters.count(kind);
		try {
			return await work();
		} catch (cause) {
			const code = cause instanceof Error && "code" in cause ? String(cause.code) : "";
			throw new Error(`R2 refused or did not answer (${/^[A-Za-z][A-Za-z0-9_]{0,60}$/.test(code) ? code : "unknown"})`);
		}
	};
	return {
		write: (key, data) => call("a", () => client.write(key, data)),
		exists: (key) => call("b", () => client.exists(key)),
		file: (key) => ({ arrayBuffer: () => call("b", () => client.file(key).arrayBuffer()) }),
		delete: (key) => call("free", () => client.delete(key)),
	};
}

// ---------------------------------------------------------------------------------------------------------------------
// Operation counters (XFD-19)

/** R2's free allowance per calendar month: https://developers.cloudflare.com/r2/pricing/ (read 2026-12-22). */
export const R2_FREE_CLASS_A = 1_000_000;
export const R2_FREE_CLASS_B = 10_000_000;
/** The share of either allowance at which the row turns `degraded`. */
export const R2_BUDGET_WARN = 0.8;

export interface R2Usage {
	readonly classA: number;
	readonly classB: number;
	/** Start of what was counted: this process's start, or the start of the UTC month when that is later. */
	readonly since: string;
}

/**
 * Class A (writes) and class B (reads) calls this process sent in the current UTC month. Deletes are free and not counted. The numbers
 * are a floor: other processes and earlier runs of this one are not in them.
 */
export class R2Counters {
	private classA = 0;
	private classB = 0;
	private since: Date;
	private readonly now: () => number;

	constructor(now: () => number = Date.now) {
		this.now = now;
		this.since = new Date(now());
	}

	private roll(): void {
		const now = new Date(this.now());
		const month = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
		if (this.since.getTime() >= month) return;
		this.classA = 0;
		this.classB = 0;
		this.since = new Date(month);
	}

	count(kind: "a" | "b" | "free"): void {
		this.roll();
		if (kind === "a") this.classA += 1;
		else if (kind === "b") this.classB += 1;
	}

	read(): R2Usage {
		this.roll();
		return { classA: this.classA, classB: this.classB, since: this.since.toISOString() };
	}
}

// ---------------------------------------------------------------------------------------------------------------------
// Retention locks (XFD-18)

const LOCK_CALL_MS = 10_000;
/** `<account>.r2.cloudflarestorage.com`, or `<account>.<jurisdiction>.r2.cloudflarestorage.com`. */
const R2_HOST = /^([0-9a-f]{32})\.(?:([a-z][a-z-]*)\.)?r2\.cloudflarestorage\.com$/;

const LockRuleSchema = z.object({ enabled: z.boolean(), prefix: z.string().nullish(), condition: z.object({ type: z.string(), maxAgeSeconds: z.number().optional(), date: z.string().optional() }) });
const LockAnswerSchema = z.object({ success: z.literal(true), result: z.object({ rules: z.array(LockRuleSchema).nullish() }) });
type LockRule = z.infer<typeof LockRuleSchema>;

/** Whether `rule` still holds an object at `key` written at `writtenMs`. An unknown condition holds nothing. Pure. */
export function lockHolds(rule: LockRule, key: string, writtenMs: number, nowMs: number): boolean {
	if (!rule.enabled || !key.startsWith(rule.prefix ?? "")) return false;
	const { type, maxAgeSeconds, date } = rule.condition;
	if (type === "Indefinite") return true;
	if (type === "Date" && date !== undefined) return Date.parse(date) > nowMs;
	return type === "Age" && maxAgeSeconds !== undefined && writtenMs <= nowMs && writtenMs + maxAgeSeconds * 1000 > nowMs;
}

/**
 * The gate's lock port for an R2 bucket. R2 has no per-object lock in its S3 API, so this reads the bucket's lock rules from the
 * Cloudflare API and answers whether they hold both the manifest and the events blob now. The age rule counts from the manifest's
 * `created_at`, taken between the blob's upload and the manifest's. Anything unreadable rejects, and the gate refuses.
 */
export function r2RetentionProbe(settings: R2Settings, bucket: string, prefix: string, deps: { readonly fetchImpl?: typeof fetch | undefined; readonly now?: (() => number) | undefined } = {}): (manifest: ArchiveManifest) => Promise<boolean> {
	const host = R2_HOST.exec(new URL(settings.endpoint).hostname);
	const base = prefix === "" || prefix.endsWith("/") ? prefix : `${prefix}/`;
	// Fetched once per TTL window and shared while in flight: a TTL gate check probes once per expiring
	// period, so refetching every time would spend one Cloudflare call per day. A failure is not cached.
	const RULES_TTL_MS = 60_000;
	let cached: { readonly rules: readonly LockRule[]; readonly at: number } | null = null;
	let rulesPromise: Promise<readonly LockRule[]> | null = null;
	const loadRules = (): Promise<readonly LockRule[]> => {
		if (cached !== null && (deps.now ?? Date.now)() - cached.at < RULES_TTL_MS) return Promise.resolve(cached.rules);
		if (rulesPromise !== null) return rulesPromise;
		rulesPromise = (async () => {
			if (host === null || settings.apiToken === null) throw new Error("the bucket's lock rules cannot be read: SUBSTRATE_R2_ENDPOINT must be an R2 account endpoint and SUBSTRATE_R2_API_TOKEN set");
			const headers: Record<string, string> = { authorization: `Bearer ${settings.apiToken}` };
			if (host[2] !== undefined) headers["cf-r2-jurisdiction"] = host[2];
			const response = await (deps.fetchImpl ?? fetch)(`https://api.cloudflare.com/client/v4/accounts/${host[1]}/r2/buckets/${encodeURIComponent(bucket)}/lock`, { headers, redirect: "error", signal: AbortSignal.timeout(LOCK_CALL_MS) });
			if (!response.ok) throw new Error(`the bucket's lock rules could not be read: http ${response.status}`);
			const answer = LockAnswerSchema.safeParse(await response.json());
			if (!answer.success) throw new Error("the bucket's lock rules answer is not readable");
			const rules = answer.data.result.rules ?? [];
			cached = { rules, at: (deps.now ?? Date.now)() };
			return rules;
		})();
		return rulesPromise;
	};
	return async (manifest) => {
		const pending = loadRules();
		try {
			const rules = await pending;
			const nowMs = (deps.now ?? Date.now)();
			const writtenMs = Date.parse(manifest.created_at);
			return [`${base}${manifestKey(manifest.period)}`, `${base}blobs/${manifest.sha256}`].every((key) => rules.some((rule) => lockHolds(rule, key, writtenMs, nowMs)));
		} finally {
			if (rulesPromise === pending) rulesPromise = null;
		}
	};
}
