/** Batch 6: eight crossovers over golden set, tool, embedding, cross-repo, steering, project, session and budget data. Sources and arguments: docs/insights.md. */
import { PARITY_STORES } from "../anda/reliability.ts";
import { RECALL_INTENTS } from "../brief-recall-intent.ts";
import type { Observation } from "../diff-risk.ts";
import type { Pattern } from "../failure-modes.ts";
import { nodeSuffix } from "../phase-entry.ts";
import { mapBounded, Reads } from "./reads.ts";
import { type EventFacts, namesRef } from "./sources.ts";
import type { Insight, Row } from "./types.ts";

/** The most loops or steering messages one insight folds; each is a bounded read of its own. */
const FAN_CAP = 15;
/** The most cross-repository operations asked for, so that a repository filter has something to filter. */
const OPERATION_CAP = 50;
/** The most events of one session a replay reads. */
const REPLAY_CAP = 200;

const ratio = (part: number, whole: number): number | null => (whole === 0 ? null : Math.round((part / whole) * 10_000) / 10_000);
const seconds = (from: string, to: string): number | null => {
	const ms = Date.parse(to) - Date.parse(from);
	return Number.isFinite(ms) && ms >= 0 ? Math.round(ms / 1000) : null;
};

/** The first `limit` items, at most {@link FAN_CAP}; a cap below what the caller asked for is recorded as a gap. */
function capped<T>(reads: Reads, source: string, items: readonly T[], limit: number): T[] {
	if (limit > FAN_CAP && items.length > FAN_CAP) reads.gap(source, `capped-at-${FAN_CAP}`);
	return items.slice(0, Math.min(limit, FAN_CAP));
}

const docsGoldenCoverageMap: Insight = {
	id: "docs-golden-coverage-map",
	title: "Golden question coverage by intent and plane",
	sources: ["golden set (operator)", "docs freshness"],
	requires: "operator",
	async run(ctx) {
		const columns = ["intent", "plane", "questions", "covered", "datasets", "stale_datasets", "oldest_dataset_age_s"];
		const reads = new Reads();
		const golden = reads.take("golden-set", await ctx.sources.goldenSet());
		if (golden === null) return reads.unavailable(columns);
		const datasets = reads.take("docs-freshness", await ctx.sources.docsFreshness());
		const ages = datasets?.flatMap((dataset) => (dataset.age_s === null ? [] : [dataset.age_s])) ?? [];
		const intents: string[] = [...RECALL_INTENTS];
		if (golden.some((row) => row.intent === null)) intents.push("unlabelled");
		const rows: Row[] = intents.flatMap((intent) =>
			PARITY_STORES.map((plane) => {
				const questions = golden.filter((row) => (row.intent ?? "unlabelled") === intent && row.planes.includes(plane)).length;
				// The ingested docs datasets are the corpus the lightrag plane answers from; the other planes have none.
				const docs = plane === "lightrag" ? datasets : null;
				return {
					intent,
					plane,
					questions,
					covered: questions > 0,
					datasets: docs?.length ?? null,
					stale_datasets: docs?.filter((dataset) => dataset.stale).length ?? null,
					oldest_dataset_age_s: docs === null || ages.length === 0 ? null : Math.max(...ages),
				};
			}),
		);
		// Gaps first, so the row limit cuts covered cells rather than missing ones.
		rows.sort((a, b) => Number(a["questions"]) - Number(b["questions"]));
		const gaps = rows.filter((row) => row["covered"] === false).length;
		return reads.done(columns, rows, golden.length === 0 ? "The golden set has no questions." : `${golden.length} golden questions leave ${gaps} of ${rows.length} intent and plane cells uncovered.`);
	},
};

/** The nearest-rank percentile of an ascending list. */
const percentile = (sorted: readonly number[], share: number): number | null => sorted[Math.max(0, Math.ceil(sorted.length * share) - 1)] ?? null;

const FAILED_OUTCOMES = new Set(["error", "fail", "failed", "failure", "timeout", "denied"]);

