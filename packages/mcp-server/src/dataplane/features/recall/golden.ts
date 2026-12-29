/** CF-RECALL-02 and 03: golden questions curated from judged recalls, and the regressions their runs open and resolve. */
import { z } from "zod";
import { RECALL_INTENTS } from "../../../brief-recall-intent.ts";
import { GOLDEN_PLANES, GOLDEN_RECALL_TOP_K, type GoldenPlane } from "../../../golden-recall-eval.ts";
import type { RecallGoldenProposal, RecallGoldenQuestion, RecallRegressionEpisode } from "../../catalogue/recall.ts";
import { action, creation, feature, walkRecords, type ServerContext } from "../../engine/types.ts";
import { servedSets, type ServedData } from "./served.ts";
import { announce, digest, ports, SERVER_SURFACE } from "./shared.ts";

export const GOLDEN = "CF-RECALL-02";
export const EPISODE = "CF-RECALL-03";

export interface GoldenData extends RecallGoldenQuestion, RecallGoldenProposal {
	readonly note?: string;
}

export interface EpisodeData extends RecallRegressionEpisode {
	readonly query: string;
	readonly acknowledgedBy?: string;
	readonly waivedReason?: string;
	readonly openedAt: string;
}

type Expected = Readonly<Record<string, readonly string[]>>;

const EXPECTED = z.partialRecord(z.enum(GOLDEN_PLANES as readonly [GoldenPlane, ...GoldenPlane[]]), z.array(z.string().min(1).max(256)).min(1).max(50));

/** One plane's top ids, or null when it cannot be read now. */
async function topIds(context: ServerContext, plane: string, query: string, scope: string): Promise<ReadonlySet<string> | null> {
	try {
		if (plane === "index") {
			const index = context.deps.substrate.index;
			if (index === null) return null;
			const entries = await index.searchMemory(query, scope === "" ? undefined : scope, GOLDEN_RECALL_TOP_K);
			return new Set(entries.slice(0, GOLDEN_RECALL_TOP_K).map((entry) => entry.id));
		}
		const read = ports(context).goldenTopIds;
		if (read === undefined) return null;
		return new Set((await read.call(context.deps.substrate, plane, query, GOLDEN_RECALL_TOP_K)).slice(0, GOLDEN_RECALL_TOP_K));
	} catch {
		return null;
	}
}

async function liveReadRefusal(context: ServerContext, query: string, scope: string, expected: Expected): Promise<string | null> {
	if (Object.keys(expected).length === 0) return "there are no expected ids";
	for (const [plane, ids] of Object.entries(expected)) {
		const top = await topIds(context, plane, query, scope);
		if (top === null) return `the ${plane} plane cannot be read; the question stays unapproved`;
		const missing = ids.filter((id) => !top.has(id));
		if (missing.length > 0) return `${plane} did not return ${missing.join(", ")} on a live read`;
	}
	return null;
}

/** The helpful or used items of one served set as `plane` and id. */
function judgedHelpful(data: ServedData): { plane: string; id: string }[] {
	return Object.entries(data.verdicts).flatMap(([itemKey, verdict]) => {
		if (verdict.outcome !== "helpful" && verdict.outcome !== "used") return [];
		const item = data.items.find((candidate) => candidate.key === itemKey);
		if (item === undefined) return [];
		if (item.entryId !== undefined) return [{ plane: "index", id: item.entryId }];
		return verdict.source === null || verdict.source === "databend" ? [] : [{ plane: verdict.source, id: item.key }];
	});
}

/** How far back judged recalls are read for proposals. */
const PROPOSAL_WINDOW_MS = 30 * 86_400_000;

const questionKey = (query: string, scope: string): string => `${digest(query.replace(/\s+/g, " ").trim().toLowerCase())}:${digest(scope)}`;

