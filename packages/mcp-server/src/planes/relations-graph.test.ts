/**
 * The endpoint-free relations projection: deterministic `substrate.graph`
 * documents out of v1 relations, with `diffRelations` retain semantics on
 * resync. Fake-free and network-free — pure content in, validated document
 * out.
 */
import { describe, expect, test } from "bun:test";
import {
	deriveEdgeId,
	deriveId,
	diff,
	findCycle,
	serializeGraph,
	topoOrder,
	validateGraph,
} from "../graph-model/index.ts";
import type { GraphDocument, ModelEdge, ModelNode } from "../graph-model/types.ts";
import { diffRelations, extractPhaseDeps } from "./relations.ts";
import type { Relation } from "./relations.ts";
import { RELATIONS_GRAPH_GOAL, RELATIONS_GRAPH_PRODUCER, projectRelationsToGraph } from "./relations-graph.ts";

/** The graph of an accepted projection, or a failed test naming the refusal. */
function accepted(doc: GraphDocument): GraphDocument {
	const result = validateGraph(doc);
	if (!result.ok) throw new Error(`expected a valid projection, got: ${result.errors.map((error) => `${error.code} ${error.path}`).join("; ")}`);
	return result.graph;
}

function roots(doc: GraphDocument): ModelNode[] {
	return doc.nodes.filter((node) => node.kind === "root");
}

 function docIdOf(node: ModelNode): string {
	if (node.kind !== "document_ref") throw new Error(`expected a document_ref node, got ${node.kind}`);
	return node.payload.docId;
}

function docNode(doc: GraphDocument, docId: string): ModelNode {
	const node = doc.nodes.find((candidate) => candidate.kind === "document_ref" && candidate.payload.docId === docId);
	if (node === undefined) throw new Error(`expected a document_ref node for ${JSON.stringify(docId)}`);
	return node;
}

function edgesOf(doc: GraphDocument, kind: ModelEdge["kind"]): ModelEdge[] {
	return doc.edges.filter((edge) => edge.kind === kind);
}

describe("corpus-scope roots", () => {
	test("fifteen confirmed projects project to one root holding fifteen ordered members", () => {
		const members = Array.from({ length: 15 }, (_, index) => `projects/p${String(index + 1).padStart(2, "0")}/README.md`);
		const relations: Relation[] = [
			{ kind: "import", from: "projects/p01/index.ts", to: "projects/p02/index.ts" },
			{ kind: "phase-dep", from: "projects/p02/phase.md", to: "projects/p01/phase.md" },
		];
		const doc = accepted(projectRelationsToGraph(relations, { members }));

		expect(roots(doc)).toHaveLength(1);
		expect(doc.producer).toEqual(RELATIONS_GRAPH_PRODUCER);
		// Four relation endpoints plus fifteen members, minus the overlap-free union.
		const expected = [...new Set([...relations.flatMap((relation) => [relation.from, relation.to]), ...members])].sort();
		expect(doc.nodes).toHaveLength(1 + expected.length);

		const children = edgesOf(doc, "child").sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
		expect(children).toHaveLength(expected.length);
		expect(children.map((edge) => edge.order)).toEqual(expected.map((_, index) => index));
		for (const [index, path] of expected.entries()) {
		expect(children[index]?.dst).toBe(docNode(doc, path).id);
		}
		expect(edgesOf(doc, "contains")).toHaveLength(expected.length);
		for (const edge of edgesOf(doc, "contains")) expect(edge.order).toBeUndefined();
		expect(findCycle(doc)).toBeNull();
	});
});

describe("phase-dep chains", () => {
	test("Depends on lines become an acyclic depends_on chain honouring topo order", () => {
		const relations: Relation[] = [
			...extractPhaseDeps("phases/c.md", "**Depends on**: phases/b.md"),
			...extractPhaseDeps("phases/b.md", "Depends on: phases/a.md"),
		];
		expect(relations).toHaveLength(2);
		const doc = accepted(projectRelationsToGraph(relations));

		const depends = edgesOf(doc, "depends_on");
		expect(depends).toHaveLength(2);
		expect(depends.map((edge) => edge.order)).toEqual([undefined, undefined]);
		const bySrc = new Map(depends.map((edge) => [edge.src, edge.dst]));
		expect(bySrc.get(docNode(doc, "phases/c.md").id)).toBe(docNode(doc, "phases/b.md").id);
		expect(bySrc.get(docNode(doc, "phases/b.md").id)).toBe(docNode(doc, "phases/a.md").id);

		const order = topoOrder(doc);
		expect(order).not.toBeNull();
		const position = new Map((order ?? []).map((node, index) => [node.id, index]));
		const at = (docId: string): number => position.get(docNode(doc, docId).id) ?? -1;
		expect(at("phases/a.md")).toBeLessThan(at("phases/b.md"));
		expect(at("phases/b.md")).toBeLessThan(at("phases/c.md"));
	});
});

