/** CF-MEMORY-04 and 05: the budgeted multi-hop recall walk and the explanation of each path it took. */
import { z } from "zod";
import { mayFollowEdges, operatorOnlyBanks } from "../../../../memory-banks.ts";
import { hindsightBanksFromEnv, recallBank, type RecallHit } from "../../../../planes/hindsight.ts";
import type { RecallPathStep, RecallWalkPlan } from "../../../catalogue/memory.ts";
import { action, creation, feature, query, type FeatureDeps, type FeatureModule, type ServerContext } from "../../../engine/types.ts";
import { allRecords } from "../common.ts";
import { recallFilter } from "./filter.ts";
import { BANK, DOCUMENT_ID, ID, indexOf, NO_INPUT, type Plane } from "./shared.ts";

const WALK = "CF-MEMORY-04";
const PATHS = "CF-MEMORY-05";
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const HIT_TEXT = 2000;

export interface WalkHit {
	readonly bank: string;
	readonly documentId: string;
	readonly text: string;
	readonly score: number;
	readonly hop: number;
	readonly unprovenanced: boolean;
	readonly sourceEvent?: string | undefined;
	readonly entryId?: string | undefined;
	readonly summaryId?: string | undefined;
}

export interface WalkData extends RecallWalkPlan {
	readonly recallId: string;
	readonly caller: string;
	readonly query: string;
	readonly timeMs: number;
	readonly steps: readonly RecallPathStep[];
	readonly hits: readonly WalkHit[];
}

const STEP = z.object({ fromBank: z.string().max(63), toBank: BANK, weight: z.number(), outcome: z.enum(["read", "denied", "budget", "timeout"]) });
const HIT = z.object({
	bank: BANK,
	documentId: DOCUMENT_ID,
	text: z.string().max(HIT_TEXT),
	score: z.number(),
	hop: z.number().int(),
	unprovenanced: z.boolean(),
	sourceEvent: ID.optional(),
	entryId: ID.optional(),
	summaryId: ID.optional(),
});
const WALKED = z.object({ steps: z.array(STEP).max(1200), hits: z.array(HIT).max(128) });
type Walked = z.infer<typeof WALKED>;

const WALK_INPUT = z.object({
	recallId: ID,
	query: z.string().min(1).max(500),
	startBanks: z.array(BANK).min(1).max(8),
	maxHops: z.number().int().min(0).max(4).default(2),
	maxBanks: z.number().int().min(1).max(32).default(8),
	tokenBudget: z.number().int().min(100).max(8000).default(2000),
	timeMs: z.number().int().min(100).max(20_000).default(8000),
});

const metadataText = (hit: RecallHit, name: string): string | undefined => {
	const value = hit.metadata[name];
	return typeof value === "string" && value !== "" ? value.slice(0, 128) : undefined;
};

function walkHit(bank: string, hop: number, hit: RecallHit): WalkHit {
	const sourceEvent = metadataText(hit, "source_event");
	const entryId = metadataText(hit, "entry_id");
	const summaryId = metadataText(hit, "summary_id");
	return {
		bank,
		documentId: (hit.document_id ?? hit.id).slice(0, 256),
		text: hit.text.slice(0, HIT_TEXT),
		score: hit.score ?? 0,
		hop,
		unprovenanced: sourceEvent === undefined && summaryId === undefined,
		...(sourceEvent === undefined ? {} : { sourceEvent }),
		...(entryId === undefined ? {} : { entryId }),
		...(summaryId === undefined ? {} : { summaryId }),
	};
}

/** Whether `surface` may read `bank`: its own surface bank, or a registered bank that lists it. */
export async function readableBanks(plane: Plane, deps: FeatureDeps, banks: readonly string[], surface: string, isOperator: boolean): Promise<Set<string>> {
	if (isOperator) return new Set(banks);
	const rows = await indexOf(deps).readMemoryBanks(banks);
	const listed = rows.filter((row) => row.readers.includes(surface) || row.readers.includes("*")).map((row) => row.bank);
	return new Set([...listed, ...banks.filter((bank) => bank === `${plane.prefix()}${surface}`)]);
}

