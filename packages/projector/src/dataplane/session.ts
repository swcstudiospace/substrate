/**
 * The data plane's client duties around a session: receipt positions and the spool manifest (CF-LEDGER-01/02/15),
 * the harness call count (CF-OBSERVABILITY-05), the trace carrier (CF-OBSERVABILITY-01), recall outcomes
 * (CF-MEMORY-23) and session lineage (CF-STEERING-11). Nothing here throws into the harness.
 */
import { formatTraceparent, newSpanId, newTraceId, parseTraceparent } from "../../../observability/src/trace.ts";
import { argsDigest, CAPTURE_LIMITS, SPOOL_MANIFEST_ACTION, spoolTip } from "../../../mcp-server/src/dataplane/contracts.ts";
import { callTool, type Env, type Link, parseObject, postEvent, recordOf } from "./client.ts";
import { appendJournal, journalPath, loadJournal } from "./journal.ts";

/** Tools whose call starts other work that should continue this session's trace. */
const SPAWN_TOOL = /(?:^|_)(?:task|agent|spawn[a-z]*|publish[a-z]*|dispatch[a-z]*|delegate[a-z]*)(?:$|_)/i;
const RECALL_TOOL = /(?:^|_)memory_(?:search|recall)$/;
/** The most hits of one recall that are recorded. */
const MAX_RECALL_HITS = 20;
const MAX_RECALL_SESSION_ID = 128;

/** What one receipt carries besides the capture itself. */
export interface ReceiptStamp {
	/** The session's journal file. */
	journal: string;
	callId: string;
	seq: number;
	argsDigest: string;
	traceparent?: string;
	previousSessionId?: string;
}

/**
 * The session's trace carrier, set on first use. `inherited` is the `traceparent` the harness was started with:
 * the session then continues that trace from a span of its own; otherwise it starts one for what it spawns.
 */
export function ensureTrace(env: Env, surface: string, sessionId: string, inherited: string | undefined): { traceparent: string; inherited: boolean } {
	const path = journalPath(env, surface, sessionId);
	const held = loadJournal(path).trace;
	if (held !== null) return held;
	const parent = parseTraceparent(inherited);
	const traceparent = formatTraceparent({ traceId: parent?.traceId ?? newTraceId(), spanId: newSpanId(), sampled: parent?.sampled ?? true });
	appendJournal(path, { k: "trace", p: traceparent, inherited: parent !== null });
	return loadJournal(path).trace ?? { traceparent, inherited: parent !== null };
}

/** Counts one finished call. Undefined when the journal cannot be written: the receipt then goes without a position. */
export function issueCall(env: Env, surface: string, sessionId: string, call: { callId: string; tool: string; args: unknown }): ReceiptStamp | undefined {
	try {
		const trace = ensureTrace(env, surface, sessionId, env.TRACEPARENT);
		const journal = journalPath(env, surface, sessionId);
		const callId = call.callId.slice(0, CAPTURE_LIMITS.id);
		const digest = argsDigest(call.args);
		appendJournal(journal, { k: "call", c: callId, d: digest });
		const state = loadJournal(journal);
		const seq = state.calls.get(callId)?.seq;
		if (seq === undefined) return undefined;
		return {
			journal,
			callId,
			seq,
			argsDigest: digest,
			...(trace.inherited || SPAWN_TOOL.test(call.tool) ? { traceparent: trace.traceparent } : {}),
			...(state.previousSessionId === null ? {} : { previousSessionId: state.previousSessionId }),
		};
	} catch {
		return undefined;
	}
}

/** The text of a tool result: a string, MCP content blocks, or an object holding them. */
function textOf(result: unknown): string {
	if (typeof result === "string") return result;
	if (Array.isArray(result)) return result.map(textOf).join("");
	if (result === null || typeof result !== "object") return "";
	const { text, content } = result as { text?: unknown; content?: unknown };
	return typeof text === "string" ? text : textOf(content);
}

