/**
 * CDP-158-04: the server's own receipt for an MCP tool call it dispatched or a REST call it audited. A harness that
 * captures the same call reports it with its session and position, so the server holds its receipt for a short time and
 * drops it when the harness's arrives: matched on the same surface by call id when the request named one, else by tool
 * and argument digest. A server receipt is never cancelled from another surface: another surface's caller could reuse
 * or make up the call id.
 * Derived and fail-open: at most `capacity` receipts are held or in flight, and what does not fit is dropped and
 * counted.
 *
 * BD-171-01: a member (Ultrathink, Swarm, Realm, Core) reports its own call too, under a session of its own. Its report
 * is held the same way and gives way to the harness's: on the same surface by equal call id, else by member and own tool
 * name with equal argument digests (a shell-mounted call's harness digest is of the shell input, so it is matched
 * without the digest on the same surface only). Across surfaces only a member's own report gives way, and only for the
 * same member and tool with both equal non-null call ids and equal argument digests; the shell-digest exception does
 * not apply across surfaces, so a shell-mounted capture never matches there.
 */
import { type McpToolCall, PRIVATE_LIVE_TARGET_TOOLS } from "../observe.ts";
import { normalizeEvent } from "../event.ts";
import { redact } from "../redact.ts";
import type { EventInput, Surface } from "../types.ts";
import { argsDigest, argsKeys, CAPTURE_LIMITS, memberForTool, ownToolName, SERVER_RECEIPT_MARK, SPOOL_MANIFEST_ACTION, TOOL_RECEIPT_ACTION, type ContinuumMember, type ToolCallCapture, type ToolOutcome } from "./contracts.ts";
import { inputCapture } from "./receipts.ts";

/** Prefix of the synthetic session id a server receipt without a session of its own joins for the hour. */
export const SYNTHETIC_RECEIPT_SESSION_PREFIX = "mcp-receipts:";

/** The synthetic session id of a server receipt for `surface` started at `startedAt`: one chain per surface and hour. */
export function syntheticReceiptSessionId(surface: string, startedAt: string): string {
	return `${SYNTHETIC_RECEIPT_SESSION_PREFIX}${surface}:${startedAt.slice(0, 13)}`;
}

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
	/** Whether the reporter may have made the call id up, so another id can still name the same call. */
	minted: boolean;
	/** Null for a harness's own tool. */
	member: ContinuumMember | null;
	/** The member's tool without its mount and member prefixes. */
	tool: string;
	digest: string;
	/** A harness's capture of a shell-mounted call: its digest is of the shell input, not the tool's arguments. */
	shell: boolean;
}

interface Held {
	identity: Identity;
	event: EventInput;
	timer: ReturnType<typeof setTimeout>;
}

function sameCall(own: Identity, harness: Identity): boolean {
	if (own.surface === harness.surface) {
		// On one surface an equal call id names one call even where the reporters named its tool differently.
		if (own.callId !== null && own.callId === harness.callId) return true;
		if (own.member !== harness.member || own.tool !== harness.tool) return false;
		// A shell-mounted call shares neither the digest nor, where the request named one, the call id.
		return harness.shell || ((own.callId === null || own.minted) && own.digest === harness.digest);
	}
	// Across surfaces only a member's own report gives way to a harness report, and only for the same member and tool,
	// with both equal non-null call ids and equal digests: the member's own receipt carries the client's call id, so a
	// caller-controlled harness on another surface cannot suppress it by reproducing the arguments alone.
	// The shell-digest exception is same-surface only: a shell-mounted capture's digest is of the shell input, never
	// the tool's arguments, so it cannot identify a cross-surface call.
	if (!own.minted || own.callId === null || own.callId !== harness.callId) return false;
	if (own.member === null || own.member !== harness.member || own.tool !== harness.tool) return false;
	return !harness.shell && own.digest === harness.digest;
}

