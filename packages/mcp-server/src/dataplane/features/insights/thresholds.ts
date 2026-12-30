/** CF-INSIGHTS-03: a rule over a watch's snapshots. What cannot be evaluated is unknown, never cleared. */
import { z } from "zod";
import type { InsightThresholdBreach, InsightThresholdRule } from "../../catalogue/insights.ts";
import { action, creation, feature, type FeatureModule, type FeatureRecord, type ServerContext, walkRecords } from "../../engine/types.ts";
import type { InsightsPorts } from "./ports.ts";
import { definedArgs, InsightArguments, insightRefusal, iso, NONE, nowMs, sha, WATCH, watchKey } from "./shared.ts";
import type { HistoryEntry, WatchData } from "./watch.ts";

export const THRESHOLD = "CF-INSIGHTS-03";

export interface ThresholdData {
	readonly rule: InsightThresholdRule;
	readonly watchKey: string;
	readonly breach: InsightThresholdBreach | null;
}

const create = z.strictObject({
	insightId: z.string().regex(/^[a-z0-9-]{1,64}$/),
	args: InsightArguments.default({}),
	column: z.string().min(1).max(100),
	comparator: z.enum(["gt", "lt", "eq", "rows_gt"]),
	threshold: z.number(),
	consecutive: z.number().int().min(1).max(20).default(1),
});

type Verdict = "breach" | "calm" | "unevaluable" | "inconclusive";

const compare = (rule: InsightThresholdRule, value: number): boolean =>
	rule.comparator === "lt" ? value < rule.threshold : rule.comparator === "eq" ? value === rule.threshold : value > rule.threshold;

function judge(rule: InsightThresholdRule, entry: HistoryEntry): { verdict: Verdict; matched: number; observed: number } {
	const none = { matched: 0, observed: 0 };
	if (entry.state === "unavailable" || (rule.comparator !== "rows_gt" && !entry.columns.includes(rule.column))) return { verdict: "unevaluable", ...none };
	const values = rule.comparator === "rows_gt" ? [entry.rowCount] : (entry.values[rule.column] ?? []);
	const matching = values.filter((value) => compare(rule, value));
	if (matching.length > 0) {
		const observed = rule.comparator === "lt" ? Math.min(...matching) : Math.max(...matching);
		return { verdict: "breach", matched: rule.comparator === "rows_gt" ? entry.rowCount : matching.length, observed };
	}
	return { verdict: entry.complete ? "calm" : "inconclusive", ...none };
}

/** The newest snapshot taken since the rule was made, and how many in a row up to it breach. */
async function reading(context: ServerContext, record: FeatureRecord<ThresholdData>): Promise<{ verdict: Verdict; matched: number; observed: number; streak: number } | null> {
	const watch = await context.features.get<WatchData>(WATCH, record.data.watchKey);
	const history = watch?.data.history.filter((entry) => entry.takenAt >= record.createdAt) ?? [];
	const newest = history.at(-1);
	if (newest === undefined) return null;
	let streak = 0;
	while (streak < history.length) {
		const entry = history[history.length - 1 - streak];
		if (entry === undefined || judge(record.data.rule, entry).verdict !== "breach") break;
		streak += 1;
	}
	return { ...judge(record.data.rule, newest), streak };
}

const MOVES: Readonly<Record<string, readonly string[]>> = {
	armed: ["breach", "unevaluable"],
	pending: ["fire", "withdraw"],
	firing: ["clear"],
	unknown: ["evaluable"],
};

export async function evaluateRules(context: ServerContext, key: string): Promise<void> {
	for await (const record of walkRecords<ThresholdData>(context, THRESHOLD, { keyPrefix: `${key}|`, state: Object.keys(MOVES) })) await evaluate(context, record);
}

/** Moves one rule as far as its newest snapshot takes it. */
async function evaluate(context: ServerContext, record: FeatureRecord<ThresholdData>): Promise<void> {
	let state = record.state;
	for (let hop = 0; hop < 3; hop += 1) {
		let moved: string | null = null;
		for (const move of MOVES[state] ?? []) {
			const outcome = await context.features.act(THRESHOLD, record.key, move);
			if (outcome.ok && !outcome.replayed) {
				moved = outcome.record.state;
				break;
			}
		}
		// `firing` and `armed` after a calm snapshot have nothing further to do.
		if (moved === null || moved === "firing" || (moved === "armed" && state !== "unknown")) return;
		state = moved;
	}
}

export function thresholdModule(ports: InsightsPorts): FeatureModule {
	const move = (from: readonly string[], to: string, wanted: (verdict: Verdict) => boolean, event?: string) =>
		action<ThresholdData, unknown>({
			from,
			to,
			role: "server",
			input: NONE,
			guard: async (context) => {
				const now = await reading(context, context.record);
				return now !== null && wanted(now.verdict) ? null : "the newest snapshot does not support this move";
			},
			...(event === undefined ? {} : { event }),
		});
	return feature<ThresholdData>({
		id: THRESHOLD,
		create: creation<ThresholdData, z.infer<typeof create>>({
			role: "surface",
			input: create,
			key: (input, actor) => `${watchKey(actor.surface, input.insightId, definedArgs(input.args))}|${sha(JSON.stringify([input.column, input.comparator, input.threshold]))}`,
			repo: (input) => input.args.repo,
			guard: async ({ input, actor, deps, features }) => {
				const refused = insightRefusal(deps, ports, actor.surface, input.insightId, input.args.repo, actor.isOperator);
				if (refused !== null) return refused;
				const watch = await features.get(WATCH, watchKey(actor.surface, input.insightId, definedArgs(input.args)));
				return watch === null || watch.state === "retired" ? "watch the insight with these arguments first (CF-INSIGHTS-01)" : null;
			},
			data: ({ input, actor }) => {
				const { args, ...rest } = input;
				return { rule: { ...rest, args: definedArgs(args) }, watchKey: watchKey(actor.surface, input.insightId, definedArgs(args)), breach: null };
			},
		}),
		actions: {
			breach: move(["armed"], "pending", (verdict) => verdict === "breach"),
			fire: action<ThresholdData, unknown>({
				from: ["pending"],
				to: "firing",
				role: "server",
				input: NONE,
				guard: async (context) => {
					const now = await reading(context, context.record);
					return now?.verdict === "breach" && now.streak >= context.record.data.rule.consecutive ? null : "not enough consecutive breaching snapshots";
				},
				data: async (context) => {
					const now = await reading(context, context.record);
					return { ...context.record.data, breach: { ruleKey: context.record.key, matchedRows: now?.matched ?? 0, observed: now?.observed ?? 0, streak: now?.streak ?? 0, openedAt: iso(nowMs(context)) } };
				},
				event: "insights.threshold.fired",
			}),
			withdraw: move(["pending"], "armed", (verdict) => verdict === "calm"),
			clear: move(["firing"], "armed", (verdict) => verdict === "calm", "insights.threshold.cleared"),
			unevaluable: move(["armed"], "unknown", (verdict) => verdict === "unevaluable", "insights.threshold.unevaluable"),
			evaluable: move(["unknown"], "armed", (verdict) => verdict !== "unevaluable"),
			retire: action<ThresholdData, unknown>({ from: ["armed"], to: "retired", role: "owner", input: NONE }),
		},
		sweep: {
			everySeconds: 120,
			run: async (context) => {
				for await (const record of walkRecords<ThresholdData>(context, THRESHOLD, { state: Object.keys(MOVES) })) await evaluate(context, record);
			},
		},
	});
}
