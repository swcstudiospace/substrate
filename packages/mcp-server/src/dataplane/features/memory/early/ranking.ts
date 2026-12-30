/** CF-MEMORY-06 and 07: the per-level token budget and the fusion of one fact's copies across banks. */
import { z } from "zod";
import type { BankLevel, FusedHit, LevelBudget } from "../../../catalogue/memory.ts";
import { action, creation, feature, query, type FeatureModule, type ServerContext } from "../../../engine/types.ts";
import { allRecords } from "../common.ts";
import { readableBanks, type WalkData } from "./recall.ts";
import { BANK, DOCUMENT_ID, ID, indexOf, NO_INPUT, readDocument, TEXT, type Plane } from "./shared.ts";

const BUDGET = "CF-MEMORY-06";
const FUSION = "CF-MEMORY-07";
const LEVELS: readonly BankLevel[] = ["leaf", "area", "top"];

const FIXED: readonly LevelBudget[] = [
	{ level: "leaf", share: 0.5, floorTokens: 200 },
	{ level: "area", share: 0.3, floorTokens: 100 },
	{ level: "top", share: 0.2, floorTokens: 100 },
];

const cost = (text: string): number => Math.ceil(text.length / 4);

const LEVEL_HIT = z.object({ level: z.enum(["leaf", "area", "top"]), text: TEXT, score: z.number(), documentId: DOCUMENT_ID.optional() });
type LevelHit = z.infer<typeof LEVEL_HIT>;

interface Level {
	readonly level: BankLevel;
	readonly allotted: number;
	used: number;
	readonly kept: LevelHit[];
	waiting: LevelHit[];
}

/** Takes hits best first while the level stays strictly under `cap`, so no level ever exceeds its share. */
function fill(level: Level, cap: number): void {
	const left: LevelHit[] = [];
	for (const hit of level.waiting) {
		if (level.used + cost(hit.text) < cap) {
			level.used += cost(hit.text);
			level.kept.push(hit);
		} else left.push(hit);
	}
	level.waiting = left;
}

/** Floors first, leaf before area before top, then the remainder by share. */
function allot(policy: readonly LevelBudget[], budget: number): { levels: Level[]; cut: BankLevel[] } {
	const floors = policy.reduce((sum, row) => sum + row.floorTokens, 0);
	const shares = policy.reduce((sum, row) => sum + row.share, 0) || 1;
	const cut: BankLevel[] = [];
	let remaining = budget;
	const levels = LEVELS.map((level): Level => {
		const row = policy.find((candidate) => candidate.level === level) ?? { level, share: 0, floorTokens: 0 };
		let allotted: number;
		if (budget < floors) {
			allotted = Math.min(row.floorTokens, remaining);
			remaining -= allotted;
			if (allotted < row.floorTokens) cut.push(level);
		} else allotted = row.floorTokens + Math.floor(((budget - floors) * row.share) / shares);
		return { level, allotted, used: 0, kept: [], waiting: [] };
	});
	return { levels, cut };
}

interface Allocation {
	readonly recallId: string;
	readonly budget: number;
	readonly shares: Readonly<Record<BankLevel, number>>;
	readonly kept: readonly LevelHit[];
	readonly dropped: readonly LevelHit[];
	/** Levels the budget could not give their floor. */
	readonly cut: readonly BankLevel[];
	readonly usedTokens: number;
}

function summarise(recallId: string, budget: number, levels: readonly Level[], cut: readonly BankLevel[]): Allocation {
	return {
		recallId,
		budget,
		shares: { leaf: levels[0]?.allotted ?? 0, area: levels[1]?.allotted ?? 0, top: levels[2]?.allotted ?? 0 },
		kept: levels.flatMap((level) => level.kept),
		dropped: levels.flatMap((level) => level.waiting),
		cut,
		usedTokens: levels.reduce((sum, level) => sum + level.used, 0),
	};
}

function firstPass(policy: readonly LevelBudget[], recallId: string, budget: number, hits: readonly LevelHit[]): { levels: Level[]; allocation: Allocation } {
	const { levels, cut } = allot(policy, budget);
	for (const level of levels) {
		level.waiting = hits.filter((hit) => hit.level === level.level).sort((a, b) => b.score - a.score);
		fill(level, level.allotted);
	}
	return { levels, allocation: summarise(recallId, budget, levels, cut) };
}

/** Gives what underfilled levels did not spend to the levels with hits still waiting. */
function redistribute(policy: readonly LevelBudget[], budget: number, levels: readonly Level[]): void {
	const spare = budget - levels.reduce((sum, level) => sum + level.used, 0);
	const hungry = levels.filter((level) => level.waiting.length > 0);
	const weight = (level: Level): number => policy.find((row) => row.level === level.level)?.share ?? 0;
	const weights = hungry.reduce((sum, level) => sum + weight(level), 0) || 1;
	for (const level of hungry) fill(level, level.used + Math.floor((spare * weight(level)) / weights));
	for (const level of hungry) fill(level, level.used + budget - levels.reduce((sum, row) => sum + row.used, 0) + 1);
}

