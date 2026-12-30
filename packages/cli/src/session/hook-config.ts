/**
 * `substrate session hook-config <claude-code|git-post-commit|steering|baseline|context|zcode|room>`: PRINTS the text an operator would
 * install so a host calls `substrate session hook` (v1.6, phase 61, success criterion 3). It writes no file, edits no
 * settings and installs nothing: installing a hook in a host is an operator step (ADR 0007).
 *
 * One target per trigger the hook accepts: `turn` (claude-code), `plan-step` (git-post-commit),
 * `steering`, `baseline` and `context`, plus `zcode`, which wires three triggers in one config-file block:
 * `Stop` runs `turn`, `SessionStart` runs `baseline`, `UserPromptSubmit` runs `context`. ADR 0007 maps no host
 * event to `steering`, `baseline` or `context` for other hosts, so those texts print the command and name the
 * event the operator must wire it to; they invent none. The zcode event names are the workspace-hook events the
 * 4.0.0 server reads from a config file's `hooks` key.
 *
 * The `zcode` text is the `hooks` object to merge under `hooks` in `<repo>/.zcode/config.json` (project scope,
 * no secret) or `~/.zcode/cli/config.json` (user scope, the same file that holds `mcp.servers`): zcode runs
 * workspace hooks only with `"enabled": true` at the root. A `command` entry without `shell: true` is split on
 * whitespace with no variable expansion, so the entries that need `$CLAUDE_SESSION_ID` (the host-provided
 * session id; `--session` wins over any envelope id, and unknown zcode-shaped envelopes are tolerated, exit 0)
 * or operator-set `$SURFACE`, redirections or a pipe set `"shell": true`. Approve the hooks when zcode asks:
 * workspace hooks run only once trusted.
 *
 * The context hook's stdout contract is strict: a single JSON object `{"additionalContext": "<digest>"}` and
 * nothing else (an empty digest prints nothing, exit 0). Both the `context` script and the zcode
 * `UserPromptSubmit` entry wrap the raw digest that way, so the host injects it as context instead of showing it.
 *
 * Every command in the printed text is a command that exists (`substrate session hook <trigger>`), and the
 * text is deterministic, so a test can pin it.
 */
import { HOOK_TIMEOUT_MS } from "./hook.ts";

export const HOOK_CONFIG_TARGETS = ["claude-code", "git-post-commit", "steering", "baseline", "context", "zcode", "room"] as const;
export type HookConfigTarget = (typeof HOOK_CONFIG_TARGETS)[number];

/** The command line a host runs for a trigger. `substrate` must resolve on the host's PATH. */
export const CLAUDE_CODE_HOOK_COMMAND = "substrate session hook turn";
export const GIT_POST_COMMIT_HOOK_COMMAND = "substrate session hook plan-step";
export const STEERING_HOOK_COMMAND = "substrate session hook steering";
export const BASELINE_HOOK_COMMAND = "substrate session hook baseline";
export const CONTEXT_HOOK_COMMAND = "substrate session hook context";
export const ROOM_HOOK_COMMAND = "substrate session hook room";
export const TODO_HOOK_COMMAND = "substrate session hook todo";
export const NUDGES_HOOK_COMMAND = "substrate session hook nudges";
/**
 * Escape `\`, `"` and newlines so a digest becomes a JSON string body. The digest holds no other JSON specials:
 * the hook already neutralised control characters. One `awk` pass over any line count (a `sed` join would skip
 * its script on a single-line digest), POSIX `awk` only, so the wrapper runs wherever `/bin/sh` does.
 */
const ADDITIONAL_CONTEXT_AWK = `awk '{ gsub(/\\\\/, "\\\\\\\\\\\\\\\\"); gsub(/"/, "\\\\\\""); s = s (NR > 1 ? "\\\\n" : "") $0 } END { printf "{\\"additionalContext\\": \\"%s\\"}\\n", s }'`;

/** zcode `Stop` takes a checkpoint of the host's session: `--session` wins over any envelope id, so the host session is named explicitly. */
export const ZCODE_STOP_COMMAND = `substrate session hook turn --session "\${CLAUDE_SESSION_ID}"`;
/** zcode `SessionStart` names the host session through `--session` and the surface through operator-set `$SURFACE`. */
export const ZCODE_SESSION_START_COMMAND = `${BASELINE_HOOK_COMMAND} --session "\${CLAUDE_SESSION_ID}" --surface "$SURFACE" </dev/null >/dev/null 2>&1 || true`;
/** zcode `UserPromptSubmit` prints the strict `{"additionalContext"}` contract, so it wraps the digest through a shell. */
export const ZCODE_USER_PROMPT_SUBMIT_COMMAND = `digest=$(${CONTEXT_HOOK_COMMAND} --session "\${CLAUDE_SESSION_ID}" --surface "$SURFACE" </dev/null 2>/dev/null) || exit 0; [ -n "$digest" ] || exit 0; printf '%s' "$digest" | ${ADDITIONAL_CONTEXT_AWK}`;

