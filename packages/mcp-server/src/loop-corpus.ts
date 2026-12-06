/**
 * The cross-project graph corpus (FSM Program SB-7, SPE-45227): the
 * read model over the index namespace every project's graphs already
 * live in (`graph_index` + `graph_nodes` + `graph_edges`, ADR 0004).
 *
 * Nothing here is a new store. The index has always held every
 * project's graphs in one namespace; what was missing is a surface
 * that treats it *as* a corpus — the project named on every row and
 * answer, structure computed from the stored edges, structural
 * matches served across projects, and history records served in the
 * shape the known consumer compiles against.
 *
 * The consumer is Ultrathink's graph compiler (UT-2, SPE-45161): its
 * `GraphHistoryRecord` / `HistorySource` seam (claude-ultrathink
 * `src/think/history.ts`) is implemented over local history today
 * and waits on this corpus as its production source. The semantics
 * here are therefore UT-2's, verbatim, not a second invention:
 *
 *   - the wave signature is the wave widths comma-joined
 *     (`waveSignature`: `"1,3,2"`);
 *   - distance is the summed absolute per-wave width difference, and
 *     a different wave count is a different structure, never a far
 *     one;
 *   - `exact` is distance 0, `near` is distance ≤
 *     {@link MAX_TEMPLATE_DISTANCE} (UT-2's constant, mirrored).
 *
 * Waves are levelled from the stored edges by the frontier
 * adapter's convention (`toFrontierGraph` in loop-graph-query.ts is
 * the authority on stored edge meaning): a `blocks` edge flips,
 * every other non-`loopback` kind reads as `depends` (`from` waits
 * on `to`), and `loopback` edges never level — they are cycles by
 * design. A node's wave is its longest dependency chain, computed
 * by bounded relaxation so a depends cycle converges to its longest
 * acyclic reading instead of looping.
 *
 * Two corpus gaps are named, never filled (SB-7 CONTEXT decision 5):
 * node kinds are an ultrathink think-taxonomy the index never
 * recorded, so history records serve `nodeKinds: {}` with
 * `node_kinds_recorded: false`; and durations exist only where
 * envelope transitions were recorded.
 */
import type { SQL } from "bun";
import { frontier } from "../../graph/src/frontier.ts";
import type { CorpusRollupInput } from "./loop-board.ts";
import type { LoopTransitionEvent } from "./loop-event.ts";
import {
	type LoopGraph,
	type LoopGraphDeps,
	projectWithDrift,
	toFrontierGraph,
} from "./loop-graph-query.ts";
import type { GraphEdge, GraphIndexRow, GraphNode, GraphView } from "./types.ts";

/** UT-2's `MAX_TEMPLATE_DISTANCE`, mirrored: a near match is at most this far. */
export const MAX_TEMPLATE_DISTANCE = 2;

/** The default bound on graphs one corpus read scans; the answer reports the cap. */
export const CORPUS_SCAN_CAP = 500;

/** The project a graph with no recorded repo belongs to: named, never guessed into another project. */
export const UNATTRIBUTED_PROJECT = "unattributed";

/** The project a graph belongs to: its repo, or {@link UNATTRIBUTED_PROJECT}. */
export function projectOf(view: Pick<GraphView, "repo">): string {
	return view.repo ?? UNATTRIBUTED_PROJECT;
}

/**
 * Level a graph's nodes into waves by longest dependency chain
 * (decision 3). Returns node ids per wave, wave 0 first, ids sorted
 * inside a wave. Nodes no edge touches sit in wave 0.
 */
