/**
 * The phase subgraph library (Substrate 40 F38): proven phase subgraphs stored in the fabric and composed into new
 * loops — Graph Engineering with reusable parts.
 *
 * A publish captures one converged loop graph (its nodes, steps and edges) as a named template, in one reserved
 * `subgraph.publish` note on the single chain `subgraph-library`, attributed to the publishing surface. The newest
 * publish per (repository, name) is the entry, so one repository's publish never replaces another repository's
 * template of the same name. Instantiating an entry registers a fresh graph: every node id is rewritten onto the
 * new graph's prefix, states reset to pending, steps and edges carried over.
 *
 * Pure: the input checks, the fold and the template rewrite. `SUBSTRATE_SUBGRAPH_LIBRARY=on` registers the tools.
 */
import { NODE_STATES, type NodeState } from "./types.ts";

export const SUBGRAPH_ACTION = "subgraph.publish";
export const SUBGRAPH_SESSION = "subgraph-library";
/** The most distinct (repository, name) keys one paged library read collects, newest first; a read that stops at this bound is reported truncated. */
export const SUBGRAPH_WINDOW = 10000;
/** The most events in total one paged library read scans, republishes and malformed notes included, so a flood on one key bounds a read's work instead of forcing a page-by-page walk of the whole chain; a read that stops here is reported truncated. */
export const SUBGRAPH_SCAN_MAX = 10000;
/** One page of the paged library read. */
export const SUBGRAPH_PAGE = 200;
/** The most malformed/oversized publish notes one paged read tolerates before failing closed (truncated) with per-surface attribution, so cheaply-rejected notes cannot silently burn the whole scan budget for every repository. */
export const SUBGRAPH_MALFORMED_MAX = 1000;
/** The most distinct names one repository may hold in the folded library. */
export const SUBGRAPH_PER_REPO_MAX = 50;
/** The most nodes one publish may capture. */
export const SUBGRAPH_NODES_MAX = 200;
/** The most edges one publish may capture. */
export const SUBGRAPH_EDGES_MAX = 500;

export const NAME_RE = /^[a-z0-9][a-z0-9._:-]{0,63}$/;
const GRAPH_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const NODE_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/;

/** `SUBSTRATE_SUBGRAPH_LIBRARY`: `on` enables the library tools; anything else is off. */
export function subgraphFromEnv(raw: string | undefined): boolean {
	return (raw?.trim().toLowerCase() ?? "") === "on";
}

export interface SubgraphNode {
	node_id: string;
	state: NodeState | null;
}
export interface SubgraphStep {
	node_id: string;
	step: number;
}
export interface SubgraphEdge {
	from_node: string;
	to_node: string;
	kind: string;
}

export interface SubgraphEntry {
	name: string;
	source_graph: string;
	repo: string | null;
	description: string | null;
	nodes: SubgraphNode[];
	steps: SubgraphStep[];
	edges: SubgraphEdge[];
	published_by: string;
	published_at: string;
}

export type PublishParse = { ok: true; graph_id: string; name: string; description: string | null } | { ok: false; problem: string };

export function parsePublishInput(input: { graph_id?: unknown; name?: unknown; description?: unknown }): PublishParse {
	if (typeof input.graph_id !== "string" || !GRAPH_RE.test(input.graph_id)) return { ok: false, problem: "graph_id is required and must be a short graph id" };
	if (typeof input.name !== "string" || !NAME_RE.test(input.name)) return { ok: false, problem: "name must be a short lowercase library name" };
	if (input.description !== undefined && typeof input.description !== "string") return { ok: false, problem: "description must be text" };
	const description = typeof input.description === "string" && input.description.trim() !== "" ? input.description.trim().slice(0, 240) : null;
	return { ok: true, graph_id: input.graph_id, name: input.name, description };
}

/** `source_repo`: absent/undefined selects by name alone; an explicit `null` (or `""`) selects the null-repository entry; a string selects that repository. */
export type NameParse = { ok: true; name: string; source_repo: string | null | undefined } | { ok: false; problem: string };