/** Claude Code takes a hook timeout in whole seconds; leave room above the hook's own budget so the hook ends itself first. */
export const CLAUDE_CODE_TIMEOUT_SECONDS = Math.ceil(HOOK_TIMEOUT_MS / 1000) + 5;

export interface ClaudeCodeHookGroup {
	matcher?: string;
	hooks: Array<{ type: "command"; command: string; timeout: number }>;
}

/**
 * Every Claude Code hook group `hook-config claude-code` prints and `hook-install claude-code` merges: the turn checkpoint
 * on `Stop`, the work board after `TodoWrite`, `TaskCreate` and `TaskUpdate` and its retraction on `SessionEnd`, and the
 * tool nudges at a session start and a prompt.
 */
export function claudeCodeHookGroups(): Array<{ event: string; command: string; group: ClaudeCodeHookGroup }> {
	const entry = (event: string, command: string, matcher?: string) => ({
		event,
		command,
		group: { ...(matcher === undefined ? {} : { matcher }), hooks: [{ type: "command" as const, command, timeout: CLAUDE_CODE_TIMEOUT_SECONDS }] },
	});
	return [
		entry("Stop", CLAUDE_CODE_HOOK_COMMAND),
		entry("PostToolUse", TODO_HOOK_COMMAND, "TodoWrite|TaskCreate|TaskUpdate"),
		entry("UserPromptSubmit", NUDGES_HOOK_COMMAND),
		entry("SessionStart", NUDGES_HOOK_COMMAND),
		entry("SessionEnd", TODO_HOOK_COMMAND),
	];
}

/** Claude Code settings JSON, and nothing else, so it can be pasted or merged as is. */
function claudeCode(): string {
	const hooks = Object.fromEntries(claudeCodeHookGroups().map(({ event, group }) => [event, [group]]));
	return `${JSON.stringify({ hooks }, null, 2)}\n`;
}

function gitPostCommit(): string {
	return [
		"#!/bin/sh",
		"# Save as .git/hooks/post-commit and make it executable (or append the command line to an existing post-commit, before any exit).",
		"# After each commit it takes a plan-step checkpoint of the worktree, at most one every ten seconds.",
		"# There is no Claude Code envelope on stdin: the session is the one that already has checkpoints in this worktree",
		"# (add `--session ID` to name it). The command is fail-open and runs in the background, so the commit never waits.",
		`${GIT_POST_COMMIT_HOOK_COMMAND} --plan-step "$(git rev-parse --short HEAD)" </dev/null >/dev/null 2>&1 &`,
		"exit 0",
		"",
	].join("\n");
}

/**
 * The steering hook is run by the session itself, from its own worktree, after it applied a directive: the
 * `steering_acknowledge` reply carries `checkpoint_hint: { trigger: "steering", directive_id }` when a pause or
 * redirect moved the session (ADR 0007). The directive id is only read from the stdin envelope, so it is piped in.
 */
function steering(): string {
	return [
		"#!/bin/sh",
		"# Run this from the session's worktree, by the host that applies a steering directive. ADR 0007 maps no Claude Code or git event to it:",
		"# wire it to the place your host handles the `checkpoint_hint` of a `steering_acknowledge` reply, which carries the directive_id.",
		"# After a directive it takes a steering checkpoint, once per directive id; it is skipped when the tree is unchanged.",
		"# Set HISTORICAL_SESSION_ID (the checkpoint/memory label), STEERING_SESSION_ID (the server-issued live handle), BINDING_FILE (the private record path), SURFACE and DIRECTIVE_ID.",
		"# DIRECTIVE_ID must not contain a quote or backslash. Never put a binding proof in this script, its envelope or argv; only reference the record path.",
		"# At host start: substrate steer open --repo OWNER/REPO --surface \"$SURFACE\" --binding-file \"$BINDING_FILE\" --json",
		"# Retain its public session_id as STEERING_SESSION_ID; open writes the proof privately to BINDING_FILE, never to stdout.",
		"# While active: substrate steer heartbeat --session \"$STEERING_SESSION_ID\" --surface \"$SURFACE\" --binding-file \"$BINDING_FILE\"",
		"# At host end: substrate steer close --session \"$STEERING_SESSION_ID\" --surface \"$SURFACE\" --binding-file \"$BINDING_FILE\"",
		"# Use the same configured server URL and surface for open, heartbeat, hook and close; a lost record cannot be recovered from the historical label.",
		"# The command runs in the foreground so the checkpoint reflects the tree as it stood when the directive was applied; it ends itself within its own timeout and is fail-open (`|| true`), so it never blocks the host.",
		`printf '{"directive_id":"%s"}' "$DIRECTIVE_ID" | ${STEERING_HOOK_COMMAND} --session "$HISTORICAL_SESSION_ID" --steering-session "$STEERING_SESSION_ID" --binding-file "$BINDING_FILE" --surface "$SURFACE" >/dev/null 2>&1 || true`,
		"exit 0",
		"",
	].join("\n");
}

