/**
 * A ledgered `tool.call` event with `payload.action: "tool.receipt"` read back as a tool-call receipt. Pure.
 *
 * A receipt is the caller's report, not an attestation: no harness signs it. Its fields are only shape-checked, so
 * neither the row nor its ledger position proves that the call happened or ended as stated.
 */
import type { SubstrateEvent } from "../types.ts";
import { memberForTool, parseToolCallCapture, receiptId, TOOL_RECEIPT_ACTION, type ToolCallCapture, type ToolCallReceipt } from "./contracts.ts";

/** One ledgered event is read by the receipt row, the router and the bank sink; its payload is parsed once. */
const captures = new WeakMap<SubstrateEvent, ToolCallCapture | null>();

/** The capture an event carries, or null when it is not a valid tool receipt. */
export function captureOf(event: SubstrateEvent): ToolCallCapture | null {
	if (event.kind !== "tool.call" || (event.action ?? event.payload["action"]) !== TOOL_RECEIPT_ACTION) return null;
	let capture = captures.get(event);
	if (capture === undefined) {
		const parsed = parseToolCallCapture(event.payload);
		capture = parsed.ok ? parsed.value : null;
		captures.set(event, capture);
	}
	return capture;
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
