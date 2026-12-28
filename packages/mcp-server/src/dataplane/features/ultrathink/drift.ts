/** CF-ULTRATHINK-08 spec revision acknowledgement and CF-ULTRATHINK-10 stale plan drift. */
import { z } from "zod";
import { SURFACES, type Surface } from "../../../types.ts";
import { action, creation, feature, query, writerOf, type ServerContext } from "../../engine/types.ts";
import {
	actionOf, allRecords, appliedAmendments, boundRefusal, digest, facts, ownerRefusal, participantFacts, payloadString, payloadStrings,
	planHead, planIdSchema, planOwnerRefusal, proposeAmendment, recordKey, reporter, repoRefusal, repoSchema, reworkLanded, shortDigest, tokenSchema,
} from "./shared.ts";

const SPEC = "CF-ULTRATHINK-08";
const DRIFT = "CF-ULTRATHINK-10";

export interface SpecData {
	readonly planSessionId: string;
	readonly revision: number;
	readonly specDigest: string;
	readonly changedSections: readonly string[];
	readonly executors: readonly Surface[];
	readonly laggards?: readonly Surface[];
	readonly staleSince?: string;
}

const published = z.object({
	planSessionId: planIdSchema,
	spec: z.string().min(1).max(200_000),
	executors: z.array(z.enum(SURFACES)).min(1).max(32),
	changedSections: z.array(z.string().max(200)).max(64).default([]),
	repo: repoSchema,
});

function specsOf(context: ServerContext, planSessionId: string) {
	return allRecords<SpecData>(context, SPEC, { keyPrefix: `${planSessionId}|` });
}

/** The executors that have themselves quoted this digest, at or after `since`. */
async function quoted(context: ServerContext, data: SpecData, since: string): Promise<Set<Surface>> {
	const seen = new Set<Surface>();
	for (const event of await facts(context.deps, data.planSessionId, "ultrathink.spec.ack")) {
		const by = reporter(event);
		if (by !== null && event.payload["specDigest"] === data.specDigest && event.ts >= since) seen.add(by);
	}
	return seen;
}

/** Executors that reported output built against an earlier revision of the plan's spec. */
async function laggardsOf(context: ServerContext, data: SpecData): Promise<Surface[]> {
	const older = new Set((await specsOf(context, data.planSessionId)).filter((record) => record.data.revision < data.revision).map((record) => record.data.specDigest));
	const reports = await facts(context.deps, data.planSessionId, "ultrathink.spec.report");
	const laggards = new Set<Surface>();
	for (const event of reports) {
		const reported = payloadString(event, "specDigest");
		const by = reporter(event);
		if (by !== null && reported !== null && older.has(reported) && data.executors.includes(by)) laggards.add(by);
	}
	return [...laggards];
}

async function newerRevision(context: ServerContext, data: SpecData): Promise<boolean> {
	return (await specsOf(context, data.planSessionId)).some((record) => record.data.revision > data.revision);
}

