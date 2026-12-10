/**
 * E26: the Anda episodic mirror of one stored anchor batch. The anchor sweep's note
 * (`anchor.ts` emitWritten) is mirrored into the formation outbox as one accepted
 * memory keyed by its period, so the nexus remembers each anchored hour. Pure guard
 * and memory builder: the service owns the wiring null-check, the enqueue and the
 * drain tick; nothing here touches the outbox.
 */
import type { FormationMemory } from "./formation.ts";

/** The outbox's per-entry text cap (`formation.ts` MAX_TEXT_CHARS); the mirror stays under it. */
const MAX_TEXT_CHARS = 8_000;

/**
 * The formation memory for one stored anchor note, or null when the event is not one.
 * Only the substrate surface's anchor-runtime note with a string root and period_start
 * mirrors; event_count and tx_sig are read defensively ("?" when absent) and the text
 * is capped so the outbox never refuses it as oversize.
 */
export function anchorFormationMemory(event: {
	surface: string;
	kind: string;
	payload: Record<string, unknown>;
}): FormationMemory | null {
	if (event.surface !== "substrate" || event.kind !== "note") return null;
	const payload = event.payload;
	if (payload.action !== "anchor" || payload.runtime !== "anchor") return null;
	if (typeof payload.root !== "string" || typeof payload.period_start !== "string") return null;
	const periodStart = payload.period_start;
	const eventCount = payload.event_count === undefined ? "?" : String(payload.event_count);
	const txSig = payload.tx_sig === undefined ? "?" : String(payload.tx_sig);
	const text = `anchored hour ${periodStart.slice(0, 13)}: ${eventCount} events, root ${payload.root}, tx ${txSig} (devnet)`.slice(0, MAX_TEXT_CHARS);
	return { id: `anchor:${periodStart}`, surface: "substrate", text, accepted: true };
}