async function walk(plane: Plane, context: ServerContext, plan: WalkData, isOperator: boolean): Promise<Walked> {
	const { deps } = context;
	const filter = await recallFilter(context);
	const config = plane.config();
	const fanoutOnly = operatorOnlyBanks(hindsightBanksFromEnv() ?? [], plane.prefix());
	const follow = deps.config.bankTopology !== "off" && mayFollowEdges(plan.caller);
	const started = deps.now().getTime();
	const steps: RecallPathStep[] = [];
	const hits: WalkHit[] = [];
	const seen = new Set(plan.startBanks);
	const queue = [...new Set(plan.startBanks)].map((bank) => ({ from: "", bank, weight: 1, hop: 0 }));
	let read = 0;
	let tokens = 0;
	// The queue grows while it is walked: breadth first, so nearer banks spend the budget first.
	for (const item of queue) {
		const step = { fromBank: item.from, toBank: item.bank, weight: item.weight };
		const remaining = plan.timeMs - (deps.now().getTime() - started);
		if (read >= plan.maxBanks || remaining <= 0 || tokens >= plan.tokenBudget) {
			steps.push({ ...step, outcome: "budget" });
			continue;
		}
		read += 1;
		const got = config === null ? null : await recallBank(config, item.bank, { query: plan.query, keep: (hit) => filter.keep(item.bank, hit) }, plane.fetch, Math.min(4000, remaining));
		if (got?.ok) {
			steps.push({ ...step, outcome: "read" });
			for (const hit of await filter.current(got.value.map((raw) => walkHit(item.bank, item.hop, raw)))) {
				const cost = Math.ceil(hit.text.length / 4);
				if (tokens + cost > plan.tokenBudget) {
					steps.push({ ...step, outcome: "budget" });
					tokens = plan.tokenBudget;
					break;
				}
				tokens += cost;
				hits.push(hit);
			}
		} else {
			steps.push({ ...step, outcome: "timeout" });
		}
		if (!follow) continue;
		for (const edge of await indexOf(deps).memoryBankNeighbours([item.bank], plan.caller)) {
			if (seen.has(edge.to_bank) || (!edge.by_operator && fanoutOnly.includes(edge.from_bank))) continue;
			seen.add(edge.to_bank);
			const next = { fromBank: item.bank, toBank: edge.to_bank, weight: edge.weight };
			// Repository grants are the service's to judge; a walk never reads another repository's bank for a surface.
			if (edge.repo !== null && !isOperator) steps.push({ ...next, outcome: "denied" });
			else if (item.hop >= plan.maxHops) steps.push({ ...next, outcome: "budget" });
			else queue.push({ from: item.bank, bank: edge.to_bank, weight: edge.weight, hop: item.hop + 1 });
		}
	}
	return { steps, hits };
}

interface PathData {
	readonly recallId: string;
	readonly caller: string;
	readonly expiresAt: string;
	readonly paths: ReadonlyArray<{ readonly bank: string; readonly documentId: string; readonly edges: ReadonlyArray<{ readonly from: string; readonly to: string; readonly weight: number }> }>;
}

const PATH_INPUT = z.object({ recallId: ID, caller: ID, steps: z.array(STEP).max(1200), hits: z.array(z.object({ bank: BANK, documentId: DOCUMENT_ID })).max(128) });

/** The edges from a start bank to `bank`, in walk order; a step that would close a cycle ends the chain. */
function chain(steps: readonly RecallPathStep[], bank: string): Array<{ from: string; to: string; weight: number }> {
	const reached = new Map(steps.filter((step) => step.outcome === "read" || step.outcome === "timeout").map((step) => [step.toBank, step]));
	const edges: Array<{ from: string; to: string; weight: number }> = [];
	const visited = new Set([bank]);
	for (let step = reached.get(bank); step !== undefined && step.fromBank !== "" && !visited.has(step.fromBank); step = reached.get(step.fromBank)) {
		visited.add(step.fromBank);
		edges.unshift({ from: step.fromBank, to: step.toBank, weight: step.weight });
	}
	return edges;
}

