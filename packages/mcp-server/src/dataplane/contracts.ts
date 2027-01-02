/**
 * Continuum data plane v2 contracts (ADR 0033): the shapes harness capture, memory banks and storage share.
 * Pure: no I/O and no environment, so harness hooks and the server import the same code.
 */
import { createHash } from "node:crypto";
import { canonicalJson } from "../event.ts";
import { SERVED_TOOL_NAMES } from "../tool-names.ts";

/** The toolkit members whose tool calls get a memory bank of their own. */
export const CONTINUUM_MEMBERS = ["ultrathink", "substrate", "swarm", "realm", "core"] as const;
export type ContinuumMember = (typeof CONTINUUM_MEMBERS)[number];

export const TOOL_OUTCOMES = ["ok", "error", "denied", "cancelled"] as const;
export type ToolOutcome = (typeof TOOL_OUTCOMES)[number];

/** The `payload.action` of a `tool.call` event whose payload carries a {@link ToolCallCapture}. */
export const TOOL_RECEIPT_ACTION = "tool.receipt";

/** Ends the summary of a receipt the server made itself, so coverage does not count it as a harness's. */
export const SERVER_RECEIPT_MARK = " (server capture)";

/** Request header of a capture or collector's own post: the server makes no receipt for that request. */
export const REPORT_HEADER = "x-substrate-report";

/** Bounds on what a harness may report; a capture over any of them is refused. */
export const CAPTURE_LIMITS = { id: 200, tool: 200, summary: 1000, argsKeys: 64, key: 100, durationMs: 7 * 24 * 60 * 60 * 1000 } as const;

/** What a harness reports about one tool call. Arguments and results stay on the host: only digests and key names leave it. */
export interface ToolCallCapture {
	call_id: string;
	tool: string;
	outcome: ToolOutcome;
	/** ISO-8601 instant the call started. */
	started_at: string;
	duration_ms: number;
	/** sha256 hex of canonicalJson(args). */
	args_digest: string;
	args_keys: string[];
	result_digest?: string;
	/** One redacted, bounded line. */
	summary?: string;
}

/** A capture after the server stamped identity and ledger position. Still the caller's report: no harness signs it, so it does not prove the call happened or ended as stated. */
export interface ToolCallReceipt extends ToolCallCapture {
	v: 1;
	receipt_id: string;
	/** Null for a harness's own tool (bash, read, edit, ...). */
	member: ContinuumMember | null;
	surface: string;
	session_id: string;
	repo: string | null;
	graph_id: string | null;
	node_id: string | null;
	event_id: string;
	event_hash: string;
}

/** Every prefix ends on a name boundary, so a look-alike server (`mcp__gsdx`) is not attributed to a member. */
const MEMBER_PREFIXES: ReadonlyArray<readonly [ContinuumMember, readonly string[]]> = [
	["substrate", ["mcp__substrate_", "mcp__plugin_substrate_", "mcp__plugin_ultrathink_substrate__", "substrate_"]],
	["ultrathink", ["mcp__ultrathink_", "mcp__ultrathink-", "mcp__plugin_ultrathink_", "mcp__plugin_ultrathink-", "ultrathink_"]],
	["swarm", ["mcp__swarm_", "mcp__agent-swarm_", "mcp__agent_swarm_", "mcp__plugin_swarm_", "mcp__plugin_agent-swarm_", "swarm_"]],
	["realm", ["mcp__realm_", "mcp__agent-realm_", "mcp__agent_realm_", "mcp__plugin_agent-realm_", "realm_"]],
	["core", ["mcp__gsd_", "mcp__gsd-", "mcp__core_", "gsd_", "gsd-"]],
];

/** The toolkit member a tool belongs to, or null for a harness's own tool. */
export function memberForTool(tool: string): ContinuumMember | null {
	let name = tool.toLowerCase();
	// Cursor reports an MCP tool as `MCP:<tool>`, without its server: the tool's own name has to tell.
	if (name.startsWith("mcp:")) {
		name = name.slice(4);
		if (SERVED_TOOL_NAMES.includes(name)) return "substrate";
		if (name.startsWith("plane_")) return "ultrathink";
	}
	// Grok reports it as `server__tool`, without the `mcp__` mount prefix.
	if (!name.startsWith("mcp__") && name.includes("__")) name = `mcp__${name}`;
	for (const [member, prefixes] of MEMBER_PREFIXES) {
		if (prefixes.some((prefix) => name.startsWith(prefix))) return member;
	}
	return null;
}

