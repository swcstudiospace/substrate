/** CF-ULTRATHINK-13 review finding disputes and CF-ULTRATHINK-14 recalled constraint overrides. */
import { z } from "zod";
import { SURFACES, type Surface } from "../../../types.ts";
import type { FindingDispute } from "../../catalogue/ultrathink.ts";
import { action, creation, feature, query, trustedRunner, walkLedger, walkRecords, writerOf, type ServerContext } from "../../engine/types.ts";
import {
	actionOf, allRecords, boundRefusal, facts, loadGraph, nodeIdSchema, nodeRefusal, ownerRefusal, participants, planIdSchema, planOwnerRefusal, recordKey,
	reporter, repoRefusal, repoSchema, shortDigest, textSchema, tokenSchema,
} from "./shared.ts";

const FINDING = "CF-ULTRATHINK-13";
const CONSTRAINT = "CF-ULTRATHINK-14";

export interface FindingData {
	readonly reviewId: string;
	readonly findingKey: string;
	readonly severity: FindingDispute["severity"];
	readonly reviewer: Surface;
	readonly author: Surface;
	readonly path: string;
	readonly startLine: number;
	readonly endLine: number;
	readonly fixedBy?: string;
	readonly rebuttal?: string;
	readonly judge?: Surface;
	readonly waivedWhy?: string;
}

const finding = z
	.object({
		reviewId: tokenSchema,
		findingKey: tokenSchema,
		severity: z.enum(["low", "medium", "high"]),
		author: z.enum(SURFACES),
		path: z.string().min(1).max(400),
		startLine: z.number().int().min(1),
		endLine: z.number().int().min(1),
		repo: z.string().min(1).max(200),
	})
	.refine((value) => value.endLine >= value.startLine, "endLine precedes startLine");
const rebuttal = z.object({ rebuttal: textSchema });
const waiver = z.object({ reason: textSchema });

/** The commit that changed the cited lines after the finding was filed. */
async function fixingCommit(context: ServerContext, repo: string, data: FindingData, since: string): Promise<string | null> {
	for await (const event of walkLedger(context.deps, { repo, kind: "commit", since })) {
		if (actionOf(event) !== "ultrathink.commit.lines") continue;
		// The author's own report, or a runner's.
		const writer = writerOf(event);
		if (writer !== data.author && !trustedRunner(context.deps.config, writer)) continue;
		const { commit, path, startLine, endLine } = event.payload;
		if (path !== data.path || typeof commit !== "string" || typeof startLine !== "number" || typeof endLine !== "number") continue;
		if (startLine <= data.endLine && endLine >= data.startLine) return commit;
	}
	return null;
}

function judgeRefusal(data: FindingData, surface: Surface): string | null {
	return surface === data.author || surface === data.reviewer ? "the judge is neither the reviewer nor the author" : null;
}

/** An unresolved or disputed record of the same finding in the repository, from another review. */
async function disputed(context: ServerContext, repo: string, findingKey: string, reviewId: string) {
	const records = await allRecords<FindingData>(context, FINDING, { repo, state: ["disputed", "upheld", "waived", "withdrawn"] });
	return records.find((record) => record.data.findingKey === findingKey && record.data.reviewId !== reviewId);
}