export function levelWaves(view: Pick<GraphView, "nodes" | "edges">): string[][] {
	const ids = view.nodes.map((node) => node.node_id);
	const known = new Set(ids);
	// waitsOn: node -> the nodes that must complete before it.
	const waitsOn = new Map<string, Set<string>>();
	for (const id of ids) waitsOn.set(id, new Set());
	for (const edge of view.edges) {
		// The stored kind is the closed EdgeKind union, but the column is
		// text and the frontier read model knows `loopback` rows (derived
		// edges written by feeds): widen before comparing so they never level.
		const kind: string = edge.kind;
		if (kind === "loopback") continue;
		// `blocks` is written from the blocking side: `to` waits on `from`.
		// Every other kind reads as `from` waits on `to`.
		const waiter = kind === "blocks" ? edge.to_node : edge.from_node;
		const waited = kind === "blocks" ? edge.from_node : edge.to_node;
		if (!known.has(waiter) || !known.has(waited) || waiter === waited) continue;
		waitsOn.get(waiter)?.add(waited);
	}
	const level = new Map<string, number>(ids.map((id) => [id, 0]));
	// Bounded relaxation: levels only rise, each pass settles at
	// least the acyclic frontier, and node-count passes always
	// suffice — a depends cycle converges to its longest reading.
	for (let pass = 0; pass < ids.length; pass++) {
		let changed = false;
		for (const id of ids) {
			const deps = waitsOn.get(id) ?? new Set<string>();
			if (deps.size === 0) continue;
			const next = 1 + Math.max(...[...deps].map((dep) => level.get(dep) ?? 0));
			if (next > (level.get(id) ?? 0)) {
				level.set(id, next);
				changed = true;
			}
		}
		if (!changed) break;
	}
	const waves: string[][] = [];
	for (const id of ids) {
		const at = level.get(id) ?? 0;
		while (waves.length <= at) waves.push([]);
		waves[at]?.push(id);
	}
	for (const wave of waves) wave.sort();
	return waves;
}

/** UT-2's `waveSignature`: the wave widths in order, comma-joined. */
export function waveSignature(waves: readonly (readonly string[])[]): string {
	return waves.map((wave) => wave.length).join(",");
}

/** The wave widths of a signature, for distance arithmetic. */
export function signatureWidths(signature: string): number[] {
	if (signature === "") return [];
	return signature.split(",").map((part) => Number(part));
}

/**
 * UT-2's template distance: the summed absolute per-wave width
 * difference, or null when the wave counts differ — a different
 * structure, not a far one.
 */
export function widthDistance(a: readonly number[], b: readonly number[]): number | null {
	if (a.length !== b.length) return null;
	let total = 0;
	for (let i = 0; i < a.length; i++) total += Math.abs((a[i] ?? 0) - (b[i] ?? 0));
	return total;
}

/** One graph as the corpus lists it: identity, project, and computed structure. */
export interface CorpusGraphSummary {
	graph_id: string;
	/** The project the graph belongs to (its repo, or `unattributed`). */
	project: string;
	surface: string | null;
	status: string | null;
	branch: string | null;
	pr_url: string | null;
	node_count: number;
	edge_count: number;
	/** Node ids per wave, in wave order — the graph's levelled structure. */
	waves: string[][];
	wave_signature: string;
	updated: string | null;
}

/** Summarise one stored view: project named, structure computed. */
export function summariseGraph(view: GraphView): CorpusGraphSummary {
	const waves = levelWaves(view);
	return {
		graph_id: view.graph_id,
		project: projectOf(view),
		surface: view.surface,
		status: view.status,
		branch: view.branch,
		pr_url: view.pr_url,
		node_count: view.nodes.length,
		edge_count: view.edges.length,
		waves,
		wave_signature: waveSignature(waves),
		updated: view.updated,
	};
}

/** A structural match served by `corpus_similar`. */
export interface CorpusMatch {
	graph_id: string;
	/** The project the matching graph belongs to — the source project, named. */
	project: string;
	outcome: string | null;
	wave_signature: string;
	match: "exact" | "near";
	/** The summed width distance (0 for an exact match). */
	width_distance: number;
	/** False is the feature: a template borrowed across projects. */
	same_project: boolean;
}

/** The `corpus_similar` answer for one graph. */
export interface CorpusSimilarResult {
	graph_id: string;
	project: string;
	wave_signature: string;
	matches: CorpusMatch[];
	/** How many graphs the scan covered, and whether the cap cut it. */
	scanned: number;
	cap_reached: boolean;
}

/**
 * One history record, field-for-field in UT-2's `GraphHistoryRecord`
 * shape so a `HistorySource` over this surface is a transport, not a
 * translation.
 */
export interface CorpusHistoryRecord {
	graphId: string;
	repo: string;
	/** The project the corpus names for the graph (its repo, or `unattributed`). */
	project: string;
	outcome: string;
	/** Node ids per wave, in wave order: the graph's compiled structure. */
	waves: readonly (readonly string[])[];
	/** Node kind per node id — empty: the index never recorded kinds (see the provenance block). */
	nodeKinds: Readonly<Record<string, string>>;
	/** Observed hours per node id, from recorded envelope transitions; absent where none were recorded. */
	durationsHours: Readonly<Record<string, number>>;
}

