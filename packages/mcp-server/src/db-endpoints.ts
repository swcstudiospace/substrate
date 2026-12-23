/**
 * Data-plane endpoint classifier (Phase 48, D48-a).
 *
 * Decides, per plane, whether a configured endpoint is the local end of a
 * forwarder (`loopback`), a host and port the operator listed in
 * SUBSTRATE_DB_PROXY_ALLOW (`proxy`), or anything else (`direct`). The result
 * carries no URL, host text or credential; callers report only the plane and
 * the class.
 *
 * XFD-21 adds `cloud-tls`: a TLS endpoint whose host is under a suffix the
 * operator listed in SUBSTRATE_DB_CLOUD_SUFFIXES. With no suffix listed (the
 * default) the class cannot occur and every other answer is what it was.
 */

export type DbPlane = "greptime" | "postgres" | "dragonfly";

export type EndpointClass = "loopback" | "proxy" | "cloud-tls" | "direct";

/** Keys are "host:port" with the host lowercased and canonicalised. */
export type ProxyAllow = ReadonlySet<string>;

/** Lowercased host suffixes with no leading dot; a host matches one exactly or at a label boundary. */
export type CloudSuffixes = readonly string[];
const NO_CLOUD_SUFFIXES: CloudSuffixes = [];
const SUFFIX_ENTRY = /^\.?((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9])$/i;
/** Only `verify-full` both encrypts and verifies the server hostname. `require` does not verify identity and `verify-ca` verifies the CA but not the hostname, so neither counts as TLS here (F-47); `prefer`/`allow` fall back to plaintext. */
const PG_TLS_MODES: ReadonlySet<string> = new Set(["verify-full"]);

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

/** `SUBSTRATE_DB_CLOUD_SUFFIXES`: comma-separated domain suffixes of at least two labels. Throws naming the variable and the entry's position, never the entry. */
export function parseCloudSuffixes(raw: string | undefined): CloudSuffixes {
	if (raw === undefined || raw.trim() === "") return NO_CLOUD_SUFFIXES;
	return raw.split(",").map((entry, index) => {
		const suffix = SUFFIX_ENTRY.exec(entry.trim())?.[1];
		if (suffix === undefined) {
			throw new Error(`SUBSTRATE_DB_CLOUD_SUFFIXES: entry ${index + 1} is not a domain suffix of at least two labels`);
		}
		return suffix.toLowerCase();
	});
}

const PG_REDIRECT_PARAMS: ReadonlySet<string> = new Set(["host", "hostaddr", "port", "service"]);

/** Whether a Postgres URL redirects its host or port in the query string, so its URL hostname does not name the peer. */
export function pgUrlHasHostRedirect(url: string): boolean {
	try {
		return pgHostRedirect(new URL(url));
	} catch {
		// Unparseable/multi-host authorities still carry a raw query libpq reads (F-49), but only for a Postgres URL:
		// a non-Postgres URL with a stray ?host= must not be refused as a Postgres redirect (F-63).
		return isPostgresUrl(url) && rawPgQueryParams(url).some(([name]) => PG_REDIRECT_PARAMS.has(name));
	}
}

/** Raw `key=value` pairs from a URL's query, lowercased keys, percent-decoded when possible. */
export function rawPgQueryParams(url: string): [string, string][] {
	const q = url.indexOf("?");
	if (q < 0) return [];
	const hash = url.indexOf("#", q);
	const query = url.slice(q + 1, hash < 0 ? undefined : hash);
	const decode = (s: string): string => { try { return decodeURIComponent(s.replace(/\+/g, " ")); } catch { return s; } };
	return query.split("&").filter((p) => p !== "").map((p) => { const eq = p.indexOf("="); return [decode(eq < 0 ? p : p.slice(0, eq)).toLowerCase(), eq < 0 ? "" : decode(p.slice(eq + 1))]; });
}

