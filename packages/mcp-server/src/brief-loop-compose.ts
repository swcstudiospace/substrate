/**
 * Brief loop sections composition: join the rendered loop sections of a
 * brief into one block.
 *
 * `composeBriefSections` takes the already-rendered `frontier` section
 * (the output of `brief-loop-frontier.ts` `frontierSection`) and the
 * already-rendered `recall` section (the output of
 * `brief-loop-recall.ts` `loopRecallSection`) and joins them with a blank
 * line (`"\n\n"`, the brief's section separator). Exactly one non-empty
 * section passes through unchanged, and two empty sections compose to
 * the empty string, so appending the result leaves the brief
 * byte-identical when neither section rendered — the same fail-open
 * contract both section renderers already carry.
 *
 * `composeGraphLoopBrief` is the S8 8.4 graph-variant on this same path:
 * a graph-scoped brief defaults to the loop composition — frontier
 * position, node history summary, pending steering, SLA burn, and drift —
 * rendered in wave-6 order (`BRIEF_SECTION_ORDER`: frontier, history,
 * steering, burn, drift) and joined by `composeBriefSectionsInOrder`.
 * Measured composition latency is reported on the result and checked
 * against the existing brief budget (`DEFAULT_GRAPH_BRIEF_BUDGET_MS`,
 * the `SUBSTRATE_BRIEF_BUDGET_MS` default); a breach appends a labelled
 * degraded line, never a failure. Every loop source is fail-open: a
 * throwing source yields its section labelled degraded, with the source
 * named in `failedSources` and in the text; the brief still composes.
 *
 * Pure: no I/O beyond one `process.stderr` line per failed source and
 * the injected clock (defaults to `Date.now`), no cache.
 */

import { frontierSection, type FrontierEdgeInput, type FrontierNodeInput } from "./brief-loop-frontier.ts";
import { composeBriefSectionsInOrder, steeringSection, type SteeringDirectiveList } from "./loop-board.ts";
import { computeSlaBurn, type SlaBurnInput } from "./loop-clock.ts";

/** The two rendered loop sections a brief composes. Null or missing counts as empty. */
export interface BriefSections {
	frontier?: string | null;
	recall?: string | null;
}

/**
 * Join the frontier and recall sections with `"\n\n"` when both are
 * non-empty, pass a single non-empty section through unchanged, and
 * return `""` when both are empty.
 */
export function composeBriefSections(sections: BriefSections): string {
	const frontier = sections.frontier ?? "";
	const recall = sections.recall ?? "";
	if (frontier === "") return recall;
	if (recall === "") return frontier;
	return `${frontier}\n\n${recall}`;
}

/** The heading of the node-history summary section. */
export const HISTORY_TITLE = "## History";

/** The heading of the SLA burn section. */
export const BURN_TITLE = "## Burn";

/** The heading of the projection drift section. */
export const DRIFT_TITLE = "## Drift";

/** The heading of the HTIL queue section (FSM Program SB-4). */
export const HTIL_TITLE = "## HTIL";

/**
 * The existing brief budget the graph-loop composition is measured
 * against: 1200 ms, the `SUBSTRATE_BRIEF_BUDGET_MS` default (config.ts).
 * A `budgetMs` at or below zero means "no budget" (brief.ts convention).
 */
export const DEFAULT_GRAPH_BRIEF_BUDGET_MS = 1200;

/** One history step in a node history summary: a `from`/`to` transition. */
export interface LoopHistoryStepInput {
	from?: string | null;
	to?: string | null;
	seq?: number | null;
	wallTs?: string | null;
}

/** The smallest node shape the history summary reads. */
export interface LoopHistoryNodeInput {
	id: string;
	state?: string | null;
	stateHistory?: readonly LoopHistoryStepInput[] | null;
	history?: readonly LoopHistoryStepInput[] | null;
}

/** The smallest drift shape the drift section reads. */
export interface LoopDriftInput {
	stale?: boolean | null;
	projectedThroughSeq?: number | null;
	fsmSeq?: number | null;
	lagMs?: number | null;
}

/** A loop source value, or a thunk producing it (a throwing thunk fails open). */
export type GraphLoopSource<T> = T | (() => T);

/** The loop sources of a graph-scoped brief. Each may be a value or a thunk. */
export interface GraphLoopBriefInput {
	graphId?: string | null;
	nodes?: GraphLoopSource<readonly FrontierNodeInput[] | null | undefined>;
	edges?: GraphLoopSource<readonly FrontierEdgeInput[] | null | undefined>;
	history?: GraphLoopSource<readonly LoopHistoryNodeInput[] | null | undefined>;
	directives?: GraphLoopSource<SteeringDirectiveList>;
	slaItems?: GraphLoopSource<readonly SlaBurnInput[] | null | undefined>;
	drift?: GraphLoopSource<LoopDriftInput | null | undefined>;
	/**
	 * The HTIL queue source (FSM Program SB-4): open bus questions for
	 * the appended `## HTIL` section. Absent renders no section; the
	 * five ordered sections are unaffected.
	 */
	htil?: GraphLoopSource<readonly LoopHtilItemInput[] | null | undefined>;
}

