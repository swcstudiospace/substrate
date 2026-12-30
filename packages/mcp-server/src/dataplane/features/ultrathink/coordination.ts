/** CF-ULTRATHINK-06 cross-session plan overlap and CF-ULTRATHINK-12 fenced cross-host pickup. */
import { z } from "zod";
import type { SubstrateEvent, Surface } from "../../../types.ts";
import {
	action, creation, feature, query, walkLedger, walkRecords, writerOf, type ActionContext, type FeatureDeps, type ServerContext,
} from "../../engine/types.ts";
import {
	actionOf, allRecords, facts, isLive, isTerminal, loadGraph, participantFacts, participants, payloadStrings,
	planIdSchema, planOwnerRefusal, recordKey, reporter, repoRefusal, repoSchema, shortDigest, textSchema, tokenSchema,
} from "./shared.ts";

const OVERLAP = "CF-ULTRATHINK-06";
const HANDOFF = "CF-ULTRATHINK-12";
const PATHS_ACTION = "ultrathink.plan.paths";
const LIVE_WINDOW_MS = 15 * 60_000;

export interface OverlapData {
	readonly left: string;
	readonly right: string;
	readonly repo: string;
	readonly paths: readonly string[];
	readonly first?: string;
	readonly owners?: Readonly<Record<string, string>>;
	readonly dismissedBy?: Surface;
}

const overlap = z.object({
	left: planIdSchema,
	right: planIdSchema,
	repo: z.string().min(1).max(200),
	paths: z.array(z.string().min(1).max(400)).min(1).max(200),
});
const order = z.object({ first: planIdSchema });
const partition = z.object({ owners: z.record(z.string().max(400), planIdSchema) });

const pair = (left: string, right: string): [string, string] => (left < right ? [left, right] : [right, left]);
const sorted = (paths: readonly string[]): string[] => [...new Set(paths)].sort();

/** Every path a plan declared in a repository. */
async function declaredPaths(deps: FeatureDeps, planSessionId: string, repo: string): Promise<Set<string>> {
	const paths = new Set<string>();
	for (const event of await participantFacts(deps, planSessionId, PATHS_ACTION)) {
		if (event.repo === repo) for (const path of payloadStrings(event, "paths")) paths.add(path);
	}
	return paths;
}

async function planEnded(deps: FeatureDeps, planSessionId: string): Promise<boolean> {
	const graph = await loadGraph(deps, planSessionId);
	if (graph === null) return false;
	if (graph.status !== null && ["done", "completed", "canceled", "closed"].includes(graph.status)) return true;
	return graph.nodes.length > 0 && graph.nodes.every(isTerminal);
}

async function planLive(deps: FeatureDeps, planSessionId: string): Promise<boolean> {
	if (await planEnded(deps, planSessionId)) return false;
	const now = deps.now();
	const graph = await loadGraph(deps, planSessionId);
	if (graph?.nodes.some((node) => isLive(node, now))) return true;
	// An ownerless graph has no surface whose events keep it live.
	if (graph === null || graph.surface === null) return false;
	for await (const event of walkLedger(deps, { graph_id: planSessionId, since: new Date(now.getTime() - LIVE_WINDOW_MS).toISOString() })) {
		if (writerOf(event) === graph.surface) return true;
	}
	return false;
}

/** Which of the two sessions this surface owns. */
async function ownedSides(context: ActionContext<OverlapData, unknown>): Promise<{ owned: string[]; others: { plan: string; owner: Surface | null }[] }> {
	const { left, right } = context.record.data;
	const owned: string[] = [];
	const others: { plan: string; owner: Surface | null }[] = [];
	for (const plan of [left, right]) {
		const owner = (await loadGraph(context.deps, plan))?.surface ?? null;
		if (owner === context.actor.surface) owned.push(plan);
		else others.push({ plan, owner });
	}
	return { owned, others };
}

/**
 * A proposal binds both owners: the caller owns one session and the owner of each other one accepted the same
 * resolution on the ledger.
 */