/** Postgres scheme by raw prefix, so multi-host/unparseable URLs are still recognised (F-49). */
export function isPostgresUrl(url: string): boolean {
	if (/^postgres(ql)?:\/\//i.test(url.trim())) return true;
	try { const p = new URL(url); return p.protocol === "postgres:" || p.protocol === "postgresql:"; } catch { return false; }
}

function pgHostRedirect(url: URL): boolean {
	if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") return false;
	return [...url.searchParams.keys()].some((name) => PG_REDIRECT_PARAMS.has(name.toLowerCase()));
}

function isLoopbackHost(raw: string): boolean {
	const host = canonicalHost(raw.trim());
	return host !== undefined && (host === "localhost" || host === "[::1]" || LOOPBACK_IPV4.test(host));
}

/** Hosts named in the raw authority, split on commas (also `%2c`-encoded): WHATWG `URL` may reject or mangle a multi-host authority, so the cloud match must not depend on it alone. */
function rawAuthorityHosts(url: string): string[] {
	const authority = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i.exec(url)?.[1];
	if (authority === undefined) return [];
	const hostList = authority.slice(authority.lastIndexOf("@") + 1);
	const hosts: string[] = [];
	for (const piece of hostList.split(/%2c|,/i)) {
		const trimmed = piece.trim();
		if (trimmed === "") continue;
		let decoded = trimmed;
		try { decoded = decodeURIComponent(trimmed); } catch { /* keep raw text */ }
		const bracketed = /^\[([^\]]+)\]/.exec(decoded);
		const host = canonicalHost(bracketed ? `[${bracketed[1] ?? ""}]` : decoded.split(":")[0] ?? "");
		if (host !== undefined && host !== "") hosts.push(host);
	}
	return hosts;
}

/** True only when every Postgres host redirect provably names loopback (or a port-only redirect whose authority host is loopback); a `service` redirect can never be shown local here. */
export function pgRedirectTargetsLoopback(url: string): boolean {
	let parsed: URL;
	try { parsed = new URL(url); } catch { return false; }
	if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") return false;
	// A percent-encoded authority (other than the %2c host separator) is not proof of loopback: decoding `%2e` to `.` in `rawAuthorityHosts` would read `127%2e0%2e0%2e1` as loopback while libpq need not (F-13).
	const rawAuthority = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i.exec(url)?.[1] ?? "";
	if (/%(?!2c)/i.test(rawAuthority.slice(rawAuthority.lastIndexOf("@") + 1))) return false;
	// Same fail-closed rule for a percent-encoded dot in a redirect target value.
	for (const pair of url.slice(url.indexOf("?") + 1).split("&")) {
		const eq = pair.indexOf("=");
		if (eq <= 0) continue;
		let key = pair.slice(0, eq);
		try { key = decodeURIComponent(key); } catch { /* keep raw */ }
		if ((key.toLowerCase() === "host" || key.toLowerCase() === "hostaddr") && /%2e/i.test(pair.slice(eq + 1))) return false;
	}
	const targets: string[] = [];
	for (const [name, value] of parsed.searchParams) {
		const lowered = name.toLowerCase();
		if (lowered === "service") return false;
		if (lowered === "host" || lowered === "hostaddr") targets.push(...value.split(",").map((piece) => piece.trim()).filter((piece) => piece !== ""));
	}
	if (targets.length > 0) return targets.every(isLoopbackHost);
	const authority = rawAuthorityHosts(url);
	return authority.length > 0 && authority.every((host) => isLoopbackHost(host));
}

/** Whether a URL can only connect over TLS. A Postgres URL says so with exactly one `sslmode`, and may not redirect its host in the query string. */
function requiresTls(url: URL): boolean {
	if (url.protocol === "https:" || url.protocol === "rediss:") return true;
	if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") return false;
	if (pgHostRedirect(url)) return false;
	const modes = [...url.searchParams.entries()].filter(([name]) => /^ssl[-_]?mode$/i.test(name)).map(([, value]) => value.toLowerCase());
	return modes.length === 1 && PG_TLS_MODES.has(modes[0] ?? "");
}

