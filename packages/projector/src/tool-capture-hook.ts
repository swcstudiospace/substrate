#!/usr/bin/env bun
/**
 * Command hook run after a tool call by Claude Code, Codex, Grok Build and Cursor (`PostToolUse`,
 * `PostToolUseFailure` and their Cursor spellings): reports the finished call in the stdin envelope of
 * the hook as a `tool.receipt` event. Muse reaches it through muse-capture.ts. Run for a session's end,
 * it sends what an outage left spooled.
 *
 *   bun packages/projector/src/tool-capture-hook.ts [--surface claude-code|codex|grok-build|cursor]
 *   bun packages/projector/src/tool-capture-hook.ts --print-config <surface>
 *
 * Off unless `SUBSTRATE_CAPTURE_TOOLS` is on. Always exits 0 and prints nothing, so it cannot block
 * or change a tool call. With `SUBSTRATE_DATAPLANE` on too, the receipt carries the data plane's
 * fields; the hooks that run before a call and at the session's ends are dataplane-hook.ts.
 * See docs/tool-capture.md.
 */
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { normalizeToolName, type ToolOutcome } from "../../mcp-server/src/dataplane/contracts.ts";
import { dataplaneEnabled, type Env, type FetchLike } from "./dataplane/client.ts";
import { issueCall } from "./dataplane/session.ts";
import { captureEnabled, repoOf, reportToolCall } from "./tool-capture.ts";
import { drainReceipts } from "./tool-spool.ts";

const STDIN_TIMEOUT_MS = 1000;

export interface HookDeps {
	env?: Env;
	fetchImpl?: FetchLike;
	now?: () => number;
	repoFor?: (cwd: string) => Promise<string | undefined>;
	/** Where the call ran when the envelope does not say. */
	cwd?: string;
}

/** The events that end a session or a turn; they carry no tool call. */
const CLOSING_EVENTS: Record<string, true> = { SessionEnd: true, sessionEnd: true, Stop: true, stop: true };

function outcomeOf(envelope: Record<string, unknown>): ToolOutcome {
	const event = envelope.hook_event_name;
	if (event === "PermissionDenied") return "denied";
	if (event === "PostToolUseFailure" || event === "postToolUseFailure") {
		if (envelope.failure_type === "permission_denied") return "denied";
		return envelope.is_interrupt === true ? "cancelled" : "error";
	}
	// Muse states the outcome itself.
	const { outcome } = envelope;
	if (outcome === "error" || outcome === "cancelled" || outcome === "denied") return outcome;
	const response = envelope.tool_response;
	if (response === null || typeof response !== "object") return "ok";
	const { interrupted, is_error, isError } = response as { interrupted?: unknown; is_error?: unknown; isError?: unknown };
	if (interrupted === true) return "cancelled";
	return is_error === true || isError === true ? "error" : "ok";
}

/**
 * The harness that really ran the hook: Grok Build also runs the hooks in Claude Code's and Cursor's files, and
 * Cursor those in Claude Code's. Named right, both registrations of one call make one receipt.
 */
function surfaceOf(env: Env, envelope: Record<string, unknown>, registered: string): string {
	if (env.GROK_HOOK_EVENT) return "grok-build";
	return typeof envelope.cursor_version === "string" ? "cursor" : registered;
}

/** Cursor may hand an MCP call's arguments over as JSON text. */
function argsOf(input: unknown): unknown {
	if (typeof input !== "string") return input;
	try {
		const decoded: unknown = JSON.parse(input);
		return decoded !== null && typeof decoded === "object" ? decoded : input;
	} catch {
		return input;
	}
}

const text = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);