/** The assembled answer within `budget` under `policy`; the total is never exceeded. */
function assemble(policy: readonly LevelBudget[], recallId: string, budget: number, hits: readonly LevelHit[]): Allocation {
	const { levels, allocation } = firstPass(policy, recallId, budget, hits);
	redistribute(policy, budget, levels);
	return summarise(recallId, budget, levels, allocation.cut);
}

interface PolicyData {
	readonly surface: string;
	readonly version: number;
	readonly levels: readonly LevelBudget[];
	readonly pending: { readonly hits: readonly LevelHit[]; readonly allocation: Allocation } | null;
	readonly last: Allocation | null;
}

const SHARES = z.object({ leaf: z.number().min(0).max(1), area: z.number().min(0).max(1), top: z.number().min(0).max(1) });
const FLOORS = z.object({ leaf: z.number().int().min(0).max(4000), area: z.number().int().min(0).max(4000), top: z.number().int().min(0).max(4000) });
const POLICY = z.object({ surface: ID, version: z.number().int().min(1).max(1_000_000), shares: SHARES.optional(), floors: FLOORS.optional() });
const RECALL = z.object({ recallId: ID, budget: z.number().int().min(50).max(20_000), hits: z.array(LEVEL_HIT).max(200) });

export function budgetModule(): FeatureModule {
	const move = async (context: ServerContext, key: string, name: string): Promise<boolean> => (await context.features.act(BUDGET, key, name)).ok;
	return feature<PolicyData>({
		id: BUDGET,
		read: (actor, record) => actor.isOperator || record.data.surface === actor.surface,
		create: creation<PolicyData, z.infer<typeof POLICY>>({
			role: "operator",
			input: POLICY,
			key: (input) => `${input.surface}:${input.version}`,
			data: ({ input }) => ({
				surface: input.surface,
				version: input.version,
				levels: FIXED.map((row) => ({ level: row.level, share: input.shares?.[row.level] ?? row.share, floorTokens: input.floors?.[row.level] ?? row.floorTokens })),
				pending: null,
				last: null,
			}),
		}),
		actions: {
			allocate: action<PolicyData, z.infer<typeof RECALL>>({
				from: ["UNALLOCATED"],
				to: "ALLOCATED",
				role: "surface",
				input: RECALL,
				guard: ({ record, actor }) => (actor.isOperator || actor.surface === record.data.surface ? null : "this policy belongs to another surface"),
				data: ({ record, input }) => ({ ...record.data, pending: { hits: input.hits, allocation: firstPass(record.data.levels, input.recallId, input.budget, input.hits).allocation } }),
				effect: async (context) => {
					if (await move(context, context.record.key, "rebalance")) await move(context, context.record.key, "assemble");
				},
			}),
			rebalance: action<PolicyData, object>({
				from: ["ALLOCATED"],
				to: "REBALANCED",
				role: "server",
				input: NO_INPUT,
				// With no level underfilled the redistribution changes nothing, and the answer is assembled all the same.
				guard: ({ record }) => (record.data.pending === null ? "no recall declared a budget" : null),
				data: ({ record }) => {
					const pending = record.data.pending;
					if (pending === null) return record.data;
					return { ...record.data, pending: { hits: pending.hits, allocation: assemble(record.data.levels, pending.allocation.recallId, pending.allocation.budget, pending.hits) } };
				},
			}),
			assemble: action<PolicyData, object>({
				from: ["REBALANCED"],
				to: "UNALLOCATED",
				role: "server",
				input: NO_INPUT,
				guard: ({ record }) => {
					const allocation = record.data.pending?.allocation;
					return allocation !== undefined && allocation.usedTokens <= allocation.budget ? null : "the answer is not assembled within its budget";
				},
				data: ({ record }) => ({ ...record.data, last: record.data.pending?.allocation ?? null, pending: null }),
				event: "memory.recall.budget",
			}),
		},
		queries: {
			preview: query<z.infer<typeof RECALL> & { surface: string }>({
				role: "surface",
				input: RECALL.extend({ surface: ID }),
				run: async (context) => {
					const { input } = context;
					const policies = await allRecords<PolicyData>(context, BUDGET, { keyPrefix: `${input.surface}:` });
					const newest = policies.reduce<PolicyData | null>((best, row) => (best === null || row.data.version > best.version ? row.data : best), null);
					return assemble(newest?.levels ?? FIXED, input.recallId, input.budget, input.hits);
				},
			}),
		},
	});
}

const GATHERED = z.object({ bank: BANK, text: TEXT, score: z.number(), documentId: DOCUMENT_ID.optional(), sourceEvent: ID.optional(), entryId: ID.optional() });
type Gathered = z.infer<typeof GATHERED>;

interface Fused extends FusedHit {
	readonly entryIds: readonly string[];
}

