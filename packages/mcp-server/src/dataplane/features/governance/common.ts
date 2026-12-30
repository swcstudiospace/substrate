/** Shared by the governance surface (CF-GOVERNANCE-01..16): service ports, memory, graph, ledger and bus reads. */
import { z } from "zod";
import { operatorSurfaces } from "../../../config.ts";
import { authorizeMemoryScope, type MemoryAccess } from "../../../memory-scope.ts";
import type { HtilBusDriver, HtilQuestionRow } from "../../../loop-htil-bus.ts";
import { PostgresHtilBusDriver } from "../../../loop-htil-bus.ts";
import type { Substrate } from "../../../service.ts";
import type { GraphNode, GraphView, MemoryEntry, SubstrateEvent, Surface } from "../../../types.ts";
import { walkLedger, walkRecords, type Actor, type FeatureDeps, type FeatureId, type FeatureRecord, type LedgerFilter, type Outcome, type ServerContext } from "../../engine/types.ts";

/**
 * Service methods the governance surface needs and `Substrate` does not have yet (wired by the server). A missing
 * one degrades the feature: nothing is reported done.
 */
export interface GovernancePorts {
	/** The linked tracker issue's state; null when it cannot be read. */
	trackerIssueState?(ref: string): Promise<{ readonly type: string } | null>;
	/** Runs the gated completion again under the node's current lease, only while `holder` holds it at `leaseEpoch`. */
	retryGatedCompletion?(input: GatedRetryInput): Promise<GatedRetry>;
	/** Writes one claim mirror step to one tracker again. */
	repairMirror?(input: MirrorRepairInput): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }>;
	/** Feature records and ledger events that name the digest, `artefact.stored` and retention events aside. */
	artefactReferences?(scope: string, digest: string): Promise<readonly string[]>;
	/** Every manifest of the scope, however many it holds. Throws when the store cannot be read. */
	artefactManifests?(scope: string): Promise<readonly ArtefactRow[]>;
	/** Removes the scope's manifest, and the blob when no other scope names it (`ArtefactStore.reclaim`). */
	artefactReclaim?(scope: string, digest: string): Promise<{ readonly bytesFreed: number } | null>;
}
export interface ArtefactRow {
	readonly digest: string;
	readonly bytes: number;
	readonly owner: string;
	readonly created_at: string;
}
export interface GatedRetryInput {
	readonly graphId: string;
	readonly nodeId: string;
	readonly leaseEpoch: number;
	readonly holder: Surface;
	readonly dod: { readonly summary: string; readonly tests_pass: boolean; readonly review_pass?: boolean | undefined };
}
export interface GatedRetry {
	readonly outcome: "completed" | "unreachable" | "refused" | "lost";
	readonly trackerState: string | null;
	readonly detail: string;
}
export interface MirrorRepairInput {
	readonly graphId: string;
	readonly nodeId: string;
	readonly target: "linear" | "notion";
	readonly op: string;
	readonly leaseEpoch: number;
	readonly holder: Surface;
	readonly sessionId: string;
	readonly linearRef: string | null;
	readonly notionPage: string | null;
}

export type Service = Substrate & GovernancePorts;
export const service = (context: ServerContext): Service => context.deps.substrate as Service;

export interface GovernanceOptions {
	/** The HTIL bus's store; default the index's `htil_questions`. */
	readonly htil?: (deps: FeatureDeps) => HtilBusDriver | null;
}
export type Questions = (context: ServerContext) => HtilBusDriver | null;
export function questionsOf(options: GovernanceOptions): Questions {
	const open = options.htil ?? ((deps: FeatureDeps) => (deps.sql === null ? null : new PostgresHtilBusDriver(deps.sql)));
	return (context) => open(context.deps);
}
export async function question(questions: Questions, context: ServerContext, id: string): Promise<HtilQuestionRow | null> {
	return (await questions(context)?.getQuestion(id)) ?? null;
}

