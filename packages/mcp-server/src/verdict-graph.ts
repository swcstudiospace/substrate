/**
 * The verdict provenance graph (Substrate 40 F26): findings, fixes and re-reviews linked as one traversable graph across every loop and PR.
 *
 * A review finds a problem, a fix answers it, a re-review judges the fix: three kinds of node and the edges between them (a fix `fixes` its findings, a re-review `reviews` them). Each is one reserved
 * `verdict.record` note on the single chain `verdict-provenance`, attributed to the surface that wrote it; the graph is the fold of that chain in chain order, so it is chained, kept with the ledger
 * and readable with one bounded read. A finding's status is derived, never stored: `open` (no fix), `fixed` (a fix and no verdict on it), `verified` (re-reviewed and resolved), `reopened` (re-reviewed
 * and unresolved, until the next fix) or `dismissed` (judged not a finding).
 *
 * Pure: the input check, the fold, the integrity rules a write must pass against the current graph, and the traversal. The service reads the chain, scopes what a caller may see and writes the note.
 */
import { envFlag } from "./env-flag.ts";
import { redact } from "./redact.ts";

export const VERDICT_RECORD_ACTION = "verdict.record";
export const VERDICT_SESSION = "verdict-provenance";
export const VERDICT_SUMMARY_MAX = 240;
export const TRACE_NODE_CAP = 200;

/** `SUBSTRATE_VERDICTS`: on for a truthy flag (`1`, `true`, `yes`, `on`), off otherwise. */
export function verdictsFromEnv(raw: string | undefined): boolean {
	return envFlag(raw);
}

export const SEVERITIES = ["critical", "high", "medium", "low", "info"] as const;
export type Severity = (typeof SEVERITIES)[number];
export const OUTCOMES = ["resolved", "unresolved", "dismissed"] as const;
export type Outcome = (typeof OUTCOMES)[number];
export type NodeKind = "finding" | "fix" | "rereview";
export type FindingStatus = "open" | "fixed" | "verified" | "reopened" | "dismissed";