describe("same-name dedup", () => {
	test("one node per path and one edge per pair, whatever the kinds", () => {
		const relations: Relation[] = [
			{ kind: "import", from: "src/a.ts", to: "./b" },
			{ kind: "import", from: "src/a.ts", to: "./b" },
			{ kind: "md-link", from: "src/a.ts", to: "./b" },
			{ kind: "import", from: "src/a.ts", to: "react" },
		];
		const doc = accepted(projectRelationsToGraph(relations));

		expect(doc.nodes).toHaveLength(1 + 3);
		const depends = edgesOf(doc, "depends_on");
		expect(depends).toHaveLength(2);
		const shared = depends.find((edge) => edge.src === docNode(doc, "src/a.ts").id && edge.dst === docNode(doc, "./b").id);
		expect(shared).toBeDefined();
		expect(shared?.meta?.["relation_kinds"]).toEqual(["import", "md-link"]);
	});
});

describe("id round-trip", () => {
	test("node and edge ids re-derive from content", () => {
		const relations: Relation[] = [
			{ kind: "import", from: "src/a.ts", to: "src/b.ts" },
			{ kind: "md-link", from: "docs/guide.md", to: "src/a.ts" },
		];
		const doc = projectRelationsToGraph(relations);
		const [root] = roots(doc);
		if (root === undefined) throw new Error("expected one root");

		expect(root.id).toBe(deriveId({ kind: "root", payload: { goal: RELATIONS_GRAPH_GOAL } }));
		expect(doc.graphId).toBe(root.id);
		for (const node of doc.nodes) {
			if (node.kind !== "document_ref") continue;
			expect(node.id).toBe(deriveId({ kind: "document_ref", payload: node.payload, scope: [root.id] }));
		}
		for (const edge of doc.edges) {
			expect(edge.id).toBe(deriveEdgeId(edge.kind, edge.src, edge.dst));
		}
		expect(serializeGraph(projectRelationsToGraph(relations))).toBe(serializeGraph(doc));
	});
});

describe("retain on resync", () => {
	test("fresh-only adds, stale-only removes, shared keeps its ids", () => {
		const oldRelations: Relation[] = [
			{ kind: "import", from: "m/a", to: "m/b" },
			{ kind: "md-link", from: "m/old", to: "m/gone" },
		];
		const freshRelations: Relation[] = [
			{ kind: "import", from: "m/a", to: "m/b" },
			{ kind: "import", from: "m/b", to: "m/c" },
		];
		const delta = diffRelations(oldRelations, freshRelations);
		expect(delta.added).toEqual([{ kind: "import", from: "m/b", to: "m/c" }]);
		expect(delta.removed).toEqual([{ kind: "md-link", from: "m/old", to: "m/gone" }]);

		const before = accepted(projectRelationsToGraph(oldRelations));
		const after = accepted(projectRelationsToGraph(freshRelations));
		const graph = diff(before, after);

		expect(graph.nodes.changed).toEqual([]);
		expect(graph.edges.changed).toEqual([]);
		expect(graph.nodes.added.map((node) => docIdOf(node)).sort()).toEqual(["m/c"]);
		expect(graph.nodes.removed.map((node) => docIdOf(node)).sort()).toEqual(["m/gone", "m/old"]);
		// One contains + one child per added/removed node, plus one depends_on each way.
		expect(graph.edges.added).toHaveLength(3);
		expect(graph.edges.removed).toHaveLength(5);

		// Shared content keeps content-derived ids across the resync.
		expect(docNode(after, "m/a").id).toBe(docNode(before, "m/a").id);
		expect(docNode(after, "m/b").id).toBe(docNode(before, "m/b").id);
		const sharedBefore = edgesOf(before, "depends_on").find(
			(edge) => edge.src === docNode(before, "m/a").id && edge.dst === docNode(before, "m/b").id,
		);
		const sharedAfter = edgesOf(after, "depends_on").find(
			(edge) => edge.src === docNode(after, "m/a").id && edge.dst === docNode(after, "m/b").id,
		);
		expect(sharedAfter?.id).toBe(sharedBefore?.id);
	});
});

describe("options", () => {
	test("custom goal and graphId are honoured", () => {
		const doc = accepted(projectRelationsToGraph([{ kind: "import", from: "a", to: "b" }], { goal: "scope q3", graphId: "scope-q3" }));
		expect(roots(doc)[0]?.payload).toEqual({ goal: "scope q3" });
		expect(doc.graphId).toBe("scope-q3");
	});
});