/**
 * A member reports under a session of its own (`<member>:…`), whatever it calls the tool, or names its tool bare
 * (`swarm_run`); a harness names it by its mount (`mcp__…`, `server__tool`, `MCP:…`).
 */
const memberReport = (member: ContinuumMember | null, tool: string, sessionId: string | undefined): boolean =>
	member !== null && member !== "substrate" && (sessionId?.startsWith(`${member}:`) === true || (!tool.includes("__") && !/^mcp:/i.test(tool)));

function identityOf(surface: string, capture: ToolCallCapture, minted: boolean): Identity {
	const member = memberForTool(capture.tool);
	const shell = !minted && capture.tool.startsWith("mcp__") && capture.args_keys.includes("command");
	return { surface, callId: capture.call_id, minted, member, tool: ownToolName(member, capture.tool), digest: capture.args_digest, shell };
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

/** A REST request that only reports (a receipt, a client's counters, a captured tool call, a worktree snapshot), or that a client hook posts on its own (the work board and its nudges), is not a call to capture. */
export function restReport(tool: string, body: Record<string, unknown>): boolean {
	if (tool === "worktree_report" || tool === "presence_publish" || tool === "next_action") return true;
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
			const identity: Identity = { surface, callId: call.callId?.slice(0, CAPTURE_LIMITS.id) ?? null, minted: false, member: "substrate", tool: call.tool, digest: argsDigest(call.args), shell: false };
			if (this.consumeReport(identity)) return;
			if (this.full()) {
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
				session_id: session ?? syntheticReceiptSessionId(surface, started),
				summary,
				payload: { action: TOOL_RECEIPT_ACTION, ...capture },
			};
			this.keep(identity, event);
		} catch {
			this.dropped += 1;
		}
	}

	/**
	 * BD-171-01: takes a member's own receipt, about to be appended, when the call may also be the harness's to report.
	 * "held": appended after the hold unless the harness's receipt arrives. "reported": the harness's is already in, so
	 * this one is not needed. Null: not a member's own receipt, one the ledger would refuse, or no room, and the caller appends it now.
	 */
	hold(input: EventInput): "held" | "reported" | null {
		const capture = inputCapture(input);
		if (capture === null || !memberReport(memberForTool(capture.tool), capture.tool, input.session_id)) return null;
		// A held receipt is answered as stored, so one the append would refuse is not held: the caller's append refuses it.
		try {
			normalizeEvent(input, null);
		} catch {
			return null;
		}
		const identity = identityOf(input.surface, capture, true);
		for (const entry of this.held) {
			// A re-post of a receipt still held.
			if (entry.identity.surface === identity.surface && entry.identity.callId === identity.callId && entry.event.session_id === input.session_id) return "held";
		}
		if (this.consumeReport(identity)) return "reported";
		if (this.full()) return null;
		this.keep(identity, input);
		return "held";
	}

	/** A receipt some other reporter got into the ledger: the server's or the member's own for that call is not needed. */
	reported(surface: string, capture: ToolCallCapture, sessionId?: string): void {
		// A member's receipt that was appended without being held says nothing about a harness's.
		if (memberReport(memberForTool(capture.tool), capture.tool, sessionId)) return;
		const identity = identityOf(surface, capture, false);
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

	private full(): boolean {
		return this.held.size + this.inflight.size >= this.capacity;
	}

	/** Whether a harness already reported this call; one report answers for one receipt. */
	private consumeReport(own: Identity): boolean {
		const now = Date.now();
		const index = this.recent.findIndex((report) => now - report.at < this.holdMs && sameCall(own, report.identity));
		if (index === -1) return false;
		this.recent.splice(index, 1);
		return true;
	}

	private keep(identity: Identity, event: EventInput): void {
		const entry: Held = { identity, event, timer: setTimeout(() => this.send(entry), this.holdMs) };
		entry.timer.unref();
		this.held.add(entry);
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
