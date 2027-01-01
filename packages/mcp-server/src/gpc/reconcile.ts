/**
 * Three records, one truth: a node's history (the fold of its stored transitions), the Databend ledger and the JetStream
 * flow agree on its head, or the node says which store does not. Pure.
 */
import type { GpcHead } from "./ledger.ts";

export type GpcAgreement = "agreed" | "lagging" | "diverged" | "unavailable";
export type GpcStoreReading = GpcHead | null | "unavailable";

/** A store behind the history is lagging; one ahead of it, or holding another state at the same step, has diverged. */
export function compareHead(history: GpcHead, store: GpcStoreReading): GpcAgreement {
	if (store === "unavailable") return "unavailable";
	if (store === null) return history.node_seq === 0 ? "agreed" : "lagging";
	if (store.node_seq < history.node_seq) return "lagging";
	if (store.node_seq > history.node_seq || store.state !== history.state) return "diverged";
	return "agreed";
}

const SEVERITY: Record<GpcAgreement, number> = { agreed: 0, unavailable: 1, lagging: 2, diverged: 3 };

export function worstAgreement(values: readonly GpcAgreement[]): GpcAgreement {
	return values.reduce<GpcAgreement>((worst, value) => (SEVERITY[value] > SEVERITY[worst] ? value : worst), "agreed");
}