export const findingModule = feature<FindingData>({
	id: FINDING,
	read: "surface",
	create: creation<FindingData, z.infer<typeof finding>>({
		role: "surface",
		input: finding,
		key: (input) => recordKey(input.reviewId, input.findingKey),
		repo: (input) => input.repo,
		guard: async (context) => {
			const { input } = context;
			const standing = await disputed(context, input.repo, input.findingKey, input.reviewId);
			return standing === undefined ? null : `this finding joins the ${standing.state} dispute ${standing.key}; it is not reopened`;
		},
		data: ({ input, actor }) => ({
			reviewId: input.reviewId,
			findingKey: input.findingKey,
			severity: input.severity,
			reviewer: actor.surface,
			author: input.author,
			path: input.path,
			startLine: input.startLine,
			endLine: input.endLine,
		}),
	}),
	actions: {
		fix: action<FindingData, unknown>({
			from: ["open", "upheld"],
			to: "fixed",
			role: "surface",
			input: z.unknown(),
			guard: async (context) => {
				const { repo, data, createdAt } = context.record;
				return repo !== null && (await fixingCommit(context, repo, data, createdAt)) !== null ? null : "no commit has changed the cited lines";
			},
			data: async (context) => {
				const { repo, data, createdAt } = context.record;
				const commit = repo === null ? null : await fixingCommit(context, repo, data, createdAt);
				return commit === null ? data : { ...data, fixedBy: commit };
			},
		}),
		dispute: action<FindingData, z.infer<typeof rebuttal>>({
			from: ["open"],
			to: "disputed",
			role: "surface",
			input: rebuttal,
			guard: ({ record, actor }) => (actor.surface === record.data.author ? null : "only the author files a rebuttal"),
			data: ({ record, input }) => ({ ...record.data, rebuttal: input.rebuttal }),
			event: "ultrathink.finding.disputed",
		}),
		uphold: action<FindingData, unknown>({
			from: ["disputed"],
			to: "upheld",
			role: "surface",
			input: z.unknown(),
			guard: ({ record, actor }) => judgeRefusal(record.data, actor.surface),
			data: ({ record, actor }) => ({ ...record.data, judge: actor.surface }),
			event: "ultrathink.finding.ruled",
		}),
		withdraw: action<FindingData, unknown>({
			from: ["disputed"],
			to: "withdrawn",
			role: "surface",
			input: z.unknown(),
			guard: ({ record, actor }) => judgeRefusal(record.data, actor.surface),
			data: ({ record, actor }) => ({ ...record.data, judge: actor.surface }),
			event: "ultrathink.finding.ruled",
		}),
		waive: action<FindingData, z.infer<typeof waiver>>({
			from: ["upheld"],
			to: "waived",
			// The repository owner: an operator.
			role: "operator",
			input: waiver,
			data: ({ record, input }) => ({ ...record.data, waivedWhy: input.reason }),
		}),
	},
	queries: {
		/** A merge gate treats every finding not fixed, withdrawn or waived as unresolved. */
		unresolved: query<{ repo: string }>({
			role: "surface",
			input: z.object({ repo: z.string().min(1).max(200) }),
			run: async (context) => {
				const records = await allRecords<FindingData>(context, FINDING, { repo: context.input.repo, state: ["open", "disputed", "upheld"] });
				return { findings: records.map((record) => ({ key: record.key, state: record.state, severity: record.data.severity })) };
			},
		}),
	},
	sweep: {
		everySeconds: 120,
		run: async (context) => {
			for await (const record of walkRecords(context, FINDING, { state: ["open", "upheld"] })) await context.features.act(FINDING, record.key, "fix");
		},
	},
});

export interface ConstraintData {
	readonly planSessionId: string;
	readonly nodeId: string;
	readonly sourceMemory: string;
	readonly text: string;
	readonly binding: boolean;
	readonly evidence?: string;
	readonly requestedBy?: Surface;
	readonly why?: string;
	readonly approvedBy?: Surface;
}

const constraint = z.object({
	planSessionId: planIdSchema,
	nodeId: nodeIdSchema,
	sourceMemory: tokenSchema,
	text: textSchema,
	binding: z.boolean(),
	repo: repoSchema,
});
const departure = z.object({ why: textSchema });

/** The newest verification verdict on a constraint from a participant or trusted runner that did not execute the node. */
async function verification(context: ServerContext, key: string, data: ConstraintData): Promise<{ held: boolean; evidence: string } | null> {
	const executors = new Set<Surface>();
	for await (const event of walkLedger(context.deps, { graph_id: data.planSessionId, node_id: data.nodeId })) {
		if (event.kind === "claim" || actionOf(event) === "ultrathink.node.report") executors.add(reporter(event) ?? event.surface);
	}
	const graph = await loadGraph(context.deps, data.planSessionId);
	const holder = graph?.nodes.find((node) => node.node_id === data.nodeId)?.claimed_by;
	if (holder) executors.add(holder);
	const allowed = participants(graph, context.deps.now());
	const verdicts = await facts(context.deps, data.planSessionId, "ultrathink.constraint.verdict");
	const found = verdicts.find((event) => {
		const by = reporter(event);
		return by !== null && !executors.has(by) && (allowed.has(by) || trustedRunner(context.deps.config, by)) && event.payload["constraint"] === key;
	});
	const held = found?.payload["held"];
	return found !== undefined && typeof held === "boolean" ? { held, evidence: found.id } : null;
}