async function consentRefusal(context: ActionContext<OverlapData, unknown>, matches: (event: SubstrateEvent) => boolean): Promise<string | null> {
	const { owned, others } = await ownedSides(context);
	if (owned.length === 0) return "only the owner of one of the two sessions may resolve the overlap";
	for (const other of others) {
		const accepts = await facts(context.deps, other.plan, "ultrathink.overlap.accept");
		const agreed = accepts.some((event) => other.owner !== null && writerOf(event) === other.owner && event.payload["overlap"] === context.record.key && matches(event));
		if (!agreed) return `the owner of ${other.plan} has not accepted this resolution`;
	}
	return null;
}

/** Detections skipped because the ledger or the graph could not be read. */
let misses = 0;

async function detect(event: SubstrateEvent, context: ServerContext): Promise<void> {
	const plan = event.graph_id;
	const repo = event.repo;
	if (plan === null || repo === null) return;
	const mine = new Set(payloadStrings(event, "paths"));
	if (mine.size === 0) return;
	const reporters = new Map<string, Set<Surface>>();
	/** Whether a participant of the plan declared these paths. */
	const declared = async (planId: string, from: SubstrateEvent): Promise<boolean> => {
		let allowed = reporters.get(planId);
		if (allowed === undefined) {
			allowed = participants(await loadGraph(context.deps, planId), context.deps.now());
			reporters.set(planId, allowed);
		}
		const by = reporter(from);
		return by !== null && allowed.has(by);
	};
	if (!(await declared(plan, event))) return;
	const shared = new Map<string, Set<string>>();
	for await (const other of walkLedger(context.deps, { repo, action: PATHS_ACTION })) {
		if (other.graph_id === null || other.graph_id === plan) continue;
		const common = payloadStrings(other, "paths").filter((path) => mine.has(path));
		if (common.length === 0 || !(await declared(other.graph_id, other))) continue;
		const paths = shared.get(other.graph_id);
		if (paths === undefined) shared.set(other.graph_id, new Set(common));
		else for (const path of common) paths.add(path);
	}
	for (const [other, paths] of shared) {
		if (await planEnded(context.deps, other)) continue;
		const [left, right] = pair(plan, other);
		const created = await context.features.create(OVERLAP, { left, right, repo, paths: sorted([...paths]) });
		if (created.ok) await context.features.act(OVERLAP, created.record.key, "notify");
	}
}

