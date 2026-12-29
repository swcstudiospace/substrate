/** What the loops features share: identifiers, graph and ledger reads, and the walk their sweeps make over a feature. */
import { createHash } from "node:crypto";
import { z } from "zod";
import { transitionFromPayload } from "../../../gpc/machine.ts";
import type { GraphNode, GraphView, SubstrateEvent, Surface } from "../../../types.ts";
import { type FeatureDeps, type FeatureFilter, type FeatureId, type FeatureRecord, type ServerContext, walkLedger, walkRecords, writerOf, type Writer } from "../../engine/types.ts";

/** Ledger events one fold reads: far above any loop, so a fold is never made from a prefix. */
export const FOLD_MAX = 1_000_000;

export const GraphId = z.string().max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);
export const NodeId = z.string().max(200).regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/);
export const Repo = z.string().max(140).regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/);
export const RepoInput = Repo.nullable().default(null);
export const Reason = z.string().trim().min(1).max(500);
export const SurfaceName = z.string().min(1).max(64).transform((value) => value as Surface);
export const None = z.strictObject({});

export function sha(...parts: readonly unknown[]): string {
	return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

export const isoNow = (context: ServerContext): string => context.deps.now().toISOString();
export const later = (from: string, seconds: number): string => new Date(Date.parse(from) + seconds * 1000).toISOString();

export function actionOf(event: SubstrateEvent): string | null {
	const action = event.action ?? event.payload["action"];
	return typeof action === "string" ? action : null;
}

export function textOf(event: SubstrateEvent, name: string): string | null {
	const value = event.payload[name];
	return typeof value === "string" && value !== "" ? value : null;
}

export async function ledgerAll(deps: Pick<FeatureDeps, "ledger">, filter: Parameters<typeof walkLedger>[1]): Promise<SubstrateEvent[]> {
	const events: SubstrateEvent[] = [];
	for await (const event of walkLedger(deps, filter, FOLD_MAX)) events.push(event);
	return events;
}

export interface Move {
	readonly eventId: string;
	readonly ts: string;
	readonly key: string;
	readonly nodeId: string;
	readonly from: string;
	readonly to: string;
	readonly seq: number;
	/** The authenticated writer, or null when the event carries no stamp. */
	readonly writer: Writer | null;
	readonly surface: Surface;
	readonly sessionId: string | null;
}

export function moveOf(event: SubstrateEvent): Move | null {
	const transition = transitionFromPayload(event.payload);
	if (transition === null) return null;
	return { eventId: event.id, ts: event.ts, key: transition.key, nodeId: transition.node_id, from: transition.from_state, to: transition.to_state, seq: transition.seq, writer: writerOf(event), surface: event.surface, sessionId: event.session_id };
}

/** A graph's transitions in writer order, one per transition key (a redelivery is the same transition). Throws when the ledger does not answer. */
export async function movesOf(context: ServerContext, graphId: string): Promise<Move[]> {
	const events = await ledgerAll(context.deps, { graph_id: graphId, action: "loop.transition" });
	const byKey = new Map<string, Move>();
	// Newest first, so the earliest delivery of a key is written last and wins.
	for (const event of events) {
		const move = moveOf(event);
		if (move !== null) byKey.set(move.key, move);
	}
	return [...byKey.values()].sort((a, b) => a.seq - b.seq || a.ts.localeCompare(b.ts));
}

/** The claim actions by which a surface takes a node's lease. */
export const TAKES: ReadonlySet<string> = new Set(["granted", "reclaimed", "stolen"]);
export const isExecutionEntry = (move: Pick<Move, "to">): boolean => move.to === "PHASE_EXECUTING";
export const isRework = (move: Pick<Move, "from" | "to">): boolean => move.from === "PHASE_IN_REVIEW" && move.to === "PHASE_EXECUTING";

export function graphOf(context: ServerContext, graphId: string): Promise<GraphView | null> {
	return context.deps.substrate.getGraph(graphId);
}

/** Refuses a client-created record whose graph is missing or lives in another repository than the one named (scope is checked on the name). */
export async function graphRefusal(context: ServerContext, graphId: string, repo: string | null): Promise<string | null> {
	const graph = await graphOf(context, graphId);
	if (graph === null) return `graph ${graphId} is not in the index`;
	return (graph.repo?.toLowerCase() ?? null) === (repo?.toLowerCase() ?? null) ? null : "repo does not name the graph's repository";
}

export const isLandedState = (state: string | null | undefined): boolean => state === "completed";
export const isDroppedState = (state: string | null | undefined): boolean => state === "canceled" || state === "duplicate";

export function isLiveHolder(context: ServerContext, node: GraphNode | undefined, surface: Surface, sessionId: string): boolean {
	return node !== undefined && node.claimed_by === surface && node.claim_session === sessionId && node.lease_expires_at !== null && Date.parse(node.lease_expires_at) > context.deps.now().getTime();
}

/** Every record of a feature matching the filter, page by page, each handled on its own: one that fails does not stop the rest. */
export async function eachRecord<D>(context: ServerContext, feature: FeatureId, filter: Pick<FeatureFilter, "state" | "owner" | "repo" | "keyPrefix">, fn: (record: FeatureRecord<D>) => Promise<void>): Promise<void> {
	let failed = 0;
	let first: unknown;
	for await (const record of walkRecords<D>(context, feature, filter, Number.POSITIVE_INFINITY)) {
		try {
			await fn(record);
		} catch (cause) {
			if (failed++ === 0) first = cause;
		}
	}
	// Surfaced once, so the engine counts the sweep as failed.
	if (failed > 0) throw new Error(`${feature}: ${failed} record(s) failed, first: ${String(first)}`);
}

export async function recordsOf<D>(context: ServerContext, feature: FeatureId, filter: Pick<FeatureFilter, "state" | "owner" | "repo" | "keyPrefix">): Promise<FeatureRecord<D>[]> {
	const records: FeatureRecord<D>[] = [];
	for await (const record of walkRecords<D>(context, feature, filter, Number.POSITIVE_INFINITY)) records.push(record);
	return records;
}

/** A claim a gate is asked about, before the lease is taken. */
export interface ClaimRequest {
	readonly graphId: string;
	readonly nodeId: string;
	readonly surface: Surface;
	readonly sessionId: string;
}
export type GateMode = "off" | "shadow" | "enforce";
export interface GateVerdict {
	readonly refusal?: { readonly reason: string; readonly detail: Record<string, unknown> };
	readonly advisory?: { readonly would_refuse: true; readonly reasons: string[]; readonly detail: Record<string, unknown> };
}

export function gateVerdict(mode: GateMode, reason: string, detail: Record<string, unknown>): GateVerdict {
	return mode === "enforce" ? { refusal: { reason, detail } } : { advisory: { would_refuse: true, reasons: [reason], detail } };
}