const toolUsageVsLatency: Insight = {
	id: "tool-usage-vs-latency",
	title: "Tool usage against latency",
	sources: ["ledger tool.call events"],
	requires: "surface",
	async run(ctx, args) {
		const columns = ["tool", "calls", "surfaces", "failed", "timed_calls", "p50_ms", "p95_ms", "total_ms"];
		const reads = new Reads();
		const events = reads.take("events", await ctx.sources.events({ repo: args.repo, kind: "tool.call" }));
		if (events === null) return reads.unavailable(columns);
		const byTool = new Map<string, EventFacts[]>();
		let unnamed = 0;
		for (const event of events) {
			if (event.tool === null) {
				unnamed += 1;
				continue;
			}
			const group = byTool.get(event.tool);
			if (group === undefined) byTool.set(event.tool, [event]);
			else group.push(event);
		}
		const rows: Row[] = [...byTool].map(([tool, calls]) => {
			const durations = calls.flatMap((call) => (call.duration_ms === null ? [] : [call.duration_ms])).sort((a, b) => a - b);
			return {
				tool,
				calls: calls.length,
				surfaces: [...new Set(calls.map((call) => call.surface))].sort().join(", "),
				failed: calls.filter((call) => call.outcome !== null && FAILED_OUTCOMES.has(call.outcome)).length,
				timed_calls: durations.length,
				p50_ms: percentile(durations, 0.5),
				p95_ms: percentile(durations, 0.95),
				total_ms: durations.length === 0 ? null : durations.reduce((sum, ms) => sum + ms, 0),
			};
		});
		rows.sort((a, b) => Number(b["calls"]) - Number(a["calls"]) || Number(b["p95_ms"] ?? -1) - Number(a["p95_ms"] ?? -1));
		const summary = events.length === 0 ? "No tool.call events are recorded in the window." : `${events.length} tool calls across ${rows.length} tools${unnamed === 0 ? "" : `; ${unnamed} name no tool`}.`;
		return reads.done(columns, rows, summary);
	},
};

const embeddingStandbyParity: Insight = {
	id: "embedding-standby-parity",
	title: "Embedding standby readiness against the primary",
	sources: ["embed router planes (operator)"],
	requires: "operator",
	async run(ctx) {
		const columns = ["plane", "role", "configured", "state", "reason", "model", "dim", "same_model", "same_dim", "served", "failures", "error_rate", "latency_p95_ms"];
		const reads = new Reads();
		const planes = reads.take("embedding-planes", await ctx.sources.embeddingPlanes());
		if (planes === null) return reads.unavailable(columns);
		// The router lists its members in preference order: the first is the primary.
		const primary = planes[0];
		const rows: Row[] = planes.map((plane, index) => ({
			plane: plane.plane,
			role: index === 0 ? "primary" : "standby",
			configured: plane.configured,
			state: plane.state,
			reason: plane.reason,
			model: plane.model,
			dim: plane.dim,
			same_model: index === 0 || plane.model === null || !primary?.model ? null : plane.model === primary.model,
			same_dim: index === 0 || plane.dim === null || !primary?.dim ? null : plane.dim === primary.dim,
			served: plane.served,
			failures: plane.failures,
			error_rate: ratio(plane.failures, plane.served + plane.failures),
			latency_p95_ms: plane.latency_p95_ms,
		}));
		const standbys = planes.slice(1);
		const up = standbys.filter((plane) => plane.configured && plane.state === "up").length;
		const summary = primary === undefined ? "No embedding plane is configured." : standbys.length === 0 ? "No standby embedding plane is configured." : `${up} of ${standbys.length} standby planes are up; vector parity is not measured at run time.`;
		return reads.done(columns, rows, summary);
	},
};

const crossRepoCompensationOutcomes: Insight = {
	id: "cross-repo-compensation-outcomes",
	title: "How failed cross-repository operations were compensated",
	sources: ["cross-repo operations"],
	requires: "surface",
	async run(ctx, args) {
		const columns = ["key", "status", "repos", "applied", "compensated", "failed", "parked", "in_flight", "details", "duration_s", "updated_at"];
		const reads = new Reads();
		const operations = reads.take("cross-repo", await ctx.sources.crossRepoOperations(OPERATION_CAP));
		if (operations === null) return reads.unavailable(columns);
		const repo = args.repo?.toLowerCase();
		const mine = operations.filter((operation) => repo === undefined || operation.steps.some((step) => step.repo.toLowerCase() === repo));
		const rows: Row[] = mine.flatMap((operation) => {
			const count = (...states: string[]): number => operation.steps.filter((step) => states.includes(step.state)).length;
			const compensated = count("compensated");
			const failed = count("failed");
			const parked = count("parked");
			if (compensated + failed + parked + count("compensating") === 0 && operation.status !== "rolled-back" && operation.status !== "needs-attention") return [];
			return [{
				key: operation.key,
				status: operation.status,
				repos: operation.steps.length,
				applied: count("applied"),
				compensated,
				failed,
				parked,
				in_flight: count("applying", "compensating"),
				details: [...new Set(operation.steps.flatMap((step) => (step.detail === null ? [] : [`${step.repo} ${step.detail}`])))].join(", "),
				duration_s: seconds(operation.created_at, operation.updated_at),
				updated_at: operation.updated_at,
			}];
		});
		rows.sort((a, b) => Number(b["status"] === "needs-attention") - Number(a["status"] === "needs-attention") || String(b["updated_at"]).localeCompare(String(a["updated_at"])));
		const clean = rows.filter((row) => row["status"] === "rolled-back").length;
		const stuck = rows.filter((row) => row["status"] === "needs-attention").length;
		return reads.done(columns, rows, `${rows.length} of ${mine.length} operations needed compensation: ${clean} rolled back, ${stuck} need attention.`);
	},
};

