/**
 * Anonymous Live Session Steering (ADR 0036): an agent with no token may take part in live steering from this host, or from the
 * tailnet, as the reserved `anonymous` surface.
 *
 * The surface is an identity for bookkeeping, never a grant. What a caller may touch is still decided by its live-session binding:
 * every anonymous agent shares the surface, and none can read, acknowledge or close another's session without that session's proof.
 * An anonymous caller is never an operator, authors as an agent (`annotate` and `redirect` only, under the inbox's size, hazard and
 * rate rules) and reaches only the steering tools and routes named here.
 *
 * Who counts: a request with no `Authorization` header, no `Origin` header (so no browser page can drive it), no proxy header
 * (so the public edge and every reverse proxy are excluded) and a socket peer inside the configured reach. Pure: no store, clock
 * or environment of its own.
 */
import type { IncomingHttpHeaders } from "node:http";
import { isLoopbackRemote, isProxied } from "../http-io.ts";
import type { SteeringAnonymousMode } from "./steering-anonymous-mode.ts";

/** The MCP tools an anonymous steering caller may call. `session_context` is not here: it carries other sessions' ledger events. */
export const ANONYMOUS_STEERING_TOOLS: ReadonlySet<string> = new Set([
	"docs_steering_session",
	"steering_session_heartbeat",
	"steering_session_close",
	"steering_list",
	"steering_message",
	"steering_receipts",
	"steering_mark_read",
]);

/** The REST routes it may call, as `METHOD path`. Queue and acknowledge are not here: both need an operator, from every surface. */
export const ANONYMOUS_STEERING_ROUTES: ReadonlySet<string> = new Set([
	"POST /steering/sessions",
	"GET /steering/sessions",
	"POST /steering/sessions/heartbeat",
	"POST /steering/sessions/close",
	"GET /steering/directives",
	"GET /steering/wait",
]);

/** Tailscale's address ranges: 100.64.0.0/10 and fd7a:115c:a1e0::/48. */
export function isTailnetRemote(remoteAddress: string | undefined): boolean {
	const address = (remoteAddress ?? "").toLowerCase().replace(/^::ffff:/, "");
	if (address.startsWith("fd7a:115c:a1e0:")) return true;
	const match = /^100\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(address);
	if (match === null) return false;
	const second = Number(match[1]);
	return second >= 64 && second <= 127;
}

export interface AnonymousSteeringRequest {
	method: string;
	pathname: string;
	headers: IncomingHttpHeaders;
	remoteAddress: string | undefined;
}

/**
 * Whether this request may be served as an anonymous steering caller. `/mcp` qualifies here and is narrowed to the steering
 * tools once its calls are known.
 */
export function isAnonymousSteeringRequest(mode: SteeringAnonymousMode, request: AnonymousSteeringRequest): boolean {
	if (mode === "off") return false;
	const { headers, remoteAddress } = request;
	if (headers.authorization !== undefined || headers.origin !== undefined || isProxied(headers)) return false;
	if (!(isLoopbackRemote(remoteAddress) || (mode === "tailnet" && isTailnetRemote(remoteAddress)))) return false;
	return request.pathname === "/mcp" || ANONYMOUS_STEERING_ROUTES.has(`${request.method} ${request.pathname}`);
}
