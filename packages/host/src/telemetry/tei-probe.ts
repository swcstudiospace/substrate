/**
 * TEI (text-embeddings-inference) probe for the embedding plane.
 *
 * One probe per call, pure over an injected fetch (mirroring the style of
 * `packages/mcp-server/src/fabric/status.ts`: no module-level I/O, no clock,
 * no environment reads — the caller supplies the base URL and the fetch, so
 * unit tests inject a recording fake and no live I/O ever happens there).
 *
 * A probe is `ok` only when BOTH hold:
 *   1. `GET /health` answers 200, and
 *   2. `POST /v1/embeddings` with a batch of {@link TEI_PROBE_BATCH} texts
 *      answers 200 with a first vector of {@link TEI_PROBE_DIM} dimensions.
 * Anything else — a non-200, an unreachable service, an unparsable body, a
 * wrong dimension — is `degraded`, never a thrown error and never an
 * error string in place of a state: callers switch on `state`.
 *
 * The probe short-circuits: when `/health` is not 200 the embeddings call is
 * not made, so one probe is at most one health request plus one embeddings
 * request.
 */

/** Batch size of the embeddings leg of the probe. */
export const TEI_PROBE_BATCH = 32;

/** Expected dimension of the first embedding vector (BAAI/bge-small-en-v1.5). */
export const TEI_PROBE_DIM = 384;

/** The fetch shape the probe needs; the global `fetch` satisfies it. */
export type TeiProbeFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** Per-request budget for each probe call. A hung endpoint settles as `unreachable` within this bound, never hangs the probe. */
export const TEI_PROBE_TIMEOUT_MS = 5_000;

export type TeiProbeState = "ok" | "degraded";

/** Why a probe degraded. Closed: callers and dashboards switch on it. */
export const TEI_PROBE_REASONS = [
	"ok",
	"health-not-200",
	"embed-not-200",
	"unreachable",
	"bad-response",
	"wrong-dim",
] as const;
export type TeiProbeReason = (typeof TEI_PROBE_REASONS)[number];

export interface TeiProbeResult {
	/** `ok` only when health is 200 and the first vector is 384-dim. */
	state: TeiProbeState;
	reason: TeiProbeReason;
	/** `/health` status, or null when the request never answered. */
	healthStatus: number | null;
	/** Dimension of the first vector, or null when no vector was read. */
	dim: number | null;
	/** Batch size sent on the embeddings leg (0 when it was not sent). */
	batch: number;
}

/**
 * The first vector of a `/v1/embeddings` body, in either wire shape:
 * the OpenAI-compatible `{ data: [{ embedding: [...] }] }` or TEI's native
 * `[[...], ...]`. Returns null when the body carries no vector.
 */
function firstVector(body: unknown): number[] | null {
	if (Array.isArray(body)) {
		const first = body[0];
		return Array.isArray(first) && first.every((n) => typeof n === "number") ? first : null;
	}
	if (body !== null && typeof body === "object" && "data" in body) {
		const data = body.data;
		if (Array.isArray(data)) {
			const first = data[0];
			if (first !== null && typeof first === "object" && "embedding" in first) {
				const embedding = first.embedding;
				if (Array.isArray(embedding) && embedding.every((n) => typeof n === "number")) {
					return embedding;
				}
			}
		}
	}
	return null;
}

function degraded(reason: TeiProbeReason, healthStatus: number | null, dim: number | null, batch: number): TeiProbeResult {
	return { state: "degraded", reason, healthStatus, dim, batch };
}

/**
 * Probe one TEI base URL (for example `http://127.0.0.1:8080`). Never
 * rejects: every failure settles to a `degraded` result.
 */
export async function probeTei(
	baseUrl: string,
	fetchImpl: TeiProbeFetch = globalThis.fetch,
	timeoutMs = TEI_PROBE_TIMEOUT_MS,
): Promise<TeiProbeResult> {
	const base = baseUrl.replace(/\/+$/, "");

	let health: Response;
	try {
		health = await fetchImpl(`${base}/health`, { method: "GET", signal: AbortSignal.timeout(timeoutMs) });
	} catch {
		return degraded("unreachable", null, null, 0);
	}
	if (health.status !== 200) {
		return degraded("health-not-200", health.status, null, 0);
	}

	const inputs = Array.from({ length: TEI_PROBE_BATCH }, () => "tei-probe");
	let embed: Response;
	try {
		embed = await fetchImpl(`${base}/v1/embeddings`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ input: inputs }),
			signal: AbortSignal.timeout(timeoutMs),
		});
	} catch {
		return degraded("unreachable", health.status, null, TEI_PROBE_BATCH);
	}
	if (embed.status !== 200) {
		return degraded("embed-not-200", health.status, null, TEI_PROBE_BATCH);
	}

	let body: unknown;
	try {
		body = await embed.json();
	} catch {
		return degraded("bad-response", health.status, null, TEI_PROBE_BATCH);
	}
	const vector = firstVector(body);
	if (vector === null) {
		return degraded("bad-response", health.status, null, TEI_PROBE_BATCH);
	}
	if (vector.length !== TEI_PROBE_DIM) {
		return degraded("wrong-dim", health.status, vector.length, TEI_PROBE_BATCH);
	}
	return { state: "ok", reason: "ok", healthStatus: health.status, dim: vector.length, batch: TEI_PROBE_BATCH };
}