const PROPOSE = z.object({
	query: z.string().min(1).max(2000),
	intent: z.enum(RECALL_INTENTS),
	scope: z.string().max(256).default(""),
	repo: z.string().max(200).optional(),
	recallIds: z.array(z.string().min(1).max(128)).min(1).max(50),
});

async function supporting(context: ServerContext, recallIds: readonly string[]): Promise<ServedData[] | null> {
	const found: ServedData[] = [];
	for (const id of recallIds) {
		const record = await context.features.get<ServedData>("CF-RECALL-01", id);
		if (record === null) return null;
		found.push(record.data);
	}
	return found;
}

/** Proposes a question for every item two distinct callers judged helpful for one query. */
async function sweepProposals(context: ServerContext): Promise<void> {
	const groups = new Map<string, { data: ServedData; items: Map<string, Map<string, string>> }>();
	for await (const record of servedSets(context, ["judged", "sealed"], new Date(context.deps.now().getTime() - PROPOSAL_WINDOW_MS).toISOString())) {
		const data = record.data;
		const key = questionKey(data.query, data.scope);
		let group = groups.get(key);
		if (group === undefined) {
			group = { data, items: new Map() };
			groups.set(key, group);
		}
		for (const { plane, id } of judgedHelpful(data)) {
			const item = `${plane} ${id}`;
			const callers = group.items.get(item) ?? new Map<string, string>();
			callers.set(data.caller, data.recallId);
			group.items.set(item, callers);
		}
	}
	for (const { data, items } of groups.values()) {
		const recallIds = new Set<string>();
		for (const callers of items.values()) if (callers.size >= 2) for (const id of callers.values()) recallIds.add(id);
		if (recallIds.size === 0) continue;
		await context.features.create(GOLDEN, { query: data.query, intent: data.intent, scope: data.scope, recallIds: [...recallIds].slice(0, 50) });
	}
}

/** Marks approved questions whose expected index ids are forgotten or superseded. */
async function sweepStale(context: ServerContext): Promise<void> {
	for await (const record of walkRecords<GoldenData>(context, GOLDEN, { state: "approved" })) await context.features.act(GOLDEN, record.key, "mark_stale");
}

async function retiredIds(context: ServerContext, ids: readonly string[]): Promise<readonly string[]> {
	const index = context.deps.substrate.index;
	if (index === null || ids.length === 0) return [];
	const markers = await index.memoryMarkers(ids);
	return ids.filter((id) => (markers.get(id) ?? null) !== null);
}