export function parseNameInput(input: { name?: unknown; source_repo?: unknown }): NameParse {
	if (typeof input.name !== "string" || !NAME_RE.test(input.name)) return { ok: false, problem: "name must be a short lowercase library name" };
	if (!("source_repo" in input) || input.source_repo === undefined) return { ok: true, name: input.name, source_repo: undefined };
	if (input.source_repo === null || input.source_repo === "") return { ok: true, name: input.name, source_repo: null };
	if (typeof input.source_repo !== "string" || !REPO_RE.test(input.source_repo)) return { ok: false, problem: "source_repo must be owner/name, null, or omitted" };
	return { ok: true, name: input.name, source_repo: input.source_repo };
}

export type InstantiateParse = { ok: true; name: string; source_repo: string | null | undefined; graph_id: string; repo: string | null | undefined; branch: string | null | undefined } | { ok: false; problem: string };

export function parseInstantiateInput(input: { name?: unknown; source_repo?: unknown; graph_id?: unknown; repo?: unknown; branch?: unknown }): InstantiateParse {
	const name = parseNameInput(input);
	if (!name.ok) return name;
	if (typeof input.graph_id !== "string" || !GRAPH_RE.test(input.graph_id)) return { ok: false, problem: "graph_id is required and must be a short graph id" };
	if (input.repo !== undefined && input.repo !== null && input.repo !== "" && (typeof input.repo !== "string" || !REPO_RE.test(input.repo))) return { ok: false, problem: "repo must be owner/name" };
	if (input.branch !== undefined && input.branch !== null && typeof input.branch !== "string") return { ok: false, problem: "branch must be text" };
	// Omitted (`undefined`) stays distinct from an explicit `null`: omitted repo/branch falls back at the
	// service seam, explicit null means an unscoped target and must not silently become the source repository.
	// An explicit "" reads as unscoped (null), exactly like source_repo:""; nullish-only callers may send it.
	const repo = !("repo" in input) || input.repo === undefined ? undefined : typeof input.repo === "string" && input.repo !== "" ? input.repo : null;
	const branch = !("branch" in input) || input.branch === undefined ? undefined : typeof input.branch === "string" && input.branch.trim() !== "" ? input.branch.trim().slice(0, 200) : null;
	return { ok: true, name: name.name, source_repo: name.source_repo, graph_id: input.graph_id, repo, branch };
}

export interface SubgraphRow {
	surface: string;
	ts: string;
	payload: Record<string, unknown>;
}

/** The most steps one publish may capture. */
export const SUBGRAPH_STEPS_MAX = 200;
const SUBGRAPH_EDGE_KINDS = new Set(["requires", "blocks", "gated_by", "depends", "loopback"]);

/** A template node id: bounded, well-formed, and carrying the source graph's own prefix with a non-empty suffix. */
function ownNodeId(id: unknown, source: string): string | null {
	if (typeof id !== "string" || !NODE_RE.test(id)) return null;
	const prefix = `${source}/`;
	return id.startsWith(prefix) && id.length > prefix.length ? id : null;
}

