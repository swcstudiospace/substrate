/**
 * What every harness capture shares: the `tool.receipt` event built from one finished tool call,
 * and the bounded, fail-open POST /events that reports it. Arguments and results never leave the
 * host: only the digest and top-level key names of the arguments do. A report the server did not take
 * for a passing reason is parked on disk and sent again (tool-spool.ts).
 *
 * With `SUBSTRATE_DATAPLANE` on as well, a receipt carries the call's position and trace carrier (see
 * dataplane/session.ts). Off unless `SUBSTRATE_CAPTURE_TOOLS` is on. See docs/tool-capture.md.
 */
import { execFile } from "node:child_process";
import {
	argsDigest,
	argsKeys,
	CAPTURE_LIMITS,
	normalizeToolName,
	receiptId,
	TOOL_RECEIPT_ACTION,
	type ToolCallCapture,
	type ToolOutcome,
} from "../../mcp-server/src/dataplane/contracts.ts";
import { envFlag } from "../../mcp-server/src/env-flag.ts";
import { redact } from "../../mcp-server/src/redact.ts";
import type { Surface } from "../../mcp-server/src/types.ts";
import { type Env, type FetchLike, type Link, postEvent } from "./dataplane/client.ts";
import { afterReceipt, type ReceiptStamp } from "./dataplane/session.ts";
import { drainReceipts, parkReceipt, recordDrop, retryable } from "./tool-spool.ts";

export interface FinishedToolCall {
	surface: string;
	sessionId: string;
	callId: string;
	tool: string;
	args: unknown;
	outcome: ToolOutcome;
	/** Epoch milliseconds. */
	startedAt: number;
	durationMs: number;
	repo?: string | undefined;
	/** The call's place in the session, from `issueCall`, while the data plane hooks are on. */
	stamp?: ReceiptStamp | undefined;
	/** The result, read on the host only (recall ids and hit ids); it is never sent. */
	result?: unknown;
}

interface ToolReceiptEvent {
	surface: string;
	kind: "tool.call";
	actor: "agent";
	session_id: string;
	repo?: string;
	summary: string;
	trace_id?: string;
	span_id?: string;
	/** Fixed at the first attempt, so a replay is the same event. */
	ts: string;
	idempotency_key: string;
	payload: ToolCallCapture & {
		action: typeof TOOL_RECEIPT_ACTION;
		call_seq?: number;
		seq?: number;
		traceparent?: string;
		previous_session_id?: string;
	};
}

const REPO_TIMEOUT_MS = 500;

export function captureEnabled(env: Env): boolean {
	return envFlag(env.SUBSTRATE_CAPTURE_TOOLS);
}

function stamped({ stamp }: FinishedToolCall): Pick<ToolReceiptEvent, "trace_id" | "span_id"> & { payload: Partial<ToolReceiptEvent["payload"]> } {
	if (stamp === undefined) return { payload: {} };
	// `00-<trace>-<span>-<flags>`, as `ensureTrace` formats it.
	const [, traceId, spanId] = stamp.traceparent?.split("-") ?? [];
	return {
		...(traceId === undefined || spanId === undefined ? {} : { trace_id: traceId, span_id: spanId }),
		payload: {
			call_seq: stamp.seq,
			seq: stamp.seq,
			...(stamp.traceparent === undefined ? {} : { traceparent: stamp.traceparent }),
			...(stamp.previousSessionId === undefined ? {} : { previous_session_id: stamp.previousSessionId }),
		},
	};
}

function receiptEvent(call: FinishedToolCall): ToolReceiptEvent {
	const tool = redact(normalizeToolName(call.tool, call.args)).slice(0, CAPTURE_LIMITS.tool);
	const keys = argsKeys(call.args).map((key) => redact(key).slice(0, CAPTURE_LIMITS.key));
	const durationMs = Math.min(CAPTURE_LIMITS.durationMs, Math.max(0, Math.round(call.durationMs)));
	const summary = redact(`${tool} ${call.outcome} in ${durationMs} ms${keys.length > 0 ? ` (args: ${keys.join(", ")})` : ""}`)
		.replace(/\s+/g, " ")
		.slice(0, CAPTURE_LIMITS.summary);
	const { payload: extra, ...trace } = stamped(call);
	return {
		surface: call.surface,
		kind: "tool.call",
		actor: "agent",
		session_id: call.sessionId,
		...(call.repo === undefined ? {} : { repo: call.repo }),
		summary,
		ts: new Date().toISOString(),
		idempotency_key: `tcr:${receiptId(call.surface, call.sessionId, call.callId.slice(0, CAPTURE_LIMITS.id))}`,
		...trace,
		payload: {
			action: TOOL_RECEIPT_ACTION,
			call_id: call.callId.slice(0, CAPTURE_LIMITS.id),
			tool,
			outcome: call.outcome,
			started_at: new Date(call.startedAt).toISOString(),
			duration_ms: durationMs,
			args_digest: call.stamp?.argsDigest ?? argsDigest(call.args),
			args_keys: keys,
			summary,
			...extra,
		},
	};
}

/** Reports one call. Never throws; false when the substrate did not accept it, parked or not. */
export async function reportToolCall(call: FinishedToolCall, env: Env, fetchImpl: FetchLike = fetch): Promise<boolean> {
	try {
		const link: Link = { surface: call.surface, env, fetchImpl };
		const event = receiptEvent(call);
		const sent = await postEvent(link, { ...event });
		if (sent.ok) {
			if (call.stamp !== undefined) await afterReceipt(link, call.sessionId, call.stamp, { tool: event.payload.tool, result: call.result }, sent.id);
			// The server is taking events again: send what an outage parked.
			await drainReceipts(env, fetchImpl);
		} else if (retryable(sent.status)) {
			parkReceipt(env, { ...event, surface: call.surface as Surface, payload: { ...event.payload } }, sent.status);
		} else {
			recordDrop(env, call.surface, "refused");
		}
		return sent.ok;
	} catch {
		return false;
	}
}

/** A network remote (URL or scp-like `host:path`); a local path or `file:` URL is not one, so no directory name leaves the host. */
const NETWORK_REMOTE = /^(?:(?:https?|ssh|git):\/\/[^/]+\/|(?:[^/@]+@)?[^/:]{2,}:(?!\/\/))(?:.*\/)?([^/]+\/[^/]+?)(?:\.git)?\/?$/;

/** `owner/name` of a git remote URL, or undefined when it does not name a hosted repository. */
export function repoSlug(remote: string): string | undefined {
	return NETWORK_REMOTE.exec(remote.trim())?.[1];
}

/** `owner/name` of the origin remote of `cwd`, or undefined. Never rejects. */
export function repoOf(cwd: string): Promise<string | undefined> {
	const { promise, resolve } = Promise.withResolvers<string | undefined>();
	try {
		execFile("git", ["-C", cwd, "remote", "get-url", "origin"], { timeout: REPO_TIMEOUT_MS }, (error, stdout) => {
			resolve(error ? undefined : repoSlug(stdout));
		});
	} catch {
		resolve(undefined);
	}
	return promise;
}
