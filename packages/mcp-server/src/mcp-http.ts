/**
 * The MCP door: `POST /mcp` over streamable HTTP, one stateless server and transport per request.
 */
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Transport, TransportSendOptions } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { JSONRPCMessage, MessageExtraInfo } from "@modelcontextprotocol/sdk/types.js";
import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { type Admission, admitBatch, budgetRefusal } from "./admission.ts";
import { type LiveCallFailure, LiveSessionBoundaryError, type PreparedLiveDispatch } from "./planning/steering-tools.ts";
import { ZodError } from "zod";
import { type McpCaller, createMcpServer } from "./mcp.ts";
import { type McpToolCall, type Observability, auditRefusal, auditToolCalls, measureToolDispatch, reportDeniedToolCalls, toolCallsIn } from "./observe.ts";
import { toolDeclaration } from "./route-policy.ts";
import { refusalDigest } from "./repo-scope.ts";
import type { Substrate } from "./service.ts";
import { ANONYMOUS_SURFACE, isGuestSurface } from "./types.ts";
import { guestMcpRefusal } from "./guest-tenants.ts";
import { ANONYMOUS_STEERING_TOOLS } from "./planning/steering-anonymous.ts";
import { clientAddress, elevated, guestMeterRefusal, identityContext, throttledRefusal } from "./dataplane/hooks/identity.ts";
import { IDENTITY } from "./dataplane/features/identity/index.ts";
import { DOCS_MAX_BODY_BYTES, auditRest, readBody, rememberClaim, send, sendBudgetRefusal, sendJson, stderrCause } from "./http-io.ts";
import type { ServerReceipts } from "./dataplane/server-receipts.ts";

/**
 * What an elevation has to name for one call. The data plane's generic tools reach every feature, so naming the tool would
 * grant them all: an elevation names `<feature>.<action or query>` (or `<feature>.get`) instead.
 */
export function elevationOperation({ tool, args }: McpToolCall): string {
	if (tool !== "dataplane_act" && tool !== "dataplane_query" && tool !== "dataplane_get") return tool;
	const named = (args ?? {}) as { feature?: unknown; action?: unknown; query?: unknown };
	return `${String(named.feature)}.${tool === "dataplane_get" ? "get" : String(tool === "dataplane_act" ? named.action : named.query)}`;
}

/** A live batch that failed before any call ran, as its caller reads it: the arguments it could not parse, or an internal fault under its correlation id. */
type LiveBatchFault = { error: "invalid arguments"; problem: string } | { error: "internal error"; correlation_id: string };
function liveBatchRefusal(body: unknown, refusal: LiveCallFailure | LiveBatchFault): unknown {
	const elements = Array.isArray(body) ? body : [body];
	const replies = elements.flatMap((element: unknown) => {
		const message = element !== null && typeof element === "object" ? element as Record<string, unknown> : {};
		if (!Object.hasOwn(message, "id")) return [];
		const params = message.params !== null && typeof message.params === "object" ? message.params as Record<string, unknown> : {};
		const args = params.arguments !== null && typeof params.arguments === "object" ? params.arguments as Record<string, unknown> : {};
		const live = typeof params.name === "string" && (["docs_steering_session", "steering_session_heartbeat", "steering_session_close", "steering_queue", "steering_acknowledge", "steering_list"].includes(params.name) || (["docs_search", "memory_brief"].includes(params.name) && args.steering_session_id !== undefined));
		return [live
			? { jsonrpc: "2.0", id: message.id ?? null, result: { content: [{ type: "text", text: JSON.stringify(refusal, null, 2) }], isError: true } }
			: { jsonrpc: "2.0", id: message.id ?? null, error: { code: -32000, message: "batch not dispatched", data: { code: "batch-not-dispatched" } } }];
	});
	return Array.isArray(body) ? replies : replies[0];
}

/**
 * Answers a live batch whose preparation or audit threw. A boundary refusal and an invalid argument list are tool errors the
 * caller can act on. Any other throw is a dependency failure: it is logged under a correlation id and answered the same way,
 * so the caller gets a reply rather than a crashed request.
 */