/** Reports the call in one hook envelope. Never throws; false when nothing was accepted. */
export async function runHook(raw: string, registered: string, deps: HookDeps = {}): Promise<boolean> {
	const env = deps.env ?? process.env;
	if (!captureEnabled(env)) return false;
	try {
		const decoded: unknown = JSON.parse(raw);
		if (decoded === null || typeof decoded !== "object") return false;
		const envelope = decoded as Record<string, unknown>;
		const { tool_name, tool_use_id, hook_event_name, workspace_roots } = envelope;
		if (typeof tool_name !== "string" || !tool_name) {
			if (typeof hook_event_name === "string" && CLOSING_EVENTS[hook_event_name]) await drainReceipts(env, deps.fetchImpl);
			return false;
		}
		const surface = surfaceOf(env, envelope, registered);
		// Cursor names a conversation, which its stop hook also reports as the session.
		const sessionId = surface === "cursor" ? (text(envelope.conversation_id) ?? text(envelope.session_id)) : text(envelope.session_id);
		if (sessionId === undefined) return false;
		// Cursor calls it `duration`.
		const elapsed = envelope.duration_ms ?? envelope.duration;
		const durationMs = typeof elapsed === "number" && Number.isFinite(elapsed) && elapsed >= 0 ? elapsed : 0;
		const callId = text(tool_use_id) ?? randomUUID();
		const args = argsOf(envelope.tool_input);
		const stamp = dataplaneEnabled(env) ? issueCall(env, surface, sessionId, { callId, tool: normalizeToolName(tool_name, args), args }) : undefined;
		const cwd = text(envelope.cwd) ?? text(Array.isArray(workspace_roots) ? workspace_roots[0] : undefined) ?? deps.cwd;
		return await reportToolCall(
			{
				surface,
				sessionId,
				callId,
				stamp,
				result: envelope.tool_response ?? envelope.tool_output,
				tool: tool_name,
				args,
				outcome: outcomeOf(envelope),
				startedAt: (deps.now ?? Date.now)() - durationMs,
				durationMs,
				repo: cwd === undefined ? undefined : await (deps.repoFor ?? repoOf)(cwd),
			},
			env,
			deps.fetchImpl,
		);
	} catch {
		return false;
	}
}

export async function readStdin(): Promise<string> {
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

/** The configuration an operator installs for one surface, naming this checkout. Null for a surface without capture. */
export function installText(surface: string, directory: string = import.meta.dir): string | null {
	const script = join(directory, "tool-capture-hook.ts");
	const command = `SUBSTRATE_CAPTURE_TOOLS=on bun ${script} --surface ${surface}`;
	const hooks = (events: string[]) => {
		const entry = { matcher: "*", hooks: [{ type: "command", command, timeout: 5 }] };
		return `${JSON.stringify({ hooks: Object.fromEntries(events.map((event) => [event, [entry]])) }, null, 2)}\n`;
	};
	switch (surface) {
		case "claude-code":
			return `# merge into ~/.claude/settings.json\n${hooks(["PostToolUse", "PostToolUseFailure", "SessionEnd"])}`;
		case "codex":
			return `# merge into ~/.codex/hooks.json\n${hooks(["PostToolUse", "Stop"])}`;
		case "grok-build":
			return `# save as ~/.grok/hooks/substrate-capture.json\n${hooks(["PostToolUse", "PostToolUseFailure", "PermissionDenied", "SessionEnd"])}`;
		case "cursor":
			return `SUBSTRATE_CAPTURE_TOOLS=on bun ${join(directory, "cursor.ts")}\n`;
		case "muse":
			return `SUBSTRATE_CAPTURE_TOOLS=on bun ${join(directory, "muse.ts")}\n`;
		case "omp":
			return `ln -s ${join(directory, "..", "omp", "substrate-capture.ts")} ~/.omp/agent/extensions/substrate-capture.ts\n# and set SUBSTRATE_CAPTURE_TOOLS=on in omp's environment\n`;
		default:
			return null;
	}
}

if (import.meta.main) {
	const wanted = process.argv.indexOf("--print-config");
	if (wanted >= 0) {
		const printed = installText(process.argv[wanted + 1] ?? "");
		if (printed === null) process.stderr.write("usage: tool-capture-hook.ts --print-config claude-code|codex|grok-build|cursor|muse|omp\n");
		else await Bun.write(Bun.stdout, printed);
		process.exit(printed === null ? 2 : 0);
	}
	if (captureEnabled(process.env)) {
		const flag = process.argv.indexOf("--surface");
		await runHook(await readStdin(), (flag >= 0 ? process.argv[flag + 1] : undefined) || "claude-code");
	}
	// A stdin read that timed out would otherwise keep the process alive.
	process.exit(0);
}
