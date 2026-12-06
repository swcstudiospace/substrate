import { DEFAULT_TEI_BATCH, DEFAULT_TEI_TIMEOUT_MS, type TeiConfig } from "./config.ts";

/**
 * Tailnet embedding-plane reach (SB-2, SPE-45215).
 *
 * The second embedding plane: the operator's fastembed standby
 * (EmbedStandby) served from a machine on the tailnet, enrolled as the
 * local TEI's peer. It is configured through its own
 * `SUBSTRATE_TEI_TAILNET_*` variables so it can never be confused with
 * the local endpoint (`TEI_URL`) or the https remote profile
 * (`SUBSTRATE_TEI_REMOTE_*`, TEI-Mac W1): `URL` names it, `API_KEY` is
 * sent as a bearer token when requests are made and is never logged
 * or reported, `MODEL` and `DIM` are the pins.
 *
 * Transport rule (the tailnet class): the standby serves plain http,
 * so http is permitted ONLY when the host is an IPv4 literal inside
 * 100.64.0.0/10 — the tailnet CGNAT range, where the WireGuard tunnel
 * is the transport security. An http URL naming a DNS name or an
 * address outside that range is refused: there is no way to know the
 * traffic stays on the tailnet. https is accepted as-is (a TLS front
 * such as Tailscale Serve may land first), under the same
 * loopback-overlap refusal as the remote profile.
 *
 * Fail-fast, on the remote profile's discipline: anything the operator
 * must fix before the plane may be used is a refusal (`refused` /
 * `refused-overlap`), never a silent fallback. Only the fully-unset
 * pair is quiet (`disabled`): the plane is simply not enrolled, and
 * the local plane serves alone. The endpoint itself is never recorded
 * in this repository (the embedding fabric's standing rule): the URL
 * arrives by env or not at all. Reason strings name the variable at
 * fault, never its value.
 */

/** A parsed tailnet-plane configuration. `model` / `dim` pins stay absent until learned when unset or unusable. */
export interface TailnetTeiConfig {
	url: string;
	apiKey: string;
	model?: string;
	dim?: number;
}

/** Why the tailnet plane may not be used. `disabled` is quiet (both vars unset); the other two are operator fixes. */
export type TailnetTeiRefusal = "disabled" | "refused" | "refused-overlap";

export type TailnetTeiResult = { ok: true; config: TailnetTeiConfig } | { ok: false; reason: TailnetTeiRefusal };

const TAILNET_URL_VAR = "SUBSTRATE_TEI_TAILNET_URL";
const TAILNET_KEY_VAR = "SUBSTRATE_TEI_TAILNET_API_KEY";
const TAILNET_MODEL_VAR = "SUBSTRATE_TEI_TAILNET_MODEL";
const TAILNET_DIM_VAR = "SUBSTRATE_TEI_TAILNET_DIM";

/**
 * The loopback host-plus-port the tailnet plane must not point at: the
 * local endpoint default lives there, so a URL resolving to it would
 * send tailnet traffic back at this process. Mirrors the remote
 * profile's rule; compared as host plus port only.
 */
const LOCAL_LOOPBACK_PORT = "8080";

/**
 * The dimension verdict, from the discovery facts (SB-2, 2026-12-06):
 * the standby serves, by design, the same model and width as the local
 * TEI — `BAAI/bge-small-en-v1.5` at 384 — so the verdict is
 * single-store: both planes write one store, and the pins below are
 * how the verdict is enforced (a plane naming another model or width
 * is refused by the client, never mixed in). The constants are the
 * last resort of the pin chain in {@link tailnetToTeiConfig}; the
 * verdict stays provisional until an authorized `/info` read against
 * the live standby confirms it (the carried HITL item on SPE-45215).
 */
export const TAILNET_EMBED_MODEL = "BAAI/bge-small-en-v1.5";
export const TAILNET_EMBED_DIM = 384;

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
 * True when `hostname` is an IPv4 literal inside 100.64.0.0/10, the
 * tailnet CGNAT range: first octet 100, second octet 64..127. A DNS
 * name is never a tailnet address for this rule — its resolution
 * cannot be verified at parse time.
 */
