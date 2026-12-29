/**
 * CDP-158-04: the server's own receipt for an MCP tool call it dispatched or a REST call it audited. A harness that
 * captures the same call reports it with its session and position, so the server holds its receipt for a short time and
 * drops it when the harness's arrives: matched by call id where the request named one, else by surface, tool and
 * argument digest. Derived and fail-open: at most `capacity` receipts are held or in flight, and what does not fit is
 * dropped and counted.
 */
import { type McpToolCall, PRIVATE_LIVE_TARGET_TOOLS } from "../observe.ts";
import { redact } from "../redact.ts";
import type { EventInput, Surface } from "../types.ts";
import { argsDigest, argsKeys, CAPTURE_LIMITS, memberForTool, SERVER_RECEIPT_MARK, SPOOL_MANIFEST_ACTION, TOOL_RECEIPT_ACTION, type ToolCallCapture, type ToolOutcome } from "./contracts.ts";

export interface ServerCall {
	surface: Surface;
	call: McpToolCall;
	outcome: ToolOutcome;
	/** Epoch milliseconds. */
	startedAt: number;
	durationMs: number;
}

/** What two reports of one call have in common. */
interface Identity {
	surface: string;
	callId: string | null;
	/** The substrate tool without its mount prefix; null for another member's or a harness's own tool. */
	tool: string | null;
	digest: string;
}

interface Held {
	identity: Identity;
	event: EventInput;
	timer: ReturnType<typeof setTimeout>;
}

const sameCall = (server: Identity, harness: Identity): boolean =>
	server.surface === harness.surface && (server.callId !== null ? server.callId === harness.callId : server.tool === harness.tool && server.digest === harness.digest);

/** `mcp__substrate__memory_write`, `substrate__memory_write`, `MCP:memory_write` and `substrate_memory_write` are one tool. */
function substrateTool(tool: string): string | null {
	if (memberForTool(tool) !== "substrate") return null;
	const own = tool.replace(/^mcp:/i, "");
	return own.includes("__") ? own.slice(own.lastIndexOf("__") + 2) : own.replace(/^substrate_/, "");
}

const stringArg = (args: unknown, key: string): string | null => {
	const value = args !== null && typeof args === "object" ? (args as Record<string, unknown>)[key] : undefined;
	return typeof value === "string" && value.length > 0 ? value : null;
};

/** A call that itself reports a receipt is a capture, not a tool call to capture. */
function reportsReceipt({ tool, args }: McpToolCall): boolean {
	if (tool !== "events_emit" && tool !== "events_emit_batch") return false;
	const events: unknown[] = tool === "events_emit" ? [args] : ((args as { events?: unknown[] } | null)?.events ?? []);
	return events.some((event) => (event as { payload?: { action?: unknown } } | null)?.payload?.action === TOOL_RECEIPT_ACTION);
}

/** A REST request that only reports (a receipt, a client's counters, a captured tool call, a worktree snapshot) is not a call to capture. */
export function restReport(tool: string, body: Record<string, unknown>): boolean {
	if (tool === "worktree_report") return true;
	if (tool !== "events") return false;
	if (body["kind"] === "tool.call") return true;
	const action = (body["payload"] as { action?: unknown } | null | undefined)?.action;
	return action === TOOL_RECEIPT_ACTION || action === SPOOL_MANIFEST_ACTION;
}

export class ServerReceipts {
	/** Receipts not appended: the queue was full, or the ledger did not take them. */
	dropped = 0;
	private readonly held = new Set<Held>();
	private readonly inflight = new Set<Promise<void>>();
	/** Harness reports that found no held receipt, for one that is offered after them. */
	private recent: Array<{ identity: Identity; at: number }> = [];

	constructor(
		private readonly emit: (event: EventInput) => Promise<{ stored: boolean; buffered?: boolean }>,
		private readonly holdMs = 10_000,
		private readonly capacity = 256,
	) {}

	offer({ surface, call, outcome, startedAt, durationMs }: ServerCall): void {
		try {
			if (reportsReceipt(call)) return;
			const identity: Identity = { surface, callId: call.callId?.slice(0, CAPTURE_LIMITS.id) ?? null, tool: call.tool, digest: argsDigest(call.args) };
			const now = Date.now();
			const reported = this.recent.findIndex((report) => now - report.at < this.holdMs && sameCall(identity, report.identity));
			if (reported !== -1) {
				this.recent.splice(reported, 1);
				return;
			}
			if (this.held.size + this.inflight.size >= this.capacity) {
				this.dropped += 1;
				return;
			}
			const tool = redact(`mcp__substrate__${call.tool}`).slice(0, CAPTURE_LIMITS.tool);
			const duration = Math.min(CAPTURE_LIMITS.durationMs, Math.max(0, Math.round(durationMs)));
			const summary = `${tool} ${outcome} in ${duration} ms`.slice(0, CAPTURE_LIMITS.summary - SERVER_RECEIPT_MARK.length) + SERVER_RECEIPT_MARK;
			const started = new Date(startedAt).toISOString();
			const session = Object.hasOwn(PRIVATE_LIVE_TARGET_TOOLS, call.tool) ? null : stringArg(call.args, "session_id");
			const capture: ToolCallCapture = {
				call_id: identity.callId ?? `srv_${crypto.randomUUID()}`,
				tool,
				outcome,
				started_at: started,
				duration_ms: duration,
				args_digest: identity.digest,
				args_keys: argsKeys(call.args).map((key) => redact(key).slice(0, CAPTURE_LIMITS.key)),
				summary,
			};
			const event: EventInput = {
				surface,
				kind: "tool.call",
				actor: "agent",
				// Without a session of its own a call joins its surface's chain for the hour, which keeps each chain short.
				session_id: session ?? `mcp-receipts:${surface}:${started.slice(0, 13)}`,
				summary,
				payload: { action: TOOL_RECEIPT_ACTION, ...capture },
			};
			const entry: Held = { identity, event, timer: setTimeout(() => this.send(entry), this.holdMs) };
			entry.timer.unref();
			this.held.add(entry);
		} catch {
			this.dropped += 1;
		}
	}

	/** A receipt some other reporter got into the ledger: the server's own for that call is not needed. */
	reported(surface: string, capture: ToolCallCapture): void {
		const identity: Identity = { surface, callId: capture.call_id, tool: substrateTool(capture.tool), digest: capture.args_digest };
		for (const entry of this.held) {
			if (!sameCall(entry.identity, identity)) continue;
			clearTimeout(entry.timer);
			this.held.delete(entry);
			return;
		}
		this.recent.push({ identity, at: Date.now() });
		if (this.recent.length > this.capacity) this.recent.shift();
	}

	/** Appends every held receipt now and resolves once all started appends have settled. */
	async flush(): Promise<void> {
		for (const entry of this.held) this.send(entry);
		await Promise.all(this.inflight);
	}

	private send(entry: Held): void {
		clearTimeout(entry.timer);
		this.held.delete(entry);
		const append = Promise.resolve()
			.then(() => this.emit(entry.event))
			.then(
				(result) => {
					if (!result.stored && result.buffered !== true) this.dropped += 1;
				},
				() => {
					this.dropped += 1;
				},
			)
			.finally(() => this.inflight.delete(append));
		this.inflight.add(append);
	}
}
