/**
 * The ct2 memory bank hierarchy (ADR 0033): one top bank, five areas and twenty-one leaves, all topic banks
 * (`<prefix>topic-ct2-<key>`), joined by `informs` edges that recall follows one hop. Pure.
 */
import { parseBankName } from "../memory-banks.ts";

export const BANK_GENERATION = "ct2";

const AREAS = {
	cognition: { mission: "Planning, research and reasoning.", leaves: ["ultrathink", "core", "plans", "research"] },
	orchestration: { mission: "Coordination between agents and sessions.", leaves: ["swarm", "continuums", "steering", "handoffs", "threads"] },
	execution: { mission: "What ran, where it ran and what the ledger proves.", leaves: ["substrate", "realm", "tools", "ledger"] },
	learning: { mission: "What should change how the next session works.", leaves: ["skills", "lessons-learnt", "teachable-moments", "decisions", "warnings"] },
	knowledge: { mission: "Documentation and observed behaviour of the systems.", leaves: ["docs", "facts", "observability"] },
} as const;

export type AreaName = keyof typeof AREAS;
export type LeafKey = (typeof AREAS)[AreaName]["leaves"][number];
export type BankKey = "continuum" | `area-${AreaName}` | LeafKey;
export type TreeLevel = "top" | "area" | "leaf";

export interface TreeNode {
	key: BankKey;
	level: TreeLevel;
	parent: BankKey | null;
	mission: string;
}

const LEAF_MISSIONS: Readonly<Record<LeafKey, string>> = {
	ultrathink: "Ultrathink planning sessions and their tool calls.",
	core: "Core (GSD) milestones, phases and their tool calls.",
	plans: "Plans and open work items.",
	research: "Research findings.",
	swarm: "Swarm dispatch and its tool calls.",
	continuums: "Loop transitions and control-plane records.",
	steering: "Steering directives.",
	handoffs: "Handoffs between sessions.",
	threads: "Rooms and huddles.",
	substrate: "Substrate tool calls.",
	realm: "Agent Realm tool calls.",
	tools: "Every tool call receipt.",
	ledger: "Anchoring and ledger verification.",
	skills: "Skills and their lifecycle.",
	"lessons-learnt": "Lessons learnt.",
	"teachable-moments": "Teachable moments.",
	decisions: "Decisions in force.",
	warnings: "Warnings in force.",
	docs: "Documentation.",
	facts: "Facts in force.",
	observability: "Telemetry and observability.",
};

export const BANK_TREE: readonly TreeNode[] = [
	{ key: "continuum", level: "top", parent: null, mission: "Everything the Continuum Toolkit remembers, across every area." },
	...Object.entries(AREAS).flatMap(([name, area]): TreeNode[] => {
		const key = `area-${name as AreaName}` as const;
		const leaves: readonly LeafKey[] = area.leaves;
		return [{ key, level: "area", parent: "continuum", mission: area.mission }, ...leaves.map((leaf): TreeNode => ({ key: leaf, level: "leaf", parent: key, mission: LEAF_MISSIONS[leaf] }))];
	}),
];

const PARENTS: ReadonlyMap<BankKey, BankKey | null> = new Map(BANK_TREE.map((node) => [node.key, node.parent]));

/** A leaf and every bank above it: the leaf, its area, the top. */
export function bankLineage(leaf: LeafKey): BankKey[] {
	const lineage: BankKey[] = [];
	for (let key: BankKey | null = leaf; key !== null; key = PARENTS.get(key) ?? null) lineage.push(key);
	return lineage;
}

/** The tree banks every configured surface bank is linked to, at most the four neighbours one recall follows. */
export const SURFACE_EDGE_TARGETS: readonly BankKey[] = ["lessons-learnt", "decisions", "tools", "continuum"];

export const treeBankName = (prefix: string, key: BankKey): string => `${prefix}topic-${BANK_GENERATION}-${key}`;

export interface TreeEdge {
	from_bank: string;
	to_bank: string;
	weight: number;
}

/** leaf -> area (1), leaf -> top (0.5), area -> top (1). */
export function hierarchyEdges(prefix: string, nodes: readonly TreeNode[] = BANK_TREE): TreeEdge[] {
	const top = nodes.find((node) => node.level === "top");
	if (top === undefined) return [];
	const edge = (from: BankKey, to: BankKey, weight: number): TreeEdge => ({ from_bank: treeBankName(prefix, from), to_bank: treeBankName(prefix, to), weight });
	return nodes.flatMap((node): TreeEdge[] => {
		if (node.parent === null) return [];
		return node.level === "leaf" ? [edge(node.key, node.parent, 1), edge(node.key, top.key, 0.5)] : [edge(node.key, node.parent, 1)];
	});
}

export function surfaceEdges(prefix: string, surfaces: readonly string[]): TreeEdge[] {
	return surfaces.flatMap((surface) => SURFACE_EDGE_TARGETS.map((key) => ({ from_bank: `${prefix}${surface}`, to_bank: treeBankName(prefix, key), weight: 1 })));
}

/** Why a tree cannot be provisioned; empty for a valid one. */
export function treeProblems(nodes: readonly TreeNode[], prefix: string): string[] {
	const problems: string[] = [];
	const tops = nodes.filter((node) => node.level === "top");
	if (tops.length !== 1) problems.push(`a tree has one top bank, found ${tops.length}`);
	const byKey = new Map<string, TreeNode>();
	for (const node of nodes) {
		if (byKey.has(node.key)) problems.push(`duplicate bank ${node.key}`);
		byKey.set(node.key, node);
		const parsed = parseBankName(treeBankName(prefix, node.key), prefix);
		if ("problem" in parsed) problems.push(`${node.key}: ${parsed.problem}`);
	}
	for (const node of nodes) {
		const wanted = node.level === "leaf" ? "area" : node.level === "area" ? "top" : null;
		const parent = node.parent === null ? null : (byKey.get(node.parent)?.level ?? "missing");
		if (parent !== wanted) problems.push(`${node.key}: the parent of a ${node.level} bank is ${wanted ?? "none"}, found ${parent ?? "none"}`);
	}
	return problems;
}
