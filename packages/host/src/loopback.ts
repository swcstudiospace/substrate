// The Host header check shared by the loopback listeners (api.ts, substrate-proxy.ts).

const LOOPBACK_HOSTNAMES: Record<string, true> = { "127.0.0.1": true, localhost: true, "[::1]": true, "::1": true };

/** Whether the Host header names a listener on 127.0.0.1, localhost or [::1] with the bound port. */
export function isListenerHost(header: string | undefined, localPort: number | undefined): boolean {
	// Reject path/query/fragment/userinfo/whitespace the URL parser would silently strip.
	if (header === undefined || !/^(?:\[[^\]\s\/@?#]+\]|[^\/@?#\s%,;]+)(?::\d+)?$/.test(header)) return false;
	let host: URL;
	try {
		host = new URL(`http://${header ?? ""}`);
	} catch {
		return false;
	}
	return LOOPBACK_HOSTNAMES[host.hostname] === true && (host.port || "80") === String(localPort);
}
