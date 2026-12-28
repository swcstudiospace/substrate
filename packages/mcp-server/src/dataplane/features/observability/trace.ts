/** CF-OBSERVABILITY-01 (trace propagation) and -02 (metric exemplars). */
import { LATENCY_BUCKETS_MS, METRIC, parseTraceparent } from "@substrate/observability";
import { z } from "zod";
import type { SubstrateEvent } from "../../../types.ts";
import type { ObsExemplar, ObsExemplarPolicy, ObsTraceCarrier, ObsTraceLink } from "../../catalogue/observability.ts";
import { captureOf } from "../../receipts.ts";
import { action, creation, feature, query, walkRecords, type ActionContext, type FeatureModule } from "../../engine/types.ts";
import { ID, LEDGER_DOWN, NAME, NO_INPUT, findEvent, numeric, readAll, recordKey, sha, text } from "./shared.ts";

const TRACE = "CF-OBSERVABILITY-01";
const EXEMPLAR = "CF-OBSERVABILITY-02";

const TRACE_ID = z.string().regex(/^[0-9a-f]{32}$/);
const SPAN_ID = z.string().regex(/^[0-9a-f]{16}$/);
const ORIGIN = z.enum(["http", "nats", "subagent", "hook"]);

export interface TraceData extends ObsTraceLink {
	readonly origin: ObsTraceCarrier["origin"];
	readonly sessionId?: string;
	readonly carrier?: ObsTraceCarrier;
	/** The event that wrote the carrier, and when. */
	readonly carrierEventId?: string;
	readonly carrierAt?: string;
	readonly childSpanIds: readonly string[];
	/** The trace started in place of the one that broke. */
	readonly replacementTraceId?: string;
}

const traceCreate = z.object({
	traceId: TRACE_ID,
	spanId: SPAN_ID,
	parentSpanId: SPAN_ID.optional(),
	eventId: ID,
	origin: ORIGIN,
	sessionId: ID.optional(),
});

const EVENT_REF = z.object({ eventId: ID });
type TraceContext<I> = ActionContext<TraceData, I>;

const carrierOf = (event: SubstrateEvent) => parseTraceparent(text(event.payload, "traceparent"));
const causedBy = (event: SubstrateEvent): string | undefined => text(event.payload, "causation_id") ?? text(event.payload, "causationId");

/** Events that continue this trace from another span: what "the receiver continues the same trace id" looks like. */
async function receivers(context: TraceContext<unknown>): Promise<SubstrateEvent[] | null> {
	const { data } = context.record;
	// A receiver is never older than the carrier it continues.
	const read = await readAll(context.deps, data.carrierAt === undefined ? {} : { since: data.carrierAt });
	if (read === null) return null;
	return read.events.filter(
		(event) =>
			event.id !== data.carrierEventId &&
			event.id !== data.eventId &&
			event.span_id !== undefined &&
			event.span_id !== data.spanId &&
			(event.trace_id === data.traceId || carrierOf(event)?.traceId === data.traceId),
	);
}