export const goldenModule = feature<GoldenData>({
	id: GOLDEN,
	// Curators must read a proposal to approve it; its text is redacted before storage.
	read: "surface",
	create: creation({
		role: "surface",
		input: PROPOSE,
		key: (input) => questionKey(input.query, input.scope),
		repo: (input) => input.repo,
		guard: async (context) => {
			const sets = await supporting(context, context.input.recallIds);
			if (sets === null) return "a supporting recall id is not a recorded recall";
			const wanted = questionKey(context.input.query, context.input.scope);
			if (sets.some((set) => questionKey(set.query, set.scope) !== wanted)) return "a supporting recall answered a different query or scope";
			if (!context.actor.isServer && sets.some((set) => set.caller !== context.actor.surface)) return "a surface proposes only from its own judged recalls";
			return sets.some((set) => judgedHelpful(set).length > 0) ? null : "no supporting recall has an item judged used or helpful";
		},
		data: async (context) => {
			const sets = (await supporting(context, context.input.recallIds)) ?? [];
			const expected: Record<string, Set<string>> = {};
			for (const set of sets) {
				for (const { plane, id } of judgedHelpful(set)) {
					const ids = expected[plane];
					if (ids === undefined) expected[plane] = new Set([id]);
					else ids.add(id);
				}
			}
			return {
				questionId: questionKey(context.input.query, context.input.scope),
				query: context.input.query,
				intent: context.input.intent,
				scope: context.input.scope,
				expected: Object.fromEntries(Object.entries(expected).map(([plane, ids]) => [plane, [...ids].sort().slice(0, 50)])),
				supportingRecallIds: context.input.recallIds,
				distinctCallers: new Set(sets.map((set) => set.caller)).size,
			};
		},
		event: "recall.golden.proposed",
	}),
	actions: {
		approve: action({
			from: ["proposed"],
			to: "approved",
			role: "peer",
			input: z.object({}),
			guard: async (context) => {
				const sets = await supporting(context, context.record.data.supportingRecallIds);
				// A swept proposal belongs to the server, so the peer rule alone would let its own judges approve it.
				if (!context.actor.isServer && sets?.some((set) => set.caller === context.actor.surface)) return "a surface whose verdicts support a question does not approve it";
				return liveReadRefusal(context, context.record.data.query, context.record.data.scope, context.record.data.expected);
			},
			data: ({ record, actor }) => ({ ...record.data, curatedBy: actor.surface }),
			event: "recall.golden.approved",
		}),
		replace: action({
			from: ["stale"],
			to: "approved",
			role: "peer",
			input: z.object({ expected: EXPECTED }),
			guard: (context) => liveReadRefusal(context, context.record.data.query, context.record.data.scope, context.input.expected as Expected),
			data: ({ record, input, actor }) => ({ ...record.data, expected: input.expected as Expected, curatedBy: actor.surface }),
			event: "recall.golden.approved",
		}),
		mark_stale: action({
			from: ["approved"],
			to: "stale",
			role: "server",
			input: z.object({}),
			guard: async (context) => ((await retiredIds(context, context.record.data.expected["index"] ?? [])).length > 0 ? null : "every expected id is still in force"),
			event: "recall.golden.stale",
		}),
		reject: action({
			from: ["proposed"],
			to: "retired",
			role: "peer",
			input: z.object({ note: z.string().max(500).optional() }),
			data: ({ record, input, actor }) => ({ ...record.data, curatedBy: actor.surface, ...(input.note === undefined ? {} : { note: input.note }) }),
			event: "recall.golden.retired",
		}),
		retire_stale: action({
			from: ["stale"],
			to: "retired",
			role: "peer",
			input: z.object({ note: z.string().min(1).max(500) }),
			data: ({ record, input, actor }) => ({ ...record.data, curatedBy: actor.surface, note: input.note }),
			event: "recall.golden.retired",
		}),
		withdraw: action({
			from: ["approved"],
			to: "retired",
			role: "owner",
			input: z.object({ note: z.string().max(500).optional() }),
			data: ({ record, input }) => ({ ...record.data, ...(input.note === undefined ? {} : { note: input.note }) }),
			event: "recall.golden.retired",
		}),
	},
	sweep: {
		everySeconds: 900,
		run: async (context) => {
			await sweepStale(context);
			await sweepProposals(context);
		},
	},
});

const episodeKey = (questionId: string, plane: string): string => `${questionId}|${plane}`;

/** Runs every approved question once: opens, reopens and resolves episodes from what each readable plane returns. */
export async function runGolden(context: ServerContext, runId: string): Promise<void> {
	const tallies = new Map<string, { plane: string; hits: number; expected: number; answered: number }>();
	const skipped = new Set<string>();
	const questions: string[] = [];
	for await (const record of walkRecords<GoldenData>(context, GOLDEN, { state: "approved" })) {
		const { questionId, query, scope, expected } = record.data;
		questions.push(`${questionId}:${JSON.stringify(expected)}`);
		for (const [plane, ids] of Object.entries(expected)) {
			const top = skipped.has(plane) ? null : await topIds(context, plane, query, scope);
			if (top === null) {
				skipped.add(plane);
				continue;
			}
			const tally = tallies.get(plane) ?? { plane, hits: 0, expected: 0, answered: 0 };
			tallies.set(plane, tally);
			const missing = ids.filter((id) => !top.has(id));
			tally.answered += 1;
			tally.expected += ids.length;
			tally.hits += ids.length - missing.length;
			const key = episodeKey(questionId, plane);
			const episode = await context.features.get<EpisodeData>(EPISODE, key);
			if (missing.length === 0) {
				if (episode?.state === "open" || episode?.state === "acknowledged") await context.features.act(EPISODE, key, "resolve", { runId });
			} else if (episode === null) await context.features.create(EPISODE, { questionId, plane, missingIds: missing, runId });
			else if (episode.state === "resolved") await context.features.act(EPISODE, key, "reopen", { runId, missingIds: missing });
		}
	}
	const run = { runId, setDigest: digest(...questions.sort()), perPlane: [...tallies.values()], skippedPlanes: [...skipped].sort(), ranAt: context.deps.now().toISOString() };
	await announce(context, "recall.golden.run_recorded", `golden run ${runId}: ${run.perPlane.length} planes, ${run.skippedPlanes.length} skipped`, run, `dataplane.recall.golden.run.${runId}`);
}