export const specModule = feature<SpecData>({
	id: SPEC,
	read: "surface",
	create: creation<SpecData, z.infer<typeof published>>({
		role: "surface",
		input: published,
		key: (input) => recordKey(input.planSessionId, digest(input.spec)),
		repo: (input) => input.repo,
		guard: async (context) => (await ownerRefusal(context, context.input.planSessionId)) ?? repoRefusal(context.deps, context.input.planSessionId, context.input.repo),
		data: async (context) => {
			const { input } = context;
			const earlier = await specsOf(context, input.planSessionId);
			return {
				planSessionId: input.planSessionId,
				revision: Math.max(0, ...earlier.map((record) => record.data.revision)) + 1,
				specDigest: digest(input.spec),
				changedSections: input.changedSections,
				executors: [...new Set(input.executors)],
			};
		},
		effect: async (context) => {
			for (const record of await specsOf(context, context.record.data.planSessionId)) {
				if (record.data.revision < context.record.data.revision) await context.features.act(SPEC, record.key, "retire");
			}
		},
		event: "ultrathink.spec.published",
	}),
	actions: {
		acknowledge: action<SpecData, unknown>({
			from: ["published"],
			to: "acknowledged",
			role: "surface",
			input: z.unknown(),
			guard: async (context) => {
				const { data } = context.record;
				const seen = await quoted(context, data, "");
				const missing = data.executors.filter((executor) => !seen.has(executor));
				return missing.length === 0 ? null : `not every executor has quoted the digest: ${missing.join(", ")}`;
			},
		}),
		mark_stale: action<SpecData, unknown>({
			from: ["published"],
			to: "stale",
			role: "surface",
			input: z.unknown(),
			guard: async (context) => ((await laggardsOf(context, context.record.data)).length > 0 ? null : "no executor reported output against an older digest"),
			data: async (context) => ({ ...context.record.data, laggards: await laggardsOf(context, context.record.data), staleSince: context.deps.now().toISOString() }),
			event: "ultrathink.spec.stale",
		}),
		catch_up: action<SpecData, unknown>({
			from: ["stale"],
			to: "acknowledged",
			role: "surface",
			input: z.unknown(),
			guard: async (context) => {
				const { data } = context.record;
				const seen = await quoted(context, data, data.staleSince ?? "");
				return data.laggards?.every((laggard) => seen.has(laggard)) ? null : "laggards have not re-read and quoted the digest";
			},
		}),
		retire: action<SpecData, unknown>({
			from: ["acknowledged", "published"],
			to: "retired",
			role: "surface",
			input: z.unknown(),
			guard: async (context) => ((await newerRevision(context, context.record.data)) ? null : "no newer revision is published"),
		}),
	},
	queries: {
		/** Whether a result built against `specDigest` is current; an executor that cannot ask keeps the digest it holds. */
		check: query<{ planSessionId: string; specDigest: string }>({
			role: "surface",
			input: z.object({ planSessionId: planIdSchema, specDigest: z.string().regex(/^[0-9a-f]{64}$/) }),
			run: async (context) => {
				const specs = await specsOf(context, context.input.planSessionId);
				const latest = specs.sort((a, b) => b.data.revision - a.data.revision)[0];
				if (latest === undefined) return { status: "unknown" };
				return { status: latest.data.specDigest === context.input.specDigest ? "current" : "stale", revision: latest.data.revision, specDigest: latest.data.specDigest };
			},
		}),
	},
	observe: {
		wants: (event) => event.graph_id !== null && (actionOf(event) === "ultrathink.spec.report" || actionOf(event) === "ultrathink.spec.ack"),
		handle: async (event, context) => {
			if (event.graph_id === null) return;
			for (const record of await specsOf(context, event.graph_id)) {
				if (record.state === "published") {
					if (!(await context.features.act(SPEC, record.key, "mark_stale")).ok) await context.features.act(SPEC, record.key, "acknowledge");
				} else if (record.state === "stale") {
					await context.features.act(SPEC, record.key, "catch_up");
				}
			}
		},
	},
});

export interface TouchedNode {
	readonly node: string;
	readonly paths: readonly string[];
}

export interface DriftData {
	readonly planSessionId: string;
	readonly baseCommit: string;
	readonly headCommit: string;
	readonly paths: readonly string[];
	readonly touched: readonly TouchedNode[];
	readonly checker?: Surface;
	readonly acceptedBy?: Surface;
	readonly amendment?: string;
}

const commit = z.string().regex(/^[0-9a-f]{7,64}$/);
const comparison = z.object({ planSessionId: planIdSchema, baseCommit: commit, headCommit: commit, repo: repoSchema });
const acceptance = z.object({ reason: tokenSchema.optional() });

/** Paths changed between two commits, including both names of a rename, as the host that ran the diff reported them. */
async function changedPaths(context: ServerContext, planSessionId: string, base: string, head: string): Promise<Set<string> | null> {
	const report = (await participantFacts(context.deps, planSessionId, "ultrathink.repo.diff")).find(
		(event) => event.payload["baseCommit"] === base && event.payload["headCommit"] === head,
	);
	return report === undefined ? null : new Set([...payloadStrings(report, "paths"), ...payloadStrings(report, "renamedFrom")]);
}

/** The plan's nodes whose cited paths changed. */
async function touchedNodes(context: ServerContext, planSessionId: string, changed: ReadonlySet<string>): Promise<TouchedNode[]> {
	const touched = new Map<string, Set<string>>();
	for (const event of await participantFacts(context.deps, planSessionId, "ultrathink.plan.paths")) {
		if (event.node_id === null) continue;
		for (const path of payloadStrings(event, "paths")) {
			if (!changed.has(path)) continue;
			const paths = touched.get(event.node_id);
			if (paths === undefined) touched.set(event.node_id, new Set([path]));
			else paths.add(path);
		}
	}
	return [...touched].map(([node, paths]) => ({ node, paths: [...paths].sort() }));
}

/** The claimant's verdict on exactly the head commit this record checked: true when an interface changed. */
async function verdict(context: ServerContext, key: string, data: DriftData): Promise<boolean | null> {
	const report = (await facts(context.deps, data.planSessionId, "ultrathink.drift.verdict")).find(
		(event) => data.checker !== undefined && writerOf(event) === data.checker && event.payload["drift"] === key && event.payload["headCommit"] === data.headCommit,
	);
	const changed = report?.payload["interfacesChanged"];
	return typeof changed === "boolean" ? changed : null;
}

const driftAmendment = (key: string): string => `drift-${shortDigest(key)}`;

