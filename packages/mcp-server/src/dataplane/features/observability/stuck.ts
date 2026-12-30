/** CF-OBSERVABILITY-09: dwell time against what is normal. It only ever alerts; the actor is never moved. */
import { z } from "zod";
import type { SubstrateEvent } from "../../../types.ts";
import type { ObsDwellBaseline, ObsStuckActor } from "../../catalogue/observability.ts";
import { action, creation, feature, walkLedger, walkRecords, writerOf, type ActionContext, type FeatureDeps, type FeatureModule, type LedgerFilter, type ServerContext } from "../../engine/types.ts";
import { ID, NAME, NO_INPUT, percentile, readAll, recordKey, text } from "./shared.ts";

const STUCK = "CF-OBSERVABILITY-09";
export const DWELL_CEILING_SECONDS = 86_400;
const MIN_SAMPLES = 20;
const MIN_QUIET_SECONDS = 600;

export interface StuckData extends ObsStuckActor {
	readonly graphId?: string;
	readonly nodeId?: string;
	/** `ceiling`: too few samples, so the fixed limit applies and says so. */
	readonly baseline: ObsDwellBaseline & { readonly source: "baseline" | "ceiling" };
	readonly dwellSeconds?: number;
}

const stuckCreate = z.object({
	actorId: ID,
	machine: NAME,
	state: NAME,
	sinceAt: z.string().datetime(),
	graphId: ID.optional(),
	nodeId: ID.optional(),
});

interface Reading {
	readonly state: string;
	readonly heartbeatAt: string | null;
}

type Actor = Pick<StuckData, "actorId" | "state" | "sinceAt" | "graphId" | "nodeId">;

const concerns = (actor: Omit<Actor, "state" | "sinceAt">, event: SubstrateEvent): boolean =>
	text(event.payload, "actor_id") === actor.actorId || (actor.nodeId !== undefined && event.graph_id === actor.graphId && event.node_id === actor.nodeId);

/** The state an event reports for its actor; an event the server saw nobody write reports nothing. */
const reported = (event: SubstrateEvent): string | undefined => (writerOf(event) === null ? undefined : text(event.payload, "state"));

const ofNode = (actor: Pick<Actor, "graphId" | "nodeId">): Pick<LedgerFilter, "graph_id" | "node_id"> =>
	actor.graphId !== undefined && actor.nodeId !== undefined ? { graph_id: actor.graphId, node_id: actor.nodeId } : {};

/** Where the actor is now, from the graph for a node and from its ledgered states otherwise; null when unknown. */
async function current(deps: FeatureDeps, actor: Pick<Actor, "actorId" | "graphId" | "nodeId"> & { readonly sinceAt?: string }): Promise<Reading | null> {
	if (actor.graphId !== undefined && actor.nodeId !== undefined) {
		try {
			const graph = await deps.substrate.getGraph(actor.graphId);
			const node = graph?.nodes.find((candidate) => candidate.node_id === actor.nodeId);
			return node?.state ? { state: node.state, heartbeatAt: node.lease_heartbeat_at } : null;
		} catch {
			return null;
		}
	}
	try {
		for await (const event of walkLedger(deps, actor.sinceAt === undefined ? {} : { since: actor.sinceAt })) {
			const state = text(event.payload, "actor_id") === actor.actorId ? reported(event) : undefined;
			if (state !== undefined) return { state, heartbeatAt: null };
		}
	} catch {
		return null;
	}
	return null;
}

/**
 * When the actor entered `state`, from the unbroken run of ledgered reports of it. Null when the ledger shows none: the
 * dwell is then counted from now. Throws as the ledger does.
 */
async function enteredAt(deps: FeatureDeps, actor: Omit<Actor, "state" | "sinceAt">, state: string): Promise<string | null> {
	let entry: string | null = null;
	for await (const event of walkLedger(deps, ofNode(actor))) {
		const found = concerns(actor, event) ? reported(event) : undefined;
		if (found === undefined) continue;
		if (found !== state) break;
		entry = event.ts;
	}
	return entry;
}

/** How long actors of one machine stayed in one state: earlier cleared records, and ledgered state changes. */
async function baselineOf(context: ServerContext, machine: string, state: string): Promise<StuckData["baseline"]> {
	const samples: number[] = [];
	for await (const { data } of walkRecords<StuckData>(context, STUCK, { state: "cleared" })) {
		if (data.machine === machine && data.state === state && data.dwellSeconds !== undefined) samples.push(data.dwellSeconds);
	}
	const events = (await readAll(context.deps, {}))?.events ?? [];
	const entered = new Map<string, number>();
	for (const event of events.reverse()) {
		const actorId = text(event.payload, "actor_id");
		if (actorId === undefined || writerOf(event) === null || text(event.payload, "machine") !== machine) continue;
		const next = text(event.payload, "state");
		const since = entered.get(actorId);
		if (since !== undefined && next !== state) {
			samples.push((Date.parse(event.ts) - since) / 1000);
			entered.delete(actorId);
		} else if (since === undefined && next === state) {
			entered.set(actorId, Date.parse(event.ts));
		}
	}
	const p99 = samples.length >= MIN_SAMPLES ? percentile(samples, 0.99) : null;
	return p99 === null
		? { machine, state, p99Seconds: DWELL_CEILING_SECONDS, samples: samples.length, source: "ceiling" }
		: { machine, state, p99Seconds: p99, samples: samples.length, source: "baseline" };
}

