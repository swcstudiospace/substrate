/**
 * The CDC relay (v1.18 phase 119, NF4): the outbox's `Publish` sink that lands committed changes on Redpanda topics
 * `fabric-cdc.<table>`, ordered per entity key, at-least-once. It consumes what the transactional outbox already committed;
 * it is never a second writer of any store.
 */
import type { Publish } from "./fabric-outbox.ts";
import type { ProduceRecord, RedpandaPlane, RedpandaRecord } from "./planes/redpanda.ts";

export const CDC_TOPIC_PREFIX = "fabric-cdc.";

/** An outbox subject that is not `fabric.<table>.<op>`. */
export class CdcSubjectError extends Error {
	readonly code = "subject-outside-fabric" as const;
	constructor() {
		super("CDC subject must look like fabric.<table>.<op>");
		this.name = "CdcSubjectError";
	}
}

/** A Redpanda publish that did not succeed; thrown so the outbox keeps the row pending and records the attempt. */
export class CdcPublishError extends Error {
	constructor(readonly outcome: "skipped" | "failed", readonly reason: string) {
		super(`CDC publish ${outcome}: ${reason}`);
		this.name = "CdcPublishError";
	}
}

/** `fabric.lease.claim` -> `fabric-cdc.lease`. Only the table token selects the topic; the op stays in the payload envelope. */
export function topicForSubject(subject: string): string {
	const tokens = subject.split(".");
	if (tokens[0] !== "fabric" || tokens.length < 3 || tokens.some((t) => !/^[a-z0-9_-]+$/.test(t))) throw new CdcSubjectError();
	return `${CDC_TOPIC_PREFIX}${tokens[1]}`;
}

/** The entity key of an outbox payload: `<graph_id>:<node_id>` for a graph node, else `entityId`, `id`, `entity_id`, `lease_id` or `node_id` in that order, else the subject. */
export function keyForPayload(subject: string, payload: unknown): string {
	if (typeof payload === "object" && payload !== null) {
		const p = payload as Record<string, unknown>;
		if (typeof p.graph_id === "string" && p.graph_id !== "" && typeof p.node_id === "string" && p.node_id !== "") return `${p.graph_id}:${p.node_id}`;
		for (const field of ["entityId", "id", "entity_id", "lease_id", "node_id"]) {
			const v = p[field];
			if (typeof v === "string" && v !== "") return v;
			if (typeof v === "number") return String(v);
		}
	}
	return subject;
}

/** The outbox relay's publish, routed to Redpanda. A result that is not ok throws, so the row stays pending. */
export function redpandaPublisher(plane: Pick<RedpandaPlane, "publish">): Publish {
	return async (subject, payload, msgId) => {
		const topic = topicForSubject(subject);
		const result = await plane.publish(topic, { key: keyForPayload(subject, payload), value: JSON.stringify({ subject, payload }), dedupeKey: msgId });
		if (!result.ok) throw new CdcPublishError(result.outcome, result.outcome === "skipped" ? result.reason : result.reason);
	};
}

/** Relay lag in milliseconds from the oldest unpublished row; `null` when nothing is pending. Never negative. */
export function cdcLagMs(oldestUnpublishedAtMs: number | null, nowMs: number): number | null {
	return oldestUnpublishedAtMs === null ? null : Math.max(0, nowMs - oldestUnpublishedAtMs);
}

/** Wraps a handler so a record whose dedupe key was already applied is dropped. The set is a bounded LRU. */
export function dedupingConsumer(handler: (record: RedpandaRecord) => Promise<void>, options: { capacity?: number } = {}): (records: readonly RedpandaRecord[]) => Promise<void> {
	const capacity = Math.max(1, options.capacity ?? 10_000);
	const applied = new Set<string>();
	return async (records) => {
		for (const record of records) {
			if (applied.has(record.dedupeKey)) {
				applied.delete(record.dedupeKey);
				applied.add(record.dedupeKey);
				continue;
			}
			await handler(record);
			applied.add(record.dedupeKey);
			if (applied.size > capacity) applied.delete(applied.values().next().value as string);
		}
	};
}

export type { ProduceRecord };
