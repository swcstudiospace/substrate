import { DEFAULT_TEI_BATCH, DEFAULT_TEI_TIMEOUT_MS, type TeiConfig } from "./config.ts";

/**
 * Remote embedding-plane reach (SPE-44274, SPE-44310).
 *
 * The remote plane is configured through its own `SUBSTRATE_TEI_REMOTE_*`
 * variables so it can never be confused with the local endpoint: `URL` names
 * it, `API_KEY` is sent as a bearer token when requests are made and is never
 * logged or reported, `MODEL` and `DIM` are the pins. A pin left unset (or
 * holding a value outside the accepted range) is learned from the first good
 * answer and then held for the life of the process.
 *
 * Fail-fast: anything the operator must fix before the plane may be used is a
 * refusal (`refused` / `refused-overlap`), never a silent fallback. Only an
 * unset URL is quiet (`disabled`): the remote plane is simply not configured.
 * Reason strings name the variable at fault, never its value.
 */

/** A parsed remote-plane configuration. `model` / `dim` pins stay absent until learned when unset or unusable. */
export interface RemoteTeiConfig {
	url: string;
	apiKey: string;
	model?: string;
	dim?: number;
}

/** Why the remote plane may not be used. `disabled` is quiet (unset URL); the other two refuse boot. */
export type RemoteTeiRefusal = "disabled" | "refused" | "refused-overlap";

export type RemoteTeiResult = { ok: true; config: RemoteTeiConfig } | { ok: false; reason: RemoteTeiRefusal };

const REMOTE_URL_VAR = "SUBSTRATE_TEI_REMOTE_URL";
const REMOTE_KEY_VAR = "SUBSTRATE_TEI_REMOTE_API_KEY";
const REMOTE_MODEL_VAR = "SUBSTRATE_TEI_REMOTE_MODEL";
const REMOTE_DIM_VAR = "SUBSTRATE_TEI_REMOTE_DIM";

/**
 * The loopback host-plus-port the remote plane must not point at: the local
 * endpoint default lives there, so a remote URL resolving to it would send
 * remote traffic back at this process. Compared as host plus port only; the
 * scheme is always different (remote requires https, see below).
 */
const LOCAL_LOOPBACK_PORT = "8080";

/** True for the loopback hostnames: `localhost`, the `127/8` block and `::1`. */
function isLoopbackHostname(hostname: string): boolean {
	const host = hostname.toLowerCase();
	if (host === "localhost" || host === "::1" || host === "[::1]") return true;
	if (host.startsWith("127.")) {
		const tail = host.slice(4);
		if (/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(tail)) {
			return tail.split(".").every((octet) => Number(octet) <= 255);
		}
	}
	return false;
}

/**
 * A dimension pin: all digits and inside 1..8192, else undefined so the caller
 * learns it from the first good answer. Mirrors the local `DIM` rule; a bad
 * pin never refuses boot. Names the variable, never the value it held.
 */
function parseDimPin(raw: string | undefined): { dim: number | undefined; rejected: string | null } {
	const text = raw?.trim() ?? "";
	if (/^\d+$/.test(text) && Number(text) >= 1 && Number(text) <= 8192) {
		return { dim: Number(text), rejected: null };
	}
	return { dim: undefined, rejected: text ? REMOTE_DIM_VAR : null };
}

/**
 * Read the remote embedding-plane reach from the environment.
 *
 * - URL unset or blank: `{ ok: false, reason: "disabled" }`.
 * - URL present but unparsable, or not the https scheme: `refused`.
 * - Token missing or blank: `refused`.
 * - https URL on the loopback host-plus-port above: `refused-overlap`.
 * - Otherwise `{ ok: true, config }` with the trailing slashes trimmed off
 *   the URL and unset pins left absent.
 */
export function parseRemoteTeiConfig(env: Record<string, string | undefined> = process.env): RemoteTeiResult {
	const rawUrl = env[REMOTE_URL_VAR]?.trim().replace(/\/+$/, "");
	if (!rawUrl) return { ok: false, reason: "disabled" };
	let parsed: URL;
	try {
		parsed = new URL(rawUrl);
	} catch {
		return { ok: false, reason: "refused" };
	}
	if (parsed.protocol !== "https:") return { ok: false, reason: "refused" };
	const apiKey = env[REMOTE_KEY_VAR]?.trim();
	if (!apiKey) return { ok: false, reason: "refused" };
	if (isLoopbackHostname(parsed.hostname) && parsed.port === LOCAL_LOOPBACK_PORT) {
		return { ok: false, reason: "refused-overlap" };
	}
	const model = env[REMOTE_MODEL_VAR]?.trim();
	const { dim } = parseDimPin(env[REMOTE_DIM_VAR]);
	return {
		ok: true,
		config: {
			url: rawUrl,
			apiKey,
			...(model ? { model } : {}),
			...(dim !== undefined ? { dim } : {}),
		},
	};
}

/**
 * Convert a parsed remote config to the client config the TEI factory takes,
 * with the standard timeout/batch defaults. Bearer, model and dim pins carry
 * over unchanged; unset pins stay unset so the client learns and holds them.
 */
export function remoteToTeiConfig(remote: RemoteTeiConfig): TeiConfig {
	return {
		url: remote.url,
		...(remote.apiKey === "" ? {} : { apiKey: remote.apiKey }),
		...(remote.model === undefined ? {} : { model: remote.model }),
		...(remote.dim === undefined ? {} : { dim: remote.dim }),
		timeoutMs: DEFAULT_TEI_TIMEOUT_MS,
		batch: DEFAULT_TEI_BATCH,
	};
}
