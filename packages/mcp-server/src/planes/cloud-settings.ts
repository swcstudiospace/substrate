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
	databend: { mode: PlaneMode; url: string; endpointClass: EndpointClass; user: string; password: string; readUser: string; readPassword: string } | null;
}

const NO_PROXY = parseProxyAllow(undefined);

function hostedClass(variable: string, plane: "postgres" | "databend", url: string, suffixes: CloudSuffixes): EndpointClass {
	const endpointClass = classifyEndpoint(plane, url, NO_PROXY, suffixes);
	if (endpointClass === "loopback" || endpointClass === "cloud-tls") return endpointClass;
	throw new PlaneConfigError(`${variable} must be a TLS URL under a suffix in SUBSTRATE_DB_CLOUD_SUFFIXES, or a loopback URL`);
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
	const databendUser = env.DATABEND_CLOUD_USER?.trim() || "root";
	const databendPassword = env.DATABEND_CLOUD_PASSWORD ?? "";
	// Separate read-only credential for server-side twin reads, so the long-lived server need not hold the sync writer/root password (F-43). Falls back to the writer credential only when unset.
	const databendReadUser = env.DATABEND_CLOUD_READ_USER?.trim() || databendUser;
	const databendReadPassword = env.DATABEND_CLOUD_READ_PASSWORD ?? databendPassword;
	const databendClass = mode === "off" ? null : hostedClass("DATABEND_CLOUD_URL", "databend", databendUrl, suffixes);
	if (databendClass === "cloud-tls" && (databendUser.trim() === "" || databendPassword === "")) throw new PlaneConfigError("DATABEND_CLOUD_PASSWORD must be set (with DATABEND_CLOUD_USER) for a hosted Databend twin over TLS");
	// enforce over TLS: the long-lived server must hold only a distinct read-only credential, never fall back to the sync writer/root pair (F-60/F-43).
	if (mode === "enforce" && databendClass === "cloud-tls" && (!env.DATABEND_CLOUD_READ_USER?.trim() || !env.DATABEND_CLOUD_READ_PASSWORD)) throw new PlaneConfigError("DATABEND_CLOUD_READ_USER and DATABEND_CLOUD_READ_PASSWORD must be set for SUBSTRATE_DATABEND=enforce against a hosted twin over TLS");
	if (mode === "enforce" && databendClass === "cloud-tls" && databendReadUser === databendUser && databendReadPassword === databendPassword) throw new PlaneConfigError("DATABEND_CLOUD_READ_USER and DATABEND_CLOUD_READ_PASSWORD must differ from the sync writer credential for SUBSTRATE_DATABEND=enforce");
	return {
		index: indexUrl ? { url: indexUrl, endpointClass: hostedClass("SUBSTRATE_INDEX_CLOUD_URL", "postgres", indexUrl, suffixes) } : null,
		databend:
			mode === "off"
				? null
				: {
						mode,
						url: databendUrl,
						endpointClass: databendClass as EndpointClass,
						user: databendUser,
						password: databendPassword,
						readUser: databendReadUser,
						readPassword: databendReadPassword,
					},
	};
}
