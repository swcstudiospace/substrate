/**
 * Request and response helpers shared by the HTTP routes (`server.ts`), the event stream (`events-stream.ts`) and the MCP door (`mcp-http.ts`):
 * body reading and caps, replies, peer checks, the claimed-surface note and the REST audit record.
 */
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from "node:http";
import { auditMode } from "@substrate/audit";
import { budgetBody, type AdmissionVerdict } from "./admission.ts";
import { auditToolCalls, type Observability } from "./observe.ts";
import { redact } from "./redact.ts";
import { SURFACES, type Surface } from "./types.ts";

export const MAX_BODY_BYTES = 1_000_000;

/**
 * Room for the documented ingest call cap (5 MB of pages plus JSON
 * overhead). `/docs/ingest` and `/mcp` read with this; every other route
 * keeps the 1 MB cap. The MCP door serves loopback callers and the buffer
 * is transient, so the wider cap buys ingest without opening a new
 * amplification path.
 */
export const DOCS_MAX_BODY_BYTES = 6_000_000;

/**
 * A body over the route's cap. Final for that body: every route answers it 413.
 */
export class BodyTooLargeError extends Error {
	constructor() {
		super("request body too large");
		this.name = "BodyTooLargeError";
	}
}

/** One stderr line for a caught cause: redacted, stripped of every control character (C0, DEL/C1 and the Unicode line separators, not just CR/LF, so an upstream message cannot rewrite the terminal line) and capped, so it can neither forge log lines nor grow the log without bound. Exported for the plane-error redaction regression test. */
export function stderrCause(cause: unknown): string {
	// C0, DEL and C1 controls and the Unicode line and paragraph separators, so untrusted error text stays on one line.
	return redact(String(cause)).replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").slice(0, 200);
}

/** A claimed surface, bounded: a known surface, `none`, or `unrecognised`. */
function boundClaim(value: unknown): string {
	if (typeof value !== "string" || value.length === 0) return "none";
	return (SURFACES as readonly string[]).includes(value) ? value : "unrecognised";
}

/** The surface a body tried to name, including an MCP tool argument. Null when it named none. */
function findClaim(body: unknown): string | null {
	if (!body || typeof body !== "object") return null;
	const record = body as Record<string, unknown>;
	if ("surface" in record) return boundClaim(record.surface);
	const params = record.params;
	if (!params || typeof params !== "object") return null;
	const args = (params as { arguments?: unknown }).arguments;
	if (!args || typeof args !== "object" || !("surface" in args)) return null;
	return boundClaim((args as { surface: unknown }).surface);
}

export function rememberClaim(claim: { surface: string }, body: unknown): void {
	const found = findClaim(body);
	if (found !== null) claim.surface = found;
}

/** Set by the public nginx vhost only. Local clients never send it, so the anonymous bridge stays on loopback. */
export const PUBLIC_EDGE_HEADER = "x-substrate-edge";

/** Headers a reverse proxy or the public edge adds. Their presence means the socket peer is the proxy, not the caller. */
const PROXY_HEADERS = ["x-forwarded-for", "x-real-ip", "forwarded", PUBLIC_EDGE_HEADER] as const;

/** Whether the request was relayed, so a loopback `remoteAddress` says nothing about where the caller is. */
export function isProxied(headers: IncomingHttpHeaders): boolean {
	return PROXY_HEADERS.some((name) => headers[name] !== undefined);
}

/**
 * Whether the request arrived over the loopback interface.
 *
 * The whole 127/8 in every notation (`::ffff:`-mapped IPv6 included) plus
 * `::1` — the same loopback set `parseRedisUrl` refuses plaintext redis
 * outside of. Node writes IPv4 remotes as a dotted quad and IPv6 remotes
 * either bare or v4-mapped; a DNS name never appears in `remoteAddress`.
 */
export function isLoopbackRemote(remoteAddress: string | undefined): boolean {
	const address = (remoteAddress ?? "").toLowerCase().replace(/^::ffff:/, "");
	if (address === "::1") return true;
	const octets = address.split(".");
	return octets.length === 4 && octets[0] === "127" && octets.slice(1).every((octet) => /^\d{1,3}$/.test(octet) && Number(octet) <= 255);
}

