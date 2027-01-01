/** CF-RECALL-04 and 05: a source mix is trialled and adopted on evidence, and the learned weights can be rolled back. */
import { z } from "zod";
import { RECALL_INTENTS, RECALL_SOURCE_NAMES, staticSourceMix, type RecallIntent, type RecallSourceMix } from "../../../brief-recall-intent.ts";
import { replayRecalls } from "../../../recall-replay.ts";
import type { RecallMixCandidate, RecallMixEvidence, RecallWeightCheckpoint, RecallWeightRevert } from "../../catalogue/recall.ts";
import { action, creation, feature, walkRecords, type FeatureApi, type ServerContext } from "../../engine/types.ts";
import type { EpisodeData } from "./golden.ts";
import { servedSets } from "./served.ts";
import { digest, ports, type RecallArm } from "./shared.ts";

export const MIX = "CF-RECALL-04";
export const CHECKPOINT = "CF-RECALL-05";
export const MIN_JUDGED_RECALLS = 20;
export const CHECKPOINT_RETENTION = 10;
const EPOCH = new Date(0).toISOString();

export interface MixData extends RecallMixCandidate {
	readonly evidence?: RecallMixEvidence;
	readonly promotedAt?: string;
	readonly revertReason?: string;
}

export interface CheckpointData extends Omit<RecallWeightCheckpoint, "intent"> {
	readonly intent: RecallIntent;
	readonly revert?: RecallWeightRevert;
}

const INTENT = z.enum(RECALL_INTENTS);
const WEIGHTS = z.record(z.enum(RECALL_SOURCE_NAMES), z.number().min(0).max(1));

const mixLock = (intent: string): string => `recall-mix:${intent}`;
const weightsLock = (intent: string): string => `recall-weights:${intent}`;

async function replay(context: ServerContext, data: MixData): Promise<RecallMixEvidence> {
	const records: unknown[] = [];
	for await (const record of servedSets(context, ["judged", "sealed"], data.windowStart)) {
		const set = record.data;
		if (set.intent !== data.intent || set.servedAt < data.windowStart || set.servedAt > data.windowEnd) continue;
		const hits = set.items.flatMap((item) => {
			if (Object.keys(item.ranks).length === 0) return [];
			const verdict = set.verdicts[item.key];
			const outcome = verdict === undefined ? {} : { outcome: verdict.outcome === "helpful" || verdict.outcome === "used" ? 1 : 0 };
			return [{ key: item.key, ranks: item.ranks, ...outcome }];
		});
		records.push({ recallId: set.recallId, hits });
	}
	const report = replayRecalls(records, data.baseline, data.weights);
	let goldenRegressions = 0;
	for await (const _ of walkRecords<EpisodeData>(context, "CF-RECALL-03", { state: ["open", "acknowledged"] })) goldenRegressions += 1;
	return { judged: report.hitRate.judged, baselineHitRate: report.hitRate.baseline ?? 0, candidateHitRate: report.hitRate.candidate ?? 0, topChanged: report.topChanged, goldenRegressions };
}

async function openEpisodeSince(context: ServerContext, since: string): Promise<boolean> {
	for await (const record of walkRecords<EpisodeData>(context, "CF-RECALL-03", { state: ["open", "acknowledged"] })) {
		if (record.data.openedAt > since) return true;
	}
	return false;
}

/** The mix a routed search uses for `intent`: the promoted candidate, else null for the built-in static mix. */
export async function promotedMix(api: FeatureApi, intent: RecallIntent): Promise<RecallSourceMix | null> {
	try {
		const [record] = await api.list<MixData>(MIX, { state: "promoted", keyPrefix: `${intent}|`, limit: 1 });
		return record === undefined ? null : (record.data.weights as RecallSourceMix);
	} catch {
		return null;
	}
}

