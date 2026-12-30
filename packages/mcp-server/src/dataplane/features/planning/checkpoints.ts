/** CF-PLANNING-01: phase step checkpoints kept by the server, with the resume plan a successor reads. */
import { z } from "zod";
import { completionKey, planResume, type CompletionRecord } from "../../../planning/checkpoint.ts";
import type { PlanningStepCompletion } from "../../catalogue/planning.ts";
import { action, creation, feature, query, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { allRecords, announce, digestOf, Empty, RepoName, Sha256Hex } from "./shared.ts";

const ID = "CF-PLANNING-01";
const Step = z.string().max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/);
const Steps = z
	.array(z.strictObject({ step: Step, fileHash: Sha256Hex }))
	.min(1)
	.max(200)
	.refine((steps) => new Set(steps.map((entry) => entry.step)).size === steps.length, "each step appears once");
type Steps = z.infer<typeof Steps>;

/** A run, a completion of one of its steps, or a revision of its declared file hashes. Only runs move. */
export type CheckpointData =
	| { readonly kind: "run"; readonly repo: string; readonly phase: string; readonly graphId?: string; readonly steps: Steps }
	| ({ readonly kind: "completion"; readonly runKey: string } & PlanningStepCompletion)
	| { readonly kind: "revision"; readonly runKey: string; readonly steps: Steps };
type RunData = Extract<CheckpointData, { kind: "run" }>;

const Input = z.discriminatedUnion("kind", [
	z.strictObject({ kind: z.literal("run"), repo: RepoName, phase: Step, graphId: Step.optional(), steps: Steps }),
	z.strictObject({ kind: z.literal("completion"), repo: RepoName, runKey: z.string().min(1).max(256), step: Step, fileHash: Sha256Hex }),
	z.strictObject({ kind: z.literal("revision"), repo: RepoName, runKey: z.string().min(1).max(256), steps: Steps, sequence: z.number().int().min(0).default(0) }),
]);
type Input = z.infer<typeof Input>;

/** A run key shortened for the keys of its completions and revisions. */
const tag = (runKey: string): string => digestOf(runKey).slice(0, 32);
const runPrefix = (repo: string, phase: string): string => `run|${digestOf([repo, phase]).slice(0, 32)}|`;

interface RunView {
	readonly steps: Steps;
	readonly completions: readonly CompletionRecord[];
}

/** The run's declared steps as last revised, and every completion recorded against it. */
async function viewOf(context: ServerContext, run: FeatureRecord<CheckpointData>, data: RunData): Promise<RunView> {
	const revisions = await allRecords<CheckpointData>(context, ID, { keyPrefix: `rev|${tag(run.key)}|` });
	const done = await allRecords<CheckpointData>(context, ID, { keyPrefix: `done|${tag(run.key)}|` });
	const latest = revisions.sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1);
	const completions: CompletionRecord[] = [];
	for (const record of done) {
		if (record.data.kind !== "completion") continue;
		const { phase, step, fileHash, key, completedAt } = record.data;
		completions.push({ phase, step, fileHash, key, recordedAtMs: Date.parse(completedAt) });
	}
	return { steps: latest?.data.kind === "revision" ? latest.data.steps : data.steps, completions };
}

function planOf(phase: string, steps: Steps, completions: readonly CompletionRecord[]) {
	const planned = planResume({ phase, steps, lastCheckpoint: completions });
	if (!planned.ok) throw new Error(`the checkpoint cannot be planned: ${planned.error.code}`);
	return planned.plan;
}

async function progressOf(context: ServerContext, run: FeatureRecord<CheckpointData>) {
	if (run.data.kind !== "run") return null;
	const view = await viewOf(context, run, run.data);
	return planOf(run.data.phase, view.steps, view.completions);
}

/** Moves a run to where its completions put it. */
async function settle(context: ServerContext, key: string): Promise<void> {
	let run = await context.features.get<CheckpointData>(ID, key);
	if (run === null) return;
	const plan = await progressOf(context, run);
	if (plan === null) return;
	if (run.state === "open" && plan.completed.length > 0) {
		const moved = await context.features.act<CheckpointData>(ID, key, "record-first");
		if (moved.ok) run = moved.record;
	}
	if (run.state === "partial" && plan.run.length === 0) await context.features.act(ID, key, "complete");
	else if (run.state === "complete" && plan.run.length > 0) await context.features.act(ID, key, "reopen");
}

async function supersedeOlder(context: ServerContext, run: FeatureRecord<CheckpointData>, data: RunData): Promise<void> {
	for (const other of await allRecords<CheckpointData>(context, ID, { keyPrefix: runPrefix(data.repo, data.phase), state: ["open", "partial", "complete"] })) {
		if (other.key !== run.key && other.createdAt <= run.createdAt) await context.features.act(ID, other.key, "supersede");
	}
}

const runOf = async (context: ServerContext, runKey: string): Promise<FeatureRecord<CheckpointData> | null> => {
	const run = await context.features.get<CheckpointData>(ID, runKey);
	return run?.data.kind === "run" ? run : null;
};

