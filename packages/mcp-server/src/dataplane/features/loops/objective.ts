/**
 * CF-LOOPS-06: a stored target for an estate indicator, judged over samples. Objectives are records keyed `o|…`; each sample is its own record keyed by its
 * hour slot (`s|…`), born in the terminal state, so two instances sampling one slot count once.
 */
import { z } from "zod";
import { foldLoopHealth, type LoopHealth, rollupEstate, type UsageSample, usageSampleOf } from "../../../loop-health.ts";
import { stampedTransitions } from "../../../loop-state-as-of.ts";
import type { LoopObjective, LoopObjectiveSample } from "../../catalogue/loops.ts";
import { action, type ActionContext, creation, feature, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { eachRecord, FOLD_MAX, isoNow, ledgerAll, None, recordsOf, RepoInput, sha } from "./shared.ts";

export const OBJECTIVE = "CF-LOOPS-06";
export const SAMPLE_SECONDS = 3600;
export const WARN_RATIO = 0.5;
/** Loops judged by one sample, newest first. */
const LOOPS_PER_SAMPLE = 200;
/** The most graphs one recent-graphs read returns. */
const RECENT_MAX = 500;

type ObjectiveData = LoopObjective | LoopObjectiveSample;
const definition = z.strictObject({
	kind: z.literal("objective").default("objective"),
	repo: RepoInput,
	indicator: z.enum(["convergence_rate", "gate_pass_rate", "cost_per_landed_node"]),
	target: z.number().min(0).max(1e6),
	windowDays: z.number().int().min(1).max(90),
	errorBudget: z.number().gt(0).max(1),
});
const sample = z.strictObject({ kind: z.literal("sample"), repo: RepoInput, objective: z.string().max(200), slot: z.number().int(), value: z.number().nullable(), loopsJudged: z.number().int(), loopsSkipped: z.number().int() });
const either = z.union([sample, definition]);

const samplePrefix = (key: string): string => `s|${sha(key).slice(0, 32)}|`;

/** The newest loops touched since `sinceMs`, of one repository when the objective names one: filtered before the cap, so a quiet repository is not crowded out. */
async function loopsSince(context: ServerContext, repo: string | null, sinceMs: number): Promise<readonly { graph_id: string; repo: string | null }[]> {
	const index = context.deps.substrate.index;
	if (index === null) throw new Error("the index is not configured");
	const sql = context.deps.sql;
	if (repo !== null && sql !== null) return (await sql`select graph_id, repo from graph_index where lower(repo) = ${repo.toLowerCase()} and updated >= ${new Date(sinceMs)} order by updated desc limit ${LOOPS_PER_SAMPLE}`) as { graph_id: string; repo: string | null }[];
	const recent = await index.recentGraphs(sinceMs, repo === null ? LOOPS_PER_SAMPLE : RECENT_MAX);
	return repo === null ? recent : recent.filter((graph) => graph.repo?.toLowerCase() === repo.toLowerCase()).slice(0, LOOPS_PER_SAMPLE);
}

/** The indicator over the loops of the scope touched in the last day, or a missing value. */
async function takeSample(context: ServerContext, objective: LoopObjective): Promise<LoopObjectiveSample> {
	const at = isoNow(context);
	const healths: LoopHealth[] = [];
	let skipped = 0;
	try {
		for (const graph of await loopsSince(context, objective.repo, context.deps.now().getTime() - 86_400_000)) {
			const events = await ledgerAll(context.deps, { graph_id: graph.graph_id });
			if (events.length >= FOLD_MAX) {
				skipped += 1;
				continue;
			}
			const transitions = stampedTransitions(events.map((event) => ({ ...event, ts: Date.parse(event.ts) })), null).events;
			const usage: UsageSample[] = events.flatMap((event) => usageSampleOf(event) ?? []);
			healths.push(foldLoopHealth(graph.graph_id, transitions, usage, context.deps.now().getTime(), context.deps.config.loopHealth.policy));
		}
	} catch {
		return { at, value: null, loopsJudged: 0, loopsSkipped: skipped };
	}
	const value = rollupEstate(healths)[objective.indicator];
	return { at, value, loopsJudged: value === null ? 0 : healths.length, loopsSkipped: skipped };
}

export interface Burn {
	readonly burned: number;
	/** Whether the newest judged sample met the target; null with no judged sample in the window. */
	readonly latestMet: boolean | null;
	readonly missed: number;
}

async function burnOf(context: ServerContext, record: FeatureRecord<ObjectiveData>): Promise<Burn> {
	const objective = record.data as LoopObjective;
	const since = context.deps.now().getTime() - objective.windowDays * 86_400_000;
	const samples = (await recordsOf<LoopObjectiveSample>(context, OBJECTIVE, { keyPrefix: samplePrefix(record.key) }))
		.map((entry) => entry.data)
		.filter((entry) => Date.parse(entry.at) > since && entry.value !== null)
		.sort((a, b) => a.at.localeCompare(b.at));
	const lower = objective.indicator === "cost_per_landed_node";
	const met = (value: number): boolean => (lower ? value <= objective.target : value >= objective.target);
	const missed = samples.filter((entry) => !met(entry.value as number)).length;
	const last = samples.at(-1);
	const slots = (objective.windowDays * 86_400) / SAMPLE_SECONDS;
	return { burned: missed / (objective.errorBudget * slots), latestMet: last === undefined ? null : met(last.value as number), missed };
}

type Move = ActionContext<ObjectiveData, unknown>;
const burned = async (context: Move): Promise<ObjectiveData> => ({ ...(context.record.data as LoopObjective), burned: (await burnOf(context, context.record)).burned });
const whenBurn =
	(test: (burn: Burn, state: string) => boolean, problem: string) =>
	async (context: Move): Promise<string | null> =>
		test(await burnOf(context, context.record), context.record.state) ? null : problem;
const move = (from: readonly string[], to: string, test: (burn: Burn, state: string) => boolean, problem: string, event?: string) =>
	action<ObjectiveData, z.output<typeof None>>({ from, to, role: "server", input: None, guard: whenBurn(test, problem), data: burned, ...(event === undefined ? {} : { event }) });

async function evaluate(context: ServerContext, record: FeatureRecord<ObjectiveData>): Promise<void> {
	const burn = await burnOf(context, record);
	if (burn.latestMet === null) return;
	const name =
		record.state === "draft" ? (burn.latestMet ? "meet" : "burn")
		: record.state === "meeting" ? "burn"
		: record.state === "burning" ? (burn.burned >= 1 ? "breach" : "recover")
		: "recover";
	await context.features.act(OBJECTIVE, record.key, name, {});
}

/** Samples the current slot of one objective (once, whoever gets there first) and moves it. */
export async function sampleObjective(context: ServerContext, record: FeatureRecord<ObjectiveData>): Promise<void> {
	const objective = record.data as LoopObjective;
	const slot = Math.floor(context.deps.now().getTime() / (SAMPLE_SECONDS * 1000));
	if ((await context.features.get(OBJECTIVE, `${samplePrefix(record.key)}${slot}`)) === null) {
		const taken = await takeSample(context, objective);
		await context.features.create(OBJECTIVE, { kind: "sample", repo: objective.repo, objective: record.key, slot, value: taken.value, loopsJudged: taken.loopsJudged, loopsSkipped: taken.loopsSkipped });
	}
	await evaluate(context, record);
}

export const objectiveModule = feature<ObjectiveData>({
	id: OBJECTIVE,
	read: "surface",
	create: creation<ObjectiveData, z.output<typeof either>>({
		role: "operator",
		input: either,
		key: (input) => (input.kind === "sample" ? `${samplePrefix(input.objective)}${input.slot}` : `o|${sha(input.repo, input.indicator, input.windowDays)}`),
		repo: (input) => input.repo,
		state: ({ input }) => (input.kind === "sample" ? "retired" : "draft"),
		guard: ({ input, actor }) => (input.kind === "sample" && !actor.isServer ? "only the server writes samples" : null),
		data: ({ input, ...context }) => {
			if (input.kind === "sample") return { at: isoNow(context), value: input.value, loopsJudged: input.loopsJudged, loopsSkipped: input.loopsSkipped };
			const { kind: _kind, ...objective } = input;
			return { ...objective, burned: 0 };
		},
	}),
	actions: {
		meet: move(["draft"], "meeting", (burn) => burn.latestMet === true, "the first judged sample misses the target"),
		burn: move(["draft", "meeting"], "burning", (burn, state) => burn.latestMet === false && (state === "draft" || burn.burned >= WARN_RATIO), "the window has not consumed enough error budget", "loops.objective.burning"),
		breach: move(["burning"], "breached", (burn) => burn.burned >= 1, "the error budget is not fully consumed", "loops.objective.breached"),
		recover: move(
			["burning", "breached"],
			"meeting",
			(burn, state) => burn.latestMet === true && (state === "breached" ? burn.missed === 0 : burn.burned < WARN_RATIO),
			"the window has not recovered",
			"loops.objective.recovered",
		),
		retire: action<ObjectiveData, z.output<typeof None>>({ from: ["meeting", "burning", "breached"], to: "retired", role: "operator", input: None, event: "loops.objective.retired" }),
	},
	sweep: {
		everySeconds: 600,
		run: (context) =>
			eachRecord<ObjectiveData>(context, OBJECTIVE, { keyPrefix: "o|", state: ["draft", "meeting", "burning", "breached"] }, (record) => sampleObjective(context, record)),
	},
});