interface FusionData {
	readonly recallId: string;
	readonly tokenBudget: number;
	readonly gathered: readonly Gathered[];
	readonly fused: readonly Fused[];
	readonly served: readonly Fused[];
}

const FUSE_INPUT = z.object({ recallId: ID, tokenBudget: z.number().int().min(50).max(20_000).default(2000), hits: z.array(GATHERED).min(1).max(200).optional() });

/** Groups hits that share a source event or a document id; a hit with neither stays alone, whatever its text. */
function group(hits: readonly Gathered[]): Fused[] {
	const parent = hits.map((_, at) => at);
	const root = (at: number): number => {
		let found = at;
		while (parent[found] !== found) found = parent[found] ?? found;
		return found;
	};
	const owners = new Map<string, number>();
	hits.forEach((hit, at) => {
		for (const lineage of [hit.sourceEvent && `event:${hit.sourceEvent}`, hit.documentId && `document:${hit.documentId}`]) {
			if (!lineage) continue;
			const owner = owners.get(lineage);
			if (owner === undefined) owners.set(lineage, at);
			else parent[root(at)] = root(owner);
		}
	});
	const groups = new Map<number, Gathered[]>();
	hits.forEach((hit, at) => {
		const head = root(at);
		const members = groups.get(head);
		if (members === undefined) groups.set(head, [hit]);
		else members.push(hit);
	});
	return [...groups.values()].map((members) => {
		const best = members.reduce((a, b) => (b.score > a.score ? b : a));
		return {
			sourceEvent: members.find((hit) => hit.sourceEvent)?.sourceEvent ?? "",
			banks: [...new Set(members.map((hit) => hit.bank))],
			score: best.score,
			text: best.text,
			entryIds: [...new Set(members.flatMap((hit) => (hit.entryId ? [hit.entryId] : [])))],
		};
	});
}

export function fusionModule(plane: Plane): FeatureModule {
	const notForgotten = async (context: ServerContext, fused: readonly Fused[]): Promise<Fused[]> => {
		const ids = fused.flatMap((hit) => hit.entryIds);
		if (ids.length === 0) return [...fused];
		const forgotten = await indexOf(context.deps).forgottenEntryIds(ids);
		return fused.filter((hit) => !hit.entryIds.some((id) => forgotten.has(id)));
	};
	/** A copy deleted since it was gathered neither counts as a bank nor keeps the fact alive. */
	const present = async (hits: readonly Gathered[]): Promise<Gathered[]> => {
		const checked = await Promise.all(
			hits.map(async (hit) => {
				if (hit.documentId === undefined) return hit;
				const read = await readDocument(plane, { bank: hit.bank, documentId: hit.documentId });
				return read.ok && read.document === null ? null : hit;
			}),
		);
		return checked.filter((hit) => hit !== null);
	};

	return feature<FusionData>({
		id: FUSION,
		create: creation<FusionData, z.infer<typeof FUSE_INPUT>>({
			role: "surface",
			input: FUSE_INPUT,
			key: (input) => input.recallId,
			guard: async ({ features, input, actor }) => {
				if (input.hits !== undefined) return null;
				const walked = await features.get<WalkData>("CF-MEMORY-04", input.recallId);
				return walked !== null && walked.data.caller === actor.surface && walked.data.hits.length > 0 ? null : "no hits were gathered for this recall";
			},
			data: async ({ deps, features, input, actor }) => {
				const hits: readonly Gathered[] = input.hits ?? (await features.get<WalkData>("CF-MEMORY-04", input.recallId))?.data.hits ?? [];
				const readable = await readableBanks(plane, deps, [...new Set(hits.map((hit) => hit.bank))], actor.surface, actor.isOperator);
				const gathered = hits.filter((hit) => readable.has(hit.bank)).map(({ bank, text, score, documentId, sourceEvent, entryId }) => ({ bank, text, score, documentId, sourceEvent, entryId }));
				return { recallId: input.recallId, tokenBudget: input.tokenBudget, gathered, fused: [], served: [] };
			},
		}),
		actions: {
			fuse: action<FusionData, object>({
				from: ["GATHERED"],
				to: "FUSED",
				role: "owner",
				input: NO_INPUT,
				guard: ({ record }) => (record.data.gathered.length > 0 ? null : "no readable hit was gathered"),
				data: async (context) => ({ ...context.record.data, gathered: [], fused: await notForgotten(context, group(await present(context.record.data.gathered))) }),
				event: "memory.recall.fused",
			}),
			serve: action<FusionData, object>({
				from: ["FUSED"],
				to: "SERVED",
				role: "owner",
				input: NO_INPUT,
				data: async (context) => {
					const ranked = (await notForgotten(context, context.record.data.fused)).sort((a, b) => b.score - a.score);
					let used = 0;
					const served = ranked.filter((hit) => {
						if (used + cost(hit.text) > context.record.data.tokenBudget) return false;
						used += cost(hit.text);
						return true;
					});
					return { ...context.record.data, served };
				},
			}),
		},
	});
}