/** CF-MEMORY-23: one record per served hit of a recall that carries a recall id. */
async function recordRecall(link: Link, sessionId: string, result: unknown): Promise<void> {
	const reply = parseObject(textOf(result));
	const recallId = reply?.["recall_id"];
	if (reply === null || typeof recallId !== "string" || sessionId.length > MAX_RECALL_SESSION_ID) return;
	const hits: unknown[] = [reply["entries"], reply["derived"]].flatMap((list) => (Array.isArray(list) ? list : []));
	const ids = new Set(hits.flatMap((hit) => (hit !== null && typeof hit === "object" && "id" in hit && typeof hit.id === "string" && hit.id.length <= 200 ? [hit.id] : [])));
	await Promise.all(
		[...ids].slice(0, MAX_RECALL_HITS).map((documentId) =>
			callTool(link, "dataplane_act", { feature: "CF-MEMORY-23", action: "create", input: { recallId, documentId, sessionId, path: [] } }),
		),
	);
}

/** CF-OBSERVABILITY-01: names the ledger event that wrote the carrier, so a receiver can be matched to it. */
async function recordCarrier(link: Link, sessionId: string, traceparent: string, eventId: string): Promise<void> {
	const span = parseTraceparent(traceparent);
	if (span === null) return;
	const created = await callTool(link, "dataplane_act", {
		feature: "CF-OBSERVABILITY-01",
		action: "create",
		input: { traceId: span.traceId, spanId: span.spanId, eventId, origin: "subagent", sessionId },
	});
	const record = recordOf(created);
	if (record?.state !== "started") return;
	await callTool(link, "dataplane_act", { feature: "CF-OBSERVABILITY-01", action: "propagate", key: record.key, input: { eventId, origin: "subagent" } });
}

/** What follows an accepted receipt. */
export async function afterReceipt(link: Link, sessionId: string, stamp: ReceiptStamp, call: { tool: string; result?: unknown }, eventId: string | undefined): Promise<void> {
	try {
		appendJournal(stamp.journal, { k: "ack", c: stamp.callId });
	} catch {
		// The manifest then under-reports what was acknowledged, which the server treats as unsent.
	}
	await Promise.all([
		stamp.traceparent !== undefined && eventId !== undefined && SPAWN_TOOL.test(call.tool) ? recordCarrier(link, sessionId, stamp.traceparent, eventId) : null,
		RECALL_TOOL.test(call.tool) && call.result !== undefined ? recordRecall(link, sessionId, call.result) : null,
	]);
}

/**
 * The end of a session, or of a turn where the harness has no session end: the spool manifest and the harness's own
 * call count and, with `ended`, the `session.end` event the server's reconciliations wait for.
 */
export async function closeSession(link: Link, sessionId: string, options: { ended: boolean; repo?: string | undefined }): Promise<void> {
	const state = loadJournal(journalPath(link.env, link.surface, sessionId));
	const issued = state.calls.size;
	const last = [...state.calls].at(-1);
	const event = { actor: "agent", session_id: sessionId, ...(options.repo === undefined ? {} : { repo: options.repo }) };
	// The manifest goes first, so it is on the ledger when the session is seen to have ended.
	if (last !== undefined) {
		const acknowledged = [...state.acked].filter((callId) => state.calls.has(callId)).length;
		await postEvent(link, {
			...event,
			kind: "note",
			summary: `spool manifest: ${issued} issued, ${acknowledged} acknowledged`,
			payload: { action: SPOOL_MANIFEST_ACTION, client_id: `${link.surface}-capture`, issued, acknowledged, tip_hash: spoolTip(last[0], last[1].digest) },
		});
	}
	await Promise.all([
		options.ended ? postEvent(link, { ...event, kind: "session.end", summary: `${link.surface} session ended`, payload: {} }) : null,
		last === undefined
			? null
			: callTool(link, "dataplane_act", { feature: "CF-OBSERVABILITY-05", action: "create", input: { sessionId, watermark: issued, harnessCalls: issued, lastSeq: issued } }),
	]);
}

/** A session that replaces `previousSessionId`: its events name it, starting with one sent now. */
export async function rotateSession(link: Link, previousSessionId: string, sessionId: string, repo?: string): Promise<void> {
	try {
		appendJournal(journalPath(link.env, link.surface, sessionId), { k: "prev", s: previousSessionId });
	} catch {
		// The event below still records the lineage.
	}
	await postEvent(link, {
		actor: "agent",
		kind: "note",
		session_id: sessionId,
		...(repo === undefined ? {} : { repo }),
		summary: `${link.surface} session continues an earlier one`,
		payload: { previous_session_id: previousSessionId },
	});
}