function templateOf(p: Record<string, unknown>, surface: string, ts: string): SubgraphEntry | null {
	const name = p["name"];
	const source = p["source_graph"];
	if (typeof name !== "string" || !NAME_RE.test(name) || typeof source !== "string" || !GRAPH_RE.test(source)) return null;
	if (p["repo"] !== undefined && p["repo"] !== null && (typeof p["repo"] !== "string" || !REPO_RE.test(p["repo"]))) return null;
	if (!Array.isArray(p["nodes"]) || !Array.isArray(p["steps"]) || !Array.isArray(p["edges"])) return null;
	const rawNodes = p["nodes"];
	const rawSteps = p["steps"];
	const rawEdges = p["edges"];
	if (rawNodes.length > SUBGRAPH_NODES_MAX || rawSteps.length > SUBGRAPH_STEPS_MAX || rawEdges.length > SUBGRAPH_EDGES_MAX) return null;
	// Strict: any node/step/edge failing its checks rejects the whole publish (null), never a silently partial template.
	const nodes: SubgraphNode[] = [];
	const declared = new Set<string>();
	for (const raw of rawNodes) {
		if (typeof raw !== "object" || raw === null) return null;
		const node = raw as Record<string, unknown>;
		const nodeId = ownNodeId(node["node_id"], source);
		const state = node["state"] === undefined ? null : node["state"];
		if (nodeId === null || declared.has(nodeId) || (state !== null && (typeof state !== "string" || !(NODE_STATES as readonly string[]).includes(state)))) return null;
		declared.add(nodeId);
		nodes.push({ node_id: nodeId, state: state as NodeState | null });
	}
	if (nodes.length === 0) return null;
	const steps: SubgraphStep[] = [];
	const stepped = new Set<string>();
	for (const raw of rawSteps) {
		if (typeof raw !== "object" || raw === null) return null;
		const step = raw as Record<string, unknown>;
		const nodeId = ownNodeId(step["node_id"], source);
		if (nodeId === null || !declared.has(nodeId) || stepped.has(nodeId) || typeof step["step"] !== "number" || !Number.isInteger(step["step"]) || step["step"] < 0 || step["step"] > 10000) return null;
		stepped.add(nodeId);
		steps.push({ node_id: nodeId, step: step["step"] });
	}
	const edges: SubgraphEdge[] = [];
	const seenEdges = new Set<string>();
	for (const raw of rawEdges) {
		if (typeof raw !== "object" || raw === null) return null;
		const edge = raw as Record<string, unknown>;
		const from = ownNodeId(edge["from_node"], source);
		const to = ownNodeId(edge["to_node"], source);
		if (from === null || to === null || !declared.has(from) || !declared.has(to) || typeof edge["kind"] !== "string" || !SUBGRAPH_EDGE_KINDS.has(edge["kind"])) return null;
		// Normalise: a converged source graph may carry duplicate edge rows (and self-edges); neither is carried into the template, so counts never multiply on instantiate.
		if (from === to) continue;
		const edgeKey = `${from}\0${to}\0${edge["kind"]}`;
		if (seenEdges.has(edgeKey)) continue;
		seenEdges.add(edgeKey);
		edges.push({ from_node: from, to_node: to, kind: edge["kind"] });
	}
	return {
		name,
		source_graph: source,
		repo: typeof p["repo"] === "string" && REPO_RE.test(p["repo"]) ? p["repo"] : null,
		description: typeof p["description"] === "string" && p["description"].trim() !== "" ? p["description"].slice(0, 240) : null,
		nodes,
		steps,
		edges,
		published_by: surface,
		published_at: ts,
	};
}

/**
 * The library, newest publish per (repository, name), rows oldest first. Only the newest publish per key wins.
 * The {@link SUBGRAPH_PER_REPO_MAX} bound is enforced here, in the fold itself (the first that many distinct
 * keys per repository, in chain order; later distinct keys for that repository are quarantined, republishes of
 * a quarantined key included), so the bound holds even when concurrent publishers in separate processes — or a
 * direct reserved-note writer — race past the publish-time check, which remains as the early, typed refusal.
 * A malformed or oversized publish is skipped, never trusted.
 */
export function foldLibrary(rows: readonly SubgraphRow[]): SubgraphEntry[] {
	const byKey = new Map<string, SubgraphEntry>();
	const perRepo = new Map<string, number>();
	const quarantined = new Set<string>();
	for (const row of rows) {
		if (row.payload["action"] !== SUBGRAPH_ACTION) continue;
		const entry = templateOf(row.payload, row.surface, row.ts);
		if (entry === null) continue;
		const key = `${entry.repo ?? ""}\0${entry.name}`;
		if (quarantined.has(key)) continue;
		if (!byKey.has(key)) {
			const bucket = entry.repo ?? "";
			const held = perRepo.get(bucket) ?? 0;
			if (held >= SUBGRAPH_PER_REPO_MAX) { quarantined.add(key); continue; }
			perRepo.set(bucket, held + 1);
		}
		byKey.set(key, entry);
	}
	return [...byKey.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.repo === b.repo ? 0 : String(a.repo) < String(b.repo) ? -1 : 1));
}

