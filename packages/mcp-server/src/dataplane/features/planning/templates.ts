/** CF-PLANNING-10 versioned subgraph templates and CF-PLANNING-11 the lineage and outcome of each instantiation. */
import { z } from "zod";
import { foldLoopHealth } from "../../../loop-health.ts";
import { stampedTransitions } from "../../../loop-state-as-of.ts";
import { instantiateTemplate, NAME_RE, SUBGRAPH_EDGES_MAX, SUBGRAPH_NODES_MAX, type SubgraphEdge, type SubgraphNode, type SubgraphStep } from "../../../subgraph-library.ts";
import type { GraphView, Surface } from "../../../types.ts";
import type { PlanningTemplateInstantiation, PlanningTemplateReview, PlanningTemplateRevision, PlanningTemplateScore } from "../../catalogue/planning.ts";
import { action, creation, feature, query, walkLedger, WALK_MAX, type Actor, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { allRecords, allTerminal, digestOf, Empty, graphGranted, graphIndex, graphView, Id, isPast, RepoName, Short, TERMINAL } from "./shared.ts";

const TEMPLATE_ID = "CF-PLANNING-10";
const LINEAGE_ID = "CF-PLANNING-11";
/** An instantiation whose graph never moves within this many seconds is abandoned. */
const IDLE_SECONDS = 14 * 86_400;
const BACKFILL_SECONDS = 30 * 86_400;

export interface TemplateData extends PlanningTemplateRevision {
	readonly nodes: readonly SubgraphNode[];
	readonly steps: readonly SubgraphStep[];
	readonly edges: readonly SubgraphEdge[];
	readonly review?: PlanningTemplateReview;
}

const Name = z.string().regex(NAME_RE);

/** What a template is, independent of the graph it was captured from. */
function contentOf(view: GraphView) {
	const prefix = `${view.graph_id}/`;
	const local = (id: string): string => (id.startsWith(prefix) ? id.slice(prefix.length) : id);
	return [
		view.nodes.map((node) => local(node.node_id)).sort(),
		view.steps.map((step) => `${local(step.node_id)}#${step.step}`).sort(),
		view.edges.map((edge) => `${local(edge.from_node)}>${local(edge.to_node)}:${edge.kind}`).sort(),
	];
}

const revisionsOf = (context: ServerContext, name: string) => allRecords<TemplateData>(context, TEMPLATE_ID, { keyPrefix: `${name}|` });
const activeOf = async (context: ServerContext, name: string) => (await revisionsOf(context, name)).find((record) => record.state === "active");

/** Null once the source graph's transitions fold to converged, as publishing judges it; whatever `SUBSTRATE_LOOP_HEALTH` says. */
async function unconverged(context: ServerContext, graphId: string): Promise<string | null> {
	const unproven = "convergence cannot be proven, so the revision stays proposed";
	const events = [];
	try {
		for await (const event of walkLedger(context.deps, { graph_id: graphId, action: "loop.transition" })) events.push({ ...event, ts: Date.parse(event.ts) });
	} catch {
		return unproven;
	}
	// A walk that filled its cap is a prefix, which proves nothing.
	if (events.length >= WALK_MAX) return unproven;
	const { convergence } = foldLoopHealth(graphId, stampedTransitions(events, null).events, [], context.deps.now().getTime(), context.deps.config.loopHealth.policy);
	return convergence === "converged" ? null : `only a converged loop becomes active; this one is ${convergence}`;
}

/** The owner of a name is the publisher of its active revision; only it or an operator governs the name. */
async function governs(context: ServerContext, actor: Actor, record: FeatureRecord<TemplateData>): Promise<boolean> {
	if (actor.isServer || actor.isOperator) return true;
	return actor.surface === ((await activeOf(context, record.data.name))?.owner ?? record.owner);
}

async function supersedeActive(context: ServerContext, moved: FeatureRecord<TemplateData>): Promise<void> {
	for (const record of await revisionsOf(context, moved.data.name)) {
		if (record.state === "active" && record.key !== moved.key) await context.features.act(TEMPLATE_ID, record.key, "supersede");
	}
}

const reviewed = (record: FeatureRecord<TemplateData>, actor: Actor, decision: "approve" | "reject", reason: string): TemplateData => ({
	...record.data,
	review: { name: record.data.name, revision: record.data.revision, reviewer: actor.surface, decision, reason },
});

const PublishInput = z.strictObject({ name: Name, sourceGraph: Id, repo: RepoName.nullable() });
type PublishInput = z.infer<typeof PublishInput>;

async function sourceView(context: ServerContext, graphId: string): Promise<GraphView> {
	const view = await graphView(context.deps, graphId);
	if (view === null) throw new Error("the source graph is not known");
	return view;
}

export const templateRevisions: FeatureModule = feature<TemplateData>({
	id: TEMPLATE_ID,
	read: "surface",
	create: creation<TemplateData, PublishInput & { digest: string }>({
		role: "surface",
		input: PublishInput.extend({ digest: z.string().regex(/^[0-9a-f]{64}$/) }),
		key: (input) => `${input.name}|${input.digest}`,
		repo: (input) => input.repo,
		lock: ({ input }) => `planning-template:${input.name}`,
		async guard(context) {
			const { input, actor } = context;
			if (!(await graphGranted(context.deps, actor, input.sourceGraph))) return "the source graph is outside this surface's scope";
			const view = await graphView(context.deps, input.sourceGraph);
			if (view === null) return "the source graph is not known";
			if (view.repo !== input.repo) return `name the source graph's repository (${view.repo ?? "none"})`;
			if (view.nodes.length === 0 || view.nodes.length > SUBGRAPH_NODES_MAX || view.edges.length > SUBGRAPH_EDGES_MAX) return "the graph is empty or too large to publish";
			return digestOf(contentOf(view)) === input.digest ? null : "the digest is not that of the source graph's content";
		},
		async data(context) {
			const { input, actor } = context;
			const view = await sourceView(context, input.sourceGraph);
			return {
				name: input.name,
				revision: (await revisionsOf(context, input.name)).length + 1,
				digest: input.digest,
				sourceGraph: input.sourceGraph,
				repo: input.repo,
				publisher: actor.surface,
				nodes: view.nodes.map((node) => ({ node_id: node.node_id, state: node.state })),
				steps: view.steps.map((step) => ({ node_id: step.node_id, step: step.step })),
				edges: view.edges.map((edge) => ({ from_node: edge.from_node, to_node: edge.to_node, kind: edge.kind })),
			};
		},
		event: "planning.template.published",
		async effect(context) {
			await context.features.act(TEMPLATE_ID, context.record.key, "activate", {});
		},
	}),
	actions: {
		activate: action<TemplateData, { reason: string }>({
			from: ["proposed"],
			to: "active",
			role: "surface",
			input: z.strictObject({ reason: Short.default("approved") }),
			lock: ({ record }) => `planning-template:${record.data.name}`,
			async guard(context) {
				const { record, actor } = context;
				// A name is new only while no revision of it was ever active: withdrawing one does not free the name.
				const held = (await revisionsOf(context, record.data.name)).filter((other) => other.state === "active" || other.state === "superseded" || other.state === "withdrawn");
				const standing = held.find((other) => other.state === "active") ?? held.sort((a, b) => b.data.revision - a.data.revision)[0];
				// A new name activates on its own; replacing a standing template needs a peer's approval.
				if (standing !== undefined) {
					if (actor.isServer || actor.surface === record.owner) return "replacing a standing template needs a peer's approval";
					if (standing.owner !== record.owner && actor.surface !== standing.owner && !actor.isOperator) return "only the standing owner or an operator approves a replacement";
				} else if (!actor.isServer && actor.surface !== record.owner && !actor.isOperator) return "only the publisher activates a new name";
				return unconverged(context, record.data.sourceGraph);
			},
			data: ({ record, actor, input }) => (actor.isServer ? record.data : reviewed(record, actor, "approve", input.reason)),
			effect: (context) => supersedeActive(context, context.moved),
			event: "planning.template.activated",
		}),
		reject: action<TemplateData, { reason: string }>({
			from: ["proposed"],
			to: "rejected",
			role: "peer",
			input: z.strictObject({ reason: Short }),
			data: ({ record, actor, input }) => reviewed(record, actor, "reject", input.reason),
		}),
		supersede: action<TemplateData, object>({
			from: ["active"],
			to: "superseded",
			role: "server",
			input: Empty,
			async guard(context) {
				const others = await revisionsOf(context, context.record.data.name);
				return others.some((other) => other.key !== context.record.key && other.state === "active") ? null : "no other revision of the name is active";
			},
		}),
		rollback: action<TemplateData, object>({
			from: ["superseded"],
			to: "active",
			role: "surface",
			input: Empty,
			guard: async (context) => ((await governs(context, context.actor, context.record)) ? null : "only the owner or an operator rolls back"),
			effect: (context) => supersedeActive(context, context.moved),
			event: "planning.template.activated",
		}),
		withdraw: action<TemplateData, object>({
			from: ["active", "superseded"],
			to: "withdrawn",
			role: "surface",
			input: Empty,
			guard: async (context) => ((await governs(context, context.actor, context.record)) ? null : "only the owner or an operator withdraws"),
			event: "planning.template.withdrawn",
		}),
	},
	queries: {
		digest: query<{ sourceGraph: string }>({
			role: "surface",
			input: z.strictObject({ sourceGraph: Id }),
			async run(context) {
				if (!(await graphGranted(context.deps, context.actor, context.input.sourceGraph))) return { found: false };
				const view = await graphView(context.deps, context.input.sourceGraph);
				return view === null ? { found: false } : { found: true, digest: digestOf(contentOf(view)), repo: view.repo };
			},
		}),
	},
	sweep: {
		everySeconds: 300,
		async run(context) {
			for (const record of await allRecords<TemplateData>(context, TEMPLATE_ID, { state: "proposed" })) await context.features.act(TEMPLATE_ID, record.key, "activate", {});
		},
	},
});

export interface LineageData extends PlanningTemplateInstantiation {
	readonly repo: string | null;
}

const marker = (name: string, revision: number, surface: string): string => `template:${name}@${revision}:${surface}`;
const MARKER = /^template:([a-z0-9][a-z0-9._:-]{0,63})@(\d+):([A-Za-z0-9._-]+)$/;

const InstantiateInput = z.strictObject({
	graphId: Id,
	name: Name,
	revision: z.number().int().min(1).optional(),
	repo: RepoName.nullable().default(null),
	branch: Id.nullable().default(null),
	/** Set only by the backfill sweep. */
	instantiatedBy: Id.optional(),
});
type InstantiateInput = z.infer<typeof InstantiateInput>;

async function revisionFor(context: ServerContext, name: string, revision: number | undefined): Promise<FeatureRecord<TemplateData> | string> {
	const all = await revisionsOf(context, name);
	const found = revision === undefined ? all.find((record) => record.state === "active") : all.find((record) => record.data.revision === revision);
	if (found === undefined) return "no such revision of the template is active";
	return found.state === "active" || found.state === "superseded" ? found : `revision ${found.data.revision} is ${found.state} and cannot be instantiated`;
}

const MOVED_NOT: ReadonlySet<string> = new Set(["backlog", "unstarted"]);
const moved = (graph: GraphView): boolean => graph.nodes.some((node) => node.state !== null && !MOVED_NOT.has(node.state));
const failedNode = (graph: GraphView): boolean => graph.nodes.some((node) => node.state === "canceled");

const onGraph =
	(holds: (graph: GraphView) => boolean, refusal: string) =>
	async (context: ServerContext & { record: FeatureRecord<LineageData> }): Promise<string | null> => {
		const graph = await graphView(context.deps, context.record.data.graphId);
		return graph !== null && holds(graph) ? null : refusal;
	};

/** Moves an instantiation to where its graph stands. */
async function advance(context: ServerContext, key: string): Promise<void> {
	for (const step of ["start", "land", "fail", "cancel", "abandon"]) await context.features.act(LINEAGE_ID, key, step);
}

/** Lineage for graphs registered from a template whose lineage write was lost. */
async function backfill(context: ServerContext): Promise<void> {
	const since = context.deps.now().getTime() - BACKFILL_SECONDS * 1000;
	for (const { graph_id } of await graphIndex(context.deps).recentGraphs(since, 500)) {
		if ((await context.features.get(LINEAGE_ID, graph_id)) !== null) continue;
		const graph = await graphView(context.deps, graph_id);
		const match = MARKER.exec(graph?.status ?? "");
		if (graph === null || match === null) continue;
		await context.features.create(LINEAGE_ID, { graphId: graph_id, name: match[1], revision: Number(match[2]), instantiatedBy: match[3], repo: graph.repo, branch: graph.branch });
	}
}

export const templateInstantiations: FeatureModule = feature<LineageData>({
	id: LINEAGE_ID,
	create: creation<LineageData, InstantiateInput>({
		role: "surface",
		input: InstantiateInput,
		key: (input) => input.graphId,
		// The record carries no repository: a scorecard counts every loop, and only its owner reads one.
		lock: ({ input }) => `planning-instantiate:${input.graphId}`,
		async guard(context) {
			const { input, actor, deps } = context;
			if (input.instantiatedBy !== undefined && !actor.isServer) return "instantiatedBy is set by the server";
			const revision = await revisionFor(context, input.name, input.revision);
			if (typeof revision === "string") return revision;
			if (revision.repo !== null && input.repo === null) return "name the repository the new graph belongs to";
			if (input.repo !== null && !actor.isServer && (await deps.substrate.scopedRepoRefusal("dataplane_act", actor.surface, input.repo, false)) !== null) return "the repository is outside this surface's scope";
			const existing = await graphView(deps, input.graphId);
			const expected = marker(input.name, revision.data.revision, input.instantiatedBy ?? actor.surface);
			return existing !== null && existing.status !== expected && !actor.isServer ? "the graph id already exists" : null;
		},
		async data(context) {
			const { input, actor, deps } = context;
			const revision = await revisionFor(context, input.name, input.revision);
			if (typeof revision === "string") throw new Error(revision);
			const { data } = revision;
			const by = input.instantiatedBy ?? actor.surface;
			if ((await graphView(deps, input.graphId)) === null) {
				const plan = instantiateTemplate(
					{ name: data.name, source_graph: data.sourceGraph, repo: data.repo, description: null, nodes: [...data.nodes], steps: [...data.steps], edges: [...data.edges], published_by: data.publisher, published_at: revision.createdAt },
					input.graphId,
				);
				await deps.substrate.registerGraph({
					graph_id: input.graphId,
					repo: input.repo,
					branch: input.branch,
					surface: by as Surface,
					status: marker(data.name, data.revision, by),
					nodes: plan.nodes,
					steps: plan.steps,
					edges: plan.edges as Parameters<typeof deps.substrate.registerGraph>[0]["edges"],
				});
			}
			return { graphId: input.graphId, name: data.name, revision: data.revision, digest: data.digest, instantiatedBy: by, repo: input.repo };
		},
		event: "planning.template.instantiated",
	}),
	actions: {
		start: action<LineageData, object>({ from: ["instantiated"], to: "running", role: "server", input: Empty, guard: onGraph(moved, "no node has left pending") }),
		land: action<LineageData, object>({
			from: ["running"],
			to: "landed",
			role: "server",
			input: Empty,
			guard: onGraph((graph) => allTerminal(graph) && !failedNode(graph) && graph.status !== "canceled", "not every node landed"),
			event: "planning.template.outcome_recorded",
		}),
		fail: action<LineageData, object>({
			from: ["running"],
			to: "failed",
			role: "server",
			input: Empty,
			guard: onGraph((graph) => graph.status !== "canceled" && failedNode(graph) && graph.nodes.every((node) => node.state !== null && TERMINAL.has(node.state)), "the graph is not terminal with a failed node"),
			event: "planning.template.outcome_recorded",
		}),
		cancel: action<LineageData, object>({
			from: ["running"],
			to: "abandoned",
			role: "server",
			input: Empty,
			guard: onGraph((graph) => graph.status === "canceled", "the graph is not canceled"),
			event: "planning.template.outcome_recorded",
		}),
		abandon: action<LineageData, object>({
			from: ["instantiated"],
			to: "abandoned",
			role: "server",
			input: Empty,
			async guard(context) {
				if (!isPast(context, new Date(Date.parse(context.record.createdAt) + IDLE_SECONDS * 1000).toISOString())) return "the sweep window has not passed";
				const graph = await graphView(context.deps, context.record.data.graphId);
				return graph !== null && !moved(graph) ? null : "a node has moved";
			},
			event: "planning.template.outcome_recorded",
		}),
	},
	queries: {
		scorecard: query<{ name: string; revision: number }>({
			role: "surface",
			input: z.strictObject({ name: Name, revision: z.number().int().min(1) }),
			// Every repository's loops are counted and none is named.
			async run(context): Promise<PlanningTemplateScore> {
				const { name, revision } = context.input;
				let landed = 0;
				let failed = 0;
				let open = 0;
				for (const record of await allRecords<LineageData>(context, LINEAGE_ID)) {
					if (record.data.name !== name || record.data.revision !== revision) continue;
					if (record.state === "landed") landed += 1;
					else if (record.state === "failed") failed += 1;
					else if (record.state !== "abandoned") open += 1;
				}
				return { name, revision, landed, failed, open };
			},
		}),
	},
	observe: {
		wants: (event) => (event.action ?? event.payload["action"]) === "loop.transition",
		async handle(event, context) {
			if (event.graph_id !== null && (await context.features.get(LINEAGE_ID, event.graph_id)) !== null) await advance(context, event.graph_id);
		},
	},
	sweep: {
		everySeconds: 120,
		async run(context) {
			await backfill(context);
			for (const record of await allRecords<LineageData>(context, LINEAGE_ID, { state: ["instantiated", "running"] })) await advance(context, record.key);
		},
	},
});