/** The server or member name a mount or the member itself puts before a tool's own name. */
const OWN_PREFIXES: Record<ContinuumMember, RegExp> = {
	substrate: /^substrate[_-]/i,
	ultrathink: /^ultrathink[_-](?:plane[_-](?=plane[_-]))?/i,
	swarm: /^(?:(?:agent[_-])?swarm[_-])+/i,
	realm: /^(?:(?:agent[_-])?realm[_-])+/i,
	core: /^(?:(?:core|gsd)[_-])+/i,
};

/**
 * A tool without its mount and member prefixes: `mcp__swarm__run`, Omp's `mcp__swarm_run` and the member's own
 * `swarm_run` are all `run`.
 */
export function ownToolName(member: ContinuumMember | null, tool: string): string {
	const name = tool.replace(/^mcp:/i, "").replace(/^mcp__/i, "");
	const separator = name.lastIndexOf("__");
	const own = separator === -1 ? name : name.slice(separator + 2);
	return member === null ? own : own.replace(OWN_PREFIXES[member], "");
}

const SHELL_TOOLS = new Set(["bash", "Bash", "_bash", "shell"]);

/** Group words Omp mounts under a member server; substrate's groups come from SERVED_TOOL_NAMES. */
const SHELL_GROUPS: Record<string, readonly string[]> = {
	"ultrathink-plane": ["plane"],
	ultrathink_plane: ["plane"],
	ultrathink: ["ultrathink", "plane"],
	swarm: ["swarm"],
	"agent-swarm": ["swarm"],
	realm: ["checkpoint", "skills", "lessons"],
	"agent-realm": ["checkpoint", "skills", "lessons"],
	core: ["core", "gsd"],
	gsd: ["core", "gsd"],
	"gsd-core": ["core", "gsd"],
};

/** A harness that mounts MCP servers as shell commands reports the shell tool; name the server tool instead. */
export function normalizeToolName(tool: string, input: unknown): string {
	if (!SHELL_TOOLS.has(tool) || input === null || typeof input !== "object") return tool;
	const command = (input as { command?: unknown }).command;
	if (typeof command !== "string") return tool;
	const [head = "", sub = "", next = ""] = command.trimStart().split(/\s+/, 3);
	if (/^mcp__[a-z0-9_-]+$/i.test(head)) return head;
	const server = /^mcp-([a-z0-9_-]+)$/i.exec(head)?.[1];
	if (server === undefined) return tool;
	if (!/^[a-z][a-z0-9_-]*$/i.test(sub)) return `mcp__${server}__`;
	let name = sub.replaceAll("-", "_");
	if (server === "substrate") {
		// Omp also mounts substrate's tools by group (`memory write`); after a served tool, a second word is its argument.
		if (!SERVED_TOOL_NAMES.includes(name)) {
			const grouped = `${name}_${next.replaceAll("-", "_")}`;
			if (SERVED_TOOL_NAMES.includes(grouped)) name = grouped;
		}
	} else {
		// Member servers mount their tools by allowed group (`plane board`); a plain command's next word is its argument.
		const group = name.toLowerCase();
		const serverKey = server.toLowerCase();
		const groups = Object.hasOwn(SHELL_GROUPS, serverKey) ? SHELL_GROUPS[serverKey] : undefined;
		if (groups?.includes(group) && /^[a-z][a-z0-9_-]*$/i.test(next)) {
			name = `${group}_${next.replaceAll("-", "_")}`;
		}
	}
	return `mcp__${server}__${name}`;
}

const sha256Hex = (text: string): string => createHash("sha256").update(text).digest("hex");

/** Deterministic, so a retried capture of one call names one receipt. */
export function receiptId(surface: string, sessionId: string, callId: string): string {
	return `tcr_${sha256Hex(`${surface}\0${sessionId}\0${callId}`).slice(0, 32)}`;
}

export const argsDigest = (args: unknown): string => sha256Hex(canonicalJson(args ?? null));

/** The `payload.action` of the event a client reports its receipt counters with (CF-LEDGER-15). */
export const SPOOL_MANIFEST_ACTION = "ledger.spool.manifest";

/** The tip a client and the server each compute over the last receipt of a session. */
export const spoolTip = (callId: string, argsDigest: string): string => sha256Hex(JSON.stringify([callId, argsDigest]));

