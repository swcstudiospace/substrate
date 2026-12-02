/**
 * GSPL Graph Engineering upgrade unit 2 (wiring): the graph query handler
 * surface over `loop-graph-search`, behind `SUBSTRATE_LOOP_GRAPHSEARCH`
 * (default off).
 *
 * Fail-open, always: with the flag off, `searchGraphGated` answers
 * `{ searched: false }` without running the search, so the handler reply
 * is exactly what it was before this unit. With the flag on it delegates
 * to `blastRadius` / `shortestPath` and answers `{ searched: true,
 * result }`. A search that throws never fails the query: the failure is
 * reported by error name only (the error's class, never its message) as
 * `{ searched: false, error }`.
 *
 * Flag parsing matches `config.ts` `toggleOn`: on for `1`, `true`, `yes`
 * or `on` (any case, surrounding space ignored); anything else, unset
 * included, is off.
 */
import { blastRadius, shortestPath, type BlastRadiusDirection, type GraphSearchEdge, type GraphSearchNode } from "./loop-graph-search.ts";

/** The env flag that enables graph search. Default off. */
export const LOOP_GRAPHSEARCH_ENV = "SUBSTRATE_LOOP_GRAPHSEARCH";

/** Whether graph search is enabled under `env`. Unset or any other value is off. */
export function isLoopGraphSearchEnabled(env: Record<string, string | undefined> = process.env): boolean {
	return /^(1|true|yes|on)$/i.test(env.SUBSTRATE_LOOP_GRAPHSEARCH?.trim() ?? "");
}

/** One gated graph search: a blast radius, or a shortest path. */
export type GraphSearchQuery =
	| { kind: "blastRadius"; root: string; direction: BlastRadiusDirection }
	| { kind: "shortestPath"; from: string; to: string };

/** What `searchGraphGated` answers: the search result, or the reason it did not run. */
export type SearchGraphGatedResult = { searched: true; result: string[] | null } | { searched: false; error?: string };

/** The search functions `searchGraphGated` delegates to when the flag is on. */
export interface GraphSearchFunctions {
	blastRadius: typeof blastRadius;
	shortestPath: typeof shortestPath;
}

/** What `searchGraphGated` needs from its caller. */
export interface GraphSearchWireDeps {
	/** Env to read the flag from; `process.env` when omitted. */
	env?: Record<string, string | undefined>;
	/** The search functions; the real `loop-graph-search` ones when omitted. */
	search?: GraphSearchFunctions;
}

/**
 * Run `query` over the graph when `SUBSTRATE_LOOP_GRAPHSEARCH` is on.
 * Flag off answers `{ searched: false }` without calling the search; a
 * search that throws answers `{ searched: false, error }` with the
 * error's class name — the query itself never throws.
 */
export function searchGraphGated(
	nodes: readonly GraphSearchNode[],
	edges: readonly GraphSearchEdge[],
	query: GraphSearchQuery,
	deps?: GraphSearchWireDeps,
): SearchGraphGatedResult {
	const env = deps?.env ?? process.env;
	if (!isLoopGraphSearchEnabled(env)) {
		return { searched: false };
	}
	const search = deps?.search ?? { blastRadius, shortestPath };
	try {
		if (query.kind === "blastRadius") {
			return { searched: true, result: search.blastRadius(nodes, edges, query.root, query.direction) };
		}
		return { searched: true, result: search.shortestPath(nodes, edges, query.from, query.to) };
	} catch (error) {
		return { searched: false, error: error instanceof Error ? error.name : "UnknownError" };
	}
}
