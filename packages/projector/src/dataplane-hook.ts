#!/usr/bin/env bun
/**
 * Command hook for harnesses with Claude Code's hook format, run for `PreToolUse`, `SessionStart`, `SessionEnd`
 * and, on Codex (which has no `SessionEnd`), `Stop`:
 *
 *   bun packages/projector/src/dataplane-hook.ts [--surface claude-code|codex]
 *
 * Off unless `SUBSTRATE_DATAPLANE` is on. Always exits 0; the only output is a `PreToolUse` reply that denies a
 * paused call or adds directives and warnings to it. See docs/tool-capture.md.
 */
import { appendFileSync } from "node:fs";
import { dataplaneEnabled, type Env, type FetchLike, type Link } from "./dataplane/client.ts";
import { rememberCleared, takeCleared } from "./dataplane/journal.ts";
import { beforeTool } from "./dataplane/pretool.ts";
import { closeSession, ensureTrace, rotateSession } from "./dataplane/session.ts";
import { repoOf } from "./tool-capture.ts";

const STDIN_TIMEOUT_MS = 1000;

interface HookDeps {
	env?: Env;
	fetchImpl?: FetchLike;
	repoFor?: (cwd: string) => Promise<string | undefined>;
}

/** Handles one hook envelope; the string is what the hook prints. Never throws. */
export async function runDataplaneHook(raw: string, surface: string, deps: HookDeps = {}): Promise<string> {
	const env = deps.env ?? process.env;
	if (!dataplaneEnabled(env)) return "";
	try {
		const decoded: unknown = JSON.parse(raw);
		if (decoded === null || typeof decoded !== "object") return "";
		const { hook_event_name: event, session_id: sessionId, cwd, source, reason, tool_name, tool_use_id, tool_input } = decoded as Record<string, unknown>;
		if (typeof sessionId !== "string" || !sessionId) return "";
		const link: Link = { surface, env, fetchImpl: deps.fetchImpl ?? fetch };
		const directory = typeof cwd === "string" ? cwd : "";
		const repo = async () => (directory ? await (deps.repoFor ?? repoOf)(directory) : undefined);

		if (event === "PreToolUse") {
			if (typeof tool_name !== "string" || typeof tool_use_id !== "string") return "";
			const verdict = await beforeTool(link, { sessionId, callId: tool_use_id, tool: tool_name, args: tool_input });
			if (verdict.block === undefined && verdict.context === undefined) return "";
			return JSON.stringify({
				hookSpecificOutput: {
					hookEventName: "PreToolUse",
					...(verdict.block === undefined ? {} : { permissionDecision: "deny", permissionDecisionReason: verdict.block }),
					...(verdict.context === undefined ? {} : { additionalContext: verdict.context }),
				},
			});
		}
		if (event === "SessionStart") {
			const trace = ensureTrace(env, surface, sessionId, env.TRACEPARENT);
			// Claude Code sources this file into the shell commands of the session, so what they start continues the trace.
			if (!trace.inherited && env.CLAUDE_ENV_FILE) appendFileSync(env.CLAUDE_ENV_FILE, `export TRACEPARENT=${trace.traceparent}\n`);
			const previous = source === "clear" ? takeCleared(env, surface, directory) : null;
			if (previous !== null && previous !== sessionId) await rotateSession(link, previous, sessionId, await repo());
		} else if (event === "SessionEnd") {
			if (reason === "clear") rememberCleared(env, surface, directory, sessionId);
			await closeSession(link, sessionId, { ended: true, repo: await repo() });
		} else if (event === "Stop" && surface === "codex") {
			await closeSession(link, sessionId, { ended: false, repo: await repo() });
		}
		return "";
	} catch {
		return "";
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
	if (dataplaneEnabled(process.env)) {
		const flag = process.argv.indexOf("--surface");
		const output = await runDataplaneHook(await readStdin(), (flag >= 0 ? process.argv[flag + 1] : undefined) || "claude-code");
		if (output !== "") await Bun.write(Bun.stdout, output);
	}
	// A stdin read that timed out would otherwise keep the process alive.
	process.exit(0);
}