/** The canonical template a publish payload folds to, or null when it carries nothing publishable. Publish validates through this so what is stored is what a later read returns. */
export function validateSubgraphTemplate(payload: Record<string, unknown>, surface: string, ts: string): SubgraphEntry | null {
	return templateOf(payload, surface, ts);
}

/**
 * The cheap (repository, name) key a publish payload names, checked without walking its nodes/steps/edges:
 * action, name, source graph, repository shape and array lengths only (all O(1)). A paged read dedupes on
 * this first, so a republish of an already-collected key is discarded without the full template validation
 * {@link subgraphPublishKey} runs; only a first-seen cheap key pays for the full check. Null when the cheap
 * fields themselves are unusable, which is likewise settled without touching the template body.
 */
export function subgraphIdentityKey(payload: Record<string, unknown>): string | null {
	if (payload["action"] !== SUBGRAPH_ACTION) return null;
	const name = payload["name"];
	const source = payload["source_graph"];
	if (typeof name !== "string" || !NAME_RE.test(name) || typeof source !== "string" || !GRAPH_RE.test(source)) return null;
	if (payload["repo"] !== undefined && payload["repo"] !== null && (typeof payload["repo"] !== "string" || !REPO_RE.test(payload["repo"]))) return null;
	return `${typeof payload["repo"] === "string" ? payload["repo"] : ""}\0${name}`;
}

export function cheapSubgraphPublishKey(payload: Record<string, unknown>): string | null {
	const identity = subgraphIdentityKey(payload);
	if (identity === null) return null;
	if (!Array.isArray(payload["nodes"]) || !Array.isArray(payload["steps"]) || !Array.isArray(payload["edges"])) return null;
	if (payload["nodes"].length === 0 || payload["nodes"].length > SUBGRAPH_NODES_MAX || payload["steps"].length > SUBGRAPH_STEPS_MAX || payload["edges"].length > SUBGRAPH_EDGES_MAX) return null;
	return identity;
}

/** The (repository, name) key a publish payload folds under, or null when the payload carries nothing publishable (so a malformed newest publish never hides an older valid one). */
export function subgraphPublishKey(payload: Record<string, unknown>): string | null {
	if (payload["action"] !== SUBGRAPH_ACTION) return null;
	const entry = templateOf(payload, "", "");
	return entry === null ? null : `${entry.repo ?? ""}\0${entry.name}`;
}

/** A proper three-way ordering: published_at, then repository (null first), then source graph; 0 only when all three are equal. */
export function compareSubgraphEntries(a: SubgraphEntry, b: SubgraphEntry): number {
	if (a.published_at !== b.published_at) return a.published_at < b.published_at ? -1 : 1;
	const ar = a.repo ?? "";
	const br = b.repo ?? "";
	if (ar !== br) return ar < br ? -1 : 1;
	if (a.source_graph !== b.source_graph) return a.source_graph < b.source_graph ? -1 : 1;
	return 0;
}

export type SubgraphResolution = { kind: "entry"; entry: SubgraphEntry } | { kind: "ambiguous"; repos: Array<string | null> } | { kind: "missing" };

/**
 * Resolve a bare name without first-publisher-wins across repositories: with no `sourceRepo` selector, entries
 * spanning more than one repository are ambiguous (never silently the earliest publisher's); with a selector,
 * only that repository's entry resolves.
 */
export function resolveSubgraphEntry(entries: readonly SubgraphEntry[], name: string, sourceRepo: string | null | undefined): SubgraphResolution {
	const candidates = entries.filter((candidate) => candidate.name === name);
	if (candidates.length === 0) return { kind: "missing" };
	if (sourceRepo !== undefined) {
		const scoped = candidates.filter((candidate) => candidate.repo === sourceRepo);
		return scoped.length === 0 ? { kind: "missing" } : { kind: "entry", entry: [...scoped].sort(compareSubgraphEntries)[0]! };
	}
	const repos = [...new Set(candidates.map((candidate) => candidate.repo))].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0));
	if (repos.length > 1) return { kind: "ambiguous", repos };
	return { kind: "entry", entry: [...candidates].sort(compareSubgraphEntries)[0]! };
}

