/**
 * What the ultrathink features share: the plan a record is about (a Substrate graph whose ID is the planning
 * session ID), who owns it, the facts hosts report on its ledger, and the plan's revision.
 */
import { z } from "zod";
import { planWaves } from "../../../loop-wave-plan.ts";
import type { GraphNode, GraphView, SubstrateEvent, Surface } from "../../../types.ts";
import { walkLedger, walkRecords, writerOf, type Actor, type FeatureDeps, type FeatureFilter, type FeatureId, type FeatureRecord, type ServerContext } from "../../engine/types.ts";

export const planIdSchema = z.string().regex(/^[A-Za-z0-9._-]{1,128}$/);
export const nodeIdSchema = z.string().regex(/^[A-Za-z0-9._/:-]{1,128}$/);
export const tokenSchema = z.string().regex(/^[A-Za-z0-9._/:-]{1,100}$/);
export const textSchema = z.string().min(1).max(2000);
export const repoSchema = z.string().max(200).optional();

export interface ActorContext extends ServerContext {
	readonly actor: Actor;
}

/** A record key from parts that are each already bounded. */
export function recordKey(...parts: readonly (string | number)[]): string {
	return parts.join("|");
}

export function digest(value: unknown): string {
	return new Bun.CryptoHasher("sha256").update(JSON.stringify(value)).digest("hex");
}

export function shortDigest(value: unknown): string {
	return digest(value).slice(0, 32);
}

export function loadGraph(deps: FeatureDeps, planSessionId: string): Promise<GraphView | null> {
	return deps.substrate.getGraph(planSessionId, "substrate");
}

export function actionOf(event: SubstrateEvent): string | null {
	const value = event.action ?? event.payload["action"];
	return typeof value === "string" ? value : null;
}

export function payloadString(event: SubstrateEvent, name: string): string | null {
	const value = event.payload[name];
	return typeof value === "string" ? value : null;
}