const steeringOutcomeComparison: Insight = {
	id: "steering-outcome-comparison",
	title: "Verdicts that followed steering, by how the message ended",
	sources: ["steering receipts (operator)", "graph node history", "verdict graph"],
	requires: "operator",
	async run(ctx, args) {
		const columns = ["outcome", "messages", "with_history", "active_after", "node_events_after", "resolved", "unresolved", "dismissed", "resolved_rate"];
		const reads = new Reads();
		const queued = reads.take("steering-messages", await ctx.sources.steeringMessages(Math.min(args.limit, FAN_CAP + 1)));
		if (queued === null) return reads.unavailable(columns);
		const ids = capped(reads, "steering-messages", queued, args.limit);
		const nodes = reads.take("verdicts", await ctx.sources.verdicts());
		const trails = await mapBounded(ids, async (id) => {
			const trail = reads.take("steering-receipts", await ctx.sources.steeringTrail(id));
			if (trail === null) return null;
			const events = reads.take("node-history", await ctx.sources.sessionNodeEvents(trail.to_session, trail.queued_at));
			return { outcome: trail.receipts.at(-1)?.kind ?? "queued", queuedAt: Date.parse(trail.queued_at), events };
		});
		const groups = new Map<string, Array<NonNullable<(typeof trails)[number]>>>();
		for (const trail of trails) {
			if (trail === null) continue;
			const group = groups.get(trail.outcome);
			if (group === undefined) groups.set(trail.outcome, [trail]);
			else group.push(trail);
		}
		if (groups.size === 0 && ids.length > 0) return reads.unavailable(columns);
		const reviews = nodes?.filter((node) => node.node_kind === "rereview") ?? [];
		const rows: Row[] = [...groups].map(([outcome, group]) => {
			const known = group.flatMap((trail) => (trail.events === null ? [] : [{ queuedAt: trail.queuedAt, events: trail.events }]));
			// A re-review counts once per outcome group: recorded after a message, on a loop its session then worked in.
			const judged = reviews.filter((review) => known.some((trail) => Date.parse(review.at) >= trail.queuedAt && trail.events.some((event) => event.node.startsWith(`${review.graph_id}/`))));
			const tally = (verdict: string): number | null => (nodes === null || known.length === 0 ? null : judged.filter((review) => review.outcome === verdict).length);
			const resolved = tally("resolved");
			const unresolved = tally("unresolved");
			return {
				outcome,
				messages: group.length,
				with_history: known.length,
				active_after: known.length === 0 ? null : known.filter((trail) => trail.events.length > 0).length,
				node_events_after: known.length === 0 ? null : known.reduce((sum, trail) => sum + trail.events.length, 0),
				resolved,
				unresolved,
				dismissed: tally("dismissed"),
				resolved_rate: resolved === null || unresolved === null ? null : ratio(resolved, resolved + unresolved),
			};
		});
		rows.sort((a, b) => Number(b["messages"]) - Number(a["messages"]) || String(a["outcome"]).localeCompare(String(b["outcome"])));
		const messages = rows.reduce((sum, row) => sum + Number(row["messages"]), 0);
		return reads.done(columns, rows, messages === 0 ? "No steering messages are recorded." : `${messages} messages ended ${rows.length} ways; the verdicts follow them in time and are not proof of cause.`);
	},
};

