/**
 * Deterministic relations projection into `substrate.graph`.
 *
 * Projects the v1 relations (`import`, `md-link`, `phase-dep` episodes from
 * `relations.ts`) into a graph document: one `document_ref` node per distinct
 * path (corpus-scope roots included), `contains` + ordered `child` edges from
 * the single root to every member, and one `depends_on` edge per distinct
 * (`from`, `to`) pair (dependent -> dependency, the `fromUltrathinkGraph`
 * convention).
 *
 * Endpoint-free and deterministic: ids come from content via
 * `makeNode`/`makeEdge`, so the same input always yields the same bytes and a
 * resync keeps shared node/edge ids. Resync follows the
 * `diffRelations`/`syncRelations` retain semantics — add fresh-only, delete
 * stale-only, leave shared untouched — which falls out of content-derived ids
 * automatically (see `relations-graph.test.ts`, "retain on resync").
 *
 * One `depends_on` edge covers every relation kind between the same pair: an
 * edge id is derived from its kind and its two ends only, so an `import` and
 * an `md-link` between the same files are the same edge. The source kinds are
 * kept in the edge's `meta` (`relation_kinds`, sorted) as volatile provenance
 * only: like all `meta`, it is invisible to the content hash and the diff.
 *
 * No I/O, no LightRAG, no embeddings, no workspaces. Acyclic input is the
 * caller's contract: a relation cycle projects to a document whose
 * `depends_on` edges form a cycle, which `validateGraph` refuses.
 */
import { compareText, makeEdge, makeGraph, makeNode } from "../graph-model/canonical.ts";
import type { GraphDocument, ModelEdge, ModelNode, Producer, Provenance } from "../graph-model/types.ts";
import type { Relation, RelationKind } from "./relations.ts";

/** The producer named on projected documents. */
export const RELATIONS_GRAPH_PRODUCER: Producer = { name: "substrate.relations-graph", version: "1.0.0" };

/** The default root goal: stable across runs so resyncs keep node ids. */
export const RELATIONS_GRAPH_GOAL = "substrate relations";

const PROVENANCE: Provenance = { origin: "substrate" };

/** What `projectRelationsToGraph` takes besides the relations. */
export interface RelationsGraphOptions {
	/** The root goal. Defaults to `RELATIONS_GRAPH_GOAL`; keep it stable across resyncs. */
	readonly goal?: string | undefined;
	/** The key to file the document under. Defaults to the root node's id. */
	readonly graphId?: string | undefined;
	/**
	 * Corpus-scope paths guaranteed a `document_ref` node even when no
	 * relation names them (e.g. the confirmed project roots). Deduped against
	 * relation endpoints and sorted with them.
	 */
	readonly members?: readonly string[] | undefined;
}

/**
 * The distinct relation kinds observed between one ordered pair, sorted in
 * UTF-16 order. Stored on the projected edge's `meta` only.
 */
function kindsOf(relations: readonly Relation[], from: string, to: string): RelationKind[] {
	const kinds = new Set<RelationKind>();
	for (const relation of relations) {
		if (relation.from === from && relation.to === to) kinds.add(relation.kind);
	}
	return [...kinds].sort(compareText);
}

/**
 * Project relations into a `substrate.graph` document: a root holding the
 * goal, one `document_ref` node per distinct path, `contains` plus ordered
 * `child` edges from the root to every member (child `order` is the index in
 * UTF-16 path order), and one `depends_on` edge per distinct (`from`, `to`)
 * pair.
 */
export function projectRelationsToGraph(relations: readonly Relation[], options: RelationsGraphOptions = {}): GraphDocument {
	const root = makeNode({ kind: "root", payload: { goal: options.goal ?? RELATIONS_GRAPH_GOAL }, provenance: PROVENANCE });

	const paths = new Set<string>();
	for (const relation of relations) {
		paths.add(relation.from);
		paths.add(relation.to);
	}
	for (const member of options.members ?? []) paths.add(member);
	const ordered = [...paths].sort(compareText);

	const nodes: ModelNode[] = [root];
	const edges: ModelEdge[] = [];
	const byPath = new Map<string, ModelNode>();
	for (const docId of ordered) {
		const node = makeNode({ kind: "document_ref", payload: { docId }, scope: [root.id], provenance: PROVENANCE });
		byPath.set(docId, node);
		nodes.push(node);
	}
	// `contains` (membership) and `child` (corpus-scope order) from the root.
	// `child` carries the integer `order` `validateGraph` requires; neither
	// `contains` nor `depends_on` takes one.
	for (const [index, docId] of ordered.entries()) {
		const dst = byPath.get(docId);
		if (dst === undefined) continue;
		edges.push(makeEdge({ kind: "contains", src: root.id, dst: dst.id, provenance: PROVENANCE }));
		edges.push(makeEdge({ kind: "child", src: root.id, dst: dst.id, order: index, provenance: PROVENANCE }));
	}

	const seen = new Set<string>();
	const unique: Relation[] = [];
	for (const relation of relations) {
		// JSON pair key: plain concatenation would confuse ("ab","c") with ("a","bc").
		const key = JSON.stringify([relation.from, relation.to]);
		if (seen.has(key)) continue;
		seen.add(key);
		unique.push(relation);
	}
	unique.sort((a, b) => compareText(a.from, b.from) || compareText(a.to, b.to));
	for (const relation of unique) {
		const src = byPath.get(relation.from);
		const dst = byPath.get(relation.to);
		if (src === undefined || dst === undefined) continue;
		edges.push(
			makeEdge({
				kind: "depends_on",
				src: src.id,
				dst: dst.id,
				provenance: PROVENANCE,
				meta: { relation_kinds: kindsOf(relations, relation.from, relation.to) },
			}),
		);
	}

	return makeGraph({ graphId: options.graphId ?? root.id, producer: RELATIONS_GRAPH_PRODUCER, nodes, edges });
}