function sendLiveFault(res: ServerResponse, body: unknown, cause: unknown): void {
	if (cause instanceof LiveSessionBoundaryError) {
		sendLiveRefusal(res, liveBatchRefusal(body, cause.refusal));
		return;
	}
	if (cause instanceof ZodError) {
		const problem = cause.issues.map((issue) => `${issue.path.map(String).join(".") || "arguments"}: ${issue.message}`).join("; ");
		sendLiveRefusal(res, liveBatchRefusal(body, { error: "invalid arguments", problem }));
		return;
	}
	const correlationId = randomUUID();
	process.stderr.write(`[substrate] POST /mcp correlation=${correlationId}: ${stderrCause(cause)}\n`);
	sendLiveRefusal(res, liveBatchRefusal(body, { error: "internal error", correlation_id: correlationId }));
}

/** Runs one live step of an MCP batch. A throw is answered by `sendLiveFault`; `undefined` tells the caller it was answered. */
async function settleLiveStep<T>(res: ServerResponse, body: unknown, step: () => Promise<T>): Promise<T | undefined> {
	try {
		return await step();
	} catch (cause) {
		sendLiveFault(res, body, cause);
		return undefined;
	}
}

/** A live batch's answer: `202` when no call expects a reply, otherwise its JSON-RPC replies at `200`. */
function sendLiveRefusal(res: ServerResponse, answer: unknown, headers: Record<string, string> = {}): void {
	if (answer === undefined || (Array.isArray(answer) && answer.length === 0)) {
		res.writeHead(202).end();
		return;
	}
	send(res, 200, JSON.stringify(answer), "application/json", headers);
}

/**
 * The SDK's Node transport in stateless mode (no session id generator), behind the `Transport` interface.
 *
 * The SDK declares that transport's three callbacks as accessors typed `T | undefined`, which the interface's
 * optional fields refuse under `exactOptionalPropertyTypes`. This holds the callbacks as plain optional fields
 * and forwards each callback and each call to the SDK transport one for one, so the wire behaviour is the SDK's.
 */
class StatelessHttpTransport implements Transport {
	onclose?: () => void;
	onerror?: (error: Error) => void;
	onmessage?: <T extends JSONRPCMessage>(message: T, extra?: MessageExtraInfo) => void;
	readonly inner = new StreamableHTTPServerTransport({});
	/** Told of each reply as it is sent: the request id, and whether the call failed. */
	onreply?: (id: unknown, failed: boolean) => void;

	constructor() {
		this.inner.onclose = () => this.onclose?.();
		this.inner.onerror = (error) => this.onerror?.(error);
		this.inner.onmessage = (message, extra) => this.onmessage?.(message, extra);
	}

	start(): Promise<void> {
		return this.inner.start();
	}

	send(message: JSONRPCMessage, options?: TransportSendOptions): Promise<void> {
		if (this.onreply !== undefined) {
			if ("error" in message) this.onreply(message.id, true);
			else if ("result" in message) this.onreply(message.id, message.result["isError"] === true);
		}
		return this.inner.send(message, options?.relatedRequestId === undefined ? undefined : { relatedRequestId: options.relatedRequestId });
	}

	close(): Promise<void> {
		return this.inner.close();
	}
}

/** CDP-158-04: a refused batch ran nothing, and each of its calls is received as denied. */
function offerDenied(receipts: ServerReceipts | null, caller: McpCaller, calls: McpToolCall[]): void {
	if (receipts === null || caller.surface === null || isGuestSurface(caller.surface)) return;
	for (const call of calls) receipts.offer({ surface: caller.surface, call, outcome: "denied", startedAt: Date.now(), durationMs: 0 });
}

