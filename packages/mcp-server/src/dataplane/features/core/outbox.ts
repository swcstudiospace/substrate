/** CF-CORE-10 memory fabric outbox delivery: entries reach the ledger in scope order, each once. */
import { z } from "zod";
import { normalizeEvent } from "../../../event.ts";
import { reservedEmitRefusal } from "../../../reserved-actions.ts";
import { EVENT_KINDS, type EventInput, type Surface } from "../../../types.ts";
import type { FabricDelivery, RunId, IsoTime } from "../../catalogue/core.ts";
import { action, creation, feature, walkLedger, writerOf, type Actor, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { addSeconds, allRecords, Empty, Id, LIST_LIMIT, past, field, sha256Sync, Short } from "./shared.ts";

const OUTBOX = "CF-CORE-10";
const RETRY_CAP = 5;
const LEASE_SECONDS = 60;
const QUEUE_BOUND = 1000;
const PAYLOAD_CHARS = 8000;

export interface OutboxEvent {
	readonly kind: (typeof EVENT_KINDS)[number];
	readonly summary: string;
	readonly payload: Record<string, unknown>;
}

export interface OutboxData extends Pick<FabricDelivery, "runId" | "seq" | "scope"> {
	readonly event: OutboxEvent;
	readonly payloadDigest: string;
	readonly attempts: number;
	readonly claimedBy?: string;
	readonly leaseUntil?: IsoTime;
	readonly eventId?: string;
	readonly why?: string;
}

const Event = z.strictObject({
	kind: z.enum(EVENT_KINDS),
	summary: Short,
	payload: z.record(z.string().max(128), z.unknown()).default({}).refine((value) => JSON.stringify(value).length <= PAYLOAD_CHARS, "payload is too large"),
});

const OutboxInput = z.strictObject({ runId: Id, seq: z.number().int().min(0).max(1_000_000_000), scope: Id, event: Event });
type OutboxInput = z.infer<typeof OutboxInput>;

const deliveryId = (data: OutboxData): string => `${data.runId}|${data.seq}`;

function eventOf(data: OutboxData, surface: Surface): EventInput {
	return {
		surface,
		kind: data.event.kind,
		summary: data.event.summary,
		graph_id: data.runId,
		payload: { ...data.event.payload, fabric_delivery: deliveryId(data) },
		idempotency_key: `fabric:${sha256Sync(deliveryId(data)).slice(0, 32)}`,
	};
}

/** The ingest contract's refusal of this entry, or null when it would be accepted. */
function schemaProblem(data: OutboxData, surface: Surface): string | null {
	try {
		normalizeEvent(eventOf(data, surface), null);
		return null;
	} catch (cause) {
		return cause instanceof Error ? cause.message.slice(0, 400) : "refused by the event schema";
	}
}

/**
 * Why the router may not append this entry for `owner`, or null. The server appends it, so it passes what `events_emit`
 * would have asked of the owner: no reserved action, a graph it may write, and the ingest schema.
 */
async function authorityRefusal(context: ServerContext, data: Pick<OutboxData, "runId" | "event">, owner: Surface): Promise<string | null> {
	const reserved = reservedEmitRefusal({ payload: data.event.payload, surface: owner, callerSurface: owner, isOperator: false });
	if (reserved !== null) return reserved;
	const scoped = await context.deps.substrate.scopedWriteRefusal("events_emit", owner, { graph_id: data.runId });
	return scoped === null ? null : `${scoped.body.problem} (${scoped.body.error})`;
}

/** {@link authorityRefusal}, else what the ingest schema refuses. */
async function emitRefusal(context: ServerContext, data: OutboxData, owner: Surface): Promise<string | null> {
	return (await authorityRefusal(context, data, owner)) ?? schemaProblem(data, owner);
}

const routerOnly = (record: FeatureRecord<OutboxData>, actor: Actor): string | null => (actor.isServer || record.data.claimedBy === actor.surface ? null : "another router holds this entry");

/** The id the substrate holds this entry under, emitting it only when the ledger does not have it. */
async function accepted(context: ServerContext & { record: FeatureRecord<OutboxData> }): Promise<string> {
	const { record, deps } = context;
	// Throws when the ledger does not answer: a redelivery could not be told from a first delivery.
	for await (const event of walkLedger(deps, { graph_id: record.data.runId, kind: record.data.event.kind })) {
		if (writerOf(event) === record.owner && field(event, "fabric_delivery") === deliveryId(record.data)) return event.id;
	}
	const result = await deps.substrate.emit(eventOf(record.data, record.owner), { writer: record.owner, gate: true });
	if (!result.stored) throw new Error(`the substrate did not store the entry: ${result.error ?? "unknown"}`);
	return result.event.id;
}

const outbox = feature<OutboxData>({
	id: OUTBOX,
	read: "surface",
	create: creation<OutboxData, OutboxInput>({
		role: "surface",
		input: OutboxInput,
		key: (input) => `${input.runId}|${input.seq}`,
		conflict: ({ record, actor }) => (actor.isServer || actor.surface === record.owner ? null : "another surface holds this key"),
		async guard(context) {
			const { runId, event } = context.input;
			// A schema refusal is stored and rejected by the lifecycle; one of authority is never queued.
			const refused = await authorityRefusal(context, { runId: runId as RunId, event }, context.actor.surface);
			if (refused !== null) return refused;
			const queued = await context.features.list<OutboxData>(OUTBOX, { keyPrefix: `${runId}|`, state: "queued", limit: LIST_LIMIT });
			return queued.length < Math.min(QUEUE_BOUND, LIST_LIMIT) ? null : "the queue of this run is full; the entry is dropped";
		},
		data: ({ input }) => ({
			runId: input.runId as RunId,
			seq: input.seq,
			scope: input.scope,
			event: input.event,
			payloadDigest: sha256Sync(JSON.stringify(input.event)),
			attempts: 0,
		}),
	}),
	actions: {
		claim: action<OutboxData, Record<string, never>>({
			from: ["queued"],
			to: "claimed",
			role: "surface",
			input: Empty,
			async guard(context) {
				const { data } = context.record;
				const open = await allRecords<OutboxData>(context, OUTBOX, { keyPrefix: `${data.runId}|`, state: ["queued", "claimed", "rejected"] });
				const head = open.find((other) => other.data.scope === data.scope && other.data.seq < data.seq);
				return head === undefined ? null : `entry ${head.data.seq} of this scope is not delivered yet`;
			},
			data: (context) => ({ ...context.record.data, claimedBy: context.actor.surface, leaseUntil: addSeconds(context.deps.now(), LEASE_SECONDS), attempts: context.record.data.attempts + 1 }),
		}),
		accept: action<OutboxData, Record<string, never>>({
			from: ["claimed"],
			to: "accepted",
			role: "surface",
			input: Empty,
			event: "core.fabric.accepted",
			guard: async (context) => routerOnly(context.record, context.actor) ?? emitRefusal(context, context.record.data, context.record.owner),
			async data(context) {
				return { ...context.record.data, eventId: await accepted(context) };
			},
		}),
		reject: action<OutboxData, Record<string, never>>({
			from: ["claimed"],
			to: "rejected",
			role: "surface",
			input: Empty,
			async guard(context) {
				return routerOnly(context.record, context.actor) ?? ((await emitRefusal(context, context.record.data, context.record.owner)) === null ? "neither redaction nor the schema refuses this entry" : null);
			},
			async data(context) {
				return { ...context.record.data, why: (await emitRefusal(context, context.record.data, context.record.owner)) ?? "refused" };
			},
		}),
		release: action<OutboxData, Record<string, never>>({
			from: ["claimed"],
			to: "queued",
			role: "surface",
			input: Empty,
			guard: (context) => (context.record.data.leaseUntil !== undefined && past(context, context.record.data.leaseUntil) ? null : "the lease has not expired"),
			data({ record }) {
				const { claimedBy: _c, leaseUntil: _l, ...rest } = record.data;
				return rest;
			},
		}),
		bury: action<OutboxData, Record<string, never>>({
			from: ["rejected"],
			to: "dead",
			role: "surface",
			input: Empty,
			event: "core.fabric.dead",
			guard: ({ record }) => (record.data.attempts >= RETRY_CAP ? null : `${record.data.attempts} of ${RETRY_CAP} attempts`),
		}),
		repair: action<OutboxData, { event: OutboxEvent }>({
			from: ["rejected"],
			to: "queued",
			role: "owner",
			input: z.strictObject({ event: Event }),
			async guard(context) {
				const { record, input } = context;
				if (record.data.attempts >= RETRY_CAP) return "the retry cap is reached";
				return emitRefusal(context, { ...record.data, event: input.event }, record.owner);
			},
			data({ record, input }) {
				const { claimedBy: _c, leaseUntil: _l, why: _w, ...rest } = record.data;
				return { ...rest, event: input.event, payloadDigest: sha256Sync(JSON.stringify(input.event)) };
			},
		}),
	},
	sweep: {
		everySeconds: 30,
		async run(context) {
			for (const record of await allRecords<OutboxData>(context, OUTBOX, { state: ["claimed", "rejected"] })) {
				await context.features.act(OUTBOX, record.key, record.state === "claimed" ? "release" : "bury", {});
			}
		},
	},
});

export const outboxModules: readonly FeatureModule[] = [outbox];
