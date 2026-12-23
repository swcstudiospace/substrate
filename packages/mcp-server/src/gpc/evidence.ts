/**
 * Receipts a landing may cite (SPEC 1.0.0: a landing whose receipt does not resolve is refused). `event:<id>` names an
 * event already in the ledger for the same graph that is not itself a transition: a node cannot prove itself landed by
 * citing the act of landing.
 */
/** Any stored event id may be cited: ids are not bound to the idempotency-key alphabet or its 8-128 length (short and hyphenated ids are legitimate receipts). Only whitespace/quotes make a ref malformed. */
export const EVENT_REF = /^event:([^\s'"\\%,();]{1,512})$/;

export interface ReceiptEvent {
	id: string;
	graph_id: string | null;
	action: string | null;
	seq?: number | undefined;
	ts?: string | undefined;
}

/** The refs of `refs` that resolve for `graphId`. An unreadable store resolves nothing: a receipt is never assumed. */
export async function resolveEvidence(graphId: string, refs: readonly string[], lookup: (ids: string[]) => Promise<ReceiptEvent[]>): Promise<Set<string>> {
	const byId = new Map<string, string>();
	for (const ref of refs) {
		const id = EVENT_REF.exec(ref)?.[1];
		if (id !== undefined) byId.set(id, ref);
	}
	if (byId.size === 0) return new Set();
	const events = await lookup([...byId.keys()]);
	return new Set(events.flatMap((event) => (event.graph_id === graphId && event.action !== "loop.transition" && byId.has(event.id) ? [byId.get(event.id) as string] : [])));
}
