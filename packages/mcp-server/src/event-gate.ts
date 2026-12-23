/**
 * Redaction at the gate (Substrate "Guaranteeing the telling" G13): the delta over ingest-time redaction.
 *
 * Ingest already redacts an event's text, silently. The gate asks a different question of the same event before it is accepted: did the sender
 * put a secret in it at all? It runs the fail-closed scan that guards `corpus_ingest` (`findingRules`: every event-path redaction rule plus the
 * skill-shaped scan) over everything the sender wrote, and a finding refuses the emit instead of quietly replacing the text. Whatever the
 * outcome, one defect note records that it happened: rule names and the event's coordinates, never the text, so the defect itself is safe to
 * keep forever. A scan that itself fails counts as a finding under enforce: unknown is not clean.
 *
 * Pure apart from the scanner it is given: modes, the text the scan reads, the verdict and the defect payload test without a service.
 */
import { findingRules } from "./docs-ingest.ts";
import type { EventInput } from "./types.ts";

export const EVENT_GATE_ACTION = "event.gate.refused";

export type EventGateMode = "off" | "shadow" | "enforce";

/** `SUBSTRATE_EVENT_GATE`: off (default), shadow (record a defect, store the event as before) or enforce (record a defect, refuse the emit). Anything else is off. */
export function parseEventGateMode(raw: string | undefined): EventGateMode {
	const mode = raw?.trim().toLowerCase();
	return mode === "shadow" || mode === "enforce" ? mode : "off";
}

/** The most text one scan reads. Longer text is cut: the ledger caps an event far below this, so only a pathological input is affected. */
export const GATE_SCAN_MAX_CHARS = 262_144;

/** Everything the sender wrote that reaches the ledger as text, in one string. */
export function gateScanText(input: EventInput): string {
	const parts: string[] = [];
	for (const field of [input.summary, input.branch, input.repo, input.linear_identifier, input.graph_id, input.node_id, input.session_id]) if (typeof field === "string") parts.push(field);
	if (input.payload !== undefined) parts.push(JSON.stringify(input.payload));
	return parts.join("\n").slice(0, GATE_SCAN_MAX_CHARS);
}

export interface GateVerdict {
	/** Rule names that fired, sorted. Empty when clean. */
	rules: string[];
	/** The scan itself threw: the verdict is unknown. */
	failed: boolean;
}

export function gateScan(input: EventInput, scanner: (text: string) => string[] = findingRules): GateVerdict {
	try {
		return { rules: [...new Set(scanner(gateScanText(input)))].sort(), failed: false };
	} catch {
		return { rules: [], failed: true };
	}
}

/** Whether the verdict stops the emit under `mode`. */
export function gateRefuses(mode: EventGateMode, verdict: GateVerdict): boolean {
	return mode === "enforce" && (verdict.failed || verdict.rules.length > 0);
}

export function gateFinding(verdict: GateVerdict): boolean {
	return verdict.failed || verdict.rules.length > 0;
}

/** The error text of a refusal: rule names only. */
export function gateRefusalText(verdict: GateVerdict): string {
	return verdict.failed ? "event-gate.scan-failed: the secret scan could not run, so the event was not stored" : `event-gate.secret-findings: ${verdict.rules.join(", ")}; the event was not stored`;
}

/** The defect note's payload: where the event came from and what fired, never any of its text. */
export function defectPayload(mode: EventGateMode, verdict: GateVerdict, input: EventInput): Record<string, unknown> {
	const named = (value: unknown): string | null => (typeof value === "string" && value.length > 0 && value.length <= 128 ? value : null);
	return { action: EVENT_GATE_ACTION, mode, outcome: gateRefuses(mode, verdict) ? "refused" : "stored", rules: verdict.rules, scan_failed: verdict.failed, event_surface: named(input.surface), event_kind: named(input.kind), event_session_id: named(input.session_id), event_graph_id: named(input.graph_id) };
}