const traceModule = feature<TraceData>({
	id: TRACE,
	read: "surface",
	create: creation({
		role: "surface",
		input: traceCreate,
		key: (input) => recordKey(input.traceId, input.spanId),
		data: ({ input }) => ({ ...withoutUndefined(input), childSpanIds: [] }),
	}),
	actions: {
		propagate: action({
			from: ["started"],
			to: "propagated",
			role: "surface",
			input: z.object({ eventId: ID, origin: ORIGIN }),
			guard: async (context: TraceContext<{ eventId: string; origin: ObsTraceCarrier["origin"] }>) => {
				const event = await findEvent(context.deps, context.input.eventId);
				if (event === null) return LEDGER_DOWN;
				const carrier = event === undefined ? null : carrierOf(event);
				const { traceId, spanId } = context.record.data;
				if (carrier?.traceId !== traceId || carrier.spanId !== spanId) return "no ledger event wrote this span's carrier into a header or child environment";
				return null;
			},
			data: async (context) => {
				const event = await findEvent(context.deps, context.input.eventId);
				const traceparent = (event && text(event.payload, "traceparent")) ?? "";
				return {
					...context.record.data,
					carrierEventId: context.input.eventId,
					...(event ? { carrierAt: event.ts } : {}),
					carrier: { traceparent, origin: context.input.origin },
				};
			},
			event: "substrate.trace.propagated",
		}),
		continue: action({
			from: ["propagated"],
			to: "complete",
			role: "surface",
			input: NO_INPUT,
			guard: async (context: TraceContext<unknown>) => {
				const found = await receivers(context);
				if (found === null) return LEDGER_DOWN;
				return found.length === 0 ? "no receiver has continued this trace id" : null;
			},
			data: async (context) => {
				const found = (await receivers(context)) ?? [];
				return { ...context.record.data, childSpanIds: [...new Set(found.flatMap((event) => event.span_id ?? []))].slice(0, 100) };
			},
		}),
		break: action({
			from: ["propagated"],
			to: "broken",
			role: "surface",
			input: EVENT_REF,
			guard: async (context: TraceContext<{ eventId: string }>) => {
				const event = await findEvent(context.deps, context.input.eventId);
				if (event === null) return LEDGER_DOWN;
				if (event === undefined) return "the receiving event is not in the ledger";
				if (event.id === context.record.data.carrierEventId) return "that event sent the carrier, it did not receive it";
				return carrierOf(event) === null ? null : "the received carrier is well formed";
			},
			data: (context) => ({ ...context.record.data, replacementTraceId: sha(`trace:${context.input.eventId}`).slice(0, 32) }),
			effect: async (context) => {
				const { replacementTraceId, origin } = context.moved.data;
				if (replacementTraceId === undefined) return;
				await context.features.create(TRACE, {
					traceId: replacementTraceId,
					spanId: sha(`span:${context.input.eventId}`).slice(0, 16),
					eventId: context.input.eventId,
					origin,
				});
			},
			event: "substrate.trace.broken",
		}),
		relink: action({
			from: ["broken"],
			to: "complete",
			role: "surface",
			input: EVENT_REF,
			guard: async (context: TraceContext<{ eventId: string }>) => {
				const event = await findEvent(context.deps, context.input.eventId);
				if (event === null) return LEDGER_DOWN;
				const { carrierEventId } = context.record.data;
				return event !== undefined && carrierEventId !== undefined && causedBy(event) === carrierEventId ? null : "the causal envelope of that event does not name the sending event";
			},
			data: async (context) => {
				const event = await findEvent(context.deps, context.input.eventId);
				const child = event?.span_id;
				return child === undefined ? context.record.data : { ...context.record.data, childSpanIds: [child] };
			},
		}),
	},
	queries: {
		trace: query({
			role: "surface",
			input: z.object({ traceId: TRACE_ID }),
			run: async (context) => {
				const read = await readAll(context.deps, {});
				if (read === null) return { traceId: context.input.traceId, known: false, spans: [] };
				const spans = read.events
					.filter((event) => event.trace_id === context.input.traceId && event.span_id !== undefined)
					.map((event) => ({ spanId: event.span_id, eventId: event.id, surface: event.surface }));
				return { traceId: context.input.traceId, known: true, truncated: read.truncated, spans };
			},
		}),
		breaks: query({
			role: "surface",
			input: NO_INPUT,
			run: async (context) => {
				let broken = 0;
				for await (const record of walkRecords<TraceData>(context, TRACE, { state: ["broken", "complete"] })) if (record.data.replacementTraceId !== undefined) broken++;
				return { broken };
			},
		}),
	},
	observe: {
		wants: (event) => event.payload["traceparent"] !== undefined,
		handle: async (event, context) => {
			const carrier = carrierOf(event);
			const open = await context.features.list<TraceData>(TRACE, { state: "propagated", ...(carrier === null ? {} : { keyPrefix: `${carrier.traceId}:` }), limit: 500 });
			for (const record of open) {
				if (event.id === record.data.carrierEventId) continue;
				if (carrier !== null) await context.features.act(TRACE, record.key, "continue");
				else if (causedBy(event) === record.data.carrierEventId) await context.features.act(TRACE, record.key, "break", { eventId: event.id });
			}
		},
	},
});

function withoutUndefined(input: z.infer<typeof traceCreate>): Omit<TraceData, "childSpanIds"> {
	return {
		traceId: input.traceId,
		spanId: input.spanId,
		eventId: input.eventId,
		origin: input.origin,
		...(input.parentSpanId === undefined ? {} : { parentSpanId: input.parentSpanId }),
		...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
	};
}

export interface ExemplarData extends ObsExemplarPolicy {
	readonly bucket: number;
	readonly retentionSeconds: number;
	readonly samples: readonly ObsExemplar[];
	readonly attachedAt?: string;
}