const guardOnPlan =
	(wanted: (done: number, left: number) => boolean, refusal: string) =>
	async (context: ServerContext & { record: FeatureRecord<CheckpointData> }): Promise<string | null> => {
		const plan = await progressOf(context, context.record);
		return plan !== null && wanted(plan.completed.length, plan.run.length) ? null : refusal;
	};

export const checkpoints: FeatureModule = feature<CheckpointData>({
	id: ID,
	read: "surface",
	create: creation<CheckpointData, Input>({
		role: "surface",
		input: Input,
		repo: (input) => input.repo,
		key: (input) => {
			if (input.kind === "run") return `${runPrefix(input.repo, input.phase)}${digestOf(input.steps)}`;
			// The same step and hash is one completion, whoever records it.
			if (input.kind === "completion") return `done|${tag(input.runKey)}|${digestOf([input.step, input.fileHash])}`;
			return `rev|${tag(input.runKey)}|${digestOf(input.steps)}|${input.sequence}`;
		},
		async guard(context) {
			const { input, actor } = context;
			if (input.kind === "run") return null;
			const run = await runOf(context, input.runKey);
			if (run === null || run.repo !== input.repo) return "there is no such run in this repository";
			if (run.state === "superseded") return "a newer run has superseded this one";
			if (input.kind === "revision") return actor.isServer || actor.isOperator || actor.surface === run.owner ? null : "only the run's owner or an operator revises its file hashes";
			return run.data.kind === "run" && run.data.steps.some((entry) => entry.step === input.step) ? null : "the run does not declare this step";
		},
		async data(context) {
			const { input, actor, deps } = context;
			if (input.kind === "run") return { kind: "run", repo: input.repo, phase: input.phase, steps: input.steps, ...(input.graphId === undefined ? {} : { graphId: input.graphId }) };
			if (input.kind === "revision") return { kind: "revision", runKey: input.runKey, steps: input.steps };
			const run = await runOf(context, input.runKey);
			const phase = run?.data.kind === "run" ? run.data.phase : "";
			return {
				kind: "completion",
				runKey: input.runKey,
				key: completionKey({ phase, step: input.step, fileHash: input.fileHash }),
				phase,
				step: input.step,
				fileHash: input.fileHash,
				surface: actor.surface,
				completedAt: deps.now().toISOString(),
			};
		},
		async effect(context) {
			const { record } = context;
			const data = record.data;
			if (data.kind === "run") {
				await announce(context, "planning.checkpoint.opened", record.key, { repo: record.repo, dedupe: record.key });
				await supersedeOlder(context, record, data);
				return;
			}
			if (data.kind === "completion") {
				await announce(context, "planning.checkpoint.step_completed", data.runKey, { repo: record.repo, dedupe: record.key, payload: { step: data.step, surface: data.surface } });
			}
			await settle(context, data.runKey);
		},
	}),
	actions: {
		"record-first": action<CheckpointData, object>({ from: ["open"], to: "partial", role: "server", input: Empty, guard: guardOnPlan((done) => done > 0, "no step has a completion") }),
		complete: action<CheckpointData, object>({
			from: ["partial"],
			to: "complete",
			role: "server",
			input: Empty,
			guard: guardOnPlan((_done, left) => left === 0, "a declared step has no completion for its current file hash"),
			event: "planning.checkpoint.completed",
		}),
		reopen: action<CheckpointData, object>({ from: ["complete"], to: "partial", role: "server", input: Empty, guard: guardOnPlan((_done, left) => left > 0, "every declared step is still complete") }),
		supersede: action<CheckpointData, object>({
			from: ["open", "partial", "complete"],
			to: "superseded",
			role: "server",
			input: Empty,
			async guard(context) {
				const { record } = context;
				if (record.data.kind !== "run") return "only a run is superseded";
				const runs = await allRecords<CheckpointData>(context, ID, { keyPrefix: runPrefix(record.data.repo, record.data.phase) });
				return runs.some((other) => other.key !== record.key && other.createdAt >= record.createdAt) ? null : "no newer run has been opened for this repository and phase";
			},
		}),
	},
	queries: {
		resume: query<{ repo: string; phase: string; steps?: Steps | undefined }>({
			role: "surface",
			input: z.strictObject({ repo: RepoName, phase: Step, steps: Steps.optional() }),
			async run(context) {
				const { repo, phase, steps } = context.input;
				// A store that cannot be read throws: the caller hears `unavailable`, never an empty completed list.
				const runs = await allRecords<CheckpointData>(context, ID, { keyPrefix: runPrefix(repo, phase), state: ["open", "partial", "complete"] });
				const run = runs.sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1);
				if (run === undefined || run.data.kind !== "run") return { found: false };
				const view = await viewOf(context, run, run.data);
				const plan = planOf(phase, steps ?? view.steps, view.completions);
				return { found: true, runKey: run.key, state: run.state, run: plan.run, completed: plan.completed };
			},
		}),
	},
	sweep: {
		everySeconds: 120,
		async run(context) {
			for (const run of await allRecords<CheckpointData>(context, ID, { keyPrefix: "run|", state: ["open", "partial", "complete"] })) await settle(context, run.key);
		},
	},
});