/** The `corpus_history` answer: the records plus the provenance of their gaps. */
export interface CorpusHistoryResult {
	records: CorpusHistoryRecord[];
	provenance: {
		/** Always false today: kinds are UT-2's think taxonomy, never written to the index. */
		node_kinds_recorded: false;
		/** How many records carry at least one observed duration. */
		records_with_durations: number;
		/** The duration source, named so a consumer knows what an absence means. */
		durations_source: "envelope transitions (first to last recorded wall_ts per node)";
	};
	scanned: number;
	cap_reached: boolean;
}

/** A bounded corpus window: the views, the corpus total behind them, and the cap honesty. */
export interface CorpusWindow {
	views: GraphView[];
	total: number;
	cap_reached: boolean;
}

/** Reads the corpus driver serves: bounded windows over the one index namespace. */
export interface CorpusDriver {
	/** One graph's stored view, or null. */
	getView(graphId: string): Promise<GraphView | null>;
	/** A window of views (optionally one project's), graph-id ordered. */
	listViews(filter: { project?: string | undefined; limit: number }): Promise<CorpusWindow>;
}

/** Options for {@link LoopCorpus}. */
export interface LoopCorpusOptions {
	/** The scan bound for list/similar/history reads. Default {@link CORPUS_SCAN_CAP}. */
	scanCap?: number;
}

/** The corpus facade: pure read models over the driver's windows. */
export class LoopCorpus {
	readonly #driver: CorpusDriver;
	readonly #scanCap: number;

	constructor(driver: CorpusDriver, options: LoopCorpusOptions = {}) {
		this.#driver = driver;
		this.#scanCap = options.scanCap ?? CORPUS_SCAN_CAP;
	}

	/** A bounded window over the corpus (the rollup scan's read). */
	async window(limit: number): Promise<CorpusWindow> {
		return this.#driver.listViews({ limit });
	}

	/** The list surface (SB-7.1): summaries with the project on every row. */
	async graphs(filter: { project?: string | undefined } = {}): Promise<{
		graphs: CorpusGraphSummary[];
		/** Graph counts per project over the returned window. */
		projects: Record<string, number>;
		total: number;
		cap_reached: boolean;
	}> {
		const window = await this.#driver.listViews({ project: filter.project, limit: this.#scanCap });
		const graphs = window.views.map(summariseGraph);
		const projects: Record<string, number> = {};
		for (const graph of graphs) projects[graph.project] = (projects[graph.project] ?? 0) + 1;
		return { graphs, projects, total: window.total, cap_reached: window.cap_reached };
	}

	/**
	 * The similarity surface (SB-7.2): every graph whose structure
	 * matches the given graph's under UT-2's rule — exact first, then
	 * by distance, then graph id. Null when the graph is unknown.
	 */
	async similar(graphId: string): Promise<CorpusSimilarResult | null> {
		const target = await this.#driver.getView(graphId);
		if (!target) return null;
		const targetSummary = summariseGraph(target);
		const targetWidths = signatureWidths(targetSummary.wave_signature);
		const window = await this.#driver.listViews({ limit: this.#scanCap });
		const matches: CorpusMatch[] = [];
		for (const view of window.views) {
			if (view.graph_id === graphId) continue;
			const summary = summariseGraph(view);
			const distance = widthDistance(targetWidths, signatureWidths(summary.wave_signature));
			if (distance === null || distance > MAX_TEMPLATE_DISTANCE) continue;
			matches.push({
				graph_id: summary.graph_id,
				project: summary.project,
				outcome: summary.status,
				wave_signature: summary.wave_signature,
				match: distance === 0 ? "exact" : "near",
				width_distance: distance,
				same_project: summary.project === targetSummary.project,
			});
		}
		matches.sort(
			(a, b) =>
				a.width_distance - b.width_distance ||
				(a.graph_id < b.graph_id ? -1 : a.graph_id > b.graph_id ? 1 : 0),
		);
		return {
			graph_id: graphId,
			project: targetSummary.project,
			wave_signature: targetSummary.wave_signature,
			matches,
			scanned: window.views.length,
			cap_reached: window.cap_reached,
		};
	}

