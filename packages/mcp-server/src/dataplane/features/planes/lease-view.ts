/** A node's holder as the ledger and the index each see it, read the way the reconcile reads them. */
import type { SubstrateEvent } from "../../../types.ts";
import { type FeatureDeps, walkLedger, writerOf } from "../../engine/types.ts";

export interface Hold {
	readonly surface: string;
	readonly session_id: string;
	readonly epoch: number;
}

export interface NodeRow {
	readonly graph_id: string;
	readonly node_id: string;
	readonly claimed_by: string | null;
	readonly claim_session: string | null;
	readonly lease_epoch: number | string;
}

const GRANTS = new Set(["granted", "reclaimed", "stolen"]);
const FREES = new Set(["released", "forced", "expired"]);

/** The hold a lease event leaves: null for free, undefined when the event is not a lease transition. */
export function holdOf(event: SubstrateEvent): Hold | null | undefined {
	const action = event.payload["action"];
	const writer = writerOf(event);
	// A client door's own event moved no lease.
	if (typeof action !== "string" || (writer !== null && writer !== "server")) return undefined;
	if (GRANTS.has(action)) return { surface: event.surface, session_id: event.session_id ?? "", epoch: Number(event.payload["lease_epoch"]) };
	return FREES.has(action) ? null : undefined;
}

/** The newest lease transition the ledger holds for the node; undefined when it holds none. Throws when the ledger does. */
export async function ledgerHold(deps: Pick<FeatureDeps, "ledger">, graphId: string, nodeId: string): Promise<Hold | null | undefined> {
	for await (const event of walkLedger(deps, { graph_id: graphId, node_id: nodeId })) {
		const hold = holdOf(event);
		if (hold !== undefined) return hold;
	}
	return undefined;
}

export const rowHold = (row: NodeRow): Hold | null => (row.claimed_by === null ? null : { surface: row.claimed_by, session_id: row.claim_session ?? "", epoch: Number(row.lease_epoch) });

export const differs = (ledger: Hold | null, index: Hold | null): boolean =>
	ledger === null || index === null ? ledger !== index : ledger.surface !== index.surface || ledger.session_id !== index.session_id || ledger.epoch !== index.epoch;