export const Id = z.string().min(1).max(128).regex(/^[A-Za-z0-9._:/@#-]+$/);
export const Scope = z.string().min(1).max(200).regex(/^[a-z]+:[A-Za-z0-9._:/@-]+$/);
export const Reason = z.string().min(1).max(800);
export const SurfaceName = z.string().min(1).max(64).transform((value) => value as Surface);
export const Empty = z.strictObject({});

export const sha256 = (text: string): string => new Bun.CryptoHasher("sha256").update(text).digest("hex");
export const past = (context: ServerContext, iso: string): boolean => context.deps.now().getTime() >= Date.parse(iso);
export const after = (context: ServerContext, seconds: number): string => new Date(context.deps.now().getTime() + seconds * 1000).toISOString();

/** A value a guard computed for the same call's `data`: both receive the same context object. */
export function stash<V>(): { put(context: object, value: V): null; take(context: object): V | undefined } {
	const held = new WeakMap<object, V>();
	return {
		put(context, value) {
			held.set(context, value);
			return null;
		},
		take: (context) => held.get(context),
	};
}

/** The surface the server reads a scope as, since it holds no grant itself: the registered or named owner, else an operator. */
export function readerOf(context: ServerContext, scope: string): Surface {
	const registered = context.deps.config.memoryScope.registry.get(scope)?.owner;
	if (registered !== undefined) return registered;
	return scope.startsWith("agent:") ? (scope.slice("agent:".length) as Surface) : ([...operatorSurfaces(context.deps.config)][0] ?? "substrate");
}

export function scopeAllows(context: ServerContext, surface: Surface, scope: string, access: MemoryAccess): boolean {
	return authorizeMemoryScope(context.deps.config.memoryScope, surface, scope, access).ok;
}

export const isTerminal = (state: string | null | undefined): boolean => state === "completed" || state === "canceled" || state === "duplicate";

export async function graphOf(context: ServerContext, graphId: string): Promise<GraphView | null> {
	return context.deps.substrate.getGraph(graphId);
}
export async function nodeOf(context: ServerContext, graphId: string, nodeId: string): Promise<GraphNode | null> {
	return (await graphOf(context, graphId))?.nodes.find((node) => node.node_id === nodeId) ?? null;
}
/** Whether `surface` holds the node's live lease. */
export function holds(context: ServerContext, node: GraphNode | null, surface: Surface): boolean {
	return node !== null && node.claimed_by === surface && (node.lease_expires_at === null || !past(context, node.lease_expires_at));
}
/** Whether `surface` holds the node, or (with no node named) any node of the graph. */
export async function holdsIn(context: ServerContext, graphId: string, nodeId: string | null, surface: Surface): Promise<boolean> {
	const graph = await graphOf(context, graphId);
	return graph?.nodes.some((node) => (nodeId === null || node.node_id === nodeId) && holds(context, node, surface)) ?? false;
}
export async function graphEnded(context: ServerContext, graphId: string): Promise<boolean> {
	const graph = await graphOf(context, graphId);
	return graph !== null && graph.nodes.length > 0 && graph.nodes.every((node) => isTerminal(node.state));
}

/** Every memory entry of a scope the surface may read, newest first. Throws when the index does not answer. */
export async function memoryEntries(
	context: ServerContext,
	surface: Surface,
	scope: string | undefined,
	options: { readonly superseded?: boolean; readonly expired?: boolean; readonly subjectPrefix?: string; readonly query?: string } = {},
): Promise<MemoryEntry[]> {
	const entries: MemoryEntry[] = [];
	let cursor: { before: string; before_id: string } | undefined;
	for (let pages = 0; pages < 20; pages += 1) {
		const page = await context.deps.substrate.searchMemoryPage(
			{ query: options.query ?? "", scope, limit: 100, include_superseded: options.superseded, include_expired: options.expired, subject_prefix: options.subjectPrefix, ...cursor },
			surface,
		);
		if (page.degraded === true) throw new Error(`the memory index did not answer: ${page.reason ?? "degraded"}`);
		entries.push(...page.entries);
		if (page.next === null) break;
		cursor = page.next;
	}
	return entries;
}

export async function events(context: ServerContext, filter: Omit<LedgerFilter, "limit">): Promise<SubstrateEvent[]> {
	const found: SubstrateEvent[] = [];
	for await (const event of walkLedger(context.deps, filter)) found.push(event);
	return found;
}

export async function records<D>(context: ServerContext, feature: FeatureId, state?: string | readonly string[], keyPrefix?: string): Promise<FeatureRecord<D>[]> {
	const found: FeatureRecord<D>[] = [];
	for await (const record of walkRecords<D>(context, feature, { ...(state === undefined ? {} : { state }), ...(keyPrefix === undefined ? {} : { keyPrefix }) })) found.push(record);
	return found;
}

/** The first of `actions` that moves the record; the last refusal otherwise. */
export async function attempt<D>(context: ServerContext, feature: FeatureId, key: string, actions: readonly string[], input: unknown = {}): Promise<Outcome<D> | null> {
	let last: Outcome<D> | null = null;
	for (const name of actions) {
		last = await context.features.act<D>(feature, key, name, input);
		if (last.ok) return last;
	}
	return last;
}

/** Who may read a record whose parties are named in its data: them, an operator or the server. */
export function parties<D>(of: (data: D) => readonly (string | null | undefined)[]): (actor: Actor, record: FeatureRecord<D>) => boolean {
	return (actor, record) => actor.isOperator || actor.surface === record.owner || of(record.data).includes(actor.surface);
}