type Context = ActionContext<StuckData, unknown>;
const UNKNOWN = "where the actor is now is unknown";

async function movedFrom(context: Context): Promise<boolean | null> {
	const reading = await current(context.deps, context.record.data);
	return reading === null ? null : reading.state !== context.record.data.state;
}

const stuckModule = feature<StuckData>({
	id: STUCK,
	read: "surface",
	create: creation({
		role: "surface",
		input: stuckCreate,
		// `sinceAt` only names the stay: the time dwell is counted from is the server's own.
		key: (input) => recordKey(input.actorId, input.sinceAt),
		lock: ({ input }) => `${STUCK}:${input.actorId}`,
		guard: async (context) => {
			const { deps, input } = context;
			const actor = actorOf(input);
			const reading = await current(deps, actor);
			if (reading === null) return UNKNOWN;
			if (reading.state !== input.state) return "the actor is not in that state";
			const entry = await enteredAt(deps, actor, input.state);
			for await (const { data } of walkRecords<StuckData>(context, STUCK, { keyPrefix: `${input.actorId}:`, state: ["watching", "suspected", "confirmed"] })) {
				if (data.actorId === input.actorId && data.state === input.state && (entry === null || data.sinceAt >= entry)) return "this stay in the state is already watched";
			}
			return null;
		},
		data: async (context) => {
			const { input, deps } = context;
			const actor = actorOf(input);
			const baseline = await baselineOf(context, input.machine, input.state);
			const sinceAt = (await enteredAt(deps, actor, input.state)) ?? deps.now().toISOString();
			return { ...actor, state: input.state, sinceAt, machine: input.machine, expectedSeconds: baseline.p99Seconds, baseline };
		},
	}),
	actions: {
		suspect: action({
			from: ["watching"],
			to: "suspected",
			role: "operator",
			input: NO_INPUT,
			guard: async (context: Context) => {
				const moved = await movedFrom(context);
				if (moved === null) return UNKNOWN;
				if (moved) return "the actor has transitioned";
				const dwell = (context.deps.now().getTime() - Date.parse(context.record.data.sinceAt)) / 1000;
				return dwell > context.record.data.expectedSeconds ? null : "dwell is within the baseline";
			},
		}),
		confirm: action({
			from: ["suspected"],
			to: "confirmed",
			role: "operator",
			input: NO_INPUT,
			guard: async (context: Context) => {
				const { data } = context.record;
				const reading = await current(context.deps, data);
				if (reading === null) return UNKNOWN;
				if (reading.state !== data.state) return "the actor has transitioned";
				const quietFrom = context.deps.now().getTime() - Math.max(MIN_QUIET_SECONDS, data.expectedSeconds / 4) * 1000;
				if (reading.heartbeatAt !== null && Date.parse(reading.heartbeatAt) >= quietFrom) return "the actor still heartbeats";
				try {
					for await (const event of walkLedger(context.deps, { since: new Date(quietFrom).toISOString() })) if (concerns(data, event)) return "the actor still makes progress";
				} catch {
					return "progress cannot be checked: the ledger did not answer";
				}
				return null;
			},
			event: "alert.actor.stuck",
		}),
		clear: action({
			from: ["suspected", "confirmed"],
			to: "cleared",
			role: "operator",
			input: NO_INPUT,
			guard: async (context: Context) => {
				const moved = await movedFrom(context);
				if (moved) return null;
				// A confirmed alert is also cleared by an operator taking it on.
				if (context.record.state === "confirmed" && context.actor.isOperator && !context.actor.isServer) return null;
				return moved === null ? UNKNOWN : "the actor has not transitioned";
			},
			data: async (context) => {
				if (!(await movedFrom(context))) return context.record.data;
				return { ...context.record.data, dwellSeconds: (context.deps.now().getTime() - Date.parse(context.record.data.sinceAt)) / 1000 };
			},
		}),
	},
	sweep: {
		everySeconds: 120,
		run: async (context) => {
			for (const record of await context.features.list(STUCK, { state: "watching", limit: 200 })) await context.features.act(STUCK, record.key, "suspect");
			for (const record of await context.features.list(STUCK, { state: ["suspected", "confirmed"], limit: 200 })) {
				if (!(await context.features.act(STUCK, record.key, "clear")).ok) await context.features.act(STUCK, record.key, "confirm");
			}
		},
	},
});

function actorOf(input: z.infer<typeof stuckCreate>): Pick<StuckData, "actorId" | "graphId" | "nodeId"> {
	return {
		actorId: input.actorId,
		...(input.graphId === undefined ? {} : { graphId: input.graphId }),
		...(input.nodeId === undefined ? {} : { nodeId: input.nodeId }),
	};
}

export const STUCK_MODULES: readonly FeatureModule[] = [stuckModule];
