/** Who a run belongs to and whether it is over (ADR 0033). A run is its graph. */
import type { GraphView, NodeState, Surface } from "../../../types.ts";
import { walkLedger, writerOf, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import type { LeaseData } from "./lease.ts";
import { LIST_LIMIT, ledgerHas } from "./shared.ts";

const LEASE = "CF-CORE-02";
const TERMINAL: ReadonlySet<NodeState> = new Set(["completed", "canceled", "duplicate"]);

/** Every lease of a run, highest fence first. */
export async function leasesOf(context: ServerContext, runId: string): Promise<FeatureRecord<LeaseData>[]> {
	const records = await context.features.list<LeaseData>(LEASE, { keyPrefix: `${runId}|`, limit: LIST_LIMIT });
	return records.sort((a, b) => b.data.fence - a.data.fence);
}

/** The lease that is in force, or null when the run has none. */
export async function liveLease(context: ServerContext, runId: string): Promise<FeatureRecord<LeaseData> | null> {
	const latest = (await leasesOf(context, runId))[0];
	return latest === undefined || latest.state === "reaped" || latest.state === "transferred" ? null : latest;
}

/** The registered graph, null when there is none, undefined when the registry does not answer. */
async function graphOf(context: ServerContext, runId: string): Promise<GraphView | null | undefined> {
	try {
		return await context.deps.substrate.getGraph(runId);
	} catch {
		return undefined;
	}
}

/** The surface the server authenticated on the run's oldest event; null when none is, undefined when the ledger does not answer. */
async function firstWriter(context: ServerContext, runId: string): Promise<Surface | null | undefined> {
	let first: Surface | null = null;
	try {
		for await (const event of walkLedger(context.deps, { graph_id: runId })) {
			const writer = writerOf(event);
			if (writer !== null && writer !== "server") first = writer;
		}
	} catch {
		return undefined;
	}
	return first;
}

/** The graph's registrant, else the surface that started the run; null when neither is known, undefined when it cannot be read. */
async function registrant(context: ServerContext, runId: string, graph: GraphView | null): Promise<Surface | null | undefined> {
	return graph?.surface ?? firstWriter(context, runId);
}

/** The surface that owns a run: the lease holder, else the registrant. */
export async function runOwner(context: ServerContext, runId: string): Promise<Surface | null | undefined> {
	const lease = await liveLease(context, runId);
	if (lease !== null) return lease.data.holder.surface;
	const graph = await graphOf(context, runId);
	return graph === undefined ? undefined : registrant(context, runId, graph);
}

/** Whether this session may take the run's lease: its surface registered the run, or it holds a node claim. Null when it cannot be told. */
export async function drivesRun(context: ServerContext, runId: string, surface: Surface, sessionId: string): Promise<boolean | null> {
	const graph = await graphOf(context, runId);
	if (graph === undefined) return null;
	if (graph?.nodes.some((node) => node.claimed_by === surface && (node.claim_session === null || node.claim_session === sessionId))) return true;
	const owner = await registrant(context, runId, graph);
	return owner === undefined ? null : owner === surface;
}

/**
 * Whether the run is over: every node of its graph is terminal, or the session holding its lease ended since `since`.
 * One agent's session ending is not the run ending. Null when it cannot be told.
 */
export async function runEnded(context: ServerContext, runId: string, since: string): Promise<boolean | null> {
	const graph = await graphOf(context, runId);
	if (graph === undefined) return null;
	if (graph !== null && graph.nodes.length > 0 && graph.nodes.every((node) => node.state !== null && TERMINAL.has(node.state))) return true;
	const lease = await liveLease(context, runId);
	if (lease === null) return false;
	const { holder } = lease.data;
	return ledgerHas(context, { graph_id: runId, session_id: holder.sessionId, kind: "session.end", since }, (event) => writerOf(event) === holder.surface);
}
