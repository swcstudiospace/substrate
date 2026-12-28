/** CF-OBSERVABILITY-12: a series budget per metric. Past it, new series fold into one "other" series and totals are kept. */
import { z } from "zod";
import type { ObsCardinalityBreach, ObsCardinalityBudget } from "../../catalogue/observability.ts";
import { action, creation, feature, query, type ActionContext, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { NAME, NO_INPUT, recordKey } from "./shared.ts";

const CARDINALITY = "CF-OBSERVABILITY-12";
export const OTHER = "_other";

export interface CardinalityData extends ObsCardinalityBudget {
	readonly warnRatio: number;
	readonly holdSeconds: number;
	/** A series not recorded for this long no longer counts. */
	readonly windowSeconds: number;
	readonly restoredAt?: string;
	readonly breach?: ObsCardinalityBreach;
}

type Labels = Record<string, string | number | boolean>;

interface Series {
	readonly labels: Labels;
	value: number;
	at: number;
}

const seriesKey = (labels: Labels): string => JSON.stringify(Object.entries(labels).sort(([a], [b]) => a.localeCompare(b)));

class Counting {
	/** Series emitted with their own labels, at most the budget. */
	private readonly admitted = new Map<string, Series>();
	/** Every distinct series asked for lately, admitted or not: what the budget is judged against. */
	private readonly demand = new Map<string, number>();
	private readonly folded = new Map<string, Series>();

	record(budget: CardinalityData, limiting: boolean, labels: Labels, value: number, now: number): Labels {
		this.prune(now - budget.windowSeconds * 1000);
		const key = seriesKey(labels);
		if (this.demand.has(key) || this.demand.size < budget.maxSeries * 4) this.demand.set(key, now);
		const held = this.admitted.get(key);
		if (held) {
			held.value += value;
			held.at = now;
			return labels;
		}
		if (!limiting && this.admitted.size < budget.maxSeries) {
			this.admitted.set(key, { labels, value, at: now });
			return labels;
		}
		const emitted = { ...labels };
		for (const label of budget.guardedLabels) if (label in emitted) emitted[label] = OTHER;
		const otherKey = seriesKey(emitted);
		const other = this.folded.get(otherKey);
		if (other) other.value += value;
		else this.folded.set(otherKey, { labels: emitted, value, at: now });
		return emitted;
	}

	private prune(before: number): void {
		for (const [key, at] of this.demand) if (at < before) this.demand.delete(key);
		for (const [key, series] of this.admitted) {
			if (series.at >= before) continue;
			// A counter total survives its series: it moves into the fold.
			const emitted = this.folded.get(OTHER);
			if (emitted) emitted.value += series.value;
			else this.folded.set(OTHER, { labels: {}, value: series.value, at: series.at });
			this.admitted.delete(key);
		}
	}

	series(budget: CardinalityData, now: number): number {
		this.prune(now - budget.windowSeconds * 1000);
		return this.demand.size;
	}

	totals(): Array<{ labels: Labels; value: number }> {
		return [...this.admitted.values(), ...this.folded.values()].map(({ labels, value }) => ({ labels, value }));
	}
}

const cardinalityCreate = z.object({
	metric: NAME,
	maxSeries: z.number().int().min(1).max(10_000),
	guardedLabels: z.array(NAME).min(1).max(8),
	warnRatio: z.number().gt(0).lt(1).default(0.8),
	holdSeconds: z.number().int().min(1).max(86_400).default(900),
	windowSeconds: z.number().int().min(1).max(86_400).default(3600),
});

const recordInput = z.object({
	key: z.string().min(1).max(256),
	labels: z.record(NAME, z.string().max(512)).refine((labels) => Object.keys(labels).length <= 16, "at most 16 labels"),
	value: z.number().min(0).default(1),
});

export interface Cardinality {
	readonly module: FeatureModule;
	/**
	 * The record path for the server's own metrics: the labels to emit one sample of `metric` under. Judged against the
	 * budgets the last sweep or create read; with none the labels are unchanged. Never throws.
	 */
	readonly guard: (metric: string, labels: Labels, value: number) => Labels;
}

interface Budget {
	readonly key: string;
	readonly data: CardinalityData;
	readonly limiting: boolean;
}

const isLimiting = (state: string): boolean => state === "limiting" || state === "restored";

export function cardinality(): Cardinality {
	/** The tightest budget per metric. */
	let budgets = new Map<string, Budget>();
	let clock = (): Date => new Date();
	const counts = new Map<string, Counting>();
	const counting = (key: string): Counting => {
		let held = counts.get(key);
		if (!held) {
			held = new Counting();
			counts.set(key, held);
		}
		return held;
	};
	type Context = ActionContext<CardinalityData, unknown>;
	const seriesOf = (context: Context): number => counting(context.record.key).series(context.record.data, context.deps.now().getTime());
	const nearing = (context: Context): boolean => seriesOf(context) >= context.record.data.warnRatio * context.record.data.maxSeries;
	const breach = (context: Context): CardinalityData => ({
		...context.record.data,
		breach: { metric: context.record.data.metric, label: context.record.data.guardedLabels.join(",").slice(0, 120), series: seriesOf(context), action: "aggregate" },
	});

	async function refresh(context: ServerContext): Promise<void> {
		const next = new Map<string, Budget>();
		for (const { key, data, state } of await context.features.list<CardinalityData>(CARDINALITY, { limit: 200 })) {
			const held = next.get(data.metric);
			if (held === undefined || data.maxSeries < held.data.maxSeries) next.set(data.metric, { key, data, limiting: isLimiting(state) });
		}
		budgets = next;
		clock = context.deps.now;
	}

	const guard: Cardinality["guard"] = (metric, labels, value) => {
		const budget = budgets.get(metric);
		return budget === undefined ? labels : counting(budget.key).record(budget.data, budget.limiting, labels, value, clock().getTime());
	};

	const module = feature<CardinalityData>({
		id: CARDINALITY,
		create: creation({
			role: "operator",
			input: cardinalityCreate,
			key: (input) => recordKey(input.metric, input.windowSeconds),
			data: ({ input }) => ({ ...input }),
			effect: refresh,
		}),
		actions: {
			warn: action({
				from: ["within"],
				to: "nearing",
				role: "operator",
				input: NO_INPUT,
				guard: (context: Context) => (nearing(context) ? null : "series are under the warning ratio"),
			}),
			limit: action({
				from: ["nearing"],
				to: "limiting",
				role: "operator",
				input: NO_INPUT,
				guard: (context: Context) => (seriesOf(context) > context.record.data.maxSeries ? null : "the budget is not exceeded"),
				data: breach,
				event: "alert.cardinality",
			}),
			restore: action({
				from: ["limiting"],
				to: "restored",
				role: "operator",
				input: NO_INPUT,
				guard: (context: Context) => (nearing(context) ? "series are still over the warning ratio" : null),
				data: (context) => ({ ...context.record.data, restoredAt: context.deps.now().toISOString() }),
			}),
			relax: action({
				from: ["restored"],
				to: "within",
				role: "operator",
				input: NO_INPUT,
				guard: (context: Context) => {
					const { restoredAt, holdSeconds } = context.record.data;
					return restoredAt !== undefined && context.deps.now().getTime() - Date.parse(restoredAt) >= holdSeconds * 1000 ? null : "the hold period has not passed";
				},
			}),
		},
		queries: {
			/** The labels to emit one sample under. It counts against the server's budget, so only an operator may feed it. */
			record: query({
				role: "operator",
				input: recordInput,
				run: async (context) => {
					const { key, labels, value } = context.input;
					let record: FeatureRecord<CardinalityData> | null;
					try {
						record = await context.features.get<CardinalityData>(CARDINALITY, key);
					} catch {
						record = null;
					}
					// Counting failed or no budget exists: the labels go out unchanged.
					if (record === null) return { labels };
					return { labels: counting(key).record(record.data, isLimiting(record.state), labels, value, context.deps.now().getTime()) };
				},
			}),
			totals: query({
				role: "surface",
				input: z.object({ key: z.string().min(1).max(256) }),
				run: async (context) => ({ series: counting(context.input.key).totals() }),
			}),
		},
		sweep: {
			everySeconds: 30,
			run: async (context) => {
				const records = await context.features.list(CARDINALITY, { limit: 200 });
				for (const [state, name] of [["within", "warn"], ["nearing", "limit"], ["limiting", "restore"], ["restored", "relax"]] as const) {
					for (const record of records) if (record.state === state) await context.features.act(CARDINALITY, record.key, name);
				}
				await refresh(context);
			},
		},
	});
	return { module, guard };
}

/** The process's series budgets: `createObservability` guards the server's metrics with them. */
export const METRIC_CARDINALITY: Cardinality = cardinality();