export const overlapModule = feature<OverlapData>({
	id: OVERLAP,
	read: "surface",
	create: creation<OverlapData, z.infer<typeof overlap>>({
		role: "surface",
		input: overlap,
		key: (input) => recordKey(...pair(input.left, input.right), shortDigest([input.repo, sorted(input.paths)])),
		repo: (input) => input.repo,
		guard: async ({ deps, input }) => {
			if (input.left === input.right) return "a plan does not overlap itself";
			for (const plan of [input.left, input.right]) {
				const declared = await declaredPaths(deps, plan, input.repo);
				const missing = input.paths.find((path) => !declared.has(path));
				if (missing !== undefined) return `plan ${plan} did not declare ${missing}`;
			}
			return null;
		},
		data: ({ input }) => {
			const [left, right] = pair(input.left, input.right);
			return { left, right, repo: input.repo, paths: sorted(input.paths) };
		},
		event: "ultrathink.overlap.detected",
	}),
	actions: {
		notify: action<OverlapData, unknown>({
			from: ["detected"],
			to: "notified",
			role: "surface",
			input: z.unknown(),
			guard: async ({ record, deps }) => ((await planLive(deps, record.data.left)) && (await planLive(deps, record.data.right)) ? null : "both sessions are not live"),
		}),
		sequence: action<OverlapData, z.infer<typeof order>>({
			from: ["notified"],
			to: "sequenced",
			role: "surface",
			input: order,
			guard: async (context) => {
				const { left, right } = context.record.data;
				if (context.input.first !== left && context.input.first !== right) return "first must be one of the two sessions";
				return consentRefusal(context, (event) => event.payload["first"] === context.input.first);
			},
			data: ({ record, input }) => ({ ...record.data, first: input.first }),
			event: "ultrathink.overlap.resolved",
		}),
		split: action<OverlapData, z.infer<typeof partition>>({
			from: ["notified"],
			to: "split",
			role: "surface",
			input: partition,
			guard: async (context) => {
				const { paths, left, right } = context.record.data;
				const { owners } = context.input;
				if (Object.keys(owners).length !== paths.length || !paths.every((path) => owners[path] === left || owners[path] === right)) {
					return "every overlapping path, and only those, must be given to one of the two sessions";
				}
				const wanted = shortDigest(paths.map((path) => [path, owners[path]]));
				return consentRefusal(context, (event) => event.payload["split"] === wanted);
			},
			data: ({ record, input }) => ({ ...record.data, owners: input.owners }),
			event: "ultrathink.overlap.resolved",
		}),
		dismiss: action<OverlapData, unknown>({
			from: ["notified"],
			to: "dismissed",
			role: "surface",
			input: z.unknown(),
			guard: async (context) => ((await ownedSides(context)).owned.length > 0 || context.actor.isOperator ? null : "only an owner of one of the sessions may dismiss it"),
			data: ({ record, actor }) => ({ ...record.data, dismissedBy: actor.surface }),
			event: "ultrathink.overlap.resolved",
		}),
		end: action<OverlapData, unknown>({
			from: ["detected"],
			to: "dismissed",
			role: "surface",
			input: z.unknown(),
			guard: async ({ record, deps }) => ((await planEnded(deps, record.data.left)) || (await planEnded(deps, record.data.right)) ? null : "neither plan has ended"),
			event: "ultrathink.overlap.resolved",
		}),
	},
	queries: {
		"for-plan": query<{ planSessionId: string }>({
			role: "surface",
			input: z.object({ planSessionId: planIdSchema }),
			run: async (context) => {
				const records = await allRecords<OverlapData>(context, OVERLAP);
				const mine = records.filter((record) => record.data.left === context.input.planSessionId || record.data.right === context.input.planSessionId);
				return { overlaps: mine.map((record) => ({ key: record.key, state: record.state, paths: record.data.paths })), detectionMisses: misses };
			},
		}),
	},
	observe: {
		wants: (event) => event.graph_id !== null && actionOf(event) === PATHS_ACTION,
		handle: async (event, context) => {
			try {
				await detect(event, context);
			} catch {
				// Planning proceeds without detection; the miss is counted and reported.
				misses += 1;
			}
		},
	},
	sweep: {
		everySeconds: 60,
		run: async (context) => {
			for await (const record of walkRecords(context, OVERLAP, { state: "detected" })) {
				if (!(await context.features.act(OVERLAP, record.key, "end")).ok) await context.features.act(OVERLAP, record.key, "notify");
			}
		},
	},
});

export interface HandoffData {
	readonly planSessionId: string;
	readonly fence: number;
	readonly fromHost: string;
	readonly toHost?: string;
	readonly deadline: string;
	readonly completedNodes: readonly string[];
	readonly declinedWhy?: string;
}

const offer = z.object({
	planSessionId: planIdSchema,
	fence: z.number().int().min(1),
	fromHost: tokenSchema,
	/** Omitted: any other host of the owner may claim. */
	toHost: tokenSchema.optional(),
	deadlineSeconds: z.number().int().min(30).max(86_400).default(900),
	repo: repoSchema,
});
const host = z.object({ host: tokenSchema });
const refusalNote = z.object({ host: tokenSchema, why: textSchema });

function handoffsOf(context: ServerContext, planSessionId: string) {
	return allRecords<HandoffData>(context, HANDOFF, { keyPrefix: `${planSessionId}|` });
}

const past = (data: HandoffData, now: Date): boolean => Date.parse(data.deadline) <= now.getTime();

async function hasLiveLease(deps: FeatureDeps, planSessionId: string): Promise<boolean> {
	const graph = await loadGraph(deps, planSessionId);
	if (graph === null) throw new Error(`plan ${planSessionId} cannot be read`);
	return graph.nodes.some((node) => isLive(node, deps.now()));
}

function targetRefusal(data: HandoffData, claimed: string): string | null {
	if (claimed === data.fromHost) return "the source host cannot take over from itself";
	return data.toHost === undefined || data.toHost === claimed ? null : `the offer names ${data.toHost}`;
}

