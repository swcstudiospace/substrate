/**
 * The continuum flow: one JetStream subject per node, one message per kernel edge, deduplicated by record id. The last
 * message on a node's subject is the flow's head for that node.
 */
import type { NatsPlane } from "../planes/nats.ts";
import type { GpcHead, GpcStoreAnswer } from "./ledger.ts";
import type { GpcRecord } from "./machine.ts";

export const GPC_SUBJECT_PREFIX = "fabric.gpc.transition.";

/** Graph and node ids are base64url-encoded, so no id can add a subject token or a wildcard. */
export function gpcSubject(graphId: string, nodeId: string): string {
	const token = (value: string) => Buffer.from(value, "utf8").toString("base64url");
	return `${GPC_SUBJECT_PREFIX}${token(graphId)}.${token(nodeId)}`;
}

export interface GpcFlow {
	publish(records: readonly GpcRecord[]): Promise<GpcStoreAnswer<void>>;
	head(graphId: string, nodeId: string): Promise<GpcStoreAnswer<GpcHead | null>>;
}

function headOf(payload: string, graphId: string, nodeId: string): GpcHead | null {
	let message: unknown;
	try {
		message = JSON.parse(payload);
	} catch {
		return null;
	}
	if (message === null || typeof message !== "object" || !("node_seq" in message) || !("to" in message)) return null;
	const { node_seq, to, graph_id, node_id } = message as { node_seq: unknown; to: unknown; graph_id: unknown; node_id: unknown };
	// Payload identity must match the queried node: another writer's (or a stale epoch's) message on this subject is not this node's head.
	if (graph_id !== graphId || node_id !== nodeId) return null;
	return typeof node_seq === "number" && typeof to === "string" ? { node_seq, state: to } : null;
}

export function createGpcFlow(plane: () => NatsPlane | null): GpcFlow {
	const unwired = { ok: false as const, reason: "nats-not-wired" };
	return {
		async publish(records) {
			const nats = plane();
			if (nats === null) return unwired;
			for (const record of records) {
				const payload = { v: 1, graph_id: record.graph_id, node_id: record.node_id, node_seq: record.node_seq, event: record.event, from: record.from_state, to: record.to_state, origin: record.origin, evidence_ref: record.evidence_ref, at: record.at, source_key: record.source_key };
				// No in-process sent cache: a message lost or superseded after publish must be republishable on the next sync/resync.
				// The dedupe key carries graph, id and node_seq, so a shifted republication (same id, new seq) is not deduped away.
				const sent = await nats.publish(gpcSubject(record.graph_id, record.node_id), payload, { dedupeKey: `gpc:${record.graph_id}:${record.node_id}:${record.id}:${record.node_seq}:${record.to_state}` });
				if (!sent.ok) return { ok: false, reason: sent.reason };
			}
			return { ok: true, value: undefined };
		},
		async head(graphId, nodeId) {
			const nats = plane();
			if (nats === null) return unwired;
			const last = await nats.lastOnSubject(gpcSubject(graphId, nodeId));
			if (!last.ok) return { ok: false, reason: last.reason };
			if (last.value === null) return { ok: true, value: null };
			// A message this host did not write is not a head.
			const head = headOf(last.value, graphId, nodeId);
			return head === null ? { ok: false, reason: "bad-message" } : { ok: true, value: head };
		},
	};
}