/** The baseline hook has no envelope field of its own: the session id comes from a flag and stdin is empty. */
function baseline(): string {
	return [
		"#!/bin/sh",
		"# Run this from the session's worktree, once when a session starts. ADR 0007 maps no Claude Code or git event to it; it names",
		"# omp's `session_start` and a Swarm lane start (after the lane's worktree and branch exist) as proposals, so wire it to the matching event of your host.",
		"# It takes the first checkpoint of a session that has none yet, so a rollback can reach back to the start; once the session has a checkpoint it does nothing.",
		"# Set SESSION_ID (the string the surface uses for its memory writes) and SURFACE (the surface name the host's memory writes use, e.g. omp or claude-code).",
		"# The command runs in the foreground, so the host must wait for it before the session may write any file: a background run could capture the session's first edits instead of its start state.",
		"# It ends itself within its own timeout and is fail-open (`|| true`), so it never blocks the host for longer than that.",
		`${BASELINE_HOOK_COMMAND} --session "$SESSION_ID" --surface "$SURFACE" </dev/null >/dev/null 2>&1 || true`,
		"exit 0",
		"",
	].join("\n");
}

/**
 * The context hook PRINTS the live-context digest (other sessions of the repository, their claims, recent events, handoffs and
 * planning changes, each with its source and age; at most 4,000 characters) as the strict `{"additionalContext"}`
 * object the host injects into the session, so unlike the others its stdout is kept. It prints nothing and exits 0
 * whenever the server cannot answer or the digest is empty.
 */
function context(): string {
	return [
		"#!/bin/sh",
		"# Run this from the session's worktree, when a session starts or a prompt is submitted. ADR 0007 maps no Claude Code or git event to it; wire it",
		"# to an event of your host whose stdout the host injects into the session's context (Claude Code does this for a SessionStart or UserPromptSubmit hook).",
		"# Set SESSION_ID (the string the surface uses for its memory writes) and SURFACE (the surface name the host's memory writes use, e.g. omp or claude-code).",
		"# The command runs in the foreground, ends itself within its own timeout and is fail-open: when the server cannot answer, or the digest is empty, it prints nothing.",
		"# Its stdout is exactly one JSON object {\"additionalContext\": \"<digest>\"} and nothing else; stderr is discarded.",
		`digest=$(${CONTEXT_HOOK_COMMAND} --session "$SESSION_ID" --surface "$SURFACE" </dev/null 2>/dev/null) || exit 0`,
		`[ -n "$digest" ] || exit 0`,
		`printf '%s' "$digest" | ${ADDITIONAL_CONTEXT_AWK}`,
		"exit 0",
		"",
	].join("\n");
}

/**
 * The room hook on Claude Code's boundaries: after a tool, at a prompt, and before a stop. It prints the shape each event takes, so it needs no
 * wrapper. The host sets the variables: the live handle and record come from `substrate steer open`.
 */
function room(): string {
	const hooks = [{ type: "command", command: `${ROOM_HOOK_COMMAND} --steering-session "$STEERING_SESSION_ID" --binding-file "$BINDING_FILE" --surface "$SURFACE"`, timeout: CLAUDE_CODE_TIMEOUT_SECONDS }];
	return `${JSON.stringify({ hooks: { PostToolUse: [{ hooks }], UserPromptSubmit: [{ hooks }], Stop: [{ hooks }] } }, null, 2)}\n`;
}

/** The zcode `hooks` object, and nothing else, so it can be merged under `hooks` in a zcode config file as is. */
function zcode(): string {
	const settings = {
		hooks: {
			enabled: true,
			events: {
				Stop: [{ hooks: [{ type: "command", command: ZCODE_STOP_COMMAND, timeout: CLAUDE_CODE_TIMEOUT_SECONDS }] }],
				SessionStart: [{ hooks: [{ type: "command", command: ZCODE_SESSION_START_COMMAND, shell: true, timeout: CLAUDE_CODE_TIMEOUT_SECONDS }] }],
				UserPromptSubmit: [{ hooks: [{ type: "command", command: ZCODE_USER_PROMPT_SUBMIT_COMMAND, shell: true, timeout: CLAUDE_CODE_TIMEOUT_SECONDS }] }],
			},
		},
	};
	return `${JSON.stringify(settings, null, 2)}\n`;
}

/** The exact text to install for `target`. */
export function renderHookConfig(target: HookConfigTarget): string {
	switch (target) {
		case "claude-code":
			return claudeCode();
		case "git-post-commit":
			return gitPostCommit();
		case "steering":
			return steering();
		case "baseline":
			return baseline();
		case "context":
			return context();
		case "zcode":
			return zcode();
		case "room":
			return room();
	}
}
