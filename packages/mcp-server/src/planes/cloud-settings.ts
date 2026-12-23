/**
 * The hosted-copy settings (v1.19 phase 131, XFD-23 and XFD-25), read once at boot. Both are off by default. A URL must be
 * `cloud-tls` (TLS, under a suffix in `SUBSTRATE_DB_CLOUD_SUFFIXES`) or loopback, which is what a local twin uses. Every
 * refusal names the variable and never the value.
 */
import { classifyEndpoint, parseProxyAllow, type CloudSuffixes, type EndpointClass } from "../db-endpoints.ts";
import { PlaneConfigError, parsePlaneMode, type PlaneMode } from "./plane-kit.ts";

export interface CloudPlaneSettings {
	/** `SUBSTRATE_INDEX_CLOUD_URL`: a read copy of the index. Null (unset) reads only the local index. */
	index: { url: string; endpointClass: EndpointClass } | null;
	/** `SUBSTRATE_DATABEND`: `off` nothing; `shadow` the sync may fill the hosted twin; `enforce` the server also reads it first. */
	databend: { mode: PlaneMode; url: string; endpointClass: EndpointClass; user: string; password: string } | null;
}

const NO_PROXY = parseProxyAllow(undefined);

function hostedClass(variable: string, plane: "postgres" | "databend", url: string, suffixes: CloudSuffixes): EndpointClass {
	const endpointClass = classifyEndpoint(plane, url, NO_PROXY, suffixes);
	if (endpointClass === "loopback" || endpointClass === "cloud-tls") return endpointClass;
	throw new PlaneConfigError(`${variable} must be a TLS URL under a suffix in SUBSTRATE_DB_CLOUD_SUFFIXES, or a loopback URL`);
}

/**
 * The hosted index copy carries the database credentials, so a TLS-requiring mode is required. Exactly one
 * `sslmode` parameter (name/value case-insensitive, `ssl-mode`/`ssl_mode` aliases accepted, as other drivers
 * and poolers spell it) with value `require`, `verify-ca` or `verify-full` counts. `verify-full` is preferred,
 * but requiring it would refuse existing deployments behind poolers (Neon, RDS Proxy) that only support
 * `require`/`verify-ca` and cannot present a verifiable chain/hostname (F-5 grandfathering).
 */
function verifiesIdentity(url: string): boolean {
	const modes = [...new URL(url).searchParams]
		.filter(([name]) => name.trim().toLowerCase().replace(/[-_]/g, "") === "sslmode")
		.map(([, value]) => value.trim().toLowerCase());
	return modes.length === 1 && (modes[0] === "require" || modes[0] === "verify-ca" || modes[0] === "verify-full");
}

/** Throws {@link PlaneConfigError} naming the variable only. */
export function loadCloudPlaneSettings(env: Record<string, string | undefined>, suffixes: CloudSuffixes, options: { allowEnforceWithoutLocal?: boolean | undefined } = {}): CloudPlaneSettings {
	const indexUrl = env.SUBSTRATE_INDEX_CLOUD_URL?.trim();
	if (indexUrl && !/^postgres(ql)?:\/\//i.test(indexUrl)) throw new PlaneConfigError("SUBSTRATE_INDEX_CLOUD_URL must be a postgres:// URL");
	if (indexUrl && !env.SUBSTRATE_PG_URL?.trim()) throw new PlaneConfigError("SUBSTRATE_INDEX_CLOUD_URL needs SUBSTRATE_PG_URL: the hosted index is a read copy and falls back to the local one");
	const mode = parsePlaneMode("SUBSTRATE_DATABEND", env.SUBSTRATE_DATABEND);
	const databendUrl = env.DATABEND_CLOUD_URL?.trim().replace(/\/+$/, "") ?? "";
	if (mode !== "off" && !/^https?:\/\//i.test(databendUrl)) throw new PlaneConfigError("DATABEND_CLOUD_URL must be an http(s) URL while SUBSTRATE_DATABEND is not off");
	if (mode === "enforce" && !env.DATABEND_URL?.trim() && !options.allowEnforceWithoutLocal) throw new PlaneConfigError("SUBSTRATE_DATABEND=enforce needs DATABEND_URL: the hosted warehouse falls back to the local one");
	const index = indexUrl ? { url: indexUrl, endpointClass: hostedClass("SUBSTRATE_INDEX_CLOUD_URL", "postgres", indexUrl, suffixes) } : null;
	if (index?.endpointClass === "cloud-tls" && !verifiesIdentity(index.url)) {
		throw new PlaneConfigError("SUBSTRATE_INDEX_CLOUD_URL must use sslmode=require, verify-ca or verify-full");
	}
	return {
		index,
		databend:
			mode === "off"
				? null
				: {
						mode,
						url: databendUrl,
						endpointClass: hostedClass("DATABEND_CLOUD_URL", "databend", databendUrl, suffixes),
						user: env.DATABEND_CLOUD_USER?.trim() || "root",
						password: env.DATABEND_CLOUD_PASSWORD ?? "",
					},
	};
}
