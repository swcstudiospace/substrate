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
import type { NodeState } from "./types.ts";

export const SUBGRAPH_ACTION = "subgraph.publish";
export const SUBGRAPH_SESSION = "subgraph-library";
/** The most chain events (publishes and republishes alike) one paged library read scans, newest first. Bounding the total scanned, not just distinct keys, bounds per-read work however many republishes a flood appends; at most {@link SUBGRAPH_PER_REPO_MAX} distinct keys per repository are collected from that scan, so no repository's distinct publishes consume another's share of the window. */
export const SUBGRAPH_WINDOW = 10000;
/** One page of the paged library read. */
export const SUBGRAPH_PAGE = 200;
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

export type InstantiateParse = { ok: true; name: string; source_repo: string | null | undefined; graph_id: string; repo: string | null; branch: string | null } | { ok: false; problem: string };

export function parseInstantiateInput(input: { name?: unknown; source_repo?: unknown; graph_id?: unknown; repo?: unknown; branch?: unknown }): InstantiateParse {
	const name = parseNameInput(input);
	if (!name.ok) return name;
	if (typeof input.graph_id !== "string" || !GRAPH_RE.test(input.graph_id)) return { ok: false, problem: "graph_id is required and must be a short graph id" };
	if (input.repo !== undefined && input.repo !== null && (typeof input.repo !== "string" || !REPO_RE.test(input.repo))) return { ok: false, problem: "repo must be owner/name" };
	if (input.branch !== undefined && input.branch !== null && typeof input.branch !== "string") return { ok: false, problem: "branch must be text" };
	return { ok: true, name: name.name, source_repo: name.source_repo, graph_id: input.graph_id, repo: typeof input.repo === "string" ? input.repo : null, branch: typeof input.branch === "string" && input.branch.trim() !== "" ? input.branch.trim().slice(0, 200) : null };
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
	const rawNodes = Array.isArray(p["nodes"]) ? p["nodes"] : [];
	const rawSteps = Array.isArray(p["steps"]) ? p["steps"] : [];
	const rawEdges = Array.isArray(p["edges"]) ? p["edges"] : [];
	if (rawNodes.length > SUBGRAPH_NODES_MAX || rawSteps.length > SUBGRAPH_STEPS_MAX || rawEdges.length > SUBGRAPH_EDGES_MAX) return null;
	const nodes: SubgraphNode[] = [];
	const declared = new Set<string>();
	for (const raw of rawNodes) {
		if (typeof raw !== "object" || raw === null) continue;
		const node = raw as Record<string, unknown>;
		const nodeId = ownNodeId(node["node_id"], source);
		if (nodeId === null || declared.has(nodeId)) continue;
		declared.add(nodeId);
		nodes.push({ node_id: nodeId, state: typeof node["state"] === "string" ? (node["state"] as NodeState) : null });
	}
	if (nodes.length === 0) return null;
	const steps: SubgraphStep[] = [];
	const stepped = new Set<string>();
	for (const raw of rawSteps) {
		if (typeof raw !== "object" || raw === null) continue;
		const step = raw as Record<string, unknown>;
		const nodeId = ownNodeId(step["node_id"], source);
		if (nodeId === null || !declared.has(nodeId) || stepped.has(nodeId) || typeof step["step"] !== "number" || !Number.isInteger(step["step"]) || step["step"] < 0 || step["step"] > 10000) continue;
		stepped.add(nodeId);
		steps.push({ node_id: nodeId, step: step["step"] });
	}
	const edges: SubgraphEdge[] = [];
	for (const raw of rawEdges) {
		if (typeof raw !== "object" || raw === null) continue;
		const edge = raw as Record<string, unknown>;
		const from = ownNodeId(edge["from_node"], source);
		const to = ownNodeId(edge["to_node"], source);
		if (from === null || to === null || !declared.has(from) || !declared.has(to) || typeof edge["kind"] !== "string" || !SUBGRAPH_EDGE_KINDS.has(edge["kind"])) continue;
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
 * The library, newest publish per (repository, name), rows oldest first, at most {@link SUBGRAPH_PER_REPO_MAX}
 * entries per repository (the newest). A malformed or oversized publish is skipped, never trusted, so one
 * repository flooding the shared chain cannot evict another repository's entries from the fold.
 */
export function foldLibrary(rows: readonly SubgraphRow[]): SubgraphEntry[] {
	const byKey = new Map<string, { entry: SubgraphEntry; seq: number }>();
	let seq = 0;
	for (const row of rows) {
		seq += 1;
		if (row.payload["action"] !== SUBGRAPH_ACTION) continue;
		const entry = templateOf(row.payload, row.surface, row.ts);
		if (entry !== null) byKey.set(`${entry.repo ?? ""}\0${entry.name}`, { entry, seq });
	}
	const perRepo = new Map<string, Array<{ entry: SubgraphEntry; seq: number }>>();
	for (const item of byKey.values()) {
		const key = item.entry.repo ?? "";
		const group = perRepo.get(key) ?? [];
		group.push(item);
		perRepo.set(key, group);
	}
	const kept: SubgraphEntry[] = [];
	for (const group of perRepo.values()) {
		group.sort((a, b) => b.seq - a.seq);
		for (const item of group.slice(0, SUBGRAPH_PER_REPO_MAX)) kept.push(item.entry);
	}
	return kept.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.repo === b.repo ? 0 : String(a.repo) < String(b.repo) ? -1 : 1));
}

/** The canonical template a publish payload folds to, or null when it carries nothing publishable. Publish validates through this so what is stored is what a later read returns. */
export function validateSubgraphTemplate(payload: Record<string, unknown>, surface: string, ts: string): SubgraphEntry | null {
	return templateOf(payload, surface, ts);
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
	const rename = (id: string): string => renameNode(id, entry.source_graph, targetGraph);
	const seen = new Map<string, string>();
	for (const node of entry.nodes) {
		const rewritten = rename(node.node_id);
		const prior = seen.get(rewritten);
		if (prior !== undefined && prior !== node.node_id) throw new Error(`subgraph node collision: ${prior} and ${node.node_id} both rewrite to ${rewritten}`);
		seen.set(rewritten, node.node_id);
	}
	return {
		nodes: entry.nodes.map((node) => ({ node_id: rename(node.node_id), state: null })),
		steps: entry.steps.map((step) => ({ node_id: rename(step.node_id), step: step.step })),
		edges: entry.edges.map((edge) => ({ from_node: rename(edge.from_node), to_node: rename(edge.to_node), kind: edge.kind })),
	};
}