export async function readBody(req: IncomingMessage, maxBytes: number = MAX_BODY_BYTES): Promise<string> {
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of req) {
		size += (chunk as Buffer).length;
		if (size > maxBytes) throw new BodyTooLargeError();
		chunks.push(chunk as Buffer);
	}
	return Buffer.concat(chunks).toString("utf8");
}

export function send(
	res: ServerResponse,
	status: number,
	body: string,
	contentType = "text/plain; charset=utf-8",
	headers: Record<string, string> = {},
): void {
	res.writeHead(status, { "content-type": contentType, ...headers });
	res.end(body);
}

export function sendJson(res: ServerResponse, status: number, value: unknown): void {
	send(res, status, JSON.stringify(value), "application/json");
}

/**
 * The refusal of an enforced budget: 429 for a spent bucket, 503 for a fail-closed class while the cache plane is open;
 * with an integer `Retry-After` and the bounded body from `admission.ts`. Sent before the handler and before the audit — a refused
 * request did nothing, so there is no action to record, only a decision to count.
 */
export function sendBudgetRefusal(res: ServerResponse, verdict: AdmissionVerdict, body: unknown = budgetBody(verdict)): void {
	send(res, verdict.decision === "refused" ? 503 : 429, JSON.stringify(body), "application/json", { "retry-after": String(verdict.retryAfterS) });
}

/**
 * Audit a REST route the same way the MCP gate audits a tool call, and report a denial.
 *
 * Both transports are covered on purpose. If MCP tool calls were audited and the
 * equivalent REST route were not, `/events` would be an unaudited door to the same
 * action — the exact shape of hole the store lock exists to close, and one a hook
 * would walk through by design, since a hook cannot call an MCP tool.
 *
 * **The denial is returned, not swallowed.** This used to discard it, which made every
 * REST route effectively fail-open whatever its tool's audit mode said: an unwritable
 * audit file refused MCP `memory_write` and let the same write through `POST /memory`,
 * so the fail-closed policy had a door beside it that was always unlocked. `auditedRest`
 * is the wrapper every route goes through, so honouring it is not a line a future route
 * has to remember.
 *
 * `/healthz`, `/metrics`, `/slo`, `/slo/history` and `/livez` are not audited: they are monitoring traffic, no
 * agent action is behind them, and a trail dominated by a Prometheus scrape is a
 * trail nobody reads.
 */
export async function auditRest(
	observability: Observability,
	surface: Surface | null,
	tool: string,
	body: Record<string, unknown>,
): Promise<string | null> {
	const outcome = await auditToolCalls(observability, surface, [{ id: null, tool, args: body }], "rest").catch(
		(cause: unknown) => {
			// `auditToolCalls` turns an `AuditUnavailableError` into a denial itself, so
			// reaching here means something else threw — a body that overflows the argument
			// encoder, say, which a caller can produce with deep enough nesting inside the
			// body-size limit.
			//
			// **The tool's mode still decides.** Denying unconditionally made a fault in the
			// audit path able to refuse `/brief`, which is fail-open precisely so that the
			// substrate cannot fail an agent's turn — the audit becoming a new way to lose a
			// brief is the thing the mode exists to prevent. A fail-closed route is refused,
			// because there the unrecorded write is the worse outcome; a fail-open route is
			// served, with the fault on stderr where an operator sees it.
			process.stderr.write(`[substrate] audit of ${tool} failed unexpectedly: ${stderrCause(cause)}\n`);
			const refused = auditMode(tool) === "fail-closed";
			// The decision recorded is the decision taken. Counting a refused write as
			// `allowed` made the audit-failure metric disagree with what the caller was
			// answered, which is the one thing that metric exists to show.
			observability.instruments.recordAudit({ decision: refused ? "denied" : "allowed", written: false });
			return refused
				? { denials: new Map<string, string>([["null", `the MCP audit chain could not take the record for ${tool}`]]) }
				: { denials: new Map<string, string>() };
		},
	);
	return outcome.denials.get("null") ?? null;
}