export function recallModules(plane: Plane): FeatureModule[] {
	/** Path writes that failed; the recall answer is served regardless. */
	let dropped = 0;

	const capture = async (context: ServerContext, data: WalkData): Promise<void> => {
		try {
			const outcome = await context.features.create(PATHS, { recallId: data.recallId, caller: data.caller, steps: data.steps, hits: data.hits.map(({ bank, documentId }) => ({ bank, documentId })) });
			if (!outcome.ok) dropped += 1;
		} catch {
			dropped += 1;
		}
	};

	const run = async (context: ServerContext, key: string, data: WalkData, isOperator: boolean): Promise<void> => {
		const walked = await walk(plane, context, data, isOperator);
		await context.features.act(WALK, key, walked.steps.some((step) => step.outcome === "budget") ? "truncate" : "serve", walked);
	};

	const walkModule = feature<WalkData>({
		id: WALK,
		read: (actor, record) => actor.isOperator || record.data.caller === actor.surface,
		create: creation<WalkData, z.infer<typeof WALK_INPUT>>({
			role: "surface",
			input: WALK_INPUT,
			key: (input) => input.recallId,
			data: ({ input, actor }) => ({ ...input, caller: actor.surface, steps: [], hits: [] }),
		}),
		actions: {
			start: action<WalkData, object>({
				from: ["PLANNED"],
				to: "WALKING",
				role: "owner",
				input: NO_INPUT,
				guard: async ({ deps, record, actor }) => {
					const banks = record.data.startBanks;
					const readable = await readableBanks(plane, deps, banks, record.data.caller, actor.isOperator);
					const denied = banks.find((bank) => !readable.has(bank));
					return denied === undefined ? null : `${record.data.caller} may not read start bank ${denied}`;
				},
				effect: async (context) => run(context, context.record.key, context.record.data, context.actor.isOperator),
			}),
			serve: action<WalkData, Walked>({
				from: ["WALKING"],
				to: "SERVED",
				role: "server",
				input: WALKED,
				guard: ({ input }) => (input.steps.some((step) => step.outcome === "budget") ? "a budget cut the walk short" : null),
				data: ({ record, input }) => ({ ...record.data, ...input }),
				effect: async (context) => capture(context, context.moved.data),
				event: "memory.recall.walk",
			}),
			truncate: action<WalkData, Walked>({
				from: ["WALKING"],
				to: "TRUNCATED",
				role: "server",
				input: WALKED,
				guard: ({ input }) => (input.steps.some((step) => step.outcome === "budget") ? null : "no hop, bank, token or time budget was spent"),
				data: ({ record, input }) => ({ ...record.data, ...input }),
				effect: async (context) => capture(context, context.moved.data),
				event: "memory.recall.walk",
			}),
		},
		sweep: {
			everySeconds: 60,
			run: async (context) => {
				for (const row of await allRecords<WalkData>(context, WALK, { state: "WALKING" })) {
					if (context.deps.now().getTime() - Date.parse(row.updatedAt) > row.data.timeMs) await run(context, row.key, row.data, false);
				}
			},
		},
	});

	const paths = feature<PathData>({
		id: PATHS,
		// The server writes these, so ownership does not name the reader: the recall's caller does.
		read: (actor, record) => actor.isOperator || record.data.caller === actor.surface,
		create: creation<PathData, z.infer<typeof PATH_INPUT>>({
			role: "server",
			input: PATH_INPUT,
			key: (input) => input.recallId,
			data: ({ deps, input }) => ({
				recallId: input.recallId,
				caller: input.caller,
				expiresAt: new Date(deps.now().getTime() + RETENTION_MS).toISOString(),
				paths: input.hits.map((hit) => ({ ...hit, edges: chain(input.steps, hit.bank) })),
			}),
		}),
		actions: {
			explain: action<PathData, object>({
				from: ["CAPTURED"],
				to: "EXPLAINED",
				role: "surface",
				input: NO_INPUT,
				guard: ({ deps, record, actor }) => {
					if (!actor.isOperator && actor.surface !== record.data.caller) return "a surface explains only its own recalls";
					return deps.now().toISOString() < record.data.expiresAt ? null : "the retention window has passed";
				},
				event: "memory.recall.explained",
			}),
			expire: action<PathData, object>({
				from: ["CAPTURED", "EXPLAINED"],
				to: "EXPIRED",
				role: "operator",
				input: NO_INPUT,
				guard: ({ deps, record }) => (deps.now().toISOString() >= record.data.expiresAt ? null : "the retention window has not passed"),
				data: ({ record }) => ({ ...record.data, paths: [] }),
			}),
		},
		queries: {
			dropped: query<object>({ role: "operator", input: NO_INPUT, run: () => Promise.resolve({ dropped }) }),
		},
		sweep: {
			everySeconds: 3600,
			run: async (context) => {
				const now = context.deps.now().toISOString();
				for (const row of await allRecords<PathData>(context, PATHS, { state: ["CAPTURED", "EXPLAINED"] })) {
					if (row.data.expiresAt <= now) await context.features.act(PATHS, row.key, "expire");
				}
			},
		},
	});

	return [walkModule, paths];
}
