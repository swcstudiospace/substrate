/**
 * What a harness asks before a tool runs: the pause gate (CF-STEERING-07), the tool-boundary checkpoint of its live
 * steering session (CF-STEERING-06) and the warning about this call (CF-MEMORY-28). Fail-open: a server that cannot
 * answer in time neither blocks the call nor adds to it.
 */
import { loadBindingRecord, bindingRecordPath, LIVE_SESSION_ID_PATTERN, serverIdentity } from "../../../cli/src/steer/binding-record.ts";
import { mutatingTool, normalizeToolName } from "../../../mcp-server/src/dataplane/contracts.ts";
import { redact } from "../../../mcp-server/src/redact.ts";
import { callTool, type Link, recordOf, serverUrl } from "./client.ts";

/** One deadline for everything asked before a call. */
export const PRE_TOOL_DEADLINE_MS = 2000;
const MAX_WARNING_SESSION_ID = 128;
const MAX_WARNING_ARGS = 4000;

export interface PendingCall {
	sessionId: string;
	callId: string;
	tool: string;
	args: unknown;
}

export interface Verdict {
	/** Why the call must not run. */
	block?: string;
	/** Directives and warnings for the model to read with the call. */
	context?: string;
}

interface LiveSession {
	id: string;
	binding: string;
}

/** The steering session named by `STEERING_SESSION_ID` and `BINDING_FILE`, as `substrate steer open` made them. */
function liveSession(link: Link): LiveSession | null {
	const id = link.env.STEERING_SESSION_ID?.trim();
	const file = link.env.BINDING_FILE?.trim();
	if (!id || !file || !LIVE_SESSION_ID_PATTERN.test(id)) return null;
	try {
		const identity = serverIdentity(serverUrl(link.env));
		const path = bindingRecordPath(identity, link.surface, id, { path: file });
		return { id, binding: loadBindingRecord(path, { server_identity: identity, surface: link.surface, session_id: id }).session_binding };
	} catch {
		return null;
	}
}

async function gate(link: Link, sessionId: string, tool: string): Promise<string | null> {
	const reply = await callTool(link, "dataplane_query", { feature: "CF-STEERING-07", query: "check", input: { session_id: sessionId, tool } });
	const result = reply?.["ok"] === true ? (reply["result"] as { allowed?: unknown; reason?: unknown; directive_id?: unknown } | undefined) : undefined;
	if (result?.allowed !== false) return null;
	const reason = typeof result.reason === "string" ? result.reason : "the session is paused";
	return typeof result.directive_id === "string" ? `${reason} (directive ${result.directive_id})` : reason;
}

async function checkpoint(link: Link, call: PendingCall, tool: string, live: LiveSession): Promise<Verdict> {
	const created = recordOf(
		await callTool(link, "dataplane_act", {
			feature: "CF-STEERING-06",
			action: "create",
			input: { session_id: live.id, tool_call_id: call.callId, tool, harness_session_id: call.sessionId, session_binding: live.binding },
		}),
	);
	if (created === null) return {};
	const directives = Array.isArray(created.data["directives"]) ? (created.data["directives"] as { id?: unknown; action?: unknown; body?: unknown }[]) : [];
	const held = created.data["decision"] === "hold";
	// Taking the boundary's decision is recorded: a held one lets an operator's pause gate say the hook enforces it.
	if (created.state === "pending") {
		await callTool(link, "dataplane_act", { feature: "CF-STEERING-06", action: held ? "hold" : "inject", key: created.key, input: { session_binding: live.binding } });
	}
	const context = directives.map((directive) => `Steering directive (${String(directive.action)}, id ${String(directive.id)}): ${String(directive.body)}`).join("\n");
	return {
		...(held && mutatingTool(tool) ? { block: "a steering pause holds this tool boundary; acknowledge the directive and wait for resume" } : {}),
		...(context === "" ? {} : { context }),
	};
}

async function warning(link: Link, call: PendingCall, tool: string): Promise<string | null> {
	if (call.sessionId.length > MAX_WARNING_SESSION_ID) return null;
	const args = redact(JSON.stringify(call.args ?? {})).slice(0, MAX_WARNING_ARGS);
	const created = recordOf(await callTool(link, "dataplane_act", { feature: "CF-MEMORY-28", action: "create", input: { sessionId: call.sessionId, tool: tool.slice(0, 100), args } }));
	// Any state but the first means this call's warning was already asked for.
	if (created?.state !== "IDLE") return null;
	const presented = await callTool(link, "dataplane_act", { feature: "CF-MEMORY-28", action: "present", key: created.key });
	if (presented?.["ok"] !== true) return null;
	const record = recordOf(await callTool(link, "dataplane_get", { feature: "CF-MEMORY-28", key: created.key }));
	const warnings = Array.isArray(record?.data["warnings"]) ? (record.data["warnings"] as { text?: unknown }[]) : [];
	return warnings.length === 0 ? null : warnings.map((entry) => `Warning recalled for this call: ${String(entry.text)}`).join("\n");
}

export async function beforeTool(link: Link, call: PendingCall): Promise<Verdict> {
	const bounded: Link = { ...link, signal: AbortSignal.timeout(PRE_TOOL_DEADLINE_MS) };
	const tool = normalizeToolName(call.tool, call.args).slice(0, 200);
	const live = liveSession(link);
	const [paused, boundary, recalled] = await Promise.all([
		gate(bounded, live?.id ?? call.sessionId, tool),
		live === null ? Promise.resolve<Verdict>({}) : checkpoint(bounded, call, tool, live),
		warning(bounded, call, tool),
	]);
	const block = paused ?? boundary.block;
	const context = [boundary.context, recalled].filter((part) => typeof part === "string").join("\n");
	return { ...(block === undefined ? {} : { block }), ...(context === "" ? {} : { context }) };
}
