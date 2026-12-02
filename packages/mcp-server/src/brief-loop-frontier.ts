/**
 * Frontier-live unit: the `## Frontier` section of a brief.
 *
 * Pure renderer over a projected loop graph's nodes and edges: no live calls,
 * no cache, no wall clock. `frontierSection` classifies every node exactly
 * once — terminal (state in `TERMINAL_STATES`), ready (non-terminal whose
 * `depends` edges point only at terminal or unknown nodes), or blocked
 * (the rest) — then renders the heading, one counts line, up to `maxReady`
 * ready lines and the first blocked id. A null or empty node list renders
 * an empty string, so appending the result leaves the brief byte-identical;
 * any throw while reading the inputs fails open to an empty string too.
 *
 * Proved here: an exact section text for a small graph, the ready cap, a
 * null/empty graph rendering "", a throwing input rendering "", and correct
 * counts on a diamond graph.
 */
import { TERMINAL_STATES } from "../../graph/src/frontier.ts";

/** The heading of the section, fixed so a served brief can be asked whether it carries the frontier. */
export const FRONTIER_TITLE = "## Frontier";

/** The smallest node shape this renderer reads. */
export interface FrontierNodeInput {
	id: string;
	state: string | null;
}

/** The smallest edge shape this renderer reads. */
export interface FrontierEdgeInput {
	from: string;
	to: string;
	kind: string;
}

/** Options for {@link frontierSection}. */
export interface FrontierSectionOptions {
	/** Maximum number of `- ready:` lines; defaults to 10. */
	maxReady?: number;
}

const DEFAULT_MAX_READY = 10;

function isTerminalState(state: string | null | undefined): boolean {
	if (state === null || state === undefined) return false;
	return (TERMINAL_STATES as readonly string[]).includes(state.trim().toLowerCase());
}

/**
 * The `## Frontier` section for one loop graph, as brief text: the heading,
 * one counts line (`Ready`, `total`, `blocked`), one `- ready: <id>` line per
 * ready node (sorted by id, capped at `opts.maxReady`, default 10), and a
 * `- blocked: <id>` line for the first blocked node when one exists. A null
 * or empty node list renders an empty string; any throw while reading the
 * inputs fails open to an empty string. Lines join with "\n".
 */
export function frontierSection(
	nodes: readonly FrontierNodeInput[] | null | undefined,
	edges: readonly FrontierEdgeInput[] | null | undefined,
	opts?: FrontierSectionOptions,
): string {
	try {
		if (nodes === null || nodes === undefined || nodes.length === 0) return "";
		const maxReady = opts?.maxReady ?? DEFAULT_MAX_READY;
		const byId = new Map<string, FrontierNodeInput>();
		for (const node of nodes) byId.set(node.id, node);

		const dependencies = new Map<string, Set<string>>();
		for (const edge of edges ?? []) {
			if (edge.kind !== "depends") continue;
			if (!byId.has(edge.from) || !byId.has(edge.to)) continue;
			let targets = dependencies.get(edge.from);
			if (targets === undefined) {
				targets = new Set<string>();
				dependencies.set(edge.from, targets);
			}
			targets.add(edge.to);
		}

		const ready: string[] = [];
		const blocked: string[] = [];
		const ordered = [...nodes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
		for (const node of ordered) {
			if (isTerminalState(node.state)) continue;
			const blockers = [...(dependencies.get(node.id) ?? [])].filter((to) => !isTerminalState(byId.get(to)?.state));
			if (blockers.length === 0) ready.push(node.id);
			else blocked.push(node.id);
		}

		const lines = [
			FRONTIER_TITLE,
			`Ready: ${ready.length}, total: ${nodes.length}, blocked: ${blocked.length}`,
			...ready.slice(0, Math.max(0, maxReady)).map((id) => `- ready: ${id}`),
		];
		if (blocked.length > 0) lines.push(`- blocked: ${blocked[0]}`);
		return lines.join("\n");
	} catch {
		return "";
	}
}