/** Options for {@link composeGraphLoopBrief}. */
export interface GraphLoopBriefOptions {
	/** The brief budget to measure against; defaults to `DEFAULT_GRAPH_BRIEF_BUDGET_MS`. At or below zero = no budget. */
	budgetMs?: number;
	/** The clock for `nowMs` consumers (steering, burn); defaults to `Date.now()`. */
	nowMs?: number;
	/** The latency clock, called twice (start, end); defaults to `Date.now`. Injected in tests. */
	clock?: () => number;
	/** Called once per failed source with the source name and cause. Replaces the default stderr line. */
	onError?: (source: string, cause: unknown) => void;
	/** Maximum ready lines in the frontier section; defaults to frontier's. */
	maxReady?: number;
	/** Maximum pending/expired lines in the steering section; defaults to the board limit. */
	maxPending?: number;
}

/** What {@link composeGraphLoopBrief} returns. */
export interface GraphLoopBriefResult {
	/** The composed brief text, sections in wave-6 order, joined by `"\n\n"`. */
	text: string;
	/** True when any loop source failed or the latency breached the budget. */
	degraded: boolean;
	/** Loop sources that failed, in wave-6 order. Empty on a budget breach alone. */
	failedSources: string[];
	/** Measured composition latency, in milliseconds. */
	latencyMs: number;
	/** The budget the latency was measured against. */
	budgetMs: number;
	/** True when the latency breached a positive budget. */
	overBudget: boolean;
}

function stepsOf(node: LoopHistoryNodeInput): readonly LoopHistoryStepInput[] {
	return node.stateHistory ?? node.history ?? [];
}

/**
 * The `## History` section: one counts line (`Nodes: N, transitions: M`)
 * and one line per node (id, step count, latest transition). Sorted by
 * node id. A null or empty node list renders `""`.
 */