export const mixModule = feature<MixData>({
	id: MIX,
	read: "surface",
	create: creation({
		role: "surface",
		input: z.object({ intent: INTENT, weights: WEIGHTS, windowStart: z.iso.datetime(), windowEnd: z.iso.datetime() }),
		key: (input) => `${input.intent}|${digest(...RECALL_SOURCE_NAMES.map((source) => String(input.weights[source])))}|${input.windowStart}|${input.windowEnd}`,
		guard: ({ input }) => (input.windowEnd > input.windowStart ? null : "the window is empty"),
		data: async ({ input, features }) => ({ intent: input.intent, weights: input.weights, baseline: (await promotedMix(features, input.intent)) ?? staticSourceMix(input.intent), windowStart: input.windowStart, windowEnd: input.windowEnd }),
	}),
	actions: {
		evaluate: action({
			from: ["proposed"],
			to: "evaluated",
			role: "surface",
			input: z.object({}),
			guard: async (context) => {
				const evidence = await replay(context, context.record.data);
				return evidence.judged >= MIN_JUDGED_RECALLS ? null : `only ${evidence.judged} judged recalls; ${MIN_JUDGED_RECALLS} are needed`;
			},
			data: async (context) => ({ ...context.record.data, evidence: await replay(context, context.record.data) }),
			event: "recall.mix.evaluated",
		}),
		reject: action({
			from: ["evaluated"],
			to: "rejected",
			role: "server",
			input: z.object({}),
			guard: ({ record }) => {
				const evidence = record.data.evidence;
				return evidence !== undefined && evidence.candidateHitRate <= evidence.baselineHitRate ? null : "the hit rate improved";
			},
		}),
		promote: action({
			from: ["evaluated"],
			to: "promoted",
			role: "peer",
			input: z.object({}),
			lock: ({ record }) => mixLock(record.data.intent),
			guard: async (context) => {
				const { intent, evidence } = context.record.data;
				if (evidence === undefined || evidence.candidateHitRate <= evidence.baselineHitRate) return "the candidate hit rate is not above baseline";
				if ((await promotedMix(context.features, intent as RecallIntent)) !== null) return `conflict: a mix is already promoted for ${intent}; withdraw it first`;
				for await (const _ of walkRecords<EpisodeData>(context, "CF-RECALL-03", { state: ["open", "acknowledged"] })) return "a golden regression episode is open";
				return null;
			},
			data: ({ record, deps }) => ({ ...record.data, promotedAt: deps.now().toISOString() }),
			event: "recall.mix.promoted",
		}),
		revert: action({
			from: ["promoted"],
			to: "reverted",
			role: "operator",
			input: z.object({ reason: z.string().min(1).max(500) }),
			lock: ({ record }) => mixLock(record.data.intent),
			guard: async (context) => (context.actor.isServer && !(await openEpisodeSince(context, context.record.data.promotedAt ?? EPOCH)) ? "no golden episode opened after the promotion" : null),
			data: ({ record, input }) => ({ ...record.data, revertReason: input.reason }),
			event: "recall.mix.reverted",
		}),
	},
	sweep: {
		everySeconds: 900,
		run: async (context) => {
			for await (const record of walkRecords<MixData>(context, MIX, { state: ["proposed", "evaluated", "promoted"] })) {
				if (record.state === "proposed") await context.features.act(MIX, record.key, "evaluate");
				else if (record.state === "evaluated") await context.features.act(MIX, record.key, "reject");
				else await context.features.act(MIX, record.key, "revert", { reason: "a golden regression opened after promotion" });
			}
		},
	},
});

/** The arms a revert writes: the checkpoint plus every later verdict of a writer not excluded. */
export function rebuiltArms(checkpoint: readonly RecallArm[], verdicts: readonly { writer: string; source: string; outcome: string }[], excluded: readonly string[]) {
	return RECALL_SOURCE_NAMES.map((source) => {
		const arm = checkpoint.find((candidate) => candidate.source === source);
		let alpha = arm?.alpha ?? 1;
		let beta = arm?.beta ?? 1;
		for (const verdict of verdicts) {
			if (verdict.source !== source || excluded.includes(verdict.writer)) continue;
			if (verdict.outcome === "helpful" || verdict.outcome === "used") alpha += 1;
			else beta += 1;
		}
		return { source, alpha, beta };
	});
}

async function highWater(context: ServerContext, intent: RecallIntent): Promise<string | null> {
	const read = ports(context).recallVerdictHighWater;
	return read === undefined ? null : read.call(context.deps.substrate, intent);
}

