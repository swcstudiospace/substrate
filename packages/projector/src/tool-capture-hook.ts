#!/usr/bin/env bun
/**
 * Claude Code and Codex command hook (PostToolUse, and PostToolUseFailure of Claude Code): reports
 * the finished tool call in the stdin envelope of the hook as a `tool.receipt` event.
 *
 *   bun packages/projector/src/tool-capture-hook.ts [--surface claude-code|codex]
 *
 * Off unless `SUBSTRATE_CAPTURE_TOOLS` is on. Always exits 0 and prints nothing, so it cannot block
 * or change a tool call. With `SUBSTRATE_DATAPLANE` on too, the receipt carries the data plane's
 * fields; the hooks that run before a call and at the session's ends are dataplane-hook.ts.
 * See docs/tool-capture.md.
 */
import { randomUUID } from "node:crypto";
import { normalizeToolName, type ToolOutcome } from "../../mcp-server/src/dataplane/contracts.ts";
import { dataplaneEnabled, type Env, type FetchLike } from "./dataplane/client.ts";
import { issueCall } from "./dataplane/session.ts";
import { captureEnabled, repoOf, reportToolCall } from "./tool-capture.ts";

const STDIN_TIMEOUT_MS = 1000;

interface HookDeps {
	env?: Env;
	fetchImpl?: FetchLike;
	now?: () => number;
	repoFor?: (cwd: string) => Promise<string | undefined>;
}

function outcomeOf(envelope: Record<string, unknown>): ToolOutcome {
	if (envelope.hook_event_name === "PostToolUseFailure") return envelope.is_interrupt === true ? "cancelled" : "error";
	const response = envelope.tool_response;
	if (response === null || typeof response !== "object") return "ok";
	const { interrupted, is_error, isError } = response as { interrupted?: unknown; is_error?: unknown; isError?: unknown };
	if (interrupted === true) return "cancelled";
	return is_error === true || isError === true ? "error" : "ok";
}

/** Reports the call in one hook envelope. Never throws; false when nothing was accepted. */
export async function runHook(raw: string, surface: string, deps: HookDeps = {}): Promise<boolean> {
	const env = deps.env ?? process.env;
	if (!captureEnabled(env)) return false;
	try {
		const decoded: unknown = JSON.parse(raw);
		if (decoded === null || typeof decoded !== "object") return false;
		const envelope = decoded as Record<string, unknown>;
		const { session_id, tool_name, tool_use_id, tool_input, duration_ms, cwd } = envelope;
		if (typeof session_id !== "string" || !session_id || typeof tool_name !== "string" || !tool_name) return false;
		const durationMs = typeof duration_ms === "number" && Number.isFinite(duration_ms) && duration_ms >= 0 ? duration_ms : 0;
		const callId = typeof tool_use_id === "string" && tool_use_id ? tool_use_id : randomUUID();
		const stamp = dataplaneEnabled(env) ? issueCall(env, surface, session_id, { callId, tool: normalizeToolName(tool_name, tool_input), args: tool_input }) : undefined;
		return await reportToolCall(
			{
				surface,
				sessionId: session_id,
				callId,
				stamp,
				result: envelope.tool_response,
				tool: tool_name,
				args: tool_input,
				outcome: outcomeOf(envelope),
				startedAt: (deps.now ?? Date.now)() - durationMs,
				durationMs,
				repo: typeof cwd === "string" && cwd ? await (deps.repoFor ?? repoOf)(cwd) : undefined,
			},
			env,
			deps.fetchImpl,
		);
	} catch {
		return false;
	}
}

async function readStdin(): Promise<string> {
	const { promise, resolve } = Promise.withResolvers<string>();
	const timer = setTimeout(() => resolve(""), STDIN_TIMEOUT_MS);
	try {
		return await Promise.race([Bun.stdin.text(), promise]);
	} catch {
		return "";
	} finally {
		clearTimeout(timer);
	}
}

if (import.meta.main) {
	if (captureEnabled(process.env)) {
		const flag = process.argv.indexOf("--surface");
		await runHook(await readStdin(), (flag >= 0 ? process.argv[flag + 1] : undefined) || "claude-code");
	}
	// A stdin read that timed out would otherwise keep the process alive.
	process.exit(0);
}
