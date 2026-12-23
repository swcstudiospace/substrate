/**
 * Data-plane endpoint classifier (Phase 48, D48-a).
 *
 * Decides, per plane, whether a configured endpoint is the local end of a
 * forwarder (`loopback`), a host and port the operator listed in
 * SUBSTRATE_DB_PROXY_ALLOW (`proxy`), or anything else (`direct`). The result
 * carries no URL, host text or credential; callers report only the plane and
 * the class.
 */

export type DbPlane = "greptime" | "postgres" | "dragonfly";

export type EndpointClass = "loopback" | "proxy" | "direct";

/** Keys are "host:port" with the host lowercased and canonicalised. */
export type ProxyAllow = ReadonlySet<string>;

const ALLOW_ENTRY = /^(\[[0-9a-f:.]+\]|[a-z0-9._-]+):([0-9]+)$/i;
const LOOPBACK_IPV4 = /^127(\.\d{1,3}){3}$/;

/** Default ports, used only when a URL names no explicit port. */
const DEFAULT_PORTS: Record<string, string> = {
	"http:": "80",
	"https:": "443",
	"postgres:": "5432",
	"postgresql:": "5432",
	"redis:": "6379",
	"rediss:": "6379",
};

export function parseProxyAllow(raw: string | undefined): ProxyAllow {
	const keys = new Set<string>();
	if (raw === undefined || raw.trim() === "") return keys;
	raw.split(",").forEach((entry, index) => {
		const key = allowKey(entry.trim());
		if (key === undefined) {
			throw new Error(
				`SUBSTRATE_DB_PROXY_ALLOW: entry ${index + 1} is not host:port with a port from 1 to 65535`,
			);
		}
		keys.add(key);
	});
	return keys;
}

/** `tei` is the embedding service (phase 64), `anda` is the Anda brain and `databend` is the derived warehouse: classified by the same rules, though none is a database plane. */
export function classifyEndpoint(plane: DbPlane | "tei" | "anda" | "databend" | "hindsight" | "lightrag", url: string | undefined, allow: ProxyAllow): EndpointClass {
	const target = url === undefined || url === "" ? undefined : endpointTarget(url);
	// Report-only planes have no enforce-policy backstop: a targetless URL (unparseable, hostless,
	// or a bare host whose scheme has no default port) must fail loudly here instead of inventing
	// `direct` egress for a future direct caller. Guarded callers (config.ts) never reach this.
	if ((plane === "hindsight" || plane === "lightrag") && (target === undefined || target.host === "" || target.port === "")) {
		throw new Error(`${plane} endpoint has no classifiable host:port target`);
	}
	if (target === undefined) return "direct";
	if (target.host === "localhost" || target.host === "[::1]" || LOOPBACK_IPV4.test(target.host)) {
		return "loopback";
	}
	return allow.has(`${target.host}:${target.port}`) ? "proxy" : "direct";
}

function allowKey(entry: string): string | undefined {
	const match = ALLOW_ENTRY.exec(entry);
	if (match === null) return undefined;
	const port = Number(match[2]);
	if (!Number.isInteger(port) || port < 1 || port > 65535) return undefined;
	const host = canonicalHost(match[1] ?? "");
	return host === undefined ? undefined : `${host}:${port}`;
}

/**
 * Whether `url` yields a classifiable endpoint target: parseable, with a non-empty canonical host
 * and a port (explicit or the scheme default in `DEFAULT_PORTS`). Undefined/empty/unparseable/
 * hostless URLs, and host-only URLs whose scheme has no default port, yield no target, so
 * report-only callers must leave such a URL unset instead of letting `classifyEndpoint`
 * invent `direct` egress for it — and `classifyEndpoint` itself refuses such a URL for the
 * report-only planes, so a future direct caller fails loudly rather than inventing egress.
 * The only report-only callers are the Hindsight and LightRAG
 * classes in config.ts; both are HTTP fetch clients configured with http/https URLs only, and
 * `DEFAULT_PORTS` covers http (80) and https (443), so a bare-host http/https URL for them
 * still yields a target (pinned in db-endpoints.test.ts for every scheme branch).
 */
export function hasEndpointTarget(url: string | undefined): boolean {
	if (url === undefined || url === "") return false;
	const target = endpointTarget(url);
	return target !== undefined && target.host !== "" && target.port !== "";
}

function endpointTarget(url: string): { host: string; port: string } | undefined {
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return undefined;
	}
	// Some parsers expose no host/port for non-special schemes (postgres/redis): fall back to
	// the authority as written so the guard (`hasEndpointTarget`) and the classifier agree on
	// classifiability for bare-host postgres/redis-style URLs instead of diverging at boot.
	const authority = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/?#]*@)?(\[[^\]]+\]|[^\s:/?#]+)(?::([0-9]+))?/i.exec(url.trim());
	const host = canonicalHost(parsed.hostname !== "" ? parsed.hostname : (authority?.[1] ?? ""));
	if (host === undefined || host === "") return undefined;
	const explicitPort = parsed.port !== "" ? parsed.port : (authority?.[2] ?? "");
	const port = explicitPort !== "" ? explicitPort : (DEFAULT_PORTS[parsed.protocol] ?? "");
	return { host, port };
}

/**
 * Reparses a host through the http host rules, so IPv4 spellings and IPv6
 * forms reach one canonical text and matching is case-insensitive for every
 * scheme.
 */
function canonicalHost(text: string): string | undefined {
	try {
		return new URL(`http://${text}/`).hostname.replace(/\.+$/, "");
	} catch {
		return undefined;
	}
}