export const driftModule = feature<DriftData>({
	id: DRIFT,
	read: "surface",
	create: creation<DriftData, z.infer<typeof comparison>>({
		role: "surface",
		input: comparison,
		key: (input) => recordKey(input.planSessionId, input.baseCommit, input.headCommit),
		repo: (input) => input.repo,
		guard: async (context) => (await boundRefusal(context, context.input.planSessionId)) ?? repoRefusal(context.deps, context.input.planSessionId, context.input.repo),
		data: ({ input }) => ({ planSessionId: input.planSessionId, baseCommit: input.baseCommit, headCommit: input.headCommit, paths: [], touched: [] }),
		effect: async (context) => {
			await context.features.act(DRIFT, context.record.key, "detect");
		},
	}),
	actions: {
		detect: action<DriftData, unknown>({
			from: ["fresh"],
			to: "drifted",
			role: "surface",
			input: z.unknown(),
			guard: async (context) => {
				const { data } = context.record;
				const changed = await changedPaths(context, data.planSessionId, data.baseCommit, data.headCommit);
				if (changed === null) return "no diff between these commits has been reported: drift is unknown";
				return (await touchedNodes(context, data.planSessionId, changed)).length > 0 ? null : "no cited path changed";
			},
			data: async (context) => {
				const { data } = context.record;
				const changed = (await changedPaths(context, data.planSessionId, data.baseCommit, data.headCommit)) ?? new Set<string>();
				const touched = await touchedNodes(context, data.planSessionId, changed);
				return { ...data, touched, paths: [...new Set(touched.flatMap((node) => node.paths))].sort() };
			},
			event: "ultrathink.plan.drifted",
		}),
		claim: action<DriftData, unknown>({
			from: ["drifted"],
			to: "revalidating",
			role: "surface",
			input: z.unknown(),
			guard: (context) => boundRefusal(context, context.record.data.planSessionId),
			data: ({ record, actor }) => ({ ...record.data, checker: actor.surface }),
		}),
		accept: action<DriftData, unknown>({
			from: ["revalidating"],
			to: "accepted",
			role: "surface",
			input: z.unknown(),
			guard: async (context) => {
				const changed = await verdict(context, context.record.key, context.record.data);
				if (changed === null) return "the claimant has not reported a verdict on this head commit";
				return changed ? "an interface changed: invalidate" : null;
			},
			event: "ultrathink.plan.revalidated",
		}),
		invalidate: action<DriftData, unknown>({
			from: ["revalidating"],
			to: "invalidated",
			role: "surface",
			input: z.unknown(),
			guard: async (context) => ((await verdict(context, context.record.key, context.record.data)) === true ? null : "no verdict says an interface the nodes rely on changed"),
			data: ({ record }) => ({ ...record.data, amendment: recordKey(record.data.planSessionId, driftAmendment(record.key)) }),
			effect: async (context) => {
				const { data } = context.record;
				await proposeAmendment(context, {
					planSessionId: data.planSessionId,
					clientKey: driftAmendment(context.record.key),
					baseRevision: await planHead(context, data.planSessionId),
					invalidates: data.touched.map((node) => node.node),
					reason: `interfaces changed between ${data.baseCommit} and ${data.headCommit}`,
					...(context.record.repo === null ? {} : { repo: context.record.repo }),
				});
			},
			event: "ultrathink.plan.revalidated",
		}),
		owner_accept: action<DriftData, z.infer<typeof acceptance>>({
			from: ["drifted"],
			to: "accepted",
			role: "surface",
			input: acceptance,
			guard: (context) => planOwnerRefusal(context, context.record.data.planSessionId),
			data: ({ record, actor }) => ({ ...record.data, acceptedBy: actor.surface }),
			event: "ultrathink.plan.revalidated",
		}),
	},
	queries: {
		/** Whether a node may run at `headCommit`. A commit nothing checked is unknown, never fresh. */
		node: query<{ planSessionId: string; nodeId: string; headCommit: string }>({
			role: "surface",
			input: z.object({ planSessionId: planIdSchema, nodeId: z.string().max(128), headCommit: commit }),
			run: async (context) => {
				const { planSessionId, nodeId, headCommit } = context.input;
				const records = await allRecords<DriftData>(context, DRIFT, { keyPrefix: `${planSessionId}|` });
				const applied = await appliedAmendments(context, planSessionId);
				// An invalidation stops blocking once the node's rework has landed.
				const blocking = records.find(
					(record) =>
						record.data.touched.some((node) => node.node === nodeId) &&
						(record.state === "drifted" ||
							record.state === "revalidating" ||
							(record.state === "invalidated" && !reworkLanded(applied, record.data.amendment, [nodeId], record.updatedAt))),
				);
				if (blocking !== undefined) return { blocked: true, status: blocking.state, drift: blocking.key };
				const checked = records.some((record) => record.data.headCommit === headCommit);
				return { blocked: false, status: checked ? "checked" : "unknown" };
			},
		}),
	},
});