export const handoffModule = feature<HandoffData>({
	id: HANDOFF,
	read: "surface",
	create: creation<HandoffData, z.infer<typeof offer>>({
		role: "surface",
		input: offer,
		key: (input) => recordKey(input.planSessionId, input.fence),
		repo: (input) => input.repo,
		guard: async (context) => {
			const { input } = context;
			const others = (await handoffsOf(context, input.planSessionId)).filter((record) => record.data.fence !== input.fence);
			if (others.some((record) => record.data.fence > input.fence)) return "the fence must be newer than every earlier one";
			if (others.some((record) => record.state === "offered" || record.state === "accepted")) return "another handoff of this plan is still open";
			return (await planOwnerRefusal(context, input.planSessionId)) ?? repoRefusal(context.deps, input.planSessionId, input.repo);
		},
		data: async ({ input, deps }) => {
			const graph = await loadGraph(deps, input.planSessionId);
			return {
				planSessionId: input.planSessionId,
				fence: input.fence,
				fromHost: input.fromHost,
				...(input.toHost === undefined ? {} : { toHost: input.toHost }),
				deadline: new Date(deps.now().getTime() + input.deadlineSeconds * 1000).toISOString(),
				completedNodes: graph?.nodes.filter((node) => node.state === "completed").map((node) => node.node_id) ?? [],
			};
		},
		event: "ultrathink.handoff.offered",
	}),
	actions: {
		accept: action<HandoffData, z.infer<typeof host>>({
			from: ["offered"],
			to: "accepted",
			role: "surface",
			input: host,
			guard: async (context) => {
				const { data } = context.record;
				if (past(data, context.deps.now())) return "the offer expired";
				return targetRefusal(data, context.input.host) ?? planOwnerRefusal(context, data.planSessionId);
			},
			data: ({ record, input }) => ({ ...record.data, toHost: input.host }),
		}),
		transfer: action<HandoffData, z.infer<typeof host>>({
			from: ["accepted"],
			to: "transferred",
			role: "surface",
			input: host,
			guard: async (context) => {
				const { data } = context.record;
				if (context.input.host !== data.fromHost) return "only the source host releases the plan";
				if (await hasLiveLease(context.deps, data.planSessionId)) return "the source still holds a live node lease: stop dispatch and release it";
				return planOwnerRefusal(context, data.planSessionId);
			},
			event: "ultrathink.handoff.transferred",
		}),
		decline: action<HandoffData, z.infer<typeof refusalNote>>({
			from: ["offered"],
			to: "declined",
			role: "surface",
			input: refusalNote,
			guard: async (context) => targetRefusal(context.record.data, context.input.host) ?? planOwnerRefusal(context, context.record.data.planSessionId),
			data: ({ record, input }) => ({ ...record.data, declinedWhy: input.why }),
		}),
		expire_unclaimed: action<HandoffData, unknown>({
			from: ["offered"],
			to: "expired",
			role: "surface",
			input: z.unknown(),
			guard: ({ record, deps }) => (past(record.data, deps.now()) ? null : "the deadline has not passed"),
		}),
		expire_held: action<HandoffData, unknown>({
			from: ["accepted"],
			to: "expired",
			role: "surface",
			input: z.unknown(),
			guard: async ({ record, deps }) => {
				if (!past(record.data, deps.now())) return "the deadline has not passed";
				return (await hasLiveLease(deps, record.data.planSessionId)) ? null : "the source released its lease: transfer can complete";
			},
		}),
	},
	queries: {
		/** Whether a host may dispatch with its fence: after a transfer only the new owner's fence passes. */
		fence: query<{ planSessionId: string; host: string; fence: number }>({
			role: "surface",
			input: z.object({ planSessionId: planIdSchema, host: tokenSchema, fence: z.number().int().min(0) }),
			run: async (context) => {
				const transferred = (await handoffsOf(context, context.input.planSessionId)).filter((record) => record.state === "transferred");
				const current = transferred.sort((a, b) => b.data.fence - a.data.fence)[0];
				if (current === undefined) return { allowed: true, fence: 0 };
				return { allowed: context.input.fence === current.data.fence && context.input.host === current.data.toHost, fence: current.data.fence };
			},
		}),
	},
	sweep: {
		everySeconds: 30,
		run: async (context) => {
			for await (const record of walkRecords(context, HANDOFF, { state: "offered" })) await context.features.act(HANDOFF, record.key, "expire_unclaimed");
			for await (const record of walkRecords(context, HANDOFF, { state: "accepted" })) await context.features.act(HANDOFF, record.key, "expire_held");
		},
	},
});