const REF_RE = /^[A-Za-z0-9][A-Za-z0-9._:/#-]{0,127}$/;
const PR_RE = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/pull\/\d+$/;
const GRAPH_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/** The `owner/repo` a PR url names, or null when it is not a GitHub pull request url. */
export function repoOfPr(prUrl: string): string | null {
	return PR_RE.exec(prUrl)?.[1] ?? null;
}

export interface RecordFields {
	node_kind: NodeKind;
	ref: string;
	graph_id: string | null;
	pr_url: string | null;
	/** Finding: severity. */
	severity: Severity | null;
	summary: string | null;
	/** Fix: the findings it answers. Re-review: the findings it judges. */
	targets: string[];
	/** Fix: a commit sha or url. */
	change: string | null;
	/** Re-review: the verdict. */
	outcome: Outcome | null;
}

export type RecordParse = { ok: true; value: RecordFields } | { ok: false; problem: string };

/** Validates a record request. Text is redacted and bounded; every reference is a bounded id. */
export function parseRecord(input: Record<string, unknown>): RecordParse {
	const kind = input["node_kind"];
	if (kind !== "finding" && kind !== "fix" && kind !== "rereview") return { ok: false, problem: "node_kind must be finding, fix or rereview" };
	const ref = input["ref"];
	if (typeof ref !== "string" || !REF_RE.test(ref)) return { ok: false, problem: "ref must be a short id (letters, digits, . _ : / # -)" };
	const optional = (value: unknown, name: string, re: RegExp): string | null | string[] => {
		if (value === undefined || value === null) return null;
		if (typeof value !== "string" || !re.test(value)) return [`${name} is malformed`];
		return value;
	};
	const graph = optional(input["graph_id"], "graph_id", GRAPH_RE);
	const pr = optional(input["pr_url"], "pr_url", PR_RE);
	for (const value of [graph, pr]) if (Array.isArray(value)) return { ok: false, problem: value[0] as string };
	const out: RecordFields = { node_kind: kind, ref, graph_id: graph as string | null, pr_url: pr as string | null, severity: null, summary: null, targets: [], change: null, outcome: null };
	if (kind === "finding") {
		if (!SEVERITIES.includes(input["severity"] as Severity)) return { ok: false, problem: `severity must be one of ${SEVERITIES.join(", ")}` };
		out.severity = input["severity"] as Severity;
		if (typeof input["summary"] !== "string" || input["summary"].trim().length < 4) return { ok: false, problem: "summary is required (at least 4 characters)" };
		out.summary = redact(input["summary"].trim()).slice(0, VERDICT_SUMMARY_MAX);
		return { ok: true, value: out };
	}
	const targets = input[kind === "fix" ? "fixes" : "of"];
	if (!Array.isArray(targets) || targets.length < 1 || targets.length > 20 || !targets.every((target) => typeof target === "string" && REF_RE.test(target))) return { ok: false, problem: `${kind === "fix" ? "fixes" : "of"} must list 1 to 20 finding refs` };
	out.targets = [...new Set(targets as string[])].sort();
	if (kind === "fix") {
		if (input["change"] !== undefined && input["change"] !== null) {
			if (typeof input["change"] !== "string" || input["change"].length < 4 || input["change"].length > 200) return { ok: false, problem: "change must be a commit sha or url of 4 to 200 characters" };
			out.change = redact(input["change"]);
		}
		return { ok: true, value: out };
	}
	if (!OUTCOMES.includes(input["outcome"] as Outcome)) return { ok: false, problem: `outcome must be one of ${OUTCOMES.join(", ")}` };
	out.outcome = input["outcome"] as Outcome;
	return { ok: true, value: out };
}

export interface VerdictRow {
	surface: string;
	ts: string;
	payload: Record<string, unknown>;
}

export interface VerdictNode extends RecordFields {
	by: string;
	at: string;
	/** Findings only. */
	status: FindingStatus | null;
}

export interface VerdictEdge {
	from: string;
	to: string;
	kind: "fixes" | "reviews";
}

export interface VerdictGraph {
	nodes: Map<string, VerdictNode>;
	edges: VerdictEdge[];
}

const asFields = (payload: Record<string, unknown>): RecordFields | null => {
	const parsed = parseRecord({ ...payload, fixes: payload["targets"], of: payload["targets"] });
	return parsed.ok ? parsed.value : null;
};

/** Does recording `fields` make sense against the graph as it stands? A fix and a re-review must name findings that exist; a verdict of resolved or unresolved needs a fix to judge. Returns the problem, or null. */
export function integrityProblem(graph: VerdictGraph, fields: RecordFields): string | null {
	const existing = graph.nodes.get(fields.ref);
	if (existing !== undefined) return existing.node_kind === fields.node_kind ? null : `${fields.ref} is already a ${existing.node_kind}`;
	if (fields.node_kind === "finding") return null;
	for (const target of fields.targets) {
		const node = graph.nodes.get(target);
		if (node === undefined || node.node_kind !== "finding") return `${target} is not a recorded finding`;
		if (fields.node_kind === "rereview" && fields.outcome !== "dismissed" && node.status !== "fixed" && node.status !== "reopened") return `${target} has no fix awaiting a verdict (status ${node.status})`;
	}
	return null;
}

/** Folds the records, oldest first, into the graph. A row that does not parse, or breaks the integrity rules in the order it arrived, is skipped: a forged or racing note cannot corrupt the graph. */
export function foldVerdicts(rows: readonly VerdictRow[]): VerdictGraph {
	const graph: VerdictGraph = { nodes: new Map(), edges: [] };
	for (const row of rows) {
		if (row.payload["action"] !== VERDICT_RECORD_ACTION) continue;
		const fields = asFields(row.payload);
		if (fields === null || graph.nodes.has(fields.ref) || integrityProblem(graph, fields) !== null) continue;
		graph.nodes.set(fields.ref, { ...fields, by: row.surface, at: row.ts, status: fields.node_kind === "finding" ? "open" : null });
		for (const target of fields.targets) {
			graph.edges.push({ from: fields.ref, to: target, kind: fields.node_kind === "fix" ? "fixes" : "reviews" });
			const finding = graph.nodes.get(target);
			if (finding === undefined) continue;
			if (fields.node_kind === "fix") finding.status = "fixed";
			else finding.status = fields.outcome === "resolved" ? "verified" : fields.outcome === "unresolved" ? "reopened" : "dismissed";
		}
	}
	return graph;
}

export interface Trace {
	nodes: VerdictNode[];
	edges: VerdictEdge[];
	truncated: boolean;
	summary: { findings: number; by_status: Record<FindingStatus, number>; loops: string[]; prs: string[]; open_blockers: string[] };
}

/** The connected component(s) around the start nodes (undirected), up to {@link TRACE_NODE_CAP} nodes, with a summary. */
export function traceFrom(graph: VerdictGraph, start: readonly string[]): Trace {
	const adjacent = new Map<string, Set<string>>();
	for (const edge of graph.edges) {
		(adjacent.get(edge.from) ?? adjacent.set(edge.from, new Set()).get(edge.from))?.add(edge.to);
		(adjacent.get(edge.to) ?? adjacent.set(edge.to, new Set()).get(edge.to))?.add(edge.from);
	}
	const seen = new Set<string>();
	const queue = start.filter((ref) => graph.nodes.has(ref));
	let truncated = false;
	while (queue.length > 0) {
		const ref = queue.shift() as string;
		if (seen.has(ref)) continue;
		if (seen.size >= TRACE_NODE_CAP) {
			truncated = true;
			break;
		}
		seen.add(ref);
		for (const next of adjacent.get(ref) ?? []) if (!seen.has(next)) queue.push(next);
	}
	const nodes = [...seen].sort().map((ref) => graph.nodes.get(ref) as VerdictNode);
	const edges = graph.edges.filter((edge) => seen.has(edge.from) && seen.has(edge.to));
	const by: Record<FindingStatus, number> = { open: 0, fixed: 0, verified: 0, reopened: 0, dismissed: 0 };
	const findings = nodes.filter((node) => node.node_kind === "finding");
	for (const finding of findings) by[finding.status as FindingStatus] += 1;
	const blockers = findings.filter((finding) => (finding.status === "open" || finding.status === "reopened") && (finding.severity === "critical" || finding.severity === "high")).map((finding) => finding.ref);
	return { nodes, edges, truncated, summary: { findings: findings.length, by_status: by, loops: [...new Set(nodes.flatMap((node) => (node.graph_id === null ? [] : [node.graph_id])))].sort(), prs: [...new Set(nodes.flatMap((node) => (node.pr_url === null ? [] : [node.pr_url])))].sort(), open_blockers: blockers } };
}

/** The refs of every node that names this graph id or PR url: where a trace by loop or PR starts. */
export function refsFor(graph: VerdictGraph, by: { graph_id?: string | undefined; pr_url?: string | undefined }): string[] {
	return [...graph.nodes.values()].filter((node) => (by.graph_id !== undefined && node.graph_id === by.graph_id) || (by.pr_url !== undefined && node.pr_url === by.pr_url)).map((node) => node.ref);
}