	/**
	 * The history surface (SB-7.2): records in the consumer's shape.
	 * `transitionsFor` supplies a graph's recorded envelope
	 * transitions (the wiring's events read); without it, durations
	 * serve empty and the provenance block still names the source.
	 */
	async history(
		filter: { project?: string | undefined } = {},
		transitionsFor?: (graphId: string) => Promise<readonly LoopTransitionEvent[]>,
	): Promise<CorpusHistoryResult> {
		const window = await this.#driver.listViews({ project: filter.project, limit: this.#scanCap });
		const records: CorpusHistoryRecord[] = [];
		let withDurations = 0;
		for (const view of window.views) {
			const durationsHours: Record<string, number> = {};
			if (transitionsFor) {
				const transitions = await transitionsFor(view.graph_id);
				const first = new Map<string, number>();
				const last = new Map<string, number>();
				for (const transition of transitions) {
					const at = Date.parse(transition.wall_ts);
					if (Number.isNaN(at)) continue;
					if (!first.has(transition.node_id) || at < (first.get(transition.node_id) ?? 0))
						first.set(transition.node_id, at);
					if (!last.has(transition.node_id) || at > (last.get(transition.node_id) ?? 0))
						last.set(transition.node_id, at);
				}
				for (const [nodeId, firstAt] of first) {
					const lastAt = last.get(nodeId) ?? firstAt;
					if (lastAt > firstAt) durationsHours[nodeId] = (lastAt - firstAt) / 3_600_000;
				}
			}
			if (Object.keys(durationsHours).length > 0) withDurations++;
			records.push({
				graphId: view.graph_id,
				repo: view.repo ?? "",
				project: projectOf(view),
				outcome: view.status ?? "",
				waves: levelWaves(view),
				nodeKinds: {},
				durationsHours,
			});
		}
		return {
			records,
			provenance: {
				node_kinds_recorded: false,
				records_with_durations: withDurations,
				durations_source: "envelope transitions (first to last recorded wall_ts per node)",
			},
			scanned: window.views.length,
			cap_reached: window.cap_reached,
		};
	}
}

type SqlTag = SQL;

/** A `graph_nodes` row as the driver maps it: the reply discipline nulls nothing here but the epoch is numeric. */
function toCorpusNode(row: GraphNode): GraphNode {
	return { ...row, lease_epoch: Number(row.lease_epoch ?? 0) };
}

/** The corpus over the live index (Postgres): bulk reads grouped per graph, like `openGraphs`. */
export class PostgresCorpusDriver implements CorpusDriver {
	readonly #sql: SqlTag;

	constructor(sql: SqlTag) {
		this.#sql = sql;
	}

