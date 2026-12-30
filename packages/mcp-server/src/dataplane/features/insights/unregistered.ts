/** CF-INSIGHTS-15: event actions the schema registry does not hold, each kept until registered or waived. */
import { z } from "zod";
import { checkPayload, EVENT_SCHEMA_UNREGISTERED_ACTION, unregisteredPair, type UnregisteredPair } from "../../../event-schema.ts";
import type { EventInput, SubstrateEvent } from "../../../types.ts";
import { FEATURES } from "../../catalogue/index.ts";
import type { UnregisteredAction, UnregisteredActionRuling } from "../../catalogue/insights.ts";
import { action, creation, feature, type FeatureModule, walkRecords, writerOf } from "../../engine/types.ts";
import { NONE, Reason, selfOrOperator, sha } from "./shared.ts";

export const UNREGISTERED = "CF-INSIGHTS-15";

export interface UnregisteredData extends UnregisteredAction {
	readonly claimedBy: string | null;
	readonly ruling: UnregisteredActionRuling | null;
}

export type Registered = (pair: UnregisteredPair) => boolean;

const registeredNow: Registered = (pair) => checkPayload({ surface: pair.surface, kind: pair.kind, summary: "", payload: { action: pair.action } } as EventInput).registered;

const Part = z.string().min(1).max(128);
const create = z.strictObject({ surface: Part, kind: Part, action: Part, count: z.number().int().min(1) });

const keyOf = ({ surface, kind, action }: UnregisteredPair): string => {
	const key = `${surface}|${kind}|${action}`;
	return key.length <= 256 ? key : sha(key, 64);
};

const DATAPLANE_ACTIONS: ReadonlySet<string> = new Set(FEATURES.flatMap((spec) => spec.events));

/** The pair an event names that the registry does not hold; the data plane's own announcements are never one. */
function missing(event: SubstrateEvent, registered: Registered): UnregisteredPair | null {
	const action = event.action ?? event.payload["action"];
	if (typeof action !== "string" || action === EVENT_SCHEMA_UNREGISTERED_ACTION || (DATAPLANE_ACTIONS.has(action) && writerOf(event) === "server")) return null;
	const pair = unregisteredPair({ surface: event.surface, kind: event.kind, summary: event.summary, payload: { ...event.payload, action } });
	return pair === null || registered(pair) ? null : pair;
}

export function unregisteredModule(registered: Registered = registeredNow): FeatureModule {
	/** Pairs already in the register, and sightings not yet written because the store did not answer. */
	const known = new Set<string>();
	const unwritten = new Map<string, number>();
	const isRegistered = ({ record }: { record: { data: UnregisteredData } }): boolean => registered(record.data);
	return feature<UnregisteredData>({
		id: UNREGISTERED,
		read: "surface",
		create: creation<UnregisteredData, z.infer<typeof create>>({
			role: "server",
			input: create,
			key: keyOf,
			data: ({ input, deps }) => ({ surface: input.surface, kind: input.kind, action: input.action, count: input.count, firstSeenAt: deps.now().toISOString(), claimedBy: null, ruling: null }),
			event: "insights.action.discovered",
		}),
		actions: {
			claim: action<UnregisteredData, unknown>({
				from: ["seen"],
				to: "claimed",
				role: "surface",
				input: NONE,
				guard: ({ actor, record }) => (selfOrOperator(actor, record.data.surface) ? null : "the emitting surface or an operator takes it"),
				data: ({ record, actor }) => ({ ...record.data, claimedBy: actor.surface }),
			}),
			register: action<UnregisteredData, unknown>({
				from: ["seen", "claimed"],
				to: "registered",
				role: "server",
				input: NONE,
				guard: (context) => (isRegistered(context) ? null : "the running registry holds no schema for the pair"),
				event: "insights.action.registered",
			}),
			waive: action<UnregisteredData, { reason: string }>({
				from: ["seen", "claimed"],
				to: "waived",
				role: "operator",
				input: z.strictObject({ reason: Reason }),
				data: ({ record, input, actor }) => ({ ...record.data, ruling: { by: actor.surface, reason: input.reason } }),
				event: "insights.action.waived",
			}),
			rediscover: action<UnregisteredData, unknown>({
				from: ["registered"],
				to: "seen",
				role: "server",
				input: NONE,
				guard: (context) => (isRegistered(context) ? "the registry still holds the schema" : null),
				data: ({ record }) => ({ ...record.data, claimedBy: null }),
				event: "insights.action.discovered",
			}),
		},
		observe: {
			wants: (event) => {
				const pair = missing(event, registered);
				return pair !== null && !known.has(keyOf(pair));
			},
			handle: async (event, context) => {
				const pair = missing(event, registered);
				if (pair === null) return;
				const key = keyOf(pair);
				if (known.has(key)) return;
				const count = (unwritten.get(key) ?? 0) + 1;
				unwritten.set(key, count);
				const made = await context.features.create<UnregisteredData>(UNREGISTERED, { ...pair, count });
				if (!made.ok) return;
				unwritten.delete(key);
				known.add(key);
				if (made.replayed && made.record.state === "registered") await context.features.act(UNREGISTERED, made.record.key, "rediscover");
			},
		},
		sweep: {
			everySeconds: 600,
			run: async (context) => {
				for await (const record of walkRecords(context, UNREGISTERED, { state: ["seen", "claimed"] })) await context.features.act(UNREGISTERED, record.key, "register");
			},
		},
	});
}
