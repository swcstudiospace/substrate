/** CF-LOOPS-01: the standing health policy of a loop, ratified by a second surface. */
import { z } from "zod";
import { type HealthPolicy, policyFrom } from "../../../loop-health.ts";
import type { LoopPolicy } from "../../catalogue/loops.ts";
import { action, creation, feature, type FeatureRecord, type ServerContext, query } from "../../engine/types.ts";
import { eachRecord, GraphId, graphOf, graphRefusal, None, Reason, recordsOf, RepoInput, sha } from "./shared.ts";

export const POLICY = "CF-LOOPS-01";

type PolicyData = LoopPolicy & { readonly generation?: number; readonly declineReason?: string; readonly reason?: string; readonly proposedBy?: string };

const limit = z.number().int().min(1).max(1_000_000);
const proposal = z.strictObject({ graphId: GraphId, repo: RepoInput, maxIterations: limit, churnLimit: limit, stallS: limit, reason: Reason });

const activeOf = (context: ServerContext, graphId: string) => recordsOf<PolicyData>(context, POLICY, { keyPrefix: `${graphId}|`, state: "active" });
const newest = (records: readonly FeatureRecord<PolicyData>[]): FeatureRecord<PolicyData> | undefined =>
	records.reduce<FeatureRecord<PolicyData> | undefined>((best, record) => (best === undefined || (record.data.generation ?? 0) > (best.data.generation ?? 0) ? record : best), undefined);

export interface EffectivePolicy {
	/** What verdicts are judged by. */
	readonly policy: HealthPolicy;
	readonly source: "policy" | "default";
	/** What the caller asked for where it differs from the standing policy; advisory only. */
	readonly override: Partial<HealthPolicy> | null;
}

/** The policy `loop_health` and `loop_budget` apply. With no active policy the caller's override applies as before; with the store down, the defaults. */
export async function effectiveLoopPolicy(context: ServerContext, graphId: string, override: Partial<HealthPolicy> = {}): Promise<EffectivePolicy> {
	const defaults = context.deps.config.loopHealth.policy;
	let active: FeatureRecord<PolicyData> | undefined;
	try {
		active = newest(await activeOf(context, graphId));
	} catch {
		return { policy: defaults, source: "default", override: Object.keys(override).length === 0 ? null : override };
	}
	if (active === undefined) return { policy: policyFrom({ ...defaults, ...override }), source: "default", override: null };
	const { maxIterations, churnLimit, stallS } = active.data;
	return { policy: { maxIterations, churnLimit, stallS }, source: "policy", override: Object.keys(override).length === 0 ? null : override };
}

export async function reconcilePolicies(context: ServerContext, graphId: string): Promise<void> {
	const active = await activeOf(context, graphId);
	const winner = newest(active);
	for (const record of active) if (record.key !== winner?.key) await context.features.act(POLICY, record.key, "supersede", {});
}

export const policyModule = feature<PolicyData>({
	id: POLICY,
	read: "surface",
	create: creation<PolicyData, z.output<typeof proposal>>({
		role: "surface",
		input: proposal,
		key: (input) => `${input.graphId}|${sha(input.maxIterations, input.churnLimit, input.stallS)}`,
		repo: (input) => input.repo,
		guard: ({ input, ...context }) => graphRefusal(context, input.graphId, input.repo),
		data: ({ input: { repo: _repo, ...limits } }) => limits,
		conflict: ({ record }) => (record.state === "rejected" || record.state === "superseded" ? `these limits were ${record.state}: move ${record.key} with repropose` : null),
		event: "loops.policy.proposed",
	}),
	actions: {
		ratify: action<PolicyData, z.output<typeof None>>({
			from: ["proposed"],
			to: "active",
			role: "peer",
			input: None,
			// Ratifications of one graph are ordered, so each takes a generation above the one before.
			lock: ({ record }) => `loops-policy:${record.data.graphId}`,
			guard: async (context) => {
				if (context.actor.surface === context.record.data.proposedBy) return "whoever proposed the policy again may not ratify it";
				return (await graphOf(context, context.record.data.graphId)) === null ? "the graph is not in the index" : null;
			},
			data: async (context) => {
				const all = await recordsOf<PolicyData>(context, POLICY, { keyPrefix: `${context.record.data.graphId}|` });
				const top = newest(all)?.data.generation ?? 0;
				const current = newest(all.filter((record) => record.state === "active"));
				return { ...context.record.data, generation: top + 1, ...(current === undefined ? {} : { supersedes: current.key }) };
			},
			effect: (context) => reconcilePolicies(context, context.record.data.graphId),
			event: "loops.policy.activated",
		}),
		decline: action<PolicyData, { reason: string }>({
			from: ["proposed"],
			to: "rejected",
			role: "surface",
			input: z.strictObject({ reason: Reason }),
			guard: ({ record, actor }) => (actor.isOperator || actor.surface !== record.owner ? null : "a peer or an operator declines a policy"),
			data: ({ record, input }) => ({ ...record.data, declineReason: input.reason }),
			event: "loops.policy.rejected",
		}),
		repropose: action<PolicyData, { reason: string }>({
			from: ["rejected", "superseded"],
			to: "proposed",
			role: "surface",
			input: z.strictObject({ reason: Reason }),
			data: ({ record, actor, input }) => {
				const { generation: _generation, supersedes: _supersedes, declineReason: _declined, ...limits } = record.data;
				return { ...limits, reason: input.reason, proposedBy: actor.surface };
			},
			event: "loops.policy.proposed",
		}),
		supersede: action<PolicyData, z.output<typeof None>>({
			from: ["active"],
			to: "superseded",
			role: "server",
			input: None,
			guard: async (context) =>
				(await activeOf(context, context.record.data.graphId)).some((other) => (other.data.generation ?? 0) > (context.record.data.generation ?? 0)) ? null : "no later policy of this graph is active",
			event: "loops.policy.superseded",
		}),
	},
	queries: {
		effective: query<{ graphId: string; repo: string | null; maxIterations?: number | undefined; churnLimit?: number | undefined; stallS?: number | undefined }>({
			role: "surface",
			input: z.strictObject({ graphId: GraphId, repo: RepoInput, maxIterations: limit.optional(), churnLimit: limit.optional(), stallS: limit.optional() }),
			run: async (context) => {
				const { graphId, repo, maxIterations, churnLimit, stallS } = context.input;
				const refused = await graphRefusal(context, graphId, repo).catch(() => null);
				if (refused !== null) return { refused };
				return effectiveLoopPolicy(context, graphId, { ...(maxIterations === undefined ? {} : { maxIterations }), ...(churnLimit === undefined ? {} : { churnLimit }), ...(stallS === undefined ? {} : { stallS }) });
			},
		}),
	},
	sweep: {
		everySeconds: 300,
		run: async (context) => {
			const graphs = new Set<string>();
			await eachRecord<PolicyData>(context, POLICY, { state: "active" }, async (record) => {
				graphs.add(record.data.graphId);
			});
			for (const graphId of graphs) await reconcilePolicies(context, graphId);
		},
	},
});