async function approvedQuestion(context: ServerContext, questionId: string) {
	const question = await context.features.get<GoldenData>(GOLDEN, questionId);
	return question?.state === "approved" ? question.data : null;
}

export const episodeModule = feature<EpisodeData>({
	id: EPISODE,
	read: "surface",
	create: creation({
		role: "server",
		input: z.object({ questionId: z.string().min(1).max(128), plane: z.string().min(1).max(32), missingIds: z.array(z.string().max(256)).min(1).max(50), runId: z.string().min(1).max(128) }),
		key: (input) => episodeKey(input.questionId, input.plane),
		guard: async (context) => ((await approvedQuestion(context, context.input.questionId)) === null ? "only an approved question is scored" : null),
		data: async (context) => {
			const question = await approvedQuestion(context, context.input.questionId);
			const { questionId, plane, missingIds, runId } = context.input;
			return { questionId, plane, missingIds, firstRunId: runId, lastRunId: runId, query: question?.query ?? "", openedAt: context.deps.now().toISOString() };
		},
		event: "recall.regression.opened",
	}),
	actions: {
		acknowledge: action({
			from: ["open"],
			to: "acknowledged",
			role: "surface",
			input: z.object({}),
			data: ({ record, actor }) => ({ ...record.data, acknowledgedBy: actor.surface }),
		}),
		resolve: action({
			from: ["open", "acknowledged"],
			to: "resolved",
			role: "server",
			input: z.object({ runId: z.string().min(1).max(128) }),
			guard: async (context) => {
				const question = await approvedQuestion(context, context.record.data.questionId);
				if (question === null) return "only an approved question is scored";
				const top = await topIds(context, context.record.data.plane, question.query, question.scope);
				if (top === null) return "the plane cannot be read";
				return context.record.data.missingIds.every((id) => top.has(id)) ? null : "ids are still missing";
			},
			data: ({ record, input }) => ({ ...record.data, lastRunId: input.runId }),
			event: "recall.regression.resolved",
		}),
		waive: action({
			from: ["acknowledged"],
			to: "waived",
			role: "operator",
			input: z.object({ reason: z.string().min(1).max(500) }),
			data: ({ record, input }) => ({ ...record.data, waivedReason: input.reason }),
			event: "recall.regression.waived",
		}),
		reopen: action({
			from: ["resolved"],
			to: "open",
			role: "server",
			input: z.object({ runId: z.string().min(1).max(128), missingIds: z.array(z.string().max(256)).min(1).max(50) }),
			data: ({ record, input, deps }) => ({ ...record.data, missingIds: input.missingIds, lastRunId: input.runId, openedAt: deps.now().toISOString() }),
			event: "recall.regression.opened",
		}),
	},
	sweep: {
		everySeconds: 3600,
		// Replicas sweeping in the same hour share a run id, so the run is recorded once.
		run: (context) => runGolden(context, `${SERVER_SURFACE}-${Math.floor(context.deps.now().getTime() / 3_600_000)}`),
	},
});