const projectHealthCard: Insight = {
	id: "project-health-card",
	title: "Project health card",
	sources: ["loop observatory", "drift scan", "failure library", "SLO burn forecast"],
	requires: "surface",
	async run(ctx, args) {
		const columns = ["area", "metric", "value", "detail"];
		const reads = new Reads();
		if (args.repo === undefined) {
			reads.gap("args", "repo-required");
			return reads.unavailable(columns);
		}
		const [observed, scanned, known, burn] = await Promise.all([ctx.sources.observatory(args.repo), ctx.sources.drift(args.repo), ctx.sources.failures(), ctx.sources.sloBurn()]);
		const loops = reads.take("observatory", observed);
		const drift = reads.take("drift", scanned);
		const patterns = reads.take("failure-library", known);
		const forecast = reads.take("slo-burn", burn);
		if (loops === null && drift === null && patterns === null && forecast === null) return reads.unavailable(columns);
		const rows: Row[] = [];
		const add = (area: string, metric: string, value: Row[string], detail: string | null = null): void => {
			rows.push({ area, metric, value, detail });
		};
		if (loops !== null) {
			add("loops", "loops", loops.loops, Object.entries(loops.by_convergence).map(([state, count]) => `${state} ${count}`).join(", "));
			add("loops", "convergence_rate", loops.convergence_rate);
			add("loops", "gate_pass_rate", loops.gate_pass_rate);
			add("loops", "cost_usd", loops.cost_usd);
		}
		if (drift !== null) {
			const warnings = drift.findings.filter((finding) => finding.severity === "warn");
			add("drift", "findings", drift.findings.length, [...new Set(drift.findings.map((finding) => finding.kind))].sort().join(", "));
			add("drift", "warnings", warnings.length, warnings[0]?.detail ?? null);
		}
		if (patterns !== null) {
			// The library keeps no repository per pattern, so these rows cover every repository the caller is granted.
			const top = [...patterns].sort((a, b) => b.count - a.count)[0];
			add("failures (all granted repos)", "patterns", patterns.length);
			if (top !== undefined) add("failures (all granted repos)", "top_pattern_count", top.count, top.normalised);
		}
		if (forecast !== null) {
			add("recall SLO (estate)", "verdict", forecast.state === "derived" ? forecast.verdict : forecast.state);
			add("recall SLO (estate)", "hours_to_exhaustion", forecast.state === "derived" ? forecast.hoursToExhaustion : null);
		}
		const summary = `${args.repo}: ${loops === null ? "loops unknown" : `${loops.loops} loops`}, ${drift === null ? "drift unknown" : `${drift.findings.length} drift findings`}.`;
		return reads.done(columns, rows, summary);
	},
};

/** The failure pattern recorded most often under this event's tool or phase. */
function echoOf(event: EventFacts, patterns: readonly Pattern[]): { pattern: Pattern; hits: number } | null {
	const phase = event.node_id === null ? null : nodeSuffix(event.node_id);
	let best: { pattern: Pattern; hits: number } | null = null;
	for (const pattern of patterns) {
		const hits = Math.max(event.tool === null ? 0 : (pattern.tools[event.tool] ?? 0), phase === null ? 0 : (pattern.phases[phase] ?? 0));
		if (hits > 0 && (best === null || hits > best.hits)) best = { pattern, hits };
	}
	return best;
}

/** The failed gates recorded on a change this event's summary names, in the event's own repository. */
function failedGates(event: EventFacts, observations: readonly Observation[]): string {
	const named = observations.filter(
		(seen) => seen.outcome === "fail" && (seen.repo === null || seen.repo.toLowerCase() === event.repo?.toLowerCase()) && event.summary.includes(seen.ref) && namesRef(event.summary, seen.ref),
	);
	return [...new Set(named.map((seen) => `${seen.gate} ${seen.ref}`))].join(", ");
}

