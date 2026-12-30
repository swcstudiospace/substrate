/** CF-PLANNING-08 programme phase edges gating member work and CF-PLANNING-09 programme baselines. */
import { z } from "zod";
import { inChainOrder } from "../../../event.ts";
import { foldMembers, PROGRAMME_ACTION, PROGRAMME_SESSION, type Member } from "../../../programme-graph.ts";
import type { GraphView, SubstrateEvent } from "../../../types.ts";
import type { PlanningProgrammeBaseline, PlanningProgrammeHeldMember, PlanningProgrammeNodeGate, PlanningProgrammeScopeChange } from "../../catalogue/planning.ts";
import { action, creation, feature, query, walkLedger, writerOf, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { actionOf, allRecords, allTerminal, digestOf, Empty, field, graphGranted, graphView, Id, RepoName, Sha256Hex, TERMINAL } from "./shared.ts";

const GATE_ID = "CF-PLANNING-08";
const BASE_ID = "CF-PLANNING-09";

interface Chain {
	readonly events: readonly SubstrateEvent[];
}

/** The membership notes in chain order; throws when the chain cannot be read. */
async function memberChain(context: ServerContext): Promise<Chain> {
	const events: SubstrateEvent[] = [];
	for await (const event of walkLedger(context.deps, { session_id: PROGRAMME_SESSION, action: PROGRAMME_ACTION }, 100_000)) events.push(event);
	return { events: inChainOrder(events) };
}

const membersIn = (chain: Chain, programmeId: string): Member[] =>
	foldMembers(
		chain.events.map((event) => ({ surface: event.surface, ts: event.ts, payload: event.payload })),
		programmeId,
	);

const programmesIn = (chain: Chain): string[] => [...new Set(chain.events.flatMap((event) => field(event, "programme_id") ?? []))];

/** Which programme nodes each node waits on. `from requires to`, `from gated_by to`, and `from blocks to`. */
function predecessorsOf(graph: GraphView): Map<string, string[]> {
	const waits = new Map<string, Set<string>>(graph.nodes.map((node) => [node.node_id, new Set<string>()]));
	for (const edge of graph.edges) {
		const [node, on] = edge.kind === "blocks" ? [edge.to_node, edge.from_node] : [edge.from_node, edge.to_node];
		waits.get(node)?.add(on);
	}
	return new Map([...waits].map(([node, on]) => [node, [...on].sort()]));
}

interface NodeStatus {
	readonly nodeId: string;
	readonly predecessors: readonly string[];
	readonly members: readonly { graphId: string; graph: GraphView | null }[];
	readonly landed: boolean;
	/** Predecessors not landed, including those with no registered member. */
	readonly waitingOn: readonly string[];
}

interface ProgrammeStatus {
	readonly repo: string | null;
	readonly nodes: ReadonlyMap<string, NodeStatus>;
}

async function statusOf(context: ServerContext, programmeId: string, chain: Chain): Promise<ProgrammeStatus | null> {
	const programme = await graphView(context.deps, programmeId);
	if (programme === null) return null;
	const members = membersIn(chain, programmeId);
	const graphs = new Map<string, GraphView | null>();
	for (const member of members) if (!graphs.has(member.graph_id)) graphs.set(member.graph_id, await graphView(context.deps, member.graph_id));
	const predecessors = predecessorsOf(programme);
	const own = new Map(
		[...predecessors.keys()].map((nodeId) => {
			const registered = members.filter((member) => member.node_id === nodeId).map((member) => ({ graphId: member.graph_id, graph: graphs.get(member.graph_id) ?? null }));
			return [nodeId, { registered, landed: registered.length > 0 && registered.every((member) => member.graph !== null && allTerminal(member.graph)) }] as const;
		}),
	);
	return {
		repo: programme.repo,
		nodes: new Map(
			[...predecessors].map(([nodeId, on]) => [
				nodeId,
				{ nodeId, predecessors: on, members: own.get(nodeId)?.registered ?? [], landed: own.get(nodeId)?.landed ?? false, waitingOn: on.filter((other) => own.get(other)?.landed !== true) },
			]),
		),
	};
}

export interface ProgrammeGateData extends PlanningProgrammeNodeGate {
	readonly repo: string | null;
}

const targetOf = (node: NodeStatus): "blocked" | "open" | "landed" => (node.waitingOn.length > 0 ? "blocked" : node.landed ? "landed" : "open");

const gateGuard =
	(holds: (node: NodeStatus) => boolean, refusal: string) =>
	async (context: ServerContext & { record: FeatureRecord<ProgrammeGateData> }): Promise<string | null> => {
		const { programmeId, nodeId } = context.record.data;
		const status = await statusOf(context, programmeId, await memberChain(context));
		const node = status?.nodes.get(nodeId);
		if (node === undefined) return "the programme or its node cannot be read, so it stays as it is";
		return holds(node) ? null : refusal;
	};

/** Moves every node gate of a programme to where memberships and member states put it. */
export async function reconcileProgramme(context: ServerContext, programmeId: string, chain?: Chain): Promise<void> {
	await context.lock(`planning-programme:${programmeId}`, async () => {
		const status = await statusOf(context, programmeId, chain ?? (await memberChain(context)));
		if (status === null) return;
		for (const node of status.nodes.values()) {
			const made = await context.features.create<ProgrammeGateData>(GATE_ID, { programmeId, nodeId: node.nodeId, predecessors: node.predecessors, repo: status.repo });
			if (!made.ok) throw new Error(made.error);
			let state = made.record.state;
			const target = targetOf(node);
			const moves =
				state === "blocked" ? (target === "blocked" ? [] : target === "open" ? ["open"] : ["open", "land"]) : state === "open" ? (target === "blocked" ? ["block"] : target === "landed" ? ["land"] : []) : node.landed ? [] : target === "blocked" ? ["reopen", "block"] : ["reopen"];
			for (const move of moves) {
				const moved = await context.features.act(GATE_ID, made.record.key, move);
				if (!moved.ok) break;
				state = moved.record.state;
			}
		}
	});
}

export interface ProgrammeFrontier {
	readonly programmeId: string;
	readonly nodes: readonly { nodeId: string; state: "blocked" | "open" | "landed"; waitingOn: readonly string[] }[];
	/** Member work whose programme phase is still blocked: held, not ready. */
	readonly held: readonly PlanningProgrammeHeldMember[];
	/** Held member graphs the caller is not granted: counted, never named. */
	readonly hidden: number;
	readonly unreadable?: string;
}

/** The programme's gates as they stand now; `granted` decides which member graphs may be named. */
export async function programmeHeld(context: ServerContext, programmeId: string, granted: (graphId: string) => Promise<boolean>): Promise<ProgrammeFrontier> {
	const unreadable = (why: string): ProgrammeFrontier => ({ programmeId, nodes: [], held: [], hidden: 0, unreadable: `${why}; every node stays blocked` });
	let status: ProgrammeStatus | null;
	try {
		status = await statusOf(context, programmeId, await memberChain(context));
	} catch (cause) {
		return unreadable(`memberships or a member graph cannot be read (${cause instanceof Error ? cause.message.slice(0, 200) : "unknown"})`);
	}
	if (status === null) return unreadable("the programme graph is not known");
	const held: PlanningProgrammeHeldMember[] = [];
	const hidden = new Set<string>();
	for (const node of status.nodes.values()) {
		if (node.waitingOn.length === 0) continue;
		for (const { graphId, graph } of node.members) {
			if (!(await granted(graphId))) {
				hidden.add(graphId);
				continue;
			}
			for (const member of graph?.nodes ?? []) if (member.state === null || !TERMINAL.has(member.state)) held.push({ graphId, nodeId: member.node_id, waitingOn: node.waitingOn });
		}
	}
	return { programmeId, held, hidden: hidden.size, nodes: [...status.nodes.values()].map((node) => ({ nodeId: node.nodeId, state: targetOf(node), waitingOn: node.waitingOn })) };
}

const concernsProgrammes = (event: SubstrateEvent): boolean => actionOf(event) === PROGRAMME_ACTION || actionOf(event) === "loop.transition";

/** Reconciles every programme, or only those `graphId` is, or is a member of. */
async function reconcileAll(context: ServerContext, graphId?: string): Promise<void> {
	const chain = await memberChain(context);
	for (const programmeId of programmesIn(chain)) {
		if (graphId !== undefined && programmeId !== graphId && !membersIn(chain, programmeId).some((member) => member.graph_id === graphId)) continue;
		await reconcileProgramme(context, programmeId, chain);
	}
}

const GateInput = z.strictObject({ programmeId: Id, nodeId: Id, predecessors: z.array(Id).max(500), repo: RepoName.nullable() });
type GateInput = z.infer<typeof GateInput>;

export const programmeGates: FeatureModule = feature<ProgrammeGateData>({
	id: GATE_ID,
	read: "surface",
	create: creation<ProgrammeGateData, GateInput>({
		role: "server",
		input: GateInput,
		key: (input) => `${input.programmeId}|${input.nodeId}`,
		repo: (input) => input.repo,
		data: ({ input }) => input,
	}),
	actions: {
		open: action<ProgrammeGateData, object>({ from: ["blocked"], to: "open", role: "server", input: Empty, guard: gateGuard((node) => node.waitingOn.length === 0, "a predecessor has not landed"), event: "planning.programme.node_opened" }),
		land: action<ProgrammeGateData, object>({
			from: ["open"],
			to: "landed",
			role: "server",
			input: Empty,
			guard: gateGuard((node) => targetOf(node) === "landed", "not every member loop of the node has landed"),
			event: "planning.programme.node_landed",
		}),
		block: action<ProgrammeGateData, object>({ from: ["open"], to: "blocked", role: "server", input: Empty, guard: gateGuard((node) => node.waitingOn.length > 0, "every predecessor has landed"), event: "planning.programme.node_blocked" }),
		reopen: action<ProgrammeGateData, object>({ from: ["landed"], to: "open", role: "server", input: Empty, guard: gateGuard((node) => !node.landed, "every member of the node has landed"), event: "planning.programme.node_opened" }),
	},
	queries: {
		frontier: query<{ programmeId: string }>({
			role: "surface",
			input: z.strictObject({ programmeId: Id }),
			async run(context) {
				const { programmeId } = context.input;
				if (!(await graphGranted(context.deps, context.actor, programmeId))) return { programmeId, refused: "the programme graph is outside this surface's scope" };
				return programmeHeld(context, programmeId, (graphId) => graphGranted(context.deps, context.actor, graphId));
			},
		}),
	},
	observe: {
		wants: concernsProgrammes,
		handle: (event, context) => reconcileAll(context, actionOf(event) === "loop.transition" ? (event.graph_id ?? undefined) : undefined),
	},
	sweep: { everySeconds: 120, run: (context) => reconcileAll(context) },
});

export interface BaselineData extends PlanningProgrammeBaseline {
	readonly repo: string | null;
	readonly digest: string;
	readonly draftedBy: string;
	readonly approvedBy?: string;
	readonly approvedAt?: string;
	readonly scopeChange?: PlanningProgrammeScopeChange;
}

interface CapturedSet {
	readonly members: PlanningProgrammeBaseline["members"];
	readonly edges: PlanningProgrammeBaseline["edges"];
	readonly digest: string;
}

/** The standing member and edge set; throws when the membership chain or programme cannot be read. */
async function capture(context: ServerContext, programmeId: string, chain: Chain): Promise<CapturedSet> {
	const programme = await graphView(context.deps, programmeId);
	if (programme === null) throw new Error("the programme graph is not known");
	const members = membersIn(chain, programmeId)
		.map((member) => ({ graphId: member.graph_id, nodeId: member.node_id, role: member.role }))
		.sort((a, b) => `${a.graphId}|${a.nodeId}`.localeCompare(`${b.graphId}|${b.nodeId}`));
	const edges = programme.edges.map((edge) => ({ from: edge.from_node, to: edge.to_node })).sort((a, b) => `${a.from}|${a.to}`.localeCompare(`${b.from}|${b.to}`));
	return { members, edges, digest: digestOf([members, edges]) };
}

/** Who wrote membership notes of the programme after `since`: none of them may approve the set. */
const changersOf = (chain: Chain, programmeId: string, since: string | undefined): Set<string> =>
	new Set(chain.events.filter((event) => field(event, "programme_id") === programmeId && (since === undefined || event.ts > since)).map((event) => writerOf(event) ?? event.surface));

const revisionsOf = async (context: ServerContext, programmeId: string): Promise<FeatureRecord<BaselineData>[]> =>
	(await allRecords<BaselineData>(context, BASE_ID, { keyPrefix: `${programmeId}|` })).sort((a, b) => a.data.revision - b.data.revision);

const current = async (context: ServerContext, programmeId: string) => (await revisionsOf(context, programmeId)).filter((record) => record.state === "baselined" || record.state === "change_pending").at(-1);

const differs = async (context: ServerContext, data: BaselineData): Promise<boolean> => (await capture(context, data.programmeId, await memberChain(context))).digest !== data.digest;

async function checkDrift(context: ServerContext, record: FeatureRecord<BaselineData>): Promise<void> {
	await context.features.act(BASE_ID, record.key, record.state === "baselined" ? "drift" : "restore");
}

const BaselineInput = z.strictObject({ programmeId: Id, revision: z.number().int().min(1).max(100_000), repo: RepoName.nullable().default(null) });
type BaselineInput = z.infer<typeof BaselineInput>;

export const programmeBaselines: FeatureModule = feature<BaselineData>({
	id: BASE_ID,
	read: "surface",
	create: creation<BaselineData, BaselineInput>({
		role: "surface",
		input: BaselineInput,
		key: (input) => `${input.programmeId}|${input.revision}`,
		repo: (input) => input.repo,
		lock: ({ input }) => `planning-baseline:${input.programmeId}`,
		async guard(context) {
			const { input, actor } = context;
			if (!(await graphGranted(context.deps, actor, input.programmeId))) return "the programme graph is outside this surface's scope";
			const programme = await graphView(context.deps, input.programmeId);
			if (programme === null) return "the programme graph is not known";
			if (programme.repo !== input.repo) return `name the programme's repository (${programme.repo ?? "none"})`;
			const last = (await revisionsOf(context, input.programmeId)).at(-1)?.data.revision ?? 0;
			return input.revision === last + 1 ? null : `the next revision is ${last + 1}`;
		},
		async data(context) {
			const { input, actor } = context;
			const chain = await memberChain(context);
			const set = await capture(context, input.programmeId, chain);
			const previous = await current(context, input.programmeId);
			let scopeChange: PlanningProgrammeScopeChange | undefined;
			if (previous !== undefined) {
				const before = new Set(previous.data.members.map((member) => member.graphId));
				const after = new Set(set.members.map((member) => member.graphId));
				scopeChange = { programmeId: input.programmeId, fromRevision: previous.data.revision, added: [...after].filter((id) => !before.has(id)), removed: [...before].filter((id) => !after.has(id)), approver: null };
			}
			return { programmeId: input.programmeId, revision: input.revision, repo: input.repo, ...set, draftedBy: actor.surface, ...(scopeChange === undefined ? {} : { scopeChange }) };
		},
	}),
	actions: {
		approve: action<BaselineData, { digest: string }>({
			from: ["drafted"],
			to: "baselined",
			role: "peer",
			input: z.strictObject({ digest: Sha256Hex }),
			async guard(context) {
				const { record, actor, input } = context;
				const chain = await memberChain(context);
				const previous = await current(context, record.data.programmeId);
				if (changersOf(chain, record.data.programmeId, previous?.data.approvedAt).has(actor.surface)) return "a surface that changed the membership cannot approve the revision";
				const set = await capture(context, record.data.programmeId, chain);
				return input.digest === record.data.digest && set.digest === record.data.digest ? null : "the standing set no longer matches what was reviewed";
			},
			data: ({ record, actor, deps }) => ({
				...record.data,
				approvedBy: actor.surface,
				approvedAt: deps.now().toISOString(),
				...(record.data.scopeChange === undefined ? {} : { scopeChange: { ...record.data.scopeChange, approver: actor.surface } }),
			}),
			event: "planning.baseline.approved",
			async effect(context) {
				const older = (await revisionsOf(context, context.moved.data.programmeId)).filter((record) => record.data.revision < context.moved.data.revision);
				for (const record of older) {
					if (record.state === "baselined") await context.features.act(BASE_ID, record.key, "drift");
					await context.features.act(BASE_ID, record.key, "supersede");
				}
			},
		}),
		drift: action<BaselineData, object>({
			from: ["baselined"],
			to: "change_pending",
			role: "server",
			input: Empty,
			guard: async (context) => ((await differs(context, context.record.data)) ? null : "the standing set matches the baseline"),
			event: "planning.baseline.drifted",
		}),
		restore: action<BaselineData, object>({
			from: ["change_pending"],
			to: "baselined",
			role: "server",
			input: Empty,
			guard: async (context) => ((await differs(context, context.record.data)) ? "the standing set still differs from the baseline" : null),
		}),
		supersede: action<BaselineData, object>({
			from: ["change_pending"],
			to: "superseded",
			role: "server",
			input: Empty,
			async guard(context) {
				const { data } = context.record;
				const later = (await revisionsOf(context, data.programmeId)).some((record) => record.data.revision > data.revision && record.data.approvedBy !== undefined);
				return later ? null : "no newer baseline has been approved";
			},
			event: "planning.baseline.superseded",
		}),
	},
	queries: {
		status: query<{ programmeId: string }>({
			role: "surface",
			input: z.strictObject({ programmeId: Id }),
			async run(context) {
				const { programmeId } = context.input;
				if (!(await graphGranted(context.deps, context.actor, programmeId))) return { programmeId, refused: "the programme graph is outside this surface's scope" };
				const baseline = await current(context, programmeId);
				if (baseline === undefined) return { programmeId, baselined: false, landed: false };
				try {
					const chain = await memberChain(context);
					const set = await capture(context, programmeId, chain);
					const changePending = set.digest !== baseline.data.digest;
					let landed = !changePending && set.members.length > 0;
					for (const member of set.members) {
						if (!landed) break;
						const graph = await graphView(context.deps, member.graphId);
						landed = graph !== null && allTerminal(graph);
					}
					return { programmeId, baselined: true, revision: baseline.data.revision, changePending, landed };
				} catch {
					return { programmeId, baselined: true, revision: baseline.data.revision, unverified: true, landed: false };
				}
			},
		}),
	},
	observe: {
		wants: (event) => actionOf(event) === PROGRAMME_ACTION,
		async handle(event, context) {
			const programmeId = field(event, "programme_id");
			const record = programmeId === null ? undefined : await current(context, programmeId);
			if (record !== undefined) await checkDrift(context, record);
		},
	},
	sweep: {
		everySeconds: 120,
		async run(context) {
			for (const record of await allRecords<BaselineData>(context, BASE_ID, { state: ["baselined", "change_pending"] })) await checkDrift(context, record);
		},
	},
});