export function payloadStrings(event: SubstrateEvent, name: string): string[] {
	const value = event.payload[name];
	return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

/** The plan's ledger events that report `action`, newest first, whoever wrote them: a caller that trusts one checks its writer. */
export async function facts(deps: FeatureDeps, planSessionId: string, action: string): Promise<SubstrateEvent[]> {
	const events: SubstrateEvent[] = [];
	for await (const event of walkLedger(deps, { graph_id: planSessionId, action })) events.push(event);
	return events;
}

/** The authenticated surface that appended an event; null for the server's own or an unstamped one. */
export function reporter(event: SubstrateEvent): Surface | null {
	const writer = writerOf(event);
	return writer === "server" ? null : writer;
}

/** The plan's facts that its owner's surface itself appended; none for a graph registered without a surface, which has no owner. */
export async function ownerFacts(deps: FeatureDeps, planSessionId: string, action: string): Promise<SubstrateEvent[]> {
	const owner = (await loadGraph(deps, planSessionId))?.surface ?? null;
	return owner === null ? [] : (await facts(deps, planSessionId, action)).filter((event) => reporter(event) === owner);
}

/** The plan's owner and the surfaces holding a live lease on one of its nodes: who may report work on it. */
export function participants(graph: GraphView | null, now: Date): Set<Surface> {
	const surfaces = new Set<Surface>();
	if (graph === null) return surfaces;
	if (graph.surface !== null) surfaces.add(graph.surface);
	for (const node of graph.nodes) if (node.claimed_by !== null && isLive(node, now)) surfaces.add(node.claimed_by);
	return surfaces;
}

/** The plan's facts appended by its {@link participants}. */
export async function participantFacts(deps: FeatureDeps, planSessionId: string, action: string): Promise<SubstrateEvent[]> {
	const allowed = participants(await loadGraph(deps, planSessionId), deps.now());
	return (await facts(deps, planSessionId, action)).filter((event) => {
		const by = reporter(event);
		return by !== null && allowed.has(by);
	});
}

/** Every record of a feature matching `filter`, past the store's page size. */
export async function allRecords<D>(
	context: ServerContext,
	feature: FeatureId,
	filter: Pick<FeatureFilter, "state" | "repo" | "keyPrefix"> = {},
): Promise<FeatureRecord<D>[]> {
	const records: FeatureRecord<D>[] = [];
	for await (const record of walkRecords<D>(context, feature, filter)) records.push(record);
	return records;
}

/** The plan owner, an operator, the server, or a surface the owner itself delegated on the ledger. */
export async function ownerRefusal(context: ActorContext, planSessionId: string): Promise<string | null> {
	const { actor, deps } = context;
	if (actor.isServer || actor.isOperator) return null;
	const graph = await loadGraph(deps, planSessionId);
	if (graph === null) return `plan ${planSessionId} is not a registered graph`;
	if (graph.surface === actor.surface) return null;
	const delegations = await ownerFacts(deps, planSessionId, "ultrathink.plan.delegate");
	if (delegations.some((event) => event.payload["to"] === actor.surface)) return null;
	return "only the plan owner or a principal the owner delegated may do this";
}

/** The plan owner itself, an operator or the server: for what a delegate may not decide. */
export async function planOwnerRefusal(context: ActorContext, planSessionId: string): Promise<string | null> {
	const { actor, deps } = context;
	if (actor.isServer || actor.isOperator) return null;
	return (await loadGraph(deps, planSessionId))?.surface === actor.surface ? null : "only the plan owner or an operator may do this";
}

/** A surface that takes part in the plan: its owner or delegate, or the holder of a live node lease. */
export async function boundRefusal(context: ActorContext, planSessionId: string): Promise<string | null> {
	const { actor, deps } = context;
	const graph = await loadGraph(deps, planSessionId);
	if (participants(graph, deps.now()).has(actor.surface)) return null;
	return (await ownerRefusal(context, planSessionId)) === null ? null : "this surface is not bound to the planning session";
}

/** The holder of a live lease on `nodeId`, or whoever passes {@link ownerRefusal}: who may bind terms to that node. */
export async function nodeRefusal(context: ActorContext, planSessionId: string, nodeId: string | undefined): Promise<string | null> {
	const { actor, deps } = context;
	const node = nodeId === undefined ? undefined : (await loadGraph(deps, planSessionId))?.nodes.find((entry) => entry.node_id === nodeId);
	if (node !== undefined && node.claimed_by === actor.surface && isLive(node, deps.now())) return null;
	return ownerRefusal(context, planSessionId);
}

/** A record may only be scoped to the repository its graph is registered in. */
export async function repoRefusal(deps: FeatureDeps, planSessionId: string, repo: string | undefined): Promise<string | null> {
	const graph = await loadGraph(deps, planSessionId);
	if (graph?.repo && graph.repo !== repo) return `plan ${planSessionId} belongs to ${graph.repo}; pass that repo`;
	return null;
}

export function isLive(node: GraphNode, now: Date): boolean {
	return node.claimed_by !== null && node.lease_expires_at !== null && Date.parse(node.lease_expires_at) > now.getTime();
}

export function isTerminal(node: GraphNode): boolean {
	return node.state === "completed" || node.state === "canceled" || node.state === "duplicate";
}

export function isStarted(node: GraphNode, now: Date): boolean {
	return node.state === "started" || node.state === "started_review" || node.state === "completed" || isLive(node, now);
}

/** Node ID to 1-based wave, from the graph's dependency edges; empty when they form a cycle. */
export function waveOf(graph: GraphView): Map<string, number> {
	const planned = planWaves(
		graph.nodes.map((node) => ({ id: node.node_id })),
		graph.edges.map((edge) => (edge.kind === "blocks" ? { from: edge.from_node, to: edge.to_node } : { from: edge.to_node, to: edge.from_node })),
	);
	const waves = new Map<string, number>();
	if (!planned.ok) return waves;
	planned.waves.forEach((ids, index) => {
		for (const id of ids) waves.set(id, index + 1);
	});
	return waves;
}

export async function waveNodes(deps: FeatureDeps, planSessionId: string, wave: number): Promise<GraphNode[]> {
	const graph = await loadGraph(deps, planSessionId);
	if (graph === null) return [];
	const waves = waveOf(graph);
	return graph.nodes.filter((node) => waves.get(node.node_id) === wave);
}

export const AMENDMENT: FeatureId = "CF-ULTRATHINK-01";

export type AppliedAmendment = FeatureRecord<{ revision?: number; invalidatedNodes: readonly string[] }>;

export function appliedAmendments(context: ServerContext, planSessionId: string): Promise<AppliedAmendment[]> {
	return allRecords(context, AMENDMENT, { state: "applied", keyPrefix: `${planSessionId}|` });
}

/** Whether the rework of `nodes` has landed: `amendment` applied, or an amendment applied since `since` names every one of them. */
export function reworkLanded(
	applied: readonly AppliedAmendment[],
	amendment: string | undefined,
	nodes: readonly string[],
	since: string,
): boolean {
	return applied.some((record) => record.key === amendment || (record.updatedAt >= since && nodes.every((node) => record.data.invalidatedNodes.includes(node))));
}

/** Records a rework amendment and submits it; one that submission refuses stays proposed for the owner to override. */
export async function proposeAmendment(context: ServerContext, input: unknown): Promise<void> {
	const created = await context.features.create(AMENDMENT, input);
	if (created.ok && created.record.state === "proposed") await context.features.act(AMENDMENT, created.record.key, "submit");
}

/** The plan's current revision: the newest applied amendment, or a newer one the planner published; 1 before either. */
export async function planHead(context: ServerContext, planSessionId: string): Promise<number> {
	const [applied, published] = await Promise.all([
		appliedAmendments(context, planSessionId),
		ownerFacts(context.deps, planSessionId, "ultrathink.plan.revision"),
	]);
	let head = 1;
	for (const record of applied) head = Math.max(head, record.data.revision ?? 1);
	for (const event of published) {
		const revision = event.payload["revision"];
		if (typeof revision === "number" && Number.isSafeInteger(revision)) head = Math.max(head, revision);
	}
	return head;
}

/**
 * Takes revision `revision` of a plan for `amendment`, once across servers: a versioned fact on the graph scope that
 * is only accepted while none stands. Repeating it for the same amendment is accepted again. False: another holds it.
 */
export async function claimRevision(deps: FeatureDeps, surface: Surface, planSessionId: string, revision: number, amendment: string): Promise<boolean> {
	const result = await deps.substrate.writeMemory(
		{
			scope: `graph:${planSessionId}`,
			kind: "fact",
			subject: `planning-doc:plan-head#${revision}`,
			text: `plan revision ${revision} is amendment ${amendment}`,
			writer: surface,
			idempotency_key: `ut-rev:${shortDigest([planSessionId, revision, amendment])}`,
		},
		surface,
		{ versionedSubjects: ["planning-doc:"] },
	);
	if (result.outcome === "conflict") return false;
	if (result.outcome === "accepted" && result.verified_persisted) return true;
	throw new Error(`plan revision claim was not stored: ${result.reason}`);
}