/**
 * A node id rewritten onto the target graph: the source prefix is stripped and the suffix re-homed under the
 * target; a foreign id keeps its whole id as the suffix, so distinct foreign ids (`a/x/y`, `b/x/y`) stay distinct
 * instead of collapsing onto the same target id.
 */
export function renameNode(nodeId: string, sourceGraph: string, targetGraph: string): string {
	const prefix = `${sourceGraph}/`;
	const suffix = nodeId.startsWith(prefix) ? nodeId.slice(prefix.length) : nodeId;
	return `${targetGraph}/${suffix === "" ? "node" : suffix}`;
}

/** The plan an instantiation registers: node ids rewritten onto the target, states pending, steps and edges carried over. Throws when two distinct source nodes would rewrite to the same target id. */
export function instantiateTemplate(entry: SubgraphEntry, targetGraph: string): { nodes: SubgraphNode[]; steps: SubgraphStep[]; edges: SubgraphEdge[] } {
	// Validation lives here, not only in templateOf, but it must agree with {@link renameNode}: a foreign id
	// (`shared/setup`, `a/x/y`) is re-homed whole by renameNode, so instantiate accepts any well-formed id
	// renameNode can rewrite distinctly (collision-checked below). Only a malformed id or the empty-suffix
	// own-prefix id (`ut-1/`, whose `node` fallback could collide with a legitimate `node`) is refused.
	const checked = (id: string): string => {
		if (typeof id !== "string" || !NODE_RE.test(id) || id === `${entry.source_graph}/`) throw new Error(`subgraph node id ${JSON.stringify(id)} does not carry the source graph prefix with a non-empty suffix`);
		return id;
	};
	for (const node of entry.nodes) checked(node.node_id);
	for (const step of entry.steps) checked(step.node_id);
	for (const edge of entry.edges) { checked(edge.from_node); checked(edge.to_node); }
	const rename = (id: string): string => renameNode(id, entry.source_graph, targetGraph);
	const seen = new Map<string, string>();
	const declared = new Set<string>();
	for (const node of entry.nodes) {
		if (declared.has(node.node_id)) throw new Error(`subgraph node collision: ${node.node_id} is declared twice`);
		declared.add(node.node_id);
		const rewritten = rename(node.node_id);
		const prior = seen.get(rewritten);
		if (prior !== undefined && prior !== node.node_id) throw new Error(`subgraph node collision: ${prior} and ${node.node_id} both rewrite to ${rewritten}`);
		seen.set(rewritten, node.node_id);
	}
	for (const member of [...entry.steps.map((s) => s.node_id), ...entry.edges.flatMap((e) => [e.from_node, e.to_node])]) {
		if (!declared.has(member)) throw new Error(`subgraph node id ${JSON.stringify(member)} is not a declared node`);
	}
	const edges: SubgraphEdge[] = [];
	const seenEdges = new Set<string>();
	for (const edge of entry.edges) {
		const renamed = { from_node: rename(edge.from_node), to_node: rename(edge.to_node), kind: edge.kind };
		// Same normalisation as the fold, for entries built by hand: no self-edges, no duplicate rows.
		if (renamed.from_node === renamed.to_node) continue;
		const edgeKey = `${renamed.from_node}\0${renamed.to_node}\0${renamed.kind}`;
		if (seenEdges.has(edgeKey)) continue;
		seenEdges.add(edgeKey);
		edges.push(renamed);
	}
	return {
		nodes: entry.nodes.map((node) => ({ node_id: rename(node.node_id), state: null })),
		steps: entry.steps.map((step) => ({ node_id: rename(step.node_id), step: step.step })),
		edges,
	};
}