/** How an endpoint reads under the cloud suffixes: null when its host is under none of them (or the URL does not parse). A Postgres `host`/`hostaddr` query value names the peer too, so it is matched as well. */
export function cloudEndpoint(url: string, suffixes: CloudSuffixes): "tls" | "plaintext" | null {
	let parsed: URL | undefined;
	try {
		parsed = new URL(url);
	} catch {
		parsed = undefined;
	}
	// Raw authority hosts first: a multi-host authority (`postgres://cloudhost,otherhost/db`, also `%2c`-joined) may not survive WHATWG parsing, and a listed cloud host must match wherever it sits (F-1/F-6).
	const hosts = rawAuthorityHosts(url);
	if (parsed === undefined) {
		for (const match of url.matchAll(/[?&](?:host|hostaddr)=([^&#]*)/gi)) {
			for (const piece of (match[1] ?? "").split(",")) {
				let decoded = piece.trim();
				try { decoded = decodeURIComponent(decoded); } catch { /* keep raw text */ }
				const host = canonicalHost(decoded);
				if (host !== undefined && host !== "") hosts.push(host);
			}
		}
		if (!hosts.some((host) => suffixes.some((suffix) => host === suffix || host.endsWith(`.${suffix}`)))) return null;
		return "plaintext";
	}
	for (const piece of parsed.hostname.replace(/%2c/gi, ",").split(",")) {
		const host = canonicalHost(piece.trim());
		if (host !== undefined && host !== "" && !hosts.includes(host)) hosts.push(host);
	}
	if (parsed.protocol === "postgres:" || parsed.protocol === "postgresql:") {
		for (const [name, value] of parsed.searchParams) {
			const lowered = name.toLowerCase();
			if (lowered !== "host" && lowered !== "hostaddr") continue;
			for (const piece of value.split(",")) {
				const host = canonicalHost(piece.trim());
				if (host !== undefined && host !== "") hosts.push(host);
			}
		}
	}
	if (!hosts.some((host) => suffixes.some((suffix) => host === suffix || host.endsWith(`.${suffix}`)))) return null;
	return requiresTls(parsed) ? "tls" : "plaintext";
}

/** `tei` is the embedding service (phase 64), `anda` is the Anda brain and `databend` is the derived warehouse: classified by the same rules, though none is a database plane. */
export function classifyEndpoint(plane: DbPlane | "tei" | "anda" | "databend" | "hindsight" | "lightrag", url: string | undefined, allow: ProxyAllow, suffixes: CloudSuffixes = NO_CLOUD_SUFFIXES): EndpointClass {
	const target = url === undefined || url === "" ? undefined : endpointTarget(url);
	// Report-only planes have no enforce-policy backstop: a targetless URL (unparseable, hostless,
	// or a bare host whose scheme has no default port) must fail loudly here instead of inventing
	// `direct` egress for a future direct caller. Guarded callers (config.ts) never reach this.
	if ((plane === "hindsight" || plane === "lightrag") && (target === undefined || target.host === "" || target.port === "")) {
		throw new Error(`${plane} endpoint has no classifiable host:port target`);
	}
	if (target === undefined) return "direct";
	// A Postgres host redirect runs before the loopback shortcut: the URL hostname is not the peer, so loopback must not accept it.
	let parsed: URL | undefined;
	try {
		parsed = new URL(url);
	} catch {
		parsed = undefined;
	}
	// Raw-query detection too (F-62/F-63): an unparseable/multi-host Postgres URL still redirects via libpq query params, including `service`, which parsed searchParams alone would miss.
	const redirected = pgUrlHasHostRedirect(url);
	// A redirect provably to loopback is loopback, matching the `refuseCloudUrl` exemption; otherwise boot classification would refuse URLs the exemption accepts (F-8).
	if (redirected && pgRedirectTargetsLoopback(url)) return "loopback";
	// No suffix exemption (F-80): a redirected URL whose target is not provably loopback is `direct` below
	// even with no suffix listed, so endpoint-policy enforce cannot be evaded by loopback-labelled redirect.
	if (!redirected && (target.host === "localhost" || target.host === "[::1]" || LOOPBACK_IPV4.test(target.host))) {
		return "loopback";
	}
	// Before the proxy list, so a listed host:port cannot turn a plaintext cloud URL into an accepted one.
	const cloud = cloudEndpoint(url, suffixes);
	if (cloud !== null) return cloud === "tls" ? "cloud-tls" : "direct";
	if (redirected) return "direct";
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
	const trimmed = text.trim();
	// Bare IPv6 without brackets (e.g. hostaddr=::1, F-5) needs brackets to parse; normalize to [::1] form.
	const candidate = !trimmed.startsWith("[") && trimmed.split(":").length > 2 ? `[${trimmed}]` : trimmed;
	try {
		return new URL(`http://${candidate}/`).hostname.replace(/\.+$/, "");
	} catch {
		return undefined;
	}
}