const exemplarCreate = z.object({
	metric: NAME,
	bucket: z.number().refine((value) => LATENCY_BUCKETS_MS.includes(value), "bucket must be a latency bucket boundary"),
	windowSeconds: z.number().int().min(10).max(86_400).default(300),
	perBucket: z.number().int().min(1).max(10).default(3),
	retentionSeconds: z.number().int().min(60).max(2_592_000).default(604_800),
});

/** The slowest traced observations of this bucket inside the window, at most `perBucket`. */
async function sample(context: ActionContext<ExemplarData, unknown>): Promise<ObsExemplar[] | null> {
	const { metric, bucket, windowSeconds, perBucket } = context.record.data;
	const read = await readAll(context.deps, { since: new Date(context.deps.now().getTime() - windowSeconds * 1000).toISOString() });
	if (read === null) return null;
	const floor = LATENCY_BUCKETS_MS[LATENCY_BUCKETS_MS.indexOf(bucket) - 1] ?? -1;
	const found: ObsExemplar[] = [];
	for (const event of read.events) {
		if (metric === METRIC.toolDuration && captureOf(event) === null) continue;
		const value = numeric(event.payload, "duration_ms");
		if (value === undefined || value <= floor || value > bucket || event.trace_id === undefined) continue;
		found.push({ metric, bucket, value, traceId: event.trace_id, eventId: event.id, at: event.ts });
	}
	return found.sort((a, b) => b.value - a.value).slice(0, perBucket);
}

const exemplarModule = feature<ExemplarData>({
	id: EXEMPLAR,
	create: creation({
		role: "operator",
		input: exemplarCreate,
		key: (input) => recordKey(input.metric, input.bucket, input.windowSeconds),
		data: ({ input }) => ({ ...input, samples: [] }),
	}),
	actions: {
		attach: action({
			from: ["collecting"],
			to: "attached",
			role: "operator",
			input: NO_INPUT,
			guard: async (context: ActionContext<ExemplarData, unknown>) => {
				const found = await sample(context);
				if (found === null) return LEDGER_DOWN;
				return found.length === 0 ? "no traced sample fell in this bucket during the window" : null;
			},
			data: async (context) => ({ ...context.record.data, samples: (await sample(context)) ?? [], attachedAt: context.deps.now().toISOString() }),
			event: "substrate.exemplar.attached",
		}),
		expire: action({
			from: ["attached"],
			to: "expired",
			role: "operator",
			input: NO_INPUT,
			guard: (context: ActionContext<ExemplarData, unknown>) => {
				const { samples, retentionSeconds } = context.record.data;
				const newest = Math.max(...samples.map((entry) => Date.parse(entry.at)));
				return context.deps.now().getTime() - newest >= retentionSeconds * 1000 ? null : "the sampled traces have not aged out";
			},
		}),
		reopen: action({
			from: ["expired"],
			to: "collecting",
			role: "operator",
			input: NO_INPUT,
			guard: (context: ActionContext<ExemplarData, unknown>) => {
				const { attachedAt, windowSeconds } = context.record.data;
				return attachedAt === undefined || context.deps.now().getTime() - Date.parse(attachedAt) >= windowSeconds * 1000 ? null : "the attached window has not passed";
			},
			data: (context) => ({ ...context.record.data, samples: [] }),
		}),
	},
	queries: {
		resolve: query({
			role: "surface",
			input: z.object({ key: z.string().min(1).max(256) }),
			run: async (context) => {
				const record = await context.features.get<ExemplarData>(EXEMPLAR, context.input.key);
				const resolved = [];
				for (const entry of record?.data.samples ?? []) {
					const event = await findEvent(context.deps, entry.eventId, { since: entry.at, until: entry.at });
					if (!event) continue;
					// Following an exemplar is a read of the event, so the caller's repository scope applies to it.
					if ((await context.deps.substrate.scopedRepoRefusal("dataplane_query", context.actor.surface, event.repo, false)) !== null) continue;
					resolved.push({ ...entry, event: { id: event.id, kind: event.kind, summary: event.summary, repo: event.repo } });
				}
				return { exemplars: resolved };
			},
		}),
	},
	sweep: {
		everySeconds: 60,
		run: async (context) => {
			for (const [state, name] of [["attached", "expire"], ["expired", "reopen"], ["collecting", "attach"]] as const) {
				for (const record of await context.features.list(EXEMPLAR, { state, limit: 100 })) await context.features.act(EXEMPLAR, record.key, name);
			}
		},
	},
});

export const TRACE_MODULES: readonly FeatureModule[] = [traceModule, exemplarModule];