function constraintsOf(context: ServerContext, planSessionId: string, nodeId: string) {
	return allRecords<ConstraintData>(context, CONSTRAINT, { keyPrefix: `${planSessionId}|${nodeId}|` });
}

export const constraintModule = feature<ConstraintData>({
	id: CONSTRAINT,
	read: "surface",
	create: creation<ConstraintData, z.infer<typeof constraint>>({
		role: "surface",
		input: constraint,
		key: (input) => recordKey(input.planSessionId, input.nodeId, shortDigest(input.sourceMemory)),
		repo: (input) => input.repo,
		guard: async (context) =>
			(await nodeRefusal(context, context.input.planSessionId, context.input.nodeId)) ?? repoRefusal(context.deps, context.input.planSessionId, context.input.repo),
		data: ({ input }) => ({
			planSessionId: input.planSessionId,
			nodeId: input.nodeId,
			sourceMemory: input.sourceMemory,
			text: input.text,
			binding: input.binding,
		}),
		event: "ultrathink.constraint.attached",
	}),
	actions: {
		honour: action<ConstraintData, unknown>({
			from: ["attached"],
			to: "honoured",
			role: "surface",
			input: z.unknown(),
			guard: async (context) => ((await verification(context, context.record.key, context.record.data))?.held === true ? null : "no independent evidence shows the constraint held"),
			data: async (context) => {
				const found = await verification(context, context.record.key, context.record.data);
				return found === null ? context.record.data : { ...context.record.data, evidence: found.evidence };
			},
		}),
		request_override: action<ConstraintData, z.infer<typeof departure>>({
			from: ["attached"],
			to: "override_requested",
			role: "surface",
			input: departure,
			guard: (context) => boundRefusal(context, context.record.data.planSessionId),
			data: ({ record, input, actor }) => ({ ...record.data, why: input.why, requestedBy: actor.surface }),
		}),
		approve: action<ConstraintData, unknown>({
			from: ["override_requested"],
			to: "overridden",
			role: "surface",
			input: z.unknown(),
			guard: async (context) => {
				if (context.actor.surface === context.record.data.requestedBy && !context.actor.isOperator) return "the requester cannot approve its own override";
				return planOwnerRefusal(context, context.record.data.planSessionId);
			},
			data: ({ record, actor }) => ({ ...record.data, approvedBy: actor.surface }),
		}),
		refuse: action<ConstraintData, unknown>({
			from: ["override_requested"],
			to: "attached",
			role: "surface",
			input: z.unknown(),
			guard: (context) => ownerRefusal(context, context.record.data.planSessionId),
		}),
		violate: action<ConstraintData, unknown>({
			from: ["attached"],
			to: "violated",
			role: "surface",
			input: z.unknown(),
			guard: async (context) => ((await verification(context, context.record.key, context.record.data))?.held === false ? null : "verification shows no breach"),
			data: async (context) => {
				const found = await verification(context, context.record.key, context.record.data);
				return found === null ? context.record.data : { ...context.record.data, evidence: found.evidence };
			},
			event: "ultrathink.constraint.violated",
		}),
	},
	queries: {
		/** A node closes only when every binding constraint was honoured or overridden; failed recalls are listed. */
		closure: query<{ planSessionId: string; nodeId: string }>({
			role: "surface",
			input: z.object({ planSessionId: planIdSchema, nodeId: nodeIdSchema }),
			run: async (context) => {
				const { planSessionId, nodeId } = context.input;
				const records = await constraintsOf(context, planSessionId, nodeId);
				const open = records.filter((record) => record.data.binding && record.state !== "honoured" && record.state !== "overridden");
				const failed = await facts(context.deps, planSessionId, "ultrathink.constraint.recall_failed");
				return { closable: open.length === 0, open: open.map((record) => ({ key: record.key, state: record.state })), recallFailures: failed.length };
			},
		}),
	},
	observe: {
		wants: (event) => actionOf(event) === "ultrathink.constraint.verdict",
		handle: async (event, context) => {
			const key = event.payload["constraint"];
			if (typeof key !== "string") return;
			if (!(await context.features.act(CONSTRAINT, key, "violate")).ok) await context.features.act(CONSTRAINT, key, "honour");
		},
	},
});