export function isTailnetIpv4(hostname: string): boolean {
	const parts = hostname.split(".");
	if (parts.length !== 4) return false;
	const octets = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : Number.NaN));
	if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return false;
	return octets[0] === 100 && octets[1] !== undefined && octets[1] >= 64 && octets[1] <= 127;
}

/**
 * A dimension pin: all digits and inside 1..8192, else undefined so the
 * caller learns it from the first good answer. Mirrors the remote
 * profile's rule; a bad pin never refuses. Names the variable, never
 * the value it held.
 */
function parseDimPin(raw: string | undefined): { dim: number | undefined; rejected: string | null } {
	const text = raw?.trim() ?? "";
	if (/^\d+$/.test(text) && Number(text) >= 1 && Number(text) <= 8192) {
		return { dim: Number(text), rejected: null };
	}
	return { dim: undefined, rejected: text ? TAILNET_DIM_VAR : null };
}

/**
 * Read the tailnet embedding-plane reach from the environment.
 *
 * - URL and key both unset or blank: `{ ok: false, reason: "disabled" }`.
 * - Exactly one of URL / key present: `refused` (the missing half is
 *   the operator's fix; the plane never runs half-configured).
 * - URL present but unparsable, or a scheme other than http/https:
 *   `refused`.
 * - http with a host that is not a tailnet IPv4 literal: `refused`.
 * - A loopback host on the local endpoint's port: `refused-overlap`.
 * - Otherwise `{ ok: true, config }` with the trailing slashes trimmed
 *   off the URL and unset pins left absent.
 */
export function parseTailnetTeiConfig(env: Record<string, string | undefined> = process.env): TailnetTeiResult {
	const rawUrl = env[TAILNET_URL_VAR]?.trim().replace(/\/+$/, "");
	const apiKey = env[TAILNET_KEY_VAR]?.trim();
	if (!rawUrl && !apiKey) return { ok: false, reason: "disabled" };
	if (!rawUrl || !apiKey) return { ok: false, reason: "refused" };
	let parsed: URL;
	try {
		parsed = new URL(rawUrl);
	} catch {
		return { ok: false, reason: "refused" };
	}
	if (isLoopbackHostname(parsed.hostname) && parsed.port === LOCAL_LOOPBACK_PORT) {
		return { ok: false, reason: "refused-overlap" };
	}
	if (parsed.protocol === "http:") {
		if (!isTailnetIpv4(parsed.hostname)) return { ok: false, reason: "refused" };
	} else if (parsed.protocol !== "https:") {
		return { ok: false, reason: "refused" };
	}
	const model = env[TAILNET_MODEL_VAR]?.trim();
	const { dim } = parseDimPin(env[TAILNET_DIM_VAR]);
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
 * Convert a parsed tailnet config to the client config the TEI factory
 * takes, with the standard timeout/batch defaults. The pins resolve
 * through the dimension verdict's chain: the tailnet plane's own pins
 * win, then the local plane's configured pins (the two planes serve
 * one store, so the local pin is the tailnet pin), then the discovery
 * constants {@link TAILNET_EMBED_MODEL} / {@link TAILNET_EMBED_DIM}.
 * Bearer carries over unchanged.
 */
export function tailnetToTeiConfig(tailnet: TailnetTeiConfig, fallbackPins: { model?: string; dim?: number } = {}): TeiConfig {
	return {
		url: tailnet.url,
		apiKey: tailnet.apiKey,
		model: tailnet.model ?? fallbackPins.model ?? TAILNET_EMBED_MODEL,
		dim: tailnet.dim ?? fallbackPins.dim ?? TAILNET_EMBED_DIM,
		timeoutMs: DEFAULT_TEI_TIMEOUT_MS,
		batch: DEFAULT_TEI_BATCH,
	};
}
