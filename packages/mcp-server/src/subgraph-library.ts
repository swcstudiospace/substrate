/**
 * The phase subgraph library (Substrate 40 F38): proven phase subgraphs stored in the fabric and composed into new
 * loops — Graph Engineering with reusable parts.
 *
 * A publish captures one converged loop graph (its nodes, steps and edges) as a named template, in one reserved
 * `subgraph.publish` note on the single chain `subgraph-library`, attributed to the publishing surface. The newest
 * publish per name is the entry. Instantiating an entry registers a fresh graph: node ids that carried the source
 * graph's prefix are rewritten onto the new graph's, states reset to pending, steps and edges carried over.
 *
 * Pure: the input checks, the fold and the template rewrite. `SUBSTRATE_SUBGRAPH_LIBRARY=on` registers the tools.
 */
import type { NodeState } from "./types.ts";

export const SUBGRAPH_ACTION = "subgraph.publish";
export const SUBGRAPH_SESSION = "subgraph-library";
/** The newest publish notes read to fold the library. */
export const SUBGRAPH_WINDOW = 200;
/** The most nodes one publish may capture. */
export const SUBGRAPH_NODES_MAX = 200;
/** The most edges one publish may capture. */
export const SUBGRAPH_EDGES_MAX = 500;

export const NAME_RE = /^[a-z0-9][a-z0-9._:-]{0,63}$/;
const GRAPH_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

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

export type NameParse = { ok: true; name: string } | { ok: false; problem: string };

export function parseNameInput(input: { name?: unknown }): NameParse {
	return typeof input.name === "string" && NAME_RE.test(input.name) ? { ok: true, name: input.name } : { ok: false, problem: "name must be a short lowercase library name" };
}

export type InstantiateParse = { ok: true; name: string; graph_id: string; repo: string | null; branch: string | null } | { ok: false; problem: string };

export function parseInstantiateInput(input: { name?: unknown; graph_id?: unknown; repo?: unknown; branch?: unknown }): InstantiateParse {
	const name = parseNameInput(input);
	if (!name.ok) return name;
	if (typeof input.graph_id !== "string" || !GRAPH_RE.test(input.graph_id)) return { ok: false, problem: "graph_id is required and must be a short graph id" };
	if (input.repo !== undefined && input.repo !== null && (typeof input.repo !== "string" || !REPO_RE.test(input.repo))) return { ok: false, problem: "repo must be owner/name" };
	if (input.branch !== undefined && input.branch !== null && typeof input.branch !== "string") return { ok: false, problem: "branch must be text" };
	return { ok: true, name: name.name, graph_id: input.graph_id, repo: typeof input.repo === "string" ? input.repo : null, branch: typeof input.branch === "string" && input.branch.trim() !== "" ? input.branch.trim().slice(0, 200) : null };
}

export interface SubgraphRow {
	surface: string;
	ts: string;
	payload: Record<string, unknown>;
}

/** The most steps one publish may capture. */
export const SUBGRAPH_STEPS_MAX = 200;
const SUBGRAPH_EDGE_KINDS = new Set(["requires", "blocks", "gated_by", "depends", "loopback"]);

function templateOf(p: Record<string, unknown>, surface: string, ts: string): SubgraphEntry | null {
	const name = p["name"];
	const source = p["source_graph"];
	if (typeof name !== "string" || !NAME_RE.test(name) || typeof source !== "string" || !GRAPH_RE.test(source)) return null;
	const nodes: SubgraphNode[] = [];
	for (const raw of Array.isArray(p["nodes"]) ? p["nodes"] : []) {
		if (typeof raw !== "object" || raw === null) continue;
		const node = raw as Record<string, unknown>;
		if (typeof node["node_id"] !== "string" || node["node_id"] === "") continue;
		nodes.push({ node_id: node["node_id"], state: typeof node["state"] === "string" ? (node["state"] as NodeState) : null });
	}
	const steps: SubgraphStep[] = [];
	for (const raw of Array.isArray(p["steps"]) ? p["steps"] : []) {
		if (typeof raw !== "object" || raw === null) continue;
		const step = raw as Record<string, unknown>;
		if (typeof step["node_id"] !== "string" || step["node_id"] === "" || typeof step["step"] !== "number" || !Number.isInteger(step["step"]) || step["step"] < 0) continue;
		steps.push({ node_id: step["node_id"], step: step["step"] });
	}
	const edges: SubgraphEdge[] = [];
	for (const raw of Array.isArray(p["edges"]) ? p["edges"] : []) {
		if (typeof raw !== "object" || raw === null) continue;
		const edge = raw as Record<string, unknown>;
		if (typeof edge["from_node"] !== "string" || edge["from_node"] === "" || typeof edge["to_node"] !== "string" || edge["to_node"] === "" || typeof edge["kind"] !== "string" || !SUBGRAPH_EDGE_KINDS.has(edge["kind"])) continue;
		edges.push({ from_node: edge["from_node"], to_node: edge["to_node"], kind: edge["kind"] });
	}
	if (nodes.length === 0 || nodes.length > SUBGRAPH_NODES_MAX || steps.length > SUBGRAPH_STEPS_MAX || edges.length > SUBGRAPH_EDGES_MAX) return null;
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

/** The library, newest publish per name, rows oldest first. A malformed or oversized publish is skipped, never trusted. */
export function foldLibrary(rows: readonly SubgraphRow[]): SubgraphEntry[] {
	const byName = new Map<string, SubgraphEntry>();
	for (const row of rows) {
		if (row.payload["action"] !== SUBGRAPH_ACTION) continue;
		const entry = templateOf(row.payload, row.surface, row.ts);
		if (entry !== null) byName.set(`${entry.repo ?? ""}\u0000${entry.name}`, entry);
	}
	return [...byName.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** A node id rewritten from the source graph onto the target: only the source graph's own prefix is rewritten. */
export function renameNode(nodeId: string, sourceGraph: string, targetGraph: string): string {
	const prefix = `${sourceGraph}/`;
	return nodeId.startsWith(prefix) ? `${targetGraph}/${nodeId.slice(prefix.length)}` : nodeId;
}

/** The plan an instantiation registers: node ids rewritten, states pending, steps and edges carried over. */
export function instantiateTemplate(entry: SubgraphEntry, targetGraph: string): { nodes: SubgraphNode[]; steps: SubgraphStep[]; edges: SubgraphEdge[] } {
	const rename = (id: string): string => renameNode(id, entry.source_graph, targetGraph);
	return {
		nodes: entry.nodes.map((node) => ({ node_id: rename(node.node_id), state: null })),
		steps: entry.steps.map((step) => ({ node_id: rename(step.node_id), step: step.step })),
		edges: entry.edges.map((edge) => ({ from_node: rename(edge.from_node), to_node: rename(edge.to_node), kind: edge.kind })),
	};
}

