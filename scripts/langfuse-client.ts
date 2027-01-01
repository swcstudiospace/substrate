/**
 * Minimal Langfuse public API client for `langfuse-maintain.ts`: basic auth,
 * a timeout on every attempt, 429 backoff, and pagination.
 *
 * Errors name the method, path and status only; a response body can hold trace
 * text, so it never reaches a message.
 */

export interface LangfuseConfig {
	/** Origin only, no trailing slash. */
	origin: string;
	publicKey: string;
	secretKey: string;
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Whether a credential may be sent to this URL: https, or http that never leaves the machine. */
export function isSecureTransport(url: URL): boolean {
	return url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK.has(url.hostname));
}

/** The three LANGFUSE_* settings, or why they are unusable. Same host rule as the server's trace export. */
export function readLangfuseConfig(env: Record<string, string | undefined>): LangfuseConfig | { problem: string } {
	const host = env.LANGFUSE_HOST?.trim() ?? "";
	const publicKey = env.LANGFUSE_PUBLIC_KEY?.trim() ?? "";
	const secretKey = env.LANGFUSE_SECRET_KEY?.trim() ?? "";
	const missing = [
		["LANGFUSE_HOST", host],
		["LANGFUSE_PUBLIC_KEY", publicKey],
		["LANGFUSE_SECRET_KEY", secretKey],
	].flatMap(([name, value]) => (value === "" ? [name] : []));
	if (missing.length > 0) return { problem: `missing ${missing.join(", ")}` };
	let url: URL;
	try {
		url = new URL(host);
	} catch {
		return { problem: "LANGFUSE_HOST is not a URL" };
	}
	if (!isSecureTransport(url)) return { problem: "LANGFUSE_HOST must be https, or http on a loopback host" };
	return { origin: url.origin, publicKey, secretKey };
}

export class LangfuseError extends Error {
	constructor(
		readonly status: number,
		method: string,
		path: string,
		detail = "",
	) {
		super(`langfuse ${method} ${path} answered ${status}${detail}`);
		this.name = "LangfuseError";
	}
}

export function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

export interface LangfuseClientOptions {
	fetchImpl: (url: string, init: RequestInit) => Promise<Response>;
	sleep: (ms: number) => Promise<void>;
	timeoutMs?: number;
	/** Retries after a 429, per request. */
	maxRetries?: number;
}

export interface RequestInput {
	query?: Record<string, string>;
	body?: unknown;
}

export interface ScanResult {
	/** True when rows remained after the page cap, so the caller saw only part of the set. */
	truncated: boolean;
}

export interface LangfuseClient {
	request(method: "GET" | "POST" | "DELETE", path: string, input?: RequestInput): Promise<unknown>;
	/**
	 * Visit every row of a list route, following either cursor (`meta.cursor`, Observations v2) or page-number
	 * (`meta.totalPages`) pagination. `visit` returns false to stop early.
	 */
	scan(path: string, query: Record<string, string>, visit: (row: Record<string, unknown>) => boolean, style?: "page" | "cursor"): Promise<ScanResult>;
}

export const MAX_PAGES = 200;
const MAX_BACKOFF_MS = 60_000;

/** Seconds from `Retry-After` when it is a number, else exponential; capped either way. */
function backoffMs(retryAfter: string | null, attempt: number): number {
	const seconds = retryAfter === null ? Number.NaN : Number(retryAfter);
	return Math.min(MAX_BACKOFF_MS, Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : 1000 * 2 ** attempt);
}

/** A successful reply's JSON. A delete may answer 204 or an empty body; any other empty reply is a broken one. */
async function parseReply(response: Response, method: string, path: string): Promise<unknown> {
	const payload = await response.text();
	if (method === "DELETE" && payload === "") return null;
	try {
		return JSON.parse(payload);
	} catch {
		// The parser's message quotes the body, which can hold trace text.
		throw new LangfuseError(response.status, method, path, " with a body that is not JSON");
	}
}

export function createLangfuseClient(config: LangfuseConfig, options: LangfuseClientOptions): LangfuseClient {
	const { fetchImpl, sleep, timeoutMs = 30_000, maxRetries = 5 } = options;
	const authorization = `Basic ${Buffer.from(`${config.publicKey}:${config.secretKey}`).toString("base64")}`;

	const request: LangfuseClient["request"] = async (method, path, input = {}) => {
		const search = input.query === undefined ? "" : `?${new URLSearchParams(input.query)}`;
		const headers: Record<string, string> = { authorization };
		if (input.body !== undefined) headers["content-type"] = "application/json";
		for (let attempt = 0; ; attempt++) {
			const response = await fetchImpl(`${config.origin}${path}${search}`, {
				method,
				headers,
				redirect: "error",
				signal: AbortSignal.timeout(timeoutMs),
				...(input.body === undefined ? {} : { body: JSON.stringify(input.body) }),
			});
			if (response.status === 429 && attempt < maxRetries) {
				await response.body?.cancel();
				await sleep(backoffMs(response.headers.get("retry-after"), attempt));
				continue;
			}
			// 207 is a partly rejected batch: not a success.
			if (response.ok && response.status !== 207) return parseReply(response, method, path);
			await response.body?.cancel();
			throw new LangfuseError(response.status, method, path);
		}
	};

	const scan: LangfuseClient["scan"] = async (path, query, visit, style = "page") => {
		let cursor: string | null = null;
		for (let page = 1; page <= MAX_PAGES; page++) {
			const next: Record<string, string> = style === "page" ? { page: String(page) } : cursor === null ? {} : { cursor };
			const reply = await request("GET", path, { query: { ...query, ...next } });
			if (!isRecord(reply) || !Array.isArray(reply.data)) throw new Error(`langfuse GET ${path} returned no data list`);
			for (const row of reply.data) if (isRecord(row) && !visit(row)) return { truncated: false };
			const meta = isRecord(reply.meta) ? reply.meta : {};
			if (style === "cursor") {
				// A short or empty page is not the end; only an absent cursor is.
				if (typeof meta.cursor !== "string" || meta.cursor === "") return { truncated: false };
				cursor = meta.cursor;
			} else {
				// Without a count, later pages would be dropped silently. A count of 0 (an empty list) ends here too,
				// after this page's rows were visited, so none are lost.
				if (typeof meta.totalPages !== "number") throw new Error(`langfuse GET ${path} returned no page count`);
				if (page >= meta.totalPages) return { truncated: false };
			}
		}
		return { truncated: true };
	};

	return { request, scan };
}
