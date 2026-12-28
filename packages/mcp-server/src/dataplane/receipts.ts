/**
 * A ledgered `tool.call` event with `payload.action: "tool.receipt"` read back as a tool-call receipt. Pure.
 */
import type { SubstrateEvent } from "../types.ts";
import { memberForTool, parseToolCallCapture, receiptId, TOOL_RECEIPT_ACTION, type ToolCallCapture, type ToolCallReceipt } from "./contracts.ts";

/** The capture an event carries, or null when it is not a valid tool receipt. */
export function captureOf(event: SubstrateEvent): ToolCallCapture | null {
	if (event.kind !== "tool.call" || (event.action ?? event.payload["action"]) !== TOOL_RECEIPT_ACTION) return null;
	const parsed = parseToolCallCapture(event.payload);
	return parsed.ok ? parsed.value : null;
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