/**
 * Stateless MCP: a fresh server and transport per request. The substrate holds
 * no per-session state of its own — everything it knows lives in Postgres and
 * Greptime — so there is nothing for a long-lived session to protect.
 *
 * The audit gate runs here, between reading the body and connecting the transport.
 * Putting it in front of the dispatcher rather than inside each tool is what makes
 * "a fail-closed tool cannot run unaudited" structural instead of a rule every
 * future tool has to remember — the same reasoning as `assertAppendOnly` living in
 * the ledger client rather than at each call site.
 */
/**
 * ADR 0036: the caller a batch runs as. An admitted anonymous caller that is confined is always `anonymous`; one that also has the
 * bridge's reach is `anonymous` only when every call is a steering tool, so no other call of its changes. It is never an operator.
 */
function anonymousSteeringCaller(caller: McpCaller, calls: McpToolCall[]): McpCaller {
	const mode = caller.anonymousSteering;
	if (mode === undefined || caller.surface !== null) return caller;
	if (mode === "steering-calls" && !(calls.length > 0 && calls.every((call) => ANONYMOUS_STEERING_TOOLS.has(call.tool)))) return caller;
	return { ...caller, surface: ANONYMOUS_SURFACE, isOperator: false };
}

export async function handleMcp(
	req: IncomingMessage,
	res: ServerResponse,
	substrate: Substrate,
	transportCaller: McpCaller,
	observability: Observability,
	claim: { surface: string },
	admission: Admission,
): Promise<void> {
	if (req.method !== "POST") {
		// Stateless mode has no server-initiated stream to attach to.
		res.writeHead(405, { allow: "POST" }).end();
		return;
	}
	// Refused on the declared size before a byte of the body is read. `readBody`'s cap still holds for a body
	// that declares less than it sends.
	const declared = Number(req.headers["content-length"] ?? 0);
	if (declared > DOCS_MAX_BODY_BYTES) {
		send(res, 413, JSON.stringify({ error: `request body is over ${DOCS_MAX_BODY_BYTES} bytes` }), "application/json", { connection: "close" });
		return;
	}
	const raw = await readBody(req, DOCS_MAX_BODY_BYTES);
	const body: unknown = raw ? JSON.parse(raw) : undefined;
	rememberClaim(claim, body);

	// uplift-3 N3: the batch is costed here, where its members are known — one
	// token per `tools/call` of each member's class — and refused whole before
	// any member runs and before the audit, which records actions, not refusals.
	// One request token alone would let a batch of fifty calls cost one.
	const calls = toolCallsIn(body);
	// ADR 0036: decided once, here, where the batch is known. Everything below (admission, the live-session boundary, the audit and
	// the registry) sees one surface.
	const caller = anonymousSteeringCaller(transportCaller, calls);
	// Refused before admission and the audit, and with a reply that says why: the registry alone would answer "not found".
	if (isGuestSurface(caller.surface)) {
		const answer = guestMcpRefusal(body);
		if (answer !== undefined) {
			const tool = calls.find((call) => guestMcpRefusal({ jsonrpc: "2.0", id: 0, method: "tools/call", params: { name: call.tool } }) !== undefined)?.tool;
			if (await throttledRefusal(substrate.dataplane, res, { address: clientAddress(req), reason: "guest-refused", surface: caller.surface, tool })) return;
			reportDeniedToolCalls(observability, caller.surface, calls);
			sendLiveRefusal(res, answer);
			return;
		}
	}
	// Phase 72, default deny: under scoping a tool no declaration names is refused before any member of the batch runs.
	if (substrate.config.repoScope.enforced) {
		for (const call of calls) {
			if (toolDeclaration(call.tool) === undefined) {
				if (caller.surface === null) await auditRest(observability, null, "not-declared-for-scope", { tool_sha256: refusalDigest(call.tool) });
				const refusal = await substrate.refuseUndeclared(call.tool, caller.surface);
				reportDeniedToolCalls(observability, caller.surface, calls);
				sendJson(res, refusal.status, refusal.body);
				return;
			}
		}
	}
	const refused = await admitBatch(admission, caller.surface, calls);
	if (refused !== null) {
		reportDeniedToolCalls(observability, caller.surface, calls);
		sendBudgetRefusal(res, refused, budgetRefusal(body, refused));
		return;
	}
	// CF-IDENTITY-12: a guest tenant's daily allowance, whatever the admission mode.
	const unmetered = await guestMeterRefusal(substrate.dataplane, caller.surface, calls.map((call) => call.tool));
	if (unmetered !== null) {
		reportDeniedToolCalls(observability, caller.surface, calls);
		const data = { error: "tenant-allowance", reason: unmetered.reason, reset_at: unmetered.resetAt };
		const elements: unknown[] = Array.isArray(body) ? body : [body];
		const replies = elements.map((element) => ({
			jsonrpc: "2.0" as const,
			id: element !== null && typeof element === "object" && "id" in element ? (element.id ?? null) : null,
			error: { code: -32000, message: `the tenant's daily allowance refused this call: ${unmetered.reason}${unmetered.resetAt === null ? "" : `; it resets at ${unmetered.resetAt}`}`, data },
		}));
		sendJson(res, 429, Array.isArray(body) ? replies : replies[0]);
		return;
	}

	const prepared = await settleLiveStep(res, body, () => substrate.prepareLiveBatch(caller, calls));
	if (prepared === undefined) return;
	if (!prepared.ok) {
		const retry: Record<string, string> = prepared.refusal.status === "refused" && prepared.refusal.error.code === "principal-rate-limited" ? { "retry-after": String(prepared.refusal.error.retry_after_s) } : {};
		reportDeniedToolCalls(observability, caller.surface, calls);
		sendLiveRefusal(res, liveBatchRefusal(body, prepared.refusal), retry);
		return;
	}
	let preparedLiveDispatch: PreparedLiveDispatch | undefined;
	if (prepared.live) {
		const batch = prepared.batch;
		const audited = await settleLiveStep(res, body, () => substrate.auditPreparedBatch(batch, calls, "mcp"));
		if (audited === undefined) return;
		if (!audited.ok) { offerDenied(substrate.serverReceipts, caller, calls); sendJson(res, 200, auditRefusal(body, audited.denials)); return; }
		preparedLiveDispatch = audited.dispatch;
	} else {
		const { denials } = await auditToolCalls(observability, caller.surface, calls);
		if (denials.size > 0) { offerDenied(substrate.serverReceipts, caller, calls); sendJson(res, 200, auditRefusal(body, denials)); return; }
	}
	// CF-IDENTITY-07: operator for this request only when every call in it is elevated; a mixed batch is not split.
	const dispatched = !caller.isOperator && caller.surface !== ANONYMOUS_SURFACE && (await elevated(substrate.dataplane, caller.surface, calls.map(elevationOperation))) ? { ...caller, isOperator: true } : caller;
	const identity = identityContext(substrate.dataplane);
	if (identity !== null) {
		for (const call of calls) void IDENTITY.attributions.record(identity, { requestId: randomUUID(), tool: call.tool, surface: caller.surface, ...(caller.fabric === undefined ? {} : { fabric: caller.fabric }) });
	}
	const server = createMcpServer(substrate, dispatched, { preparedLiveDispatch });
	const transport = new StatelessHttpTransport();
	res.on("close", () => {
		void transport.close();
		void server.close();
	});
	await server.connect(transport);
	const failedIds = new Set<unknown>();
	const receipts = substrate.serverReceipts;
	const surface = caller.surface;
	const startedAt = Date.now();
	const started = performance.now();
	transport.onreply = (id, failed) => {
		if (failed) failedIds.add(id);
		if (receipts === null || surface === null || isGuestSurface(surface)) return;
		const call = calls.find((candidate) => candidate.id === id);
		if (call !== undefined) receipts.offer({ surface, call, outcome: failed ? "error" : "ok", startedAt, durationMs: performance.now() - started });
	};
	await measureToolDispatch(observability, caller.surface, calls, () => transport.inner.handleRequest(req, res, body), (id) => failedIds.has(id));
}