export function historySection(nodes: readonly LoopHistoryNodeInput[] | null | undefined): string {
	try {
		if (nodes === null || nodes === undefined || nodes.length === 0) return "";
		const ordered = [...nodes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
		const total = ordered.reduce((sum, node) => sum + stepsOf(node).length, 0);
		const lines = [HISTORY_TITLE, `Nodes: ${ordered.length}, transitions: ${total}`];
		for (const node of ordered) {
			const steps = stepsOf(node);
			const latest = steps.at(-1);
			const detail =
				latest !== undefined && latest.from != null && latest.to != null ? `, latest ${latest.from} -> ${latest.to}` : "";
			lines.push(`- ${node.id}: ${steps.length} steps${detail}`);
		}
		return lines.join("\n");
	} catch {
		return "";
	}
}

/**
 * The `## Burn` section: one counts line from {@link computeSlaBurn}
 * and one line per attention item (approaching, breached or unknown).
 * A null or empty item list renders `""`.
 */
export function burnSection(items: readonly SlaBurnInput[] | null | undefined, nowMs: number): string {
	try {
		if (items === null || items === undefined || items.length === 0) return "";
		const burn = computeSlaBurn(items, nowMs);
		const counts = burn.counts;
		const lines = [
			BURN_TITLE,
			`Items: ${burn.items.length}, healthy: ${counts.healthy}, approaching: ${counts.approaching}, breached: ${counts.breached}, unknown: ${counts.unknown}, not-due: ${counts["not-due"]}`,
		];
		for (const item of burn.items) {
			if (item.status !== "approaching" && item.status !== "breached" && item.status !== "unknown") continue;
			const ratio = item.burnRatio === null ? "" : `, burn ${item.burnRatio.toFixed(2)}`;
			const wait = item.waitMs === null ? "" : `, wait ${item.waitMs}ms`;
			lines.push(`- ${item.node_id}/${item.gate}: ${item.status}${wait}${ratio}`);
		}
		return lines.join("\n");
	} catch {
		return "";
	}
}

/**
 * The smallest HTIL queue item shape the HTIL section reads: one open
 * bus question with the burn status the bus computed for it (FSM
 * Program SB-4, SPE-45222). Structural, so the bus's queue model feeds
 * it without this module importing the bus.
 */
export interface LoopHtilItemInput {
	questionId: string;
	header: string;
	project: string;
	severity: string;
	burnStatus: string | null;
	expiry: "overdue" | null;
}

/**
 * The `## HTIL` section: one counts line over the open bus questions
 * and one line per attention item (breached, approaching or overdue).
 * A null or empty item list renders `""`.
 */
export function htilSection(items: readonly LoopHtilItemInput[] | null | undefined): string {
	try {
		if (items === null || items === undefined || items.length === 0) return "";
		const breached = items.filter((item) => item.burnStatus === "breached").length;
		const approaching = items.filter((item) => item.burnStatus === "approaching").length;
		const overdue = items.filter((item) => item.expiry === "overdue").length;
		const lines = [HTIL_TITLE, `Open: ${items.length}, breached: ${breached}, approaching: ${approaching}, overdue: ${overdue}`];
		for (const item of items) {
			if (item.burnStatus !== "breached" && item.burnStatus !== "approaching" && item.expiry !== "overdue") continue;
			const status = item.expiry === "overdue" ? "overdue" : (item.burnStatus ?? "unknown");
			lines.push(`- ${item.questionId} [${item.project}/${item.severity}] ${item.header} — ${status}`);
		}
		return lines.join("\n");
	} catch {
		return "";
	}
}

/**
 * The `## Drift` section: projection staleness, projected vs FSM seq and
 * lag. A null/undefined drift renders `""`.
 */
export function driftSection(drift: LoopDriftInput | null | undefined): string {
	try {
		if (drift === null || drift === undefined) return "";
		return [
			DRIFT_TITLE,
			`Stale: ${drift.stale ? "yes" : "no"}, projected seq: ${drift.projectedThroughSeq ?? 0}, fsm seq: ${drift.fsmSeq ?? 0}, lag: ${drift.lagMs ?? 0}ms`,
		].join("\n");
	} catch {
		return "";
	}
}

function resolveSource<T>(source: GraphLoopSource<T> | undefined): T {
	return typeof source === "function" ? (source as () => T)() : (source as T);
}

/**
 * Compose the graph-scoped brief: frontier, history, steering, burn and
 * drift in wave-6 order. Every source is resolved and rendered under
 * fail-open: a throwing source yields its section labelled degraded
 * (e.g. `## History\nSummary: unavailable (degraded)`), names the source
 * in `failedSources`, and never fails the brief. Latency is measured
 * with `options.clock` (or `Date.now`) around the whole composition; a
 * breach of a positive `budgetMs` appends one labelled degraded line and
 * sets `overBudget`, never a failure.
 */
export function composeGraphLoopBrief(input: GraphLoopBriefInput, options: GraphLoopBriefOptions = {}): GraphLoopBriefResult {
	const clock = options.clock ?? Date.now;
	const started = clock();
	const nowMs = options.nowMs ?? Date.now();
	const budgetMs = options.budgetMs ?? DEFAULT_GRAPH_BRIEF_BUDGET_MS;
	const failedSources: string[] = [];

	const report = (source: string, cause: unknown): void => {
		failedSources.push(source);
		if (options.onError) options.onError(source, cause);
		else process.stderr.write(`[substrate] brief: ${source} unavailable (degraded) — ${String(cause)}\n`);
	};

	const render = (source: string, degraded: string, renderSection: () => string): string => {
		try {
			return renderSection();
		} catch (cause) {
			report(source, cause);
			return degraded;
		}
	};

	const frontier = render("frontier", "## Frontier\nPosition: unavailable (degraded)", () =>
		frontierSection(resolveSource(input.nodes), resolveSource(input.edges), options.maxReady === undefined ? undefined : { maxReady: options.maxReady }),
	);
	const history = render("history", `${HISTORY_TITLE}\nSummary: unavailable (degraded)`, () => historySection(resolveSource(input.history)));
	const steering = render("steering", "## Steering\nPending: unavailable (degraded)", () =>
		steeringSection(resolveSource(input.directives), nowMs, { graphId: input.graphId ?? null, ...(options.maxPending === undefined ? {} : { maxPending: options.maxPending }) }),
	);
	const burn = render("burn", `${BURN_TITLE}\nItems: unavailable (degraded)`, () => burnSection(resolveSource(input.slaItems), nowMs));
	const drift = render("drift", `${DRIFT_TITLE}\nDrift: unavailable (degraded)`, () => driftSection(resolveSource(input.drift)));
	const htil = render("htil", `${HTIL_TITLE}\nQueue: unavailable (degraded)`, () => htilSection(resolveSource(input.htil)));

	const ended = clock();
	const latencyMs = Math.max(0, ended - started);
	const overBudget = budgetMs > 0 && latencyMs > budgetMs;
	const degraded = failedSources.length > 0 || overBudget;

	let text = composeBriefSectionsInOrder({ frontier, history, steering, burn, drift });
	if (htil !== "") text = text === "" ? htil : `${text}\n\n${htil}`;
	if (overBudget) {
		const line = `Degraded: composition ${latencyMs}ms over brief budget ${budgetMs}ms`;
		text = text === "" ? line : `${text}\n\n${line}`;
	}

	return { text, degraded, failedSources, latencyMs, budgetMs, overBudget };
}
