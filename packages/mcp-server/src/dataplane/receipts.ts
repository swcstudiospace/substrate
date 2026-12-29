/**
 * A ledgered `tool.call` event with `payload.action: "tool.receipt"` read back as a tool-call receipt. Pure.
 *
 * A receipt is the caller's report, not an attestation: no harness signs it. Its fields are only shape-checked, so
 * neither the row nor its ledger position proves that the call happened or ended as stated.
 */
import { normalizeIdentifier } from "../event.ts";
import type { EventInput, SubstrateEvent } from "../types.ts";
import { memberForTool, parseToolCallCapture, receiptId, TOOL_RECEIPT_ACTION, type ToolCallCapture, type ToolCallReceipt } from "./contracts.ts";
import type { Writer } from "./engine/writer.ts";

/** One ledgered event is read by the receipt row, the router and the bank sink; its payload is parsed once. */
const captures = new WeakMap<SubstrateEvent, ToolCallCapture | null>();

/** Whether an event reports a tool receipt, valid or not. */
export function isReceiptEvent(event: SubstrateEvent): boolean {
	return event.kind === "tool.call" && (event.action ?? event.payload["action"]) === TOOL_RECEIPT_ACTION;
}

/** The capture an event carries, or null when it is not a valid tool receipt. */
export function captureOf(event: SubstrateEvent): ToolCallCapture | null {
	if (!isReceiptEvent(event)) return null;
	let capture = captures.get(event);
	if (capture === undefined) {
		const parsed = parseToolCallCapture(event.payload);
		capture = parsed.ok ? parsed.value : null;
		captures.set(event, capture);
	}
	return capture;
}

const isReceiptInput = (input: EventInput): boolean => input?.kind === "tool.call" && typeof input.payload === "object" && input.payload !== null && (input.action ?? input.payload["action"]) === TOOL_RECEIPT_ACTION;

/** The capture an event about to be appended carries, or null when it is not a valid tool receipt. */
export function inputCapture(input: EventInput): ToolCallCapture | null {
	if (!isReceiptInput(input)) return null;
	const parsed = parseToolCallCapture(input.payload ?? {});
	return parsed.ok ? parsed.value : null;
}

/**
 * A `tool.receipt` as it is appended: under the surface the caller authenticated as, whatever its body claims, and
 * stamped with the call's start when it names no `ts`, so a re-post lands on the row the replay lookup reads.
 */
export function pinReceipt(input: EventInput, writer: Writer | undefined): EventInput {
	if (!isReceiptInput(input)) return input;
	const surface = writer === undefined || writer === "server" ? input.surface : writer;
	const ts = input.ts || inputCapture(input)?.started_at;
	return { ...input, surface, ...(ts === undefined ? {} : { ts }) };
}

/** `tcr:<receiptId>`, the idempotency key the server gives a receipt; null for anything else and without a session. */
export function receiptKey(input: EventInput): string | null {
	const capture = inputCapture(input);
	const sessionId = capture === null ? null : normalizeIdentifier(input.session_id);
	return capture === null || sessionId === null ? null : `tcr:${receiptId(input.surface, sessionId, capture.call_id)}`;
}

/** Null without a session: a receipt is identified by surface, session and call. */
export function buildToolCallReceipt(event: SubstrateEvent): ToolCallReceipt | null {
	const capture = captureOf(event);
	if (capture === null || event.session_id === null) return null;
	return {
		...capture,
		v: 1,
		receipt_id: receiptId(event.surface, event.session_id, capture.call_id),
		member: memberForTool(capture.tool),
		surface: event.surface,
		session_id: event.session_id,
		repo: event.repo,
		graph_id: event.graph_id,
		node_id: event.node_id,
		event_id: event.id,
		event_hash: event.hash,
	};
}