	async getView(graphId: string): Promise<GraphView | null> {
		const rows = (await this.#sql`select * from graph_index where graph_id = ${graphId}`) as GraphIndexRow[];
		const row = rows[0];
		if (!row) return null;
		const views = await this.#hydrate([row]);
		return views[0] ?? null;
	}

	async listViews(filter: { project?: string; limit: number }): Promise<CorpusWindow> {
		const project = filter.project;
		const totalRows = (await this.#sql`
			select count(*)::int as n from graph_index
			where (${project ?? null}::text is null or repo = ${project ?? null}
				or (${project ?? null} = ${UNATTRIBUTED_PROJECT} and repo is null))`) as { n: number }[];
		const total = totalRows[0]?.n ?? 0;
		const rows = (await this.#sql`
			select * from graph_index
			where (${project ?? null}::text is null or repo = ${project ?? null}
				or (${project ?? null} = ${UNATTRIBUTED_PROJECT} and repo is null))
			order by graph_id
			limit ${filter.limit}`) as GraphIndexRow[];
		const views = await this.#hydrate(rows);
		return { views, total, cap_reached: total > views.length };
	}

	/** Nodes + edges for the window's graphs in two bulk reads. Steps are not corpus material: structure is nodes and edges. */
	async #hydrate(rows: GraphIndexRow[]): Promise<GraphView[]> {
		if (rows.length === 0) return [];
		const ids = rows.map((row) => row.graph_id);
		const nodeRows = (await this.#sql`
			select * from graph_nodes where graph_id in ${this.#sql(ids)} order by graph_id, node_id`) as GraphNode[];
		const edgeRows = (await this.#sql`
			select * from graph_edges where graph_id in ${this.#sql(ids)} order by graph_id, from_node, to_node, kind`) as GraphEdge[];
		const nodesByGraph = new Map<string, GraphNode[]>();
		for (const node of nodeRows) {
			const list = nodesByGraph.get(node.graph_id);
			if (list) list.push(toCorpusNode(node));
			else nodesByGraph.set(node.graph_id, [toCorpusNode(node)]);
		}
		const edgesByGraph = new Map<string, GraphEdge[]>();
		for (const edge of edgeRows) {
			const list = edgesByGraph.get(edge.graph_id);
			if (list) list.push(edge);
			else edgesByGraph.set(edge.graph_id, [edge]);
		}
		return rows.map((row) => ({
			...row,
			nodes: nodesByGraph.get(row.graph_id) ?? [],
			steps: [],
			edges: edgesByGraph.get(row.graph_id) ?? [],
		}));
	}
}

/** The corpus over held views: the test double with the live driver's window semantics. */
export class InMemoryCorpusDriver implements CorpusDriver {
	readonly #views: GraphView[];

	constructor(views: readonly GraphView[]) {
		this.#views = [...views].sort((a, b) => (a.graph_id < b.graph_id ? -1 : a.graph_id > b.graph_id ? 1 : 0));
	}

	async getView(graphId: string): Promise<GraphView | null> {
		return this.#views.find((view) => view.graph_id === graphId) ?? null;
	}

	async listViews(filter: { project?: string; limit: number }): Promise<CorpusWindow> {
		const all =
			filter.project === undefined
				? this.#views
				: this.#views.filter((view) => projectOf(view) === filter.project);
		const views = all.slice(0, filter.limit);
		return { views, total: all.length, cap_reached: all.length > views.length };
	}
}

/** The default bound on graphs one rollup scan computes frontier/health for; the answer reports the cap. */
export const CORPUS_ROLLUP_SCAN_CAP = 200;

/**
 * One graph's rollup input (SB-7.3): the projection, frontier and
 * state histogram computed through the same loop query path
 * `graph_frontier` / `graph_health` serve — never a second
 * projection semantics for the board.
 */
export function rollupInputFor(
	deps: LoopGraphDeps,
	graph: LoopGraph,
	events: readonly LoopTransitionEvent[],
	nowMs: number,
	project: string,
): CorpusRollupInput {
	const { delta } = projectWithDrift(deps, graph, [...events], nowMs);
	const result = frontier(toFrontierGraph(delta.graph), nowMs);
	const states: Record<string, number> = {};
	for (const node of delta.graph.nodes) {
		const state = node.state ?? "unknown";
		states[state] = (states[state] ?? 0) + 1;
	}
	return {
		graph_id: graph.graph_id,
		project,
		ready: result.ready.length,
		blocked: result.blocked.length,
		terminal: result.terminal.length,
		node_count: delta.graph.nodes.length,
		states,
	};
}

/** The rollup scan's outcome: the board inputs plus the scan's honesty counters. */
export interface CorpusRollupScan {
	inputs: CorpusRollupInput[];
	/** Graphs the window covered. */
	scanned: number;
	cap_reached: boolean;
	/** Graphs whose transition read was refused/unavailable — counted, never silently dropped. */
	refused: number;
	/** Graphs with no read-model graph behind their index row. */
	skipped: number;
}

/**
 * Scan a bounded window of the corpus and compute each graph's
 * rollup input through the loop query path (SB-7.3's wiring core,
 * kept with the corpus so the tool handler stays a transport).
 * `transitionsFor` returns a graph's recorded envelope transitions,
 * or null when the read was refused/unavailable.
 */
export async function scanRollupInputs(
	corpus: LoopCorpus,
	deps: LoopGraphDeps,
	graphFor: (graphId: string) => Promise<LoopGraph | null>,
	transitionsFor: (graphId: string) => Promise<readonly LoopTransitionEvent[] | null>,
	nowMs: number,
	cap: number = CORPUS_ROLLUP_SCAN_CAP,
): Promise<CorpusRollupScan> {
	const window = await corpus.window(cap);
	const inputs: CorpusRollupInput[] = [];
	let refused = 0;
	let skipped = 0;
	for (const view of window.views) {
		const graph = await graphFor(view.graph_id);
		if (!graph) {
			skipped++;
			continue;
		}
		const transitions = await transitionsFor(view.graph_id);
		if (!transitions) {
			refused++;
			continue;
		}
		inputs.push(rollupInputFor(deps, graph, transitions, nowMs, projectOf(view)));
	}
	return { inputs, scanned: window.views.length, cap_reached: window.cap_reached, refused, skipped };
}