/** Tools known to change nothing, and the steering calls a paused session answers with. */
const READ_ONLY_TOOLS = new Set([
	"read", "grep", "glob", "ls", "list", "find", "cat", "view", "search", "read_file", "read_many_files", "list_dir", "list_directory", "list_files",
	"grep_search", "file_search", "codebase_search", "search_files", "notebookread", "toolsearch", "web_search", "websearch", "web_fetch", "webfetch",
	"wait", "bashoutput", "taskoutput", "job_output", "askuserquestion", "status",
	"steering_list", "steering_acknowledge", "steering_wait", "steering_mark_read", "steering_receipts", "steering_session_heartbeat",
	"memory_recall", "memory_search", "memory_brief", "docs_search", "events_query", "dataplane_get", "dataplane_query", "presence_who", "room_read", "inbox_read",
	"kb_search", "lessons_read", "lessons_search", "skills_list", "skills_read", "checkpoint_list", "claude_delegation_result",
]);

/** Whether a pause gate holds a tool back: every tool not known to be read-only. An MCP tool is judged by its own name. */
export function mutatingTool(tool: string): boolean {
	// Omp's `mcp__<server>_<tool>` has no second separator: a member's server name has to be taken off by name.
	// Past index 3: the separator inside the `mcp__` mount prefix is not a server/tool one.
	const own = !tool.startsWith("mcp__") ? tool : tool.lastIndexOf("__") > 3 ? tool.slice(tool.lastIndexOf("__") + 2) : ownToolName(memberForTool(tool), tool);
	return !READ_ONLY_TOOLS.has(own.replace(/^_+/, "").toLowerCase());
}

/** The argument names a capture reports, within what `parseToolCallCapture` accepts: no empty name, none over the bound. */
export function argsKeys(args: unknown): string[] {
	if (args === null || typeof args !== "object" || Array.isArray(args)) return [];
	return Object.keys(args).filter((key) => key !== "").sort().slice(0, CAPTURE_LIMITS.argsKeys).map((key) => key.slice(0, CAPTURE_LIMITS.key));
}

export type ParsedCapture = { ok: true; value: ToolCallCapture } | { ok: false; problem: string };

const DIGEST = /^[0-9a-f]{64}$/;
const isBounded = (value: unknown, max: number): value is string => typeof value === "string" && value.length > 0 && value.length <= max;

/** Validates an untrusted `tool.receipt` payload; unknown keys are ignored. */
export function parseToolCallCapture(payload: Record<string, unknown>): ParsedCapture {
	const { call_id, tool, outcome, started_at, duration_ms, args_digest, args_keys, result_digest, summary } = payload;
	if (!isBounded(call_id, CAPTURE_LIMITS.id)) return { ok: false, problem: "call_id" };
	if (!isBounded(tool, CAPTURE_LIMITS.tool)) return { ok: false, problem: "tool" };
	if (!(TOOL_OUTCOMES as readonly unknown[]).includes(outcome)) return { ok: false, problem: "outcome" };
	if (typeof started_at !== "string" || Number.isNaN(Date.parse(started_at))) return { ok: false, problem: "started_at" };
	if (typeof duration_ms !== "number" || !Number.isFinite(duration_ms) || duration_ms < 0 || duration_ms > CAPTURE_LIMITS.durationMs) return { ok: false, problem: "duration_ms" };
	if (typeof args_digest !== "string" || !DIGEST.test(args_digest)) return { ok: false, problem: "args_digest" };
	if (!Array.isArray(args_keys) || args_keys.length > CAPTURE_LIMITS.argsKeys || !args_keys.every((key): key is string => isBounded(key, CAPTURE_LIMITS.key))) {
		return { ok: false, problem: "args_keys" };
	}
	if (result_digest !== undefined && (typeof result_digest !== "string" || !DIGEST.test(result_digest))) return { ok: false, problem: "result_digest" };
	if (summary !== undefined && !(typeof summary === "string" && summary.length <= CAPTURE_LIMITS.summary)) return { ok: false, problem: "summary" };
	return {
		ok: true,
		value: {
			call_id,
			tool,
			outcome: outcome as ToolOutcome,
			started_at,
			duration_ms,
			args_digest,
			args_keys,
			...(result_digest !== undefined ? { result_digest } : {}),
			...(summary !== undefined ? { summary } : {}),
		},
	};
}