async function applyRevert(context: ServerContext, key: string): Promise<void> {
	const applied = await context.features.act(CHECKPOINT, key, "apply");
	if (!applied.ok && applied.code === "dataplane.refused") await context.features.act(CHECKPOINT, key, "abort");
}

async function rebuild(context: ServerContext, data: CheckpointData): Promise<boolean> {
	const { readRecallArms, writeRecallArms, recallVerdictsSince } = ports(context);
	if (readRecallArms === undefined || writeRecallArms === undefined || recallVerdictsSince === undefined) return false;
	const self = context.deps.substrate;
	try {
		const later = await recallVerdictsSince.call(self, data.intent, data.verdictHighWater);
		const arms = rebuiltArms(data.arms, later.filter((verdict) => verdict.at > data.verdictHighWater), data.revert?.excludedWriters ?? []);
		if (!(await writeRecallArms.call(self, data.intent, arms))) return false;
		const back = await readRecallArms.call(self, data.intent);
		return back !== null && arms.every((arm) => back.some((read) => read.source === arm.source && Math.abs(read.alpha - arm.alpha) < 1e-6 && Math.abs(read.beta - arm.beta) < 1e-6));
	} catch {
		return false;
	}
}

export const checkpointModule = feature<CheckpointData>({
	id: CHECKPOINT,
	create: creation({
		role: "server",
		input: z.object({ intent: INTENT, highWater: z.iso.datetime() }),
		key: (input) => `${input.intent}|${input.highWater}`,
		lock: ({ input }) => weightsLock(input.intent),
		guard: async (context) => ((await highWater(context, context.input.intent)) === context.input.highWater ? null : "the verdict high water moved"),
		data: async ({ input, deps }) => {
			const index = deps.substrate.index;
			if (index === null) throw new Error("the index is not configured");
			return { intent: input.intent, arms: await index.readBanditArms(input.intent), verdictHighWater: input.highWater, takenAt: deps.now().toISOString() };
		},
		event: "recall.weights.checkpointed",
	}),
	actions: {
		revert: action({
			from: ["captured"],
			to: "reverting",
			role: "operator",
			input: z.object({ excludedWriters: z.array(z.string().min(1).max(64)).max(20), reason: z.string().min(1).max(500) }),
			data: ({ record, input }) => ({ ...record.data, revert: { intent: record.data.intent, checkpointKey: record.key, excludedWriters: input.excludedWriters, reason: input.reason } }),
			effect: async (context) => applyRevert(context, context.record.key),
		}),
		apply: action({
			from: ["reverting"],
			to: "applied",
			role: "server",
			input: z.object({}),
			// Verdicts are written under the same lock, so one landing now is counted by this rebuild or after it, never both.
			lock: ({ record }) => weightsLock(record.data.intent),
			guard: async (context) => ((await rebuild(context, context.record.data)) ? null : "the arms could not be written and read back"),
			event: "recall.weights.reverted",
		}),
		abort: action({
			from: ["reverting"],
			to: "captured",
			role: "server",
			input: z.object({}),
			event: "recall.weights.revert_failed",
		}),
		supersede: action({
			from: ["captured"],
			to: "superseded",
			role: "server",
			input: z.object({}),
			guard: async (context) => {
				const newer = await context.features.list<CheckpointData>(CHECKPOINT, { keyPrefix: `${context.record.data.intent}|`, state: "captured", limit: 500 });
				const count = newer.filter((other) => other.data.verdictHighWater > context.record.data.verdictHighWater).length;
				return count >= CHECKPOINT_RETENTION ? null : "it is within the retention count";
			},
		}),
	},
	sweep: {
		everySeconds: 3600,
		run: async (context) => {
			for await (const record of walkRecords<CheckpointData>(context, CHECKPOINT, { state: "reverting" })) await applyRevert(context, record.key);
			for (const intent of RECALL_INTENTS) {
				const water = await highWater(context, intent);
				if (water !== null) await context.features.create(CHECKPOINT, { intent, highWater: water });
				for await (const record of walkRecords<CheckpointData>(context, CHECKPOINT, { state: "captured", keyPrefix: `${intent}|` })) await context.features.act(CHECKPOINT, record.key, "supersede");
			}
		},
	},
});
