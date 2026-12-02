/**
 * GSPL Graph Engineering upgrade unit 2 (handler surface): the MCP-facing
 * composition over `searchGraphGated` (`loop-graph-search-wire.ts`).
 *
 * Pure composition, no I/O: the graph (nodes and edges) and the flag /
 * search wiring arrive as `deps`, and the only work done here is input
 * validation plus delegation to `searchGraphGated`. The handler never
 * throws. A valid query the flag allows answers `{ ok: true, kind,
 * result }` with the gated search's result verbatim — including `null`
 * for a shortest path that does not exist. An invalid input, the flag
 * being off, or a gated search that failed open each answer
 * `{ ok: false, error }`: a validation refusal names the input problem,
 * a flag-off refusal names the flag (`SUBSTRATE_LOOP_GRAPHSEARCH`), and a
 * search failure carries the gated layer's error name only.
 *
 * Input is one flat object: `kind` selects the query. A blast radius
 * needs `root`; its `direction` defaults to `downstream` when omitted.
 * A shortest path needs non-empty `from` and `to`. Anything else —
 * unknown kind included — is `{ ok: false, error }`.
 */
import type { BlastRadiusDirection, GraphSearchEdge, GraphSearchNode } from "./loop-graph-search.ts";
import { searchGraphGated, type GraphSearchQuery, type GraphSearchWireDeps } from "./loop-graph-search-wire.ts";

/** The flat handler input: `kind` selects the query; the rest are its fields. */
export interface GraphSearchHandlerInput {
	kind: string;
	root?: string;
	direction?: BlastRadiusDirection;
	from?: string;
	to?: string;
}

/** What the handler answers: the search result, or the reason it did not run. */
export type GraphSearchHandlerResult =
	| { ok: true; kind: "blastRadius" | "shortestPath"; result: string[] | null }
	| { ok: false; error: string };

/** What the handler needs: the graph plus the wire layer's flag / search wiring. */
export interface GraphSearchHandlerDeps extends GraphSearchWireDeps {
	nodes: readonly GraphSearchNode[];
	edges: readonly GraphSearchEdge[];
}

const BLAST_RADIUS_DIRECTIONS: readonly string[] = ["upstream", "downstream", "both"];

/** The honest reason a flag-off query did not run. */
const FLAG_OFF_ERROR = "graph search is disabled: SUBSTRATE_LOOP_GRAPHSEARCH is off";

function isNonEmpty(value: unknown): value is string {
	return typeof value === "string" && value.length > 0;
}

/**
 * Validate `input` and run the graph search it selects through
 * `searchGraphGated`. Never throws and never answers `ok: true` without a
 * result the flag allowed: every failure mode is `{ ok: false, error }`.
 */
export function graphSearchHandler(input: GraphSearchHandlerInput, deps: GraphSearchHandlerDeps): GraphSearchHandlerResult {
	try {
		if (!input || typeof input !== "object") {
			return { ok: false, error: "graph search input must be an object" };
		}
		let query: GraphSearchQuery;
		if (input.kind === "blastRadius") {
			if (!isNonEmpty(input.root)) {
				return { ok: false, error: "blastRadius requires a non-empty root" };
			}
			const direction = input.direction ?? "downstream";
			if (!BLAST_RADIUS_DIRECTIONS.includes(direction)) {
				return { ok: false, error: `unknown blastRadius direction: ${String(direction)}` };
			}
			query = { kind: "blastRadius", root: input.root, direction: direction as BlastRadiusDirection };
		} else if (input.kind === "shortestPath") {
			if (!isNonEmpty(input.from) || !isNonEmpty(input.to)) {
				return { ok: false, error: "shortestPath requires non-empty from and to" };
			}
			query = { kind: "shortestPath", from: input.from, to: input.to };
		} else {
			return { ok: false, error: `unknown graph search kind: ${String(input.kind)}` };
		}
		const gated = searchGraphGated(deps.nodes, deps.edges, query, {
			...(deps.env !== undefined ? { env: deps.env } : {}),
			...(deps.search !== undefined ? { search: deps.search } : {}),
		});
		if (gated.searched) {
			return { ok: true, kind: query.kind, result: gated.result };
		}
		return { ok: false, error: gated.error ?? FLAG_OFF_ERROR };
	} catch (error) {
		return { ok: false, error: error instanceof Error ? error.name : "UnknownError" };
	}
}
