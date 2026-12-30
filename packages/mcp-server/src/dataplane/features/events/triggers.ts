/** CF-EVENTS-10: a sequence of events that must happen within a window, watched without a polling session. */
import { z } from "zod";
import { EVENT_SUBJECT_PREFIX } from "../../../event-outbox.ts";
import type { SubstrateEvent } from "../../../types.ts";
import type { EventPattern, EventTriggerState } from "../../catalogue/events.ts";
import { action, type ActionContext, creation, feature, type FeatureModule, type FeatureRecord, type ServerContext, walkRecords } from "../../engine/types.ts";
import { digest, NONE } from "./util.ts";

export const TRIGGER = "CF-EVENTS-10";
const WAKE_ACTION = "events.trigger.wake";
const PAGE = 500;
/** Ledger pages one evaluation reads; the next one goes on from the checkpoint. */
const PAGES_PER_PASS = 20;
/** Younger events are read again each time: one stored late still lands in order. */
const SETTLE_MS = 60_000;

const text = z.string().min(1).max(200);
const triggerInput = z.object({
	patternId: z.string().regex(/^[A-Za-z0-9_.-]{1,100}$/),
	/** The graph or session whose events are watched. */
	correlationId: z.string().min(1).max(128),
	scope: z.enum(["graph", "session"]).default("graph"),
	/** A step's subject is a ledger subject, an event kind or a payload action. */
	steps: z.array(z.object({ subject: text, match: z.record(z.string().max(100), z.string().max(200)).default({}) })).min(1).max(10),
	withinSeconds: z.number().int().min(1).max(2_592_000),
	absent: text.optional(),
});
type TriggerInput = z.infer<typeof triggerInput>;

export interface TriggerData {
	readonly pattern: EventPattern;
	readonly scope: "graph" | "session";
	readonly state: EventTriggerState;
	readonly armedAt: string;
}

interface Progress {
	readonly matched: number;
	readonly startedAt: number | null;
	readonly completed: boolean;
	readonly absent: boolean;
	/** False when the pass stopped before the end of the window, so a missing step proves nothing yet. */
	readonly caughtUp: boolean;
}

/** How far a trigger's fold has read over events that can no longer change. */
interface Checkpoint {
	readonly after: string;
	readonly matched: number;
	readonly startedAt: number | null;
}

function names(event: SubstrateEvent, subject: string): boolean {
	return subject === event.kind || subject === event.payload["action"] || subject === `${EVENT_SUBJECT_PREFIX}${event.kind}`;
}

function stepMatches(step: EventPattern["steps"][number], event: SubstrateEvent): boolean {
	if (!names(event, step.subject)) return false;
	const fields: Readonly<Record<string, unknown>> = { ...event, ...event.payload };
	return Object.entries(step.match).every(([field, value]) => String(fields[field]) === value);
}

/**
 * Folds the ledger in time order since the trigger was armed; the same answer whether the events were observed live or
 * missed. `checkpoints` keeps the settled part of the fold, so a busy graph is read once and its first steps never drop
 * out; after a restart the fold starts again from `armedAt`.
 */
async function progress(context: ServerContext, record: FeatureRecord<TriggerData>, checkpoints: Map<string, Checkpoint>): Promise<Progress> {
	const { data, key } = record;
	const { correlationId } = data.state;
	const { steps, absent, withinSeconds } = data.pattern;
	const now = context.deps.now().getTime();
	const saved = checkpoints.get(key);
	let after = saved?.after;
	let matched = saved?.matched ?? 0;
	let startedAt = saved?.startedAt ?? null;
	let settled = true;
	const found = (completed: boolean, absentSeen: boolean, caughtUp = true): Progress => ({ matched, startedAt, completed, absent: absentSeen, caughtUp });
	for (let pages = 0; pages < PAGES_PER_PASS; pages += 1) {
		const page = await context.deps.substrate.queryEvents({
			...(data.scope === "graph" ? { graph_id: correlationId } : { session_id: correlationId }),
			since: data.armedAt,
			order: "asc",
			limit: PAGE,
			include_payload: true,
			...(after === undefined ? {} : { after }),
		});
		if (page.error !== undefined) throw new Error(`the ledger could not be read: ${page.error}`);
		for (const event of page.events as readonly SubstrateEvent[]) {
			const at = Date.parse(event.ts);
			if (at > now || (startedAt !== null && at > startedAt + withinSeconds * 1000)) return found(false, false);
			settled &&= at <= now - SETTLE_MS;
			if (startedAt !== null && absent !== undefined && names(event, absent)) return found(false, true);
			const step = steps[matched];
			if (step !== undefined && stepMatches(step, event)) {
				startedAt ??= at;
				matched += 1;
				if (matched === steps.length) return found(true, false);
			}
			if (settled) checkpoints.set(key, { after: `${event.ts}|${event.id}`, matched, startedAt });
		}
		if (!page.truncated || page.next_cursor === undefined) return found(false, false);
		after = page.next_cursor;
	}
	return found(false, false, false);
}

