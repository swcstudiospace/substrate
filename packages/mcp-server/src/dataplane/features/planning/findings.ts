/** CF-PLANNING-13: every finding, fix and re-review as its own record, so provenance has no chain read cap. */
import { z } from "zod";
import { authorizeRepo } from "../../../repo-scope.ts";
import {
	parseRecord,
	refsFor,
	repoOfPr,
	traceFrom,
	type FindingStatus,
	type RecordFields,
	type VerdictGraph,
} from "../../../verdict-graph.ts";
import { action, creation, feature, query, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { syncBlockers } from "./blockers.ts";
import { allRecords, FINDINGS_ID, graphGranted, graphView, holdsClaim, importChain } from "./shared.ts";

const ID = FINDINGS_ID;

export interface FindingData extends RecordFields {
	readonly by: string;
	readonly at: string;
	readonly repo: string | null;
	/** Findings only: the fix and re-review records that have already moved this finding. */
	readonly consumed: readonly string[];
	/** When the re-review that last reopened the finding was recorded: only a newer fix answers it. */
	readonly reopenedAt?: string;
}

const Ref = z.string().max(128);
const Input = z.strictObject({
	node_kind: z.enum(["finding", "fix", "rereview"]),
	ref: Ref,
	graph_id: Ref.nullable().optional(),
	pr_url: z.string().max(400).nullable().optional(),
	severity: z.string().max(16).nullable().optional(),
	summary: z.string().max(2000).nullable().optional(),
	fixes: z.array(Ref).max(20).optional(),
	of: z.array(Ref).max(20).optional(),
	change: z.string().max(200).nullable().optional(),
	outcome: z.string().max(16).nullable().optional(),
	/** Set only by the history import. */
	by: Ref.optional(),
	at: z.string().max(64).optional(),
});
type Input = z.infer<typeof Input>;

function fieldsOf(input: Input): RecordFields {
	const parsed = parseRecord(input);
	if (!parsed.ok) throw new Error(parsed.problem);
	return parsed.value;
}

const findingsAll = (context: ServerContext) => allRecords<FindingData>(context, ID);

/** Whether `surface` wrote a fix of the finding: it then cannot also be the one who reviews it. */
const wroteFix = async (context: ServerContext, finding: string, surface: string): Promise<boolean> =>
	(await findingsAll(context)).some(({ data }) => data.node_kind === "fix" && data.by === surface && data.targets.includes(finding));

/** Moves the findings a fix or re-review names; whatever could not move yet is retried by the sweep. */
async function apply(context: ServerContext, record: FeatureRecord<FindingData>): Promise<void> {
	const { node_kind: kind, outcome } = record.data;
	if (kind === "finding") return;
	const move = kind === "fix" ? "fix" : outcome === "resolved" ? "verify" : outcome === "unresolved" ? "reopen" : "dismiss";
	for (const target of record.data.targets) await context.features.act(ID, target, move, { by: record.key });
}

/** The action of a finding: allowed when the named record is a fix or re-review of it that has not yet counted. */
function answer(from: readonly string[], to: string, kind: "fix" | "rereview", outcome: string | null) {
	return action<FindingData, { by: string }>({
		from,
		to,
		role: "server",
		input: z.strictObject({ by: Ref }),
		async guard(context) {
			const { record, input } = context;
			if (record.data.node_kind !== "finding") return "only a finding changes status";
			const by = await context.features.get<FindingData>(ID, input.by);
			if (by === null || by.data.node_kind !== kind || !by.data.targets.includes(record.key) || (outcome !== null && by.data.outcome !== outcome)) return "no such record answers this finding";
			if (record.data.consumed.includes(by.key)) return "that record has already counted";
			if (kind === "rereview" && (await wroteFix(context, record.key, by.data.by))) return "the author of a fix cannot review it";
			const stale = kind === "fix" && record.state === "reopened" && record.data.reopenedAt !== undefined && by.data.at < record.data.reopenedAt;
			return stale ? "the fix is older than the re-review that reopened the finding" : null;
		},
		async data(context) {
			const { record, input } = context;
			const consumed = [...record.data.consumed, input.by];
			if (to !== "reopened") return { ...record.data, consumed };
			const by = await context.features.get<FindingData>(ID, input.by);
			return { ...record.data, consumed, ...(by === null ? {} : { reopenedAt: by.data.at }) };
		},
		effect: (context) => (context.moved.data.graph_id === null ? Promise.resolve() : syncBlockers(context, context.moved.data.graph_id)),
	});
}

const visible = (context: ServerContext, surface: Parameters<typeof authorizeRepo>[1], repo: string | null): boolean => repo === null || authorizeRepo(context.deps.config.repoScope, surface, repo).ok;

export const verdictFindings: FeatureModule = feature<FindingData>({
	id: ID,
	create: creation<FindingData, Input>({
		role: "surface",
		input: Input,
		key: (input) => input.ref,
		repo: (input) => (input.pr_url ? repoOfPr(input.pr_url) : null),
		async guard(context) {
			const { input, actor, deps } = context;
			const parsed = parseRecord(input);
			if (!parsed.ok) return parsed.problem;
			const fields = parsed.value;
			if (!actor.isServer) {
				if (input.by !== undefined || input.at !== undefined) return "by and at are set by the history import";
				if (fields.graph_id !== null && !(await graphGranted(deps, actor, fields.graph_id))) return "the graph is outside this surface's scope";
				const repo = fields.pr_url === null ? null : repoOfPr(fields.pr_url);
				if (repo !== null && (await deps.substrate.scopedRepoRefusal("dataplane_act", actor.surface, repo, false)) !== null) return "the repository is outside this surface's scope";
			}
			for (const target of fields.targets) {
				const node = await context.features.get<FindingData>(ID, target);
				if (node === null || node.data.node_kind !== "finding") return `${target} is not a recorded finding`;
				if (fields.node_kind !== "rereview") continue;
				if (fields.outcome !== "dismissed" && node.state !== "fixed" && node.state !== "reopened") return `${target} has no fix awaiting a verdict (status ${node.state})`;
				if (await wroteFix(context, target, input.by ?? actor.surface)) return `the author of a fix of ${target} cannot review it`;
				if (fields.outcome === "dismissed" && !actor.isServer && !actor.isOperator && node.data.graph_id !== null && holdsClaim(await graphView(deps, node.data.graph_id), actor.surface)) return "a claim holder of the graph cannot dismiss a finding that blocks its own landings";
			}
			return null;
		},
		async data(context) {
			const { input, actor, deps } = context;
			const fields = fieldsOf(input);
			const prRepo = fields.pr_url === null ? null : repoOfPr(fields.pr_url);
			const repo = prRepo ?? (fields.graph_id === null ? null : ((await graphView(deps, fields.graph_id))?.repo ?? null));
			return { ...fields, by: input.by ?? actor.surface, at: input.at ?? deps.now().toISOString(), repo, consumed: [] };
		},
		conflict: ({ record, input }) => (record.data.node_kind === input.node_kind ? null : `${record.key} already names a ${record.data.node_kind}`),
		lock: ({ input }) => `planning-finding:${input.graph_id ?? input.ref}`,
		event: "planning.verdict.recorded",
		async effect(context) {
			const { record } = context;
			await apply(context, record);
			if (record.data.graph_id !== null) await syncBlockers(context, record.data.graph_id);
		},
	}),
	actions: {
		fix: answer(["open", "reopened"], "fixed", "fix", null),
		verify: answer(["fixed"], "verified", "rereview", "resolved"),
		reopen: answer(["fixed"], "reopened", "rereview", "unresolved"),
		dismiss: answer(["open", "fixed", "reopened"], "dismissed", "rereview", "dismissed"),
	},
	queries: {
		trace: query<{ ref?: string | undefined; graph_id?: string | undefined; pr_url?: string | undefined }>({
			role: "surface",
			input: z.strictObject({ ref: Ref.optional(), graph_id: Ref.optional(), pr_url: z.string().max(400).optional() }),
			async run(context) {
				const { ref } = context.input;
				const graph: VerdictGraph = { nodes: new Map(), edges: [] };
				const records = await findingsAll(context);
				// What the caller may not see is neither shown nor a bridge to nodes beyond it.
				const seen = records.filter((record) => visible(context, context.actor.surface, record.data.repo));
				for (const record of seen) {
					const { consumed: _c, repo: _r, reopenedAt: _o, ...node } = record.data;
					graph.nodes.set(record.key, { ...node, status: node.node_kind === "finding" ? (record.state as FindingStatus) : null });
				}
				for (const node of graph.nodes.values()) {
					node.targets = node.targets.filter((target) => graph.nodes.has(target));
					for (const target of node.targets) graph.edges.push({ from: node.ref, to: target, kind: node.node_kind === "fix" ? "fixes" : "reviews" });
				}
				if (ref !== undefined && !graph.nodes.has(ref)) return { found: false };
				const start = ref === undefined ? refsFor(graph, context.input) : [ref];
				return { found: true, ...traceFrom(graph, start), hidden: records.length - seen.length };
			},
		}),
	},
	sweep: {
		everySeconds: 300,
		async run(context) {
			await importChain(context);
			for (const record of await findingsAll(context)) await apply(context, record);
		},
	},
});
