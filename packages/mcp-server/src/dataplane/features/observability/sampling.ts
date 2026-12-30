/** CF-OBSERVABILITY-03: tail based trace sampling. The buffer is the set of records still `buffering`; spans are the ledger's. */
import { shouldSample } from "@substrate/observability";
import { z } from "zod";
import type { SubstrateEvent } from "../../../types.ts";
import type { ObsSamplingDecision, ObsSamplingRule } from "../../catalogue/observability.ts";
import { action, creation, feature, query, type ActionContext, type FeatureDeps, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import { HISTORY_MAX, ID, LEDGER_DOWN, NAME, NO_INPUT, numeric, outcomeOf, readAll } from "./shared.ts";

const SAMPLING = "CF-OBSERVABILITY-03";
export const BUFFER_CAPACITY = 256;
/** Span references one record keeps; the decision's count covers all of them. */
const MAX_SPANS = 1000;

export const DEFAULT_SAMPLING_RULES: readonly ObsSamplingRule[] = [
	{ name: "errors", when: "error", keepRatio: 1 },
	{ name: "denied", when: "denied", keepRatio: 1 },
	{ name: "slow", when: "slow", thresholdMs: 5000, keepRatio: 1 },
	{ name: "baseline", when: "baseline", keepRatio: 0.05 },
];

export interface SamplingData {
	readonly traceId: string;
	readonly rootSpanId: string;
	readonly sessionId?: string;
	readonly graphId?: string;
	readonly rules: readonly ObsSamplingRule[];
	readonly waitSeconds: number;
	readonly spans: ReadonlyArray<{ readonly spanId: string; readonly eventId: string }>;
	readonly decision?: ObsSamplingDecision;
}

const rule = z.object({
	name: NAME,
	when: z.enum(["error", "slow", "denied", "baseline"]),
	thresholdMs: z.number().positive().optional(),
	keepRatio: z.number().min(0).max(1),
});

const samplingCreate = z.object({
	traceId: z.string().min(1).max(128),
	rootSpanId: z.string().min(1).max(128),
	sessionId: ID.optional(),
	graphId: ID.optional(),
	rules: z.array(rule).max(16).optional(),
	waitSeconds: z.number().int().min(1).max(3600).default(300),
});

async function spansOf(deps: FeatureDeps, data: SamplingData): Promise<SubstrateEvent[] | null> {
	const read = await readAll(deps, {
		...(data.sessionId === undefined ? {} : { session_id: data.sessionId }),
		...(data.graphId === undefined ? {} : { graph_id: data.graphId }),
	}, HISTORY_MAX);
	// An error may be among the oldest spans, so a trace read in part is not judged.
	return read === null || (read.truncated && (data.sessionId !== undefined || data.graphId !== undefined)) ? null : read.events.filter((event) => event.trace_id === data.traceId);
}

function ruleMatches(candidate: ObsSamplingRule, traceId: string, events: readonly SubstrateEvent[]): boolean {
	if (candidate.when === "baseline") return shouldSample(traceId, candidate.keepRatio);
	const hit = events.some((event) => {
		if (candidate.when === "error") return outcomeOf(event) === "error" || outcomeOf(event) === "failed";
		if (candidate.when === "denied") return outcomeOf(event) === "denied";
		return (numeric(event.payload, "duration_ms") ?? 0) >= (candidate.thresholdMs ?? 5000);
	});
	return hit && shouldSample(traceId, candidate.keepRatio);
}

/** The first rule that keeps the trace, errors and the rest before the baseline; null when none does. */
export function keepingRule(rules: readonly ObsSamplingRule[], traceId: string, events: readonly SubstrateEvent[]): string | null {
	const ordered = [...rules].sort((a, b) => Number(a.when === "baseline") - Number(b.when === "baseline"));
	return ordered.find((candidate) => ruleMatches(candidate, traceId, events))?.name ?? null;
}

const isPriority = (data: SamplingData, events: readonly SubstrateEvent[]): boolean =>
	keepingRule(data.rules.filter((entry) => entry.when !== "baseline"), data.traceId, events) !== null;

/** Which buffered trace gives way: the oldest with only baseline interest, else the oldest. Null under capacity. */
async function evictionVictim(context: ServerContext, capacity: number): Promise<string | null> {
	const buffered = await context.features.list<SamplingData>(SAMPLING, { state: "buffering", limit: 500 });
	if (buffered.length <= capacity) return null;
	const oldest = [...buffered].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
	for (const record of oldest) {
		const events = await spansOf(context.deps, record.data);
		if (events !== null && !isPriority(record.data, events)) return record.key;
	}
	return oldest[0]?.key ?? null;
}

async function evictOverflow(context: ServerContext, capacity: number): Promise<void> {
	// Bounded by the list limit: each pass evicts one trace.
	for (let pass = 0; pass < 500; pass++) {
		const victim = await evictionVictim(context, capacity);
		if (victim === null) return;
		const outcome = await context.features.act(SAMPLING, victim, "evict");
		if (!outcome.ok) return;
	}
}

type Context = ActionContext<SamplingData, unknown>;

async function decide(context: Context, kept: boolean): Promise<SamplingData> {
	const events = (await spansOf(context.deps, context.record.data)) ?? [];
	const { data } = context.record;
	const name = keepingRule(data.rules, data.traceId, events);
	return { ...data, decision: { traceId: data.traceId, kept, rule: name ?? "baseline", spanCount: events.length } };
}

export function samplingModule(capacity: number = BUFFER_CAPACITY): FeatureModule {
	return feature<SamplingData>({
		id: SAMPLING,
		read: "surface",
		create: creation({
			role: "surface",
			input: samplingCreate,
			key: (input) => input.traceId,
			guard: ({ input, actor }) => (input.rules === undefined || actor.isOperator ? null : "sampling rules are operator configuration"),
			data: ({ input }) => ({
				traceId: input.traceId,
				rootSpanId: input.rootSpanId,
				waitSeconds: input.waitSeconds,
				rules: (input.rules as ObsSamplingRule[] | undefined) ?? DEFAULT_SAMPLING_RULES,
				spans: [],
				...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
				...(input.graphId === undefined ? {} : { graphId: input.graphId }),
			}),
			effect: async (context) => evictOverflow(context, capacity),
		}),
		actions: {
			close: action({
				from: ["buffering"],
				to: "deciding",
				role: "operator",
				input: NO_INPUT,
				guard: async (context: Context) => {
					const events = await spansOf(context.deps, context.record.data);
					if (events === null) return LEDGER_DOWN;
					const ended = events.some((event) => event.span_id === context.record.data.rootSpanId && (event.kind === "session.end" || outcomeOf(event) !== undefined));
					const waited = context.deps.now().getTime() - Date.parse(context.record.createdAt) >= context.record.data.waitSeconds * 1000;
					return ended || waited ? null : "the root span has not ended and the wait limit has not passed";
				},
				data: async (context) => {
					const events = (await spansOf(context.deps, context.record.data)) ?? [];
					return { ...context.record.data, spans: events.slice(0, MAX_SPANS).map((event) => ({ spanId: event.span_id ?? event.id, eventId: event.id })) };
				},
			}),
			keep: action({
				from: ["deciding"],
				to: "kept",
				role: "operator",
				input: NO_INPUT,
				guard: async (context: Context) => {
					const events = await spansOf(context.deps, context.record.data);
					if (events === null) return LEDGER_DOWN;
					return keepingRule(context.record.data.rules, context.record.data.traceId, events) === null ? "no rule keeps this trace" : null;
				},
				data: (context) => decide(context, true),
				event: "substrate.trace.sampled",
			}),
			drop: action({
				from: ["deciding"],
				to: "dropped",
				role: "operator",
				input: NO_INPUT,
				guard: async (context: Context) => {
					const events = await spansOf(context.deps, context.record.data);
					if (events === null) return LEDGER_DOWN;
					return keepingRule(context.record.data.rules, context.record.data.traceId, events) === null ? null : "a rule keeps this trace";
				},
				data: (context) => decide(context, false),
				event: "substrate.trace.sampled",
			}),
			evict: action({
				from: ["buffering"],
				to: "dropped",
				role: "server",
				input: NO_INPUT,
				guard: async (context: Context) => ((await evictionVictim(context, capacity)) === context.record.key ? null : "the buffer is not full or another trace gives way first"),
				data: (context) => ({ ...context.record.data, decision: { traceId: context.record.data.traceId, kept: false, rule: "evicted", spanCount: context.record.data.spans.length } }),
				event: "substrate.trace.sampled",
			}),
		},
		queries: {
			stats: query({
				role: "surface",
				input: NO_INPUT,
				run: async (context) => {
					const kept = await context.features.list(SAMPLING, { state: "kept", limit: 500 });
					const dropped = await context.features.list<SamplingData>(SAMPLING, { state: "dropped", limit: 500 });
					return { kept: kept.length, dropped: dropped.length, evicted: dropped.filter((record) => record.data.decision?.rule === "evicted").length };
				},
			}),
		},
		sweep: {
			everySeconds: 15,
			run: async (context) => {
				await evictOverflow(context, capacity);
				for (const record of await context.features.list(SAMPLING, { state: "buffering", limit: 100 })) await context.features.act(SAMPLING, record.key, "close");
				for (const record of await context.features.list(SAMPLING, { state: "deciding", limit: 100 })) {
					const kept = await context.features.act(SAMPLING, record.key, "keep");
					if (!kept.ok) await context.features.act(SAMPLING, record.key, "drop");
				}
			},
		},
	});
}