/** Tells the owner, and no one else: a ledger note addressed to it, and a room post on a graph so a live session wakes. */
async function wake(context: ActionContext<TriggerData, unknown> & { readonly moved: FeatureRecord<TriggerData> }): Promise<void> {
	const { moved, deps } = context;
	const { pattern, scope, state } = moved.data;
	const words = `trigger ${pattern.patternId} ${moved.state === "fired" ? "fired" : `timed out after step ${state.matchedStep} of ${pattern.steps.length}`}`;
	await deps.substrate.emit(
		{
			surface: "substrate",
			kind: "note",
			session_id: "events:trigger",
			...(scope === "graph" ? { graph_id: state.correlationId } : {}),
			summary: `${words} (for ${moved.owner})`,
			payload: { action: WAKE_ACTION, target: moved.owner, pattern_id: pattern.patternId, correlation_id: state.correlationId, outcome: moved.state },
			idempotency_key: `wake:${digest([moved.key, moved.state])}`,
		},
		{ writer: "server" },
	);
	// The note above is the durable notice; a room that is off or closed answers a status and nothing more is owed.
	if (scope === "graph") await deps.substrate.roomPost("substrate", { graph_id: state.correlationId, to: moved.owner, text: words });
}

export function triggerModule(): FeatureModule {
	const checkpoints = new Map<string, Checkpoint>();
	const fold = (context: ServerContext, record: FeatureRecord<TriggerData>): Promise<Progress> => progress(context, record, checkpoints);
	const advance = async (context: ServerContext, record: FeatureRecord<TriggerData>): Promise<void> => {
		let { state } = record;
		if (state === "armed") {
			if (!(await context.features.act(TRIGGER, record.key, "start")).ok) return;
			state = "matching";
		}
		for (const move of ["absent", "fire", "time_out"]) {
			if ((await context.features.act(TRIGGER, record.key, move)).ok) {
				checkpoints.delete(record.key);
				return;
			}
		}
	};
	const open = (context: ServerContext) => walkRecords<TriggerData>(context, TRIGGER, { state: ["armed", "matching"] });
	const matchedSoFar = async (context: ActionContext<TriggerData, unknown>): Promise<TriggerData> => {
		const found = await fold(context, context.record);
		return { ...context.record.data, state: { ...context.record.data.state, matchedStep: found.matched } };
	};

	return feature<TriggerData>({
		id: TRIGGER,
		create: creation<TriggerData, TriggerInput>({
			role: "surface",
			input: triggerInput,
			key: (input) => `${input.patternId}:${input.correlationId}`,
			data: ({ input, deps }) => {
				const { patternId, correlationId, scope, steps, withinSeconds, absent } = input;
				const armedAt = deps.now();
				return {
					pattern: { patternId, steps, withinSeconds, ...(absent === undefined ? {} : { absent }) },
					scope,
					state: { patternId, correlationId, matchedStep: 0, deadline: new Date(armedAt.getTime() + withinSeconds * 1000).toISOString() },
					armedAt: armedAt.toISOString(),
				};
			},
		}),
		actions: {
			start: action<TriggerData, unknown>({
				from: ["armed"],
				to: "matching",
				role: "server",
				input: NONE,
				guard: async (context) => ((await fold(context, context.record)).startedAt === null ? "the first step has not been seen" : null),
				data: async (context) => {
					const { data } = context.record;
					const found = await fold(context, context.record);
					const startedAt = found.startedAt ?? context.deps.now().getTime();
					return { ...data, state: { ...data.state, matchedStep: found.matched, deadline: new Date(startedAt + data.pattern.withinSeconds * 1000).toISOString() } };
				},
			}),
			fire: action<TriggerData, unknown>({
				from: ["matching"],
				to: "fired",
				role: "server",
				input: NONE,
				guard: async (context) => ((await fold(context, context.record)).completed ? null : "the last step has not matched inside the window"),
				data: matchedSoFar,
				effect: wake,
				event: "events.trigger.fired",
			}),
			time_out: action<TriggerData, unknown>({
				from: ["matching"],
				to: "timed_out",
				role: "server",
				input: NONE,
				guard: async (context) => {
					if (context.deps.now().getTime() <= Date.parse(context.record.data.state.deadline)) return "the window is still open";
					const found = await fold(context, context.record);
					if (!found.caughtUp) return "the ledger is not yet read to the end of the window";
					return found.completed || found.absent ? "the pattern resolved inside the window" : null;
				},
				data: matchedSoFar,
				effect: wake,
				event: "events.trigger.timed_out",
			}),
			absent: action<TriggerData, unknown>({
				from: ["matching"],
				to: "cancelled",
				role: "server",
				input: NONE,
				guard: async (context) => ((await fold(context, context.record)).absent ? null : "the event that must stay absent has not appeared"),
				data: matchedSoFar,
			}),
			withdraw: action<TriggerData, unknown>({ from: ["armed"], to: "cancelled", role: "owner", input: NONE }),
		},
		observe: {
			wants: (event) => event.graph_id !== null || event.session_id !== null,
			handle: async (event, context) => {
				for await (const record of open(context)) {
					if (record.data.state.correlationId === (record.data.scope === "graph" ? event.graph_id : event.session_id)) await advance(context, record);
				}
			},
		},
		// After a restart this is what replays the events nobody observed.
		sweep: {
			everySeconds: 30,
			run: async (context) => {
				for await (const record of open(context)) await advance(context, record);
			},
		},
	});
}
