/**
 * What every harness capture shares: the `tool.receipt` event built from one finished tool call,
 * and the bounded, fail-open POST /events that reports it. Arguments and results never leave the
 * host: only the digest and top-level key names of the arguments do.
 *
 * Off unless `SUBSTRATE_CAPTURE_TOOLS` is on. See docs/tool-capture.md.
 */
import { execFile } from "node:child_process";
import { resolveBearer } from "../../cli/src/token.ts";
import {
	argsDigest,
	argsKeys,
	CAPTURE_LIMITS,
	normalizeToolName,
	TOOL_RECEIPT_ACTION,
	type ToolCallCapture,
	type ToolOutcome,
} from "../../mcp-server/src/dataplane/contracts.ts";
import { envFlag } from "../../mcp-server/src/env-flag.ts";
import { redact } from "../../mcp-server/src/redact.ts";

export type Env = Record<string, string | undefined>;
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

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
}

interface ToolReceiptEvent {
	surface: string;
	kind: "tool.call";
	actor: "agent";
	session_id: string;
	repo?: string;
	summary: string;
	payload: ToolCallCapture & { action: typeof TOOL_RECEIPT_ACTION };
}

const DEFAULT_URL = "http://127.0.0.1:7410";
const POST_TIMEOUT_MS = 1500;
const REPO_TIMEOUT_MS = 500;

export function captureEnabled(env: Env): boolean {
	return envFlag(env.SUBSTRATE_CAPTURE_TOOLS);
}

function receiptEvent(call: FinishedToolCall): ToolReceiptEvent {
	const tool = redact(normalizeToolName(call.tool, call.args)).slice(0, CAPTURE_LIMITS.tool);
	const keys = argsKeys(call.args).map((key) => redact(key).slice(0, CAPTURE_LIMITS.key));
	const durationMs = Math.min(CAPTURE_LIMITS.durationMs, Math.max(0, Math.round(call.durationMs)));
	const summary = redact(`${tool} ${call.outcome} in ${durationMs} ms${keys.length > 0 ? ` (args: ${keys.join(", ")})` : ""}`)
		.replace(/\s+/g, " ")
		.slice(0, CAPTURE_LIMITS.summary);
	return {
		surface: call.surface,
		kind: "tool.call",
		actor: "agent",
		session_id: call.sessionId,
		...(call.repo === undefined ? {} : { repo: call.repo }),
		summary,
		payload: {
			action: TOOL_RECEIPT_ACTION,
			call_id: call.callId.slice(0, CAPTURE_LIMITS.id),
			tool,
			outcome: call.outcome,
			started_at: new Date(call.startedAt).toISOString(),
			duration_ms: durationMs,
			args_digest: argsDigest(call.args),
			args_keys: keys,
			summary,
		},
	};
}

/** Reports one call. Never throws; false when the substrate did not accept it. */
export async function reportToolCall(call: FinishedToolCall, env: Env, fetchImpl: FetchLike = fetch): Promise<boolean> {
	try {
		const token = resolveBearer(call.surface, env);
		const base = (env.SUBSTRATE_URL?.trim() || DEFAULT_URL).replace(/\/+$/, "");
		const response = await fetchImpl(`${base}/events`, {
			method: "POST",
			headers: { "content-type": "application/json", ...(token === null ? {} : { authorization: `Bearer ${token}` }) },
			body: JSON.stringify(receiptEvent(call)),
			signal: AbortSignal.timeout(POST_TIMEOUT_MS),
		});
		return response.ok;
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