const sessionReplayRiskOverlay: Insight = {
	id: "session-replay-risk-overlay",
	title: "Session replay with known risks marked",
	sources: ["ledger events", "failure library", "diff risk"],
	requires: "surface",
	async run(ctx, args) {
		const columns = ["ts", "surface", "kind", "tool", "node_id", "outcome", "summary", "risk", "failure_pattern", "failure_count", "failed_gates"];
		const reads = new Reads();
		if (args.ref === undefined) {
			reads.gap("args", "ref-required (the session id)");
			return reads.unavailable(columns);
		}
		const events = reads.take("events", await ctx.sources.events({ repo: args.repo, sessionId: args.ref, limit: REPLAY_CAP }));
		if (events === null) return reads.unavailable(columns);
		const patterns = reads.take("failure-library", await ctx.sources.failures()) ?? [];
		const observations = reads.take("diff-risk", await ctx.sources.diffRisk()) ?? [];
		const overlaid = events.map((event) => {
			const echo = echoOf(event, patterns);
			const gates = failedGates(event, observations);
			return {
				ts: event.ts,
				surface: event.surface,
				kind: event.kind,
				tool: event.tool,
				node_id: event.node_id,
				outcome: event.outcome,
				summary: event.summary,
				risk: echo !== null || gates !== "",
				failure_pattern: echo?.pattern.normalised ?? null,
				failure_count: echo?.hits ?? null,
				failed_gates: gates,
			};
		});
		// A replay longer than the limit keeps the marked events, then the newest, and reads oldest first.
		const newestFirst = overlaid.sort((a, b) => b.ts.localeCompare(a.ts));
		const rows: Row[] = [...newestFirst.filter((row) => row.risk), ...newestFirst.filter((row) => !row.risk)].slice(0, args.limit).sort((a, b) => a.ts.localeCompare(b.ts));
		if (overlaid.length > rows.length) reads.gap("events", `${rows.length}-of-${overlaid.length}-shown`);
		const marked = overlaid.filter((row) => row.risk).length;
		return reads.done(columns, rows, events.length === 0 ? "No events are recorded for that session." : `${marked} of ${events.length} events touch a known risk.`);
	},
};

const BUDGET_RANK: Readonly<Record<string, number>> = { exceeded: 3, warn: 2, ok: 1 };

const loopBudgetVsVerdictFailures: Insight = {
	id: "loop-budget-vs-verdict-failures",
	title: "Loop budget state against failed verdicts",
	sources: ["graphs", "loop budget", "verdict graph"],
	requires: "surface",
	async run(ctx, args) {
		const columns = ["graph_id", "repo", "budget", "findings", "unsettled", "reviews", "failed_reviews", "failed_rate"];
		const reads = new Reads();
		const found = reads.take("graphs", await ctx.sources.graphs(args.repo, Math.min(args.limit, FAN_CAP + 1)));
		if (found === null) return reads.unavailable(columns);
		const nodes = reads.take("verdicts", await ctx.sources.verdicts());
		if (nodes === null) return reads.unavailable(columns);
		const graphs = capped(reads, "graphs", found, args.limit);
		const budgets = await mapBounded(graphs, async (graph) => ({ graph, budget: reads.take("loop-budget", await ctx.sources.loopBudget(graph.graph_id)) }));
		if (graphs.length > 0 && budgets.every(({ budget }) => budget === null)) return reads.unavailable(columns);
		const rows: Row[] = budgets.map(({ graph, budget }) => {
			const mine = nodes.filter((node) => node.graph_id === graph.graph_id);
			const findings = mine.filter((node) => node.node_kind === "finding");
			const reviews = mine.filter((node) => node.node_kind === "rereview");
			const failed = reviews.filter((node) => node.outcome === "unresolved").length;
			return {
				graph_id: graph.graph_id,
				repo: graph.repo,
				budget,
				findings: findings.length,
				unsettled: findings.filter((node) => node.status === "open" || node.status === "reopened").length,
				reviews: reviews.length,
				failed_reviews: failed,
				failed_rate: ratio(failed, reviews.length),
			};
		});
		rows.sort((a, b) => (BUDGET_RANK[String(b["budget"])] ?? 0) - (BUDGET_RANK[String(a["budget"])] ?? 0) || Number(b["failed_reviews"]) - Number(a["failed_reviews"]));
		const over = rows.filter((row) => row["budget"] === "warn" || row["budget"] === "exceeded");
		const failures = (set: readonly Row[]): number => set.reduce((sum, row) => sum + Number(row["failed_reviews"]), 0);
		return reads.done(columns, rows, `${over.length} of ${rows.length} loops are at warn or over budget, holding ${failures(over)} of ${failures(rows)} failed verdicts.`);
	},
};

export const BATCH6: readonly Insight[] = [
	docsGoldenCoverageMap,
	toolUsageVsLatency,
	embeddingStandbyParity,
	crossRepoCompensationOutcomes,
	steeringOutcomeComparison,
	projectHealthCard,
	sessionReplayRiskOverlay,
	loopBudgetVsVerdictFailures,
];
