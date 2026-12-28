/** CF-EVENTS-06: a cause-and-effect envelope across producers, so chains order by cause and not by clock. */
import { z } from "zod";
import type { SubstrateEvent } from "../../../types.ts";
import type { EventCausalChain, EventCausality } from "../../catalogue/events.ts";
import { action, creation, feature, type FeatureModule, query, type ServerContext, walkLedger, walkRecords, writerOf } from "../../engine/types.ts";
import { digest, isObject, NONE } from "./util.ts";

export const CAUSALITY = "CF-EVENTS-06";
export const ORPHAN_GRACE_MS = 60_000;

const id = z.string().min(1).max(200);
const causalityInput = z.object({
	eventId: id,
	correlationId: id,
	causationId: id.optional(),
	sequence: z.number().int().min(0),
	/** The producer's clock, used only to order events that share a cause and producer. */
	ts: z.iso.datetime().optional(),
	/** Honoured for the server alone; any other caller is its own producer. */
	producer: z.string().min(1).max(100).optional(),
});
type CausalityInput = z.infer<typeof causalityInput>;

export interface CausalityData extends EventCausality {
	readonly ts: string;
	readonly stampedAt: string;
}

const CHAIN_PREFIX_CHARS = 33;

/** Every record of one correlation shares this key prefix, so a chain is read without scanning the others. */
function chainPrefix(correlationId: string): string {
	return `${digest(correlationId).slice(0, CHAIN_PREFIX_CHARS - 1)}:`;
}

export function causalKey(correlationId: string, eventId: string): string {
	return `${chainPrefix(correlationId)}${eventId}`;
}

/** The envelope of a ledger event: `payload.causality`; null for an event that carries none. */
export function envelopeOf(event: SubstrateEvent): CausalityInput | null {
	const envelope = event.payload["causality"];
	if (!isObject(envelope)) return null;
	const writer = writerOf(event);
	// `surface` is the caller's claim; the producer is who the server authenticated.
	const producer = writer === null ? `unattributed:${event.surface}` : writer === "server" ? event.surface : writer;
	const parsed = causalityInput.safeParse({ ...envelope, eventId: event.id, ts: event.ts, producer });
	return parsed.success ? parsed.data : null;
}

/** `key` is the effect's: its cause is looked up in the same correlation. */
async function causePresent(context: ServerContext, key: string, data: CausalityData): Promise<boolean> {
	return data.causationId === undefined || (await context.features.get(CAUSALITY, `${key.slice(0, CHAIN_PREFIX_CHARS)}${data.causationId}`)) !== null;
}

/** Depth-first from the roots: a cause always precedes its effects; siblings go by producer, sequence, then time. */
export function orderChain(events: readonly CausalityData[]): string[] {
	const known = new Set(events.map((event) => event.eventId));
	const children = new Map<string | null, CausalityData[]>();
	for (const event of events) {
		const parent = event.causationId !== undefined && known.has(event.causationId) ? event.causationId : null;
		const siblings = children.get(parent);
		if (siblings === undefined) children.set(parent, [event]);
		else siblings.push(event);
	}
	const bySequence = (a: CausalityData, b: CausalityData) => (a.producer === b.producer ? a.sequence - b.sequence : 0) || a.ts.localeCompare(b.ts) || a.eventId.localeCompare(b.eventId);
	const ordered: string[] = [];
	const queue = (children.get(null) ?? []).sort(bySequence).reverse();
	for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
		ordered.push(next.eventId);
		queue.push(...(children.get(next.eventId) ?? []).sort(bySequence).reverse());
	}
	return ordered;
}

export function causalityModule(): FeatureModule {
	return feature<CausalityData>({
		id: CAUSALITY,
		// Ids and order only, and records the server stamped from the ledger are anyone's to follow.
		read: "surface",
		create: creation<CausalityData, CausalityInput>({
			role: "surface",
			input: causalityInput,
			key: (input) => causalKey(input.correlationId, input.eventId),
			guard: ({ input }) => (input.causationId === input.eventId ? "an event cannot cause itself" : null),
			data: ({ input, actor, deps }) => {
				const { producer, ts, causationId, ...rest } = input;
				const now = deps.now().toISOString();
				return {
					...rest,
					...(causationId === undefined ? {} : { causationId }),
					producer: actor.isServer && producer !== undefined ? producer : actor.surface,
					ts: ts ?? now,
					stampedAt: now,
				};
			},
			effect: async (context) => {
				const { key, data } = context.record;
				await context.features.act(CAUSALITY, key, "resolve");
				const keyPrefix = key.slice(0, CHAIN_PREFIX_CHARS);
				for await (const waiting of walkRecords<CausalityData>(context, CAUSALITY, { keyPrefix, state: ["stamped", "orphaned"] })) {
					if (waiting.data.causationId === data.eventId) await context.features.act(CAUSALITY, waiting.key, "resolve");
				}
			},
		}),
		actions: {
			resolve: action<CausalityData, unknown>({
				from: ["stamped", "orphaned"],
				to: "resolved",
				role: "surface",
				input: NONE,
				guard: async (context) => ((await causePresent(context, context.record.key, context.record.data)) ? null : "the cause has not arrived"),
			}),
			orphan: action<CausalityData, unknown>({
				from: ["stamped"],
				to: "orphaned",
				role: "server",
				input: NONE,
				guard: async (context) => {
					if (context.deps.now().getTime() - Date.parse(context.record.data.stampedAt) < ORPHAN_GRACE_MS) return "the grace window is still open";
					return (await causePresent(context, context.record.key, context.record.data)) ? "the cause is present" : null;
				},
				event: "events.causal.orphaned",
			}),
		},
		queries: {
			chain: query<{ correlationId: string; graphId?: string | undefined }>({
				role: "surface",
				input: z.object({ correlationId: id, graphId: id.optional() }),
				run: async (context) => {
					const { correlationId, graphId } = context.input;
					const records = await Array.fromAsync(walkRecords<CausalityData>(context, CAUSALITY, { keyPrefix: chainPrefix(correlationId) }));
					const chain: EventCausalChain = {
						correlationId,
						events: orderChain(records.map((record) => record.data)),
						orphans: records.filter((record) => record.state === "orphaned").map((record) => record.data.eventId),
					};
					if (graphId === undefined) return chain;
					// Events with no envelope have no causal place: they follow in ingest order and say so.
					const unordered: string[] = [];
					for await (const event of walkLedger(context.deps, { graph_id: graphId })) if (envelopeOf(event) === null) unordered.push(event.id);
					return { ...chain, unordered: unordered.reverse() };
				},
			}),
		},
		observe: {
			wants: (event) => isObject(event.payload["causality"]),
			handle: async (event, context) => {
				const envelope = envelopeOf(event);
				if (envelope !== null) await context.features.create(CAUSALITY, envelope);
			},
		},
		sweep: {
			everySeconds: 30,
			run: async (context) => {
				// Stamped first: they all leave that state, while orphans stay until their cause arrives.
				for await (const record of walkRecords<CausalityData>(context, CAUSALITY, { state: "stamped" })) {
					if (!(await context.features.act(CAUSALITY, record.key, "resolve")).ok) await context.features.act(CAUSALITY, record.key, "orphan");
				}
				for await (const record of walkRecords<CausalityData>(context, CAUSALITY, { state: "orphaned" })) await context.features.act(CAUSALITY, record.key, "resolve");
			},
		},
	});
}
