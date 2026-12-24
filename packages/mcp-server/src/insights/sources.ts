/**
 * The data ports the insights compose, and their adapter over the Substrate service. Nothing here queries a store directly: each port
 * calls an existing service method under the caller's own surface, so repository and memory-scope grants are the ones the matching tool
 * applies. A plane that is off, unconfigured, slow or failing answers `{ ok: false, reason }`, never a thrown error.
 */
import { z } from "zod";
import type { Observation } from "../diff-risk.ts";
import { FLAGS, registeredNames } from "../flag-registry.ts";
import type { Pattern } from "../failure-modes.ts";
import type { PrecedentRow } from "../gate-precedent.ts";
import { canonicalMemoryScope } from "../memory-scope.ts";
import { redact } from "../redact.ts";
import type { Substrate, EventQueryInput, EventQueryResult } from "../service.ts";
import type { Forecast } from "../slo-forecast.ts";
import { MESSAGE_QUEUED_ACTION } from "../steering-messaging.ts";
import type { EventKind, Surface } from "../types.ts";
import type { VerdictNode } from "../verdict-graph.ts";
import type { Loaded, RecentMemoryReceipt } from "./types.ts";

/** The longest one source read may take before the insight goes on without it. */
export const SOURCE_TIMEOUT_MS = 5_000;

export interface InsightCaller {
	surface: Surface | null;
	isOperator: boolean;
}

export interface GraphRef {
	graph_id: string;
	repo: string;
}

export interface LoopFacts {
	convergence: string;
	cost_usd: number;
	tokens: number;
	/** Milliseconds since the loop's last transition; null before any. */
	idle_ms: number | null;
}

export interface HandoffFacts {
	handoff_id: string;
	from: string;
	to: string;
	ts: string;
}

export interface SteeringTrail {
	to_surface: string;
	to_session: string;
	queued_at: string;
	receipts: Array<{ kind: string; at: string }>;
}

export interface CourtCaseFacts {
	case_id: string;
	status: string;
	question: string;
	ruling: string | null;
}

export interface OpenQuestion {
	graph_id: string;
	severity: string;
	blocking: boolean;
	asked_at: string;
}

export interface LessonFacts {
	subject: string;
	text: string;
	scope: string;
}

export interface SkillFacts {
	name: string;
	proposed_by: string | null;
}

export interface LendFacts {
	owner: string;
	skill: string;
	borrower: string;
	granted_at: string;
}

/** A bounded window of ledger events. With repository scoping enforced, `repo` is required, as it is for `events_query`. */
export interface EventWindow {
	repo?: string | undefined;
	sessionId?: string | undefined;
	graphId?: string | undefined;
	kind?: EventKind | undefined;
	surface?: Surface | undefined;
	/** Only events whose payload carries this `action`. */
	action?: string | undefined;
	sinceMs?: number | undefined;
	/** Newest first, at most 500 (the default). */
	limit?: number | undefined;
}

/** One ledger event without its payload: only the named facts an insight reads. */
export interface EventFacts {
	ts: string;
	surface: Surface;
	kind: EventKind;
	session_id: string | null;
	graph_id: string | null;
	node_id: string | null;
	repo: string | null;
	summary: string;
	action: string | null;
	outcome: string | null;
	tool: string | null;
	duration_ms: number | null;
	/** The golden-set recall at 5 a `docs.canary` report carried. */
	recall5: number | null;
}

export interface NodeFacts {
	node_id: string;
	state: string | null;
	claimed_by: string | null;
	claim_session: string | null;
	claimed_at: string | null;
	lease_expires_at: string | null;
	lease_heartbeat_at: string | null;
}

export interface GraphNodes {
	nodes: NodeFacts[];
	edges: Array<{ from_node: string; to_node: string; kind: string }>;
}

export interface CrewPhaseFacts {
	node_id: string;
	loop: string;
	phase: string;
	state: string | null;
	holder: string | null;
	requires: string[];
	/** The surfaces that hold every required capability; null when the phase requires none. */
	eligible: string[] | null;
	/** One status per incoming seam: `met`, or why the handoff is not. */
	seams: Array<{ from_node: string; upstream_state: string | null; status: string }>;
}

export interface ProgrammeFacts {
	members: Array<{ graph_id: string; landed: boolean; ready: string[]; blocked: Array<{ node: string; blockers: string[] }>; waiting_on: string[] }>;
	/** Members in repositories the caller is not granted. */
	hidden: number;
}

export interface PhaseHistory {
	similar: number;
	worked: number;
	failed: number;
	scanned: number;
	median_usd: number | null;
}

export interface WorktreeFacts {
	path: string;
	repo: string;
	host: string;
	branch: string | null;
	dirty: boolean;
	ahead: number | null;
	behind: number | null;
	last_commit_at: string | null;
}

export interface LiveSessions {
	entries: Array<{ session_id: string; surface: string | null; repo: string | null; worktree_path: string | null; graph_id: string | null; node_id: string | null; held: boolean; files: string[] }>;
	conflicts: Array<{ worktree_path: string; file: string; session_ids: string[] }>;
}

export interface ObservatoryFacts {
	loops: number;
	by_convergence: Record<string, number>;
	convergence_rate: number | null;
	gate_pass_rate: number | null;
	cost_usd: number;
}

export interface DriftFacts {
	findings: Array<{ kind: string; severity: string; detail: string; graph_id: string | null; node_id: string | null; surface: string | null; session_id: string | null }>;
	/** Newest ledger activity per surface in the repository. */
	surfaces: Array<{ surface: string; last_ts: string }>;
}

export interface DeadLetterFacts {
	cause: string;
	attempts: number;
	last_reason: string;
	dead_at: string;
	session_id: string | null;
}

export interface CrossRepoFacts {
	key: string;
	status: string;
	created_at: string;
	updated_at: string;
	steps: Array<{ repo: string; state: string; detail: string | null }>;
}

export interface MemoryFacts {
	id: string;
	scope: string;
	repo: string | null;
	kind: string;
	subject: string | null;
	writer: string;
	created: string;
	needs_reverification: boolean;
}

export interface CorpusGapFacts {
	text: string | null;
	searches: number;
	last_seen: string;
	best: number | null;
}

export interface DocsDatasetFacts {
	dataset: string;
	newest_ingested_at: string | null;
	age_s: number | null;
	stale: boolean;
}

export interface ForgetPlanFacts {
	will_forget: number;
	left_alone: number;
	entries: Array<{ id: string; state: string; scope: string | null; kind: string | null; writer: string | null }>;
}

export interface BriefComposition {
	state: string;
	/** Sources that failed or missed the budget. */
	failed: string[];
	/** Each headed section of the rendered brief and its UTF-8 size. */
	sections: Array<{ heading: string; bytes: number }>;
}

export interface ConsumerLagFacts {
	surface: string;
	name: string;
	programme: string;
	state: string;
	lag_events: number | null;
	lag_seconds: number | null;
}

export interface PlaneFacts {
	plane: string;
	/** Null when the plane is not configured. */
	ok: boolean | null;
	breaker: string | null;
	last_error_at: number | null;
}

export interface WarehouseFacts {
	tables: Array<{ table: string; rows: number; newest_ingested_at: string | null }>;
	docs_stale: number;
	total_rows: number;
}

export interface RetentionFacts {
	rows: Array<{ kind: string; window_days: number; total: number; beyond_window: number; oldest_age_days: number | null; moves_share: number }>;
}

export interface LedgerJobFacts {
	anchor_lag_hours: number | null;
	uncovered_hours: number;
	more: boolean;
	newest_anchored_hour: string | null;
	last_archive_day: string | null;
}

export interface ScaleFacts {
	status: string;
	current: { vCPUs: number | null; memoryGB: number | null };
	p95: { vCPUs: number | null; memoryGB: number | null };
	suggested: { vCPUs: number; memoryGB: number } | null;
	samples: number;
}

/** Refusals counted since the server started. */
export interface DenialFacts {
	gate: "repo-scope" | "memory-scope";
	dimension: "reason" | "route";
	name: string;
	count: number;
}

export interface FlagFacts {
	name: string;
	plane: string;
	default: string;
	read_by: string;
	/** Whether the variable is set in this process; its value is never read out. */
	set: boolean;
	/** A rollout policy flag with promotion evidence. */
	policy: boolean;
	/** False for a `SUBSTRATE_` variable that is set but has no registry row. */
	registered: boolean;
}

export interface GoldenRowFacts {
	query: string;
	intent: string | null;
	/** The planes this question expects an answer from. */
	planes: string[];
}

export interface EmbeddingPlaneFacts {
	plane: string;
	configured: boolean;
	state: string;
	reason: string | null;
	model: string | null;
	dim: number | null;
	served: number;
	failures: number;
	latency_p95_ms: number | null;
}

export interface InsightSources {
	/** Why the caller may not read `repo`, or null. */
	repoRefusal(repo: string): Promise<string | null>;
	graphs(repo: string | undefined, limit: number): Promise<Loaded<GraphRef[]>>;
	loopHealth(graphId: string): Promise<Loaded<LoopFacts>>;
	/** The worst budget state of the loop: none, ok, warn or exceeded. */
	loopBudget(graphId: string): Promise<Loaded<string>>;
	verdicts(): Promise<Loaded<VerdictNode[]>>;
	diffRisk(): Promise<Loaded<Observation[]>>;
	failures(): Promise<Loaded<Pattern[]>>;
	precedents(): Promise<Loaded<PrecedentRow[]>>;
	sloBurn(): Promise<Loaded<Forecast>>;
	handoffs(graphId: string): Promise<Loaded<HandoffFacts[]>>;
	handoffAcks(graphId: string): Promise<Loaded<Array<{ handoff_id: string; ts: string }>>>;
	presence(): Promise<Loaded<Array<{ surface: string }>>>;
	steeringMessages(limit: number): Promise<Loaded<string[]>>;
	steeringTrail(directiveId: string): Promise<Loaded<SteeringTrail>>;
	/** Graph node events the session wrote at or after `since`, oldest first. */
	sessionNodeEvents(sessionId: string, since: string): Promise<Loaded<Array<{ ts: string; node: string }>>>;
	courtCases(scope: string): Promise<Loaded<CourtCaseFacts[]>>;
	openQuestions(): Promise<Loaded<OpenQuestion[]>>;
	/** The newest-ranked memory entry naming `ref` with its provenance chain, or null when none does. */
	memoryTrail(ref: string, repo: string | undefined): Promise<Loaded<{ id: string; hops: number; dangling: number } | null>>;
	lessons(): Promise<Loaded<LessonFacts[]>>;
	skills(): Promise<Loaded<SkillFacts[]>>;
	skillLends(): Promise<Loaded<LendFacts[]>>;
	events(window: EventWindow): Promise<Loaded<EventFacts[]>>;
	graphNodes(graphId: string): Promise<Loaded<GraphNodes>>;
	crew(graphId: string): Promise<Loaded<CrewPhaseFacts[]>>;
	programme(programmeId: string): Promise<Loaded<ProgrammeFacts>>;
	phaseHistory(graphId: string, nodeId: string): Promise<Loaded<PhaseHistory>>;
	observatory(repo: string | undefined): Promise<Loaded<ObservatoryFacts>>;
	drift(repo: string): Promise<Loaded<DriftFacts>>;
	worktrees(repo: string | undefined): Promise<Loaded<WorktreeFacts[]>>;
	liveSessions(repo: string | undefined): Promise<Loaded<LiveSessions>>;
	crossRepoOperations(limit: number): Promise<Loaded<CrossRepoFacts[]>>;
	recentMemory(limit: number): Promise<Loaded<MemoryFacts[]>>;
	corpusGaps(): Promise<Loaded<CorpusGapFacts[]>>;
	docsFreshness(): Promise<Loaded<DocsDatasetFacts[]>>;
	brief(repo: string, graphId: string | undefined): Promise<Loaded<BriefComposition>>;
	consumerLags(): Promise<Loaded<ConsumerLagFacts[]>>;
	// The ports below answer only an operator.
	deadLetters(limit: number): Promise<Loaded<DeadLetterFacts[]>>;
	forgetPlan(selector: { scope?: string | undefined; subject?: string | undefined }): Promise<Loaded<ForgetPlanFacts>>;
	memoryReceipts(limit: number): Promise<Loaded<RecentMemoryReceipt[]>>;
	outboxLag(): Promise<Loaded<{ pending: number; oldest_created_at: string | null; relay_drained: boolean }>>;
	planes(): Promise<Loaded<PlaneFacts[]>>;
	warehouse(): Promise<Loaded<WarehouseFacts>>;
	retentionPlan(): Promise<Loaded<RetentionFacts>>;
	ledgerJobs(): Promise<Loaded<LedgerJobFacts>>;
	scaleSuggestion(environmentId: string, serviceId: string): Promise<Loaded<ScaleFacts>>;
	denials(): Promise<Loaded<DenialFacts[]>>;
	tokenInventory(): Promise<Loaded<Array<{ surface: string; tokens: number; operator_tokens: number }>>>;
	flags(): Promise<Loaded<FlagFacts[]>>;
	goldenSet(): Promise<Loaded<GoldenRowFacts[]>>;
	embeddingPlanes(): Promise<Loaded<EmbeddingPlaneFacts[]>>;
}

/**
 * The service surface the adapter needs. Every read here either takes the caller's surface and applies its grants inside the
 * service, or is followed by a grant check in the port that calls it.
 */
export type InsightHost = Pick<
	Substrate,
	| "scopedRepoRefusal"
	| "scopedGraphRefusal"
	| "insightGraphs"
	| "insightVerdicts"
	| "insightDiffRisk"
	| "insightFailures"
	| "insightPrecedents"
	| "insightOpenQuestions"
	| "loopHealthReply"
	| "loopBudgetReply"
	| "sloBurnForecast"
	| "recentHandoffsForGraph"
	| "queryEvents"
	| "presenceWho"
	| "steeringReceipts"
	| "courtCases"
	| "searchMemoryPage"
	| "memoryReplyInGrant"
	| "memoryProvenance"
	| "insightLessons"
	| "listSkills"
	| "skillLendStatus"
	| "queryEventsFor"
	| "getGraph"
	| "crewStatus"
	| "programmeFrontierReply"
	| "phaseEntryReply"
	| "loopObservatoryReply"
	| "scopedDriftScan"
	| "listWorktrees"
	| "sessionRegistrySnapshot"
	| "insightCrossRepo"
	| "insightRecentMemory"
	| "corpusGaps"
	| "scopedDocsRefusal"
	| "evaluateDocsFreshness"
	| "scopedBriefRefusal"
	| "briefDetailed"
	| "consumerLagReply"
	| "listDeadLetters"
	| "memoryForgetPlan"
	| "insightMemoryReceipts"
	| "insightOutboxLag"
	| "health"
	| "warehouseCoverage"
	| "retentionPlanReply"
	| "ledgerJobs"
	| "railway"
	| "repoScopeStatus"
	| "memoryScopeStatus"
	| "insightTokenInventory"
	| "insightGoldenSet"
	| "insightEmbeddingPlanes"
>;

interface Reply {
	status: number;
	body: Record<string, unknown>;
}

const healthBody = z.object({
	convergence: z.string(),
	totals: z.object({ idle_ms: z.number().nullable() }),
	spend: z.object({ input_tokens: z.number(), output_tokens: z.number(), cost_usd: z.number() }),
});
const budgetBody = z.object({ budgets: z.array(z.object({ state: z.string() })) });
const presenceBody = z.object({ holders: z.array(z.object({ surface: z.string().nullable() })) });
const trailBody = z.object({
	receipt: z.object({ repo: z.string(), to_surface: z.string(), to_session: z.string(), queued_at: z.string(), receipts: z.array(z.object({ kind: z.string(), at: z.string() })) }),
});
const courtBody = z.object({
	cases: z.array(z.object({ case_id: z.string(), status: z.string(), question: z.string(), ruling: z.object({ outcome: z.string() }).nullable() })),
});
const lendBody = z.object({ grants: z.array(z.object({ owner: z.string(), skill: z.string(), borrower: z.string(), granted_at: z.string() })) });

const strings = z.array(z.string());
const crewBody = z.object({
	phases: z.array(
		z.object({
			node_id: z.string(),
			loop: z.string(),
			phase: z.string(),
			state: z.string().nullable(),
			holder: z.object({ surface: z.string() }).nullable(),
			requires: strings,
			eligible: strings.nullable(),
			seams: z.array(z.object({ from_node: z.string(), upstream_state: z.string().nullable(), status: z.string() })),
		}),
	),
});
const programmeBody = z.object({
	members: z.array(z.object({ graph_id: z.string(), landed: z.boolean(), ready: strings, blocked: z.array(z.object({ node: z.string(), blockers: strings })), waiting_on: strings })),
	hidden: z.number(),
	truncated_members: z.boolean(),
});
const phaseBody = z.object({
	similar: z.array(z.unknown()),
	worked: z.array(z.unknown()),
	failed: z.array(z.unknown()),
	cost: z.object({ median_usd: z.number() }).nullable(),
	scanned: z.number(),
});
const observatoryBody = z.object({
	loops: z.number(),
	by_convergence: z.record(z.string(), z.number()),
	convergence_rate: z.number().nullable(),
	gate_pass_rate: z.number().nullable(),
	spend: z.object({ cost_usd: z.number() }),
	skipped: z.number(),
});
const forgetBody = z.object({
	will_forget: z.number(),
	left_alone: z.number(),
	entries: z.array(z.object({ id: z.string(), state: z.string(), scope: z.string().nullable(), kind: z.string().nullable(), writer: z.string().nullable() })),
});
const lagBody = z.object({
	consumers: z.array(z.object({ surface: z.string(), name: z.string(), programme: z.string(), state: z.string(), lag_events: z.number().nullable(), lag_seconds: z.number().nullable() })),
});
const retentionBody = z.object({
	rows: z.array(z.object({ kind: z.string(), window_days: z.number(), total: z.number(), beyond_window: z.number(), oldest_age_days: z.number().nullable(), moves_share: z.number() })),
});
const counts = z.record(z.string(), z.number());
const denialBody = z.object({ refusals: z.object({ byReason: counts, byRoute: counts }) });

/** The most rows one port asks a store for. */
const PORT_ROWS = 500;

const bounds = (limit: number, most: number = PORT_ROWS): number => Math.max(1, Math.min(limit, most));

function factsOf(event: EventQueryResult["events"][number]): EventFacts {
	const { ts, surface, kind, session_id, graph_id, node_id, repo, summary, payload } = event;
	const text = (value: unknown): string | null => (typeof value === "string" ? value : null);
	const number = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
	return {
		ts,
		surface,
		kind,
		session_id,
		graph_id,
		node_id,
		repo,
		summary,
		action: text(payload?.["action"]),
		outcome: text(payload?.["outcome"]) ?? text(payload?.["status"]),
		tool: text(payload?.["tool"]),
		duration_ms: number(payload?.["duration_ms"]),
		recall5: number(payload?.["golden_recall5"]),
	};
}

/** The bytes of each `#`-headed section of a rendered brief. */
function sectionSizes(text: string): BriefComposition["sections"] {
	const sections: BriefComposition["sections"] = [];
	for (const block of text.split(/^(?=#{1,3} )/m)) {
		const heading = /^#{1,3} (.*)/.exec(block)?.[1];
		if (heading !== undefined) sections.push({ heading, bytes: Buffer.byteLength(block) });
	}
	return sections;
}

/** The registry rows, and the `SUBSTRATE_` variables set without one. Only presence is read from the environment. */
function flagFacts(env: Readonly<Record<string, string | undefined>>): FlagFacts[] {
	const known = registeredNames();
	const rows: FlagFacts[] = FLAGS.map((flag) => ({ name: flag.name, plane: flag.plane, default: flag.default, read_by: flag.readBy, set: env[flag.name] !== undefined, policy: flag.policy !== undefined, registered: true }));
	for (const name of Object.keys(env)) {
		if (name.startsWith("SUBSTRATE_") && !known.has(name)) rows.push({ name, plane: "unknown", default: "unknown", read_by: "unknown", set: true, policy: false, registered: false });
	}
	return rows;
}

function fromReply<T>(reply: Reply, schema: z.ZodType<T>): Loaded<T> {
	if (reply.status !== 200) {
		const reason = reply.body["error"] ?? reply.body["reason"];
		return { ok: false, reason: typeof reason === "string" ? reason : `status-${reply.status}` };
	}
	const parsed = schema.safeParse(reply.body);
	return parsed.success ? { ok: true, data: parsed.data } : { ok: false, reason: "unreadable-reply" };
}

/**
 * Runs one read under {@link SOURCE_TIMEOUT_MS}; a throw or a timeout is a typed absence. The race does not cancel a request already
 * in flight (the store clients bound their own), but `read` gets a signal that aborts on this timeout or on `deadline`, so a read
 * made of several requests starts no further one. A thrown message is redacted before it becomes a reason.
 */
export async function settle<T>(read: (stop: AbortSignal) => Promise<Loaded<T>>, timeoutMs: number = SOURCE_TIMEOUT_MS, deadline?: AbortSignal): Promise<Loaded<T>> {
	const expired = new AbortController();
	const stop = deadline === undefined ? expired.signal : AbortSignal.any([deadline, expired.signal]);
	let timer: ReturnType<typeof setTimeout> | undefined;
	const late = new Promise<Loaded<T>>((resolve) => {
		timer = setTimeout(() => {
			expired.abort();
			resolve({ ok: false, reason: "timeout" });
		}, timeoutMs);
	});
	try {
		return await Promise.race([read(stop), late]);
	} catch (cause) {
		if (stop.aborted) return { ok: false, reason: "timeout" };
		return { ok: false, reason: redact(cause instanceof Error ? cause.message : String(cause)).slice(0, 120) };
	} finally {
		clearTimeout(timer);
	}
}

/** Whether `text` names the verdict ref `ref` as a whole token: `F-1` is not named by `F-10` or `F-1.2`. */
export function namesRef(text: string, ref: string): boolean {
	return new RegExp(`(?<![\\w-])${ref.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-]|[./:#]\\w)`).test(text);
}

/** `deadline` aborts when the run has answered: a port called after that starts no read. */
export function substrateSources(host: InsightHost, caller: InsightCaller & { surface: Surface }, deadline?: AbortSignal): InsightSources {
	const { surface } = caller;
	const who = { surface };
	const bounded = <T>(read: (stop: AbortSignal) => Promise<Loaded<T>>): Promise<Loaded<T>> => (deadline?.aborted === true ? Promise.resolve({ ok: false, reason: "timeout" }) : settle(read, SOURCE_TIMEOUT_MS, deadline));
	const events = async (query: EventQueryInput): Promise<Loaded<EventQueryResult>> => {
		const result = await host.queryEvents({ ...query, include_payload: true });
		if (result.error !== undefined) return { ok: false, reason: "ledger-unavailable" };
		return { ok: true, data: result, ...(result.truncated ? { partial: "window-full" } : {}) };
	};
	/** A port only an operator may read; the insights using one also declare `requires: "operator"`. */
	const operator = <T>(read: () => Promise<Loaded<T>>): Promise<Loaded<T>> => (caller.isOperator ? bounded(read) : Promise.resolve({ ok: false, reason: "operator-required" }));
	return {
		repoRefusal: async (repo) => ((await host.scopedRepoRefusal("insight_run", surface, repo, true)) === null ? null : "repo-not-granted"),
		graphs: (repo, limit) => bounded(() => host.insightGraphs(surface, 30, limit, repo)),
		loopHealth: (graphId) =>
			bounded(async () => {
				const read = fromReply(await host.loopHealthReply(who, { graph_id: graphId }), healthBody);
				if (!read.ok) return read;
				const { convergence, totals, spend } = read.data;
				return { ok: true, data: { convergence, cost_usd: spend.cost_usd, tokens: spend.input_tokens + spend.output_tokens, idle_ms: totals.idle_ms } };
			}),
		loopBudget: (graphId) =>
			bounded(async () => {
				const read = fromReply(await host.loopBudgetReply(who, { graph_id: graphId }), budgetBody);
				if (!read.ok) return read;
				const states = new Set(read.data.budgets.map((budget) => budget.state));
				return { ok: true, data: ["exceeded", "warn", "ok"].find((state) => states.has(state)) ?? "none" };
			}),
		verdicts: () => bounded(() => host.insightVerdicts(surface)),
		diffRisk: () => bounded(() => host.insightDiffRisk(surface)),
		failures: () => bounded(() => host.insightFailures(surface)),
		precedents: () => bounded(() => host.insightPrecedents(surface)),
		sloBurn: () =>
			bounded(async () => {
				const forecast = await host.sloBurnForecast({ objective: 0.99, windowMs: 30 * 86_400_000 });
				return forecast.state === "unavailable" ? { ok: false, reason: "clickhouse-unavailable" } : { ok: true, data: forecast };
			}),
		handoffs: (graphId) =>
			bounded(async (stop) => {
				if ((await host.scopedGraphRefusal("insight_run", surface, graphId)) !== null) return { ok: false, reason: "repo-not-granted" };
				stop.throwIfAborted();
				const read = await host.recentHandoffsForGraph(graphId);
				if (!read.ok) return { ok: false, reason: "ledger-unavailable" };
				const data = read.entries.flatMap(({ packet, verdict }) => (verdict.ok ? [{ handoff_id: packet.handoff_id, from: packet.from.surface, to: packet.to.surface, ts: packet.ts }] : []));
				return { ok: true, data, ...(read.cut ? { partial: "window-full" } : {}) };
			}),
		handoffAcks: (graphId) =>
			bounded(async (stop) => {
				if ((await host.scopedGraphRefusal("insight_run", surface, graphId)) !== null) return { ok: false, reason: "repo-not-granted" };
				stop.throwIfAborted();
				const read = await events({ graph_id: graphId, kind: "note", order: "desc", limit: 200 });
				if (!read.ok) return read;
				const data = read.data.events.flatMap((event) => {
					const id = event.payload?.["action"] === "handoff.ack" ? event.payload["handoff_id"] : undefined;
					return typeof id === "string" ? [{ handoff_id: id, ts: event.ts }] : [];
				});
				return { ...read, data };
			}),
		presence: () =>
			bounded(async () => {
				const read = fromReply(await host.presenceWho(surface, {}), presenceBody);
				if (!read.ok) return read;
				return { ok: true, data: read.data.holders.flatMap((holder) => (holder.surface === null ? [] : [{ surface: holder.surface }])) };
			}),
		steeringMessages: (limit) =>
			bounded(async () => {
				// The ledger filters no action by text, so the newest notes are read and the queued messages picked out.
				const read = await events({ kind: "note", order: "desc", limit: 500 });
				if (!read.ok) return read;
				const data = read.data.events.flatMap((event) => (event.payload?.["action"] === MESSAGE_QUEUED_ACTION && event.session_id?.startsWith("steering-msg:") === true ? [event.session_id.slice("steering-msg:".length)] : []));
				return { ...read, data: data.slice(0, limit) };
			}),
		steeringTrail: (directiveId) =>
			bounded(async (stop) => {
				const read = fromReply(await host.steeringReceipts(caller, { directive_id: directiveId }), trailBody);
				if (!read.ok) return read;
				stop.throwIfAborted();
				const { repo, ...trail } = read.data.receipt;
				if ((await host.scopedRepoRefusal("insight_run", surface, repo, true)) !== null) return { ok: false, reason: "repo-not-granted" }; // `surface` is never null here: runInsight refuses an unauthenticated caller before any port is built.
				return { ok: true, data: trail };
			}),
		sessionNodeEvents: (sessionId, since) =>
			bounded(async (stop) => {
				const read = await events({ session_id: sessionId, since, order: "asc", limit: 100 });
				if (!read.ok) return read;
				const granted = new Map<string, boolean>();
				const data: Array<{ ts: string; node: string }> = [];
				for (const event of read.data.events) {
					if (!event.graph_id || !event.node_id) continue;
					let allowed = granted.get(event.graph_id);
					if (allowed === undefined) {
						stop.throwIfAborted();
						allowed = (await host.scopedGraphRefusal("insight_run", surface, event.graph_id)) === null;
						granted.set(event.graph_id, allowed);
					}
					if (allowed) data.push({ ts: event.ts, node: `${event.graph_id}/${event.node_id}` });
				}
				return { ...read, data };
			}),
		courtCases: (scope) =>
			bounded(async (stop) => {
				// The court applies only the memory-scope gate, so a scope naming a repository or a graph also needs that repository granted.
				const named = canonicalMemoryScope(scope) ?? "";
				const refused =
					(named.startsWith("repo:") && (await host.scopedRepoRefusal("insight_run", surface, named.slice("repo:".length), true)) !== null) ||
					(named.startsWith("graph:") && (await host.scopedGraphRefusal("insight_run", surface, named.slice("graph:".length))) !== null);
				if (refused) return { ok: false, reason: "repo-not-granted" };
				stop.throwIfAborted();
				const read = fromReply(await host.courtCases(surface, { scope }), courtBody);
				if (!read.ok) return read;
				return { ok: true, data: read.data.cases.map((found) => ({ case_id: found.case_id, status: found.status, question: found.question, ruling: found.ruling?.outcome ?? null })) };
			}),
		openQuestions: () => bounded(() => host.insightOpenQuestions(surface)),
		memoryTrail: (ref, repo) =>
			bounded(async (stop) => {
				// A text search ranks loosely, so only an entry that names the ref is attributed to it.
				const page = await host.searchMemoryPage({ query: ref, limit: 10, ...(repo === undefined ? {} : { repo }) }, surface);
				stop.throwIfAborted();
				const entry = (await host.memoryReplyInGrant(page, surface)).entries.find((found) => namesRef(`${found.subject ?? ""}\n${found.text}`, ref));
				if (entry === undefined) return page.degraded ? { ok: false, reason: page.reason ?? "memory-degraded" } : { ok: true, data: null };
				stop.throwIfAborted();
				// `isOperator` is what the transport established for this request or MCP connection; no argument sets it.
				const trail = await host.memoryProvenance(entry.id, { surface, repo: entry.repo ?? repo, isOperator: caller.isOperator });
				return { ok: true, data: { id: entry.id, hops: trail.chain.length, dangling: trail.dangling.length } };
			}),
		lessons: () =>
			bounded(async () => {
				const read = await host.insightLessons(surface);
				return read.ok ? { ok: true, data: read.data.map((entry) => ({ subject: entry.subject ?? "", text: entry.text, scope: entry.scope })) } : read;
			}),
		skills: () =>
			bounded(async () => {
				const list = await host.listSkills({ state: "approved" }, caller);
				return { ok: true, data: list.skills.map((skill) => ({ name: skill.name, proposed_by: skill.proposed_by })), ...(list.truncated ? { partial: "list-truncated" } : {}) };
			}),
		skillLends: () => bounded(async () => {
			const read = fromReply(host.skillLendStatus(caller.isOperator), lendBody);
			return read.ok ? { ok: true, data: read.data.grants } : read;
		}),
		events: (window) =>
			bounded(async () => {
				const read = await host.queryEventsFor(
					{
						repo: window.repo,
						session_id: window.sessionId,
						graph_id: window.graphId,
						kind: window.kind,
						surface: window.surface,
						...(window.action === undefined ? {} : { payload_key: "action", payload_value: window.action }),
						...(window.sinceMs === undefined ? {} : { since: new Date(window.sinceMs).toISOString() }),
						limit: bounds(window.limit ?? PORT_ROWS),
						order: "desc",
						include_payload: true,
					},
					surface,
				);
				if (!read.ok) return { ok: false, reason: read.body.error };
				if (read.result.error !== undefined) return { ok: false, reason: "ledger-unavailable" };
				return { ok: true, data: read.result.events.map(factsOf), ...(read.result.truncated ? { partial: "window-full" } : {}) };
			}),
		graphNodes: (graphId) =>
			bounded(async (stop) => {
				if ((await host.scopedGraphRefusal("insight_run", surface, graphId)) !== null) return { ok: false, reason: "repo-not-granted" };
				stop.throwIfAborted();
				const graph = await host.getGraph(graphId, surface);
				if (!graph) return { ok: false, reason: "not-found" };
				return {
					ok: true,
					data: {
						nodes: graph.nodes.map(({ node_id, state, claimed_by, claim_session, claimed_at, lease_expires_at, lease_heartbeat_at }) => ({ node_id, state, claimed_by, claim_session, claimed_at, lease_expires_at, lease_heartbeat_at })),
						edges: graph.edges.map(({ from_node, to_node, kind }) => ({ from_node, to_node, kind })),
					},
				};
			}),
		crew: (graphId) =>
			bounded(async () => {
				const read = fromReply(await host.crewStatus(surface, { graph_id: graphId }), crewBody);
				return read.ok ? { ok: true, data: read.data.phases.map(({ holder, ...phase }) => ({ ...phase, holder: holder?.surface ?? null })) } : read;
			}),
		programme: (programmeId) =>
			bounded(async () => {
				const read = fromReply(await host.programmeFrontierReply(who, { programme_id: programmeId }), programmeBody);
				if (!read.ok) return read;
				const { members, hidden, truncated_members } = read.data;
				return { ok: true, data: { members, hidden }, ...(truncated_members ? { partial: "members-truncated" } : {}) };
			}),
		phaseHistory: (graphId, nodeId) =>
			bounded(async () => {
				const read = fromReply(await host.phaseEntryReply(who, { graph_id: graphId, node_id: nodeId }), phaseBody);
				if (!read.ok) return read;
				const { similar, worked, failed, cost, scanned } = read.data;
				return { ok: true, data: { similar: similar.length, worked: worked.length, failed: failed.length, scanned, median_usd: cost?.median_usd ?? null } };
			}),
		observatory: (repo) =>
			bounded(async () => {
				const read = fromReply(await host.loopObservatoryReply(who, { limit: 50, ...(repo === undefined ? {} : { repo }) }), observatoryBody);
				if (!read.ok) return read;
				const { loops, by_convergence, convergence_rate, gate_pass_rate, spend, skipped } = read.data;
				return { ok: true, data: { loops, by_convergence, convergence_rate, gate_pass_rate, cost_usd: spend.cost_usd }, ...(skipped > 0 ? { partial: `${skipped}-loops-skipped` } : {}) };
			}),
		drift: (repo) =>
			bounded(async () => {
				// No path or git tip: the scan compares the ledger with the claims and reads no checkout.
				const read = await host.scopedDriftScan({ repo }, surface);
				if (!read.ok) return { ok: false, reason: read.body.error };
				const { findings, ledger, unavailable } = read.report;
				const missing = unavailable.filter((source) => !source.startsWith("git"));
				return {
					ok: true,
					data: {
						findings: findings.map((found) => ({ kind: found.kind, severity: found.severity, detail: found.detail, graph_id: found.graph_id ?? null, node_id: found.node_id ?? null, surface: found.surface ?? null, session_id: found.session_id ?? null })),
						surfaces: ledger.surfaces.map(({ surface: from, last_ts }) => ({ surface: from, last_ts })),
					},
					...(missing.length > 0 ? { partial: missing.join(", ") } : {}),
				};
			}),
		worktrees: (repo) =>
			bounded(async () => {
				const read = await host.listWorktrees({ repo: repo ?? null, host: null, state: "all", limit: 200 }, surface);
				if (!read.ok) return { ok: false, reason: read.body.error };
				const data = read.worktrees.map(({ path, repo: of, host: on, branch, dirty, ahead, behind, last_commit_at }) => ({ path, repo: of, host: on, branch, dirty, ahead, behind, last_commit_at }));
				return { ok: true, data, ...(read.truncated ? { partial: "list-truncated" } : {}) };
			}),
		liveSessions: (repo) =>
			bounded(async () => {
				const read = await host.sessionRegistrySnapshot({ repo: repo ?? null }, surface);
				if (!read.ok) return { ok: false, reason: read.body.error };
				const { entries, conflicts, degraded } = read.snapshot;
				return {
					ok: true,
					data: {
						entries: entries.map((entry) => ({ session_id: entry.session_id, surface: entry.surface, repo: entry.repo, worktree_path: entry.worktree_path, graph_id: entry.graph_id, node_id: entry.node_id, held: entry.lease_state === "held", files: [...entry.files] })),
						conflicts: conflicts.map((conflict) => ({ worktree_path: conflict.worktree_path, file: conflict.file, session_ids: [...conflict.session_ids] })),
					},
					...(degraded ? { partial: "registry-degraded" } : {}),
				};
			}),
		crossRepoOperations: (limit) =>
			bounded(async () => {
				const read = await host.insightCrossRepo(surface, bounds(limit, 50));
				if (!read.ok) return read;
				return { ...read, data: read.data.map((operation) => ({ key: operation.key, status: operation.status, created_at: operation.createdAt, updated_at: operation.updatedAt, steps: operation.steps.map((step) => ({ repo: step.repo, state: step.state, detail: step.detail })) })) };
			}),
		recentMemory: (limit) =>
			bounded(async () => {
				const read = await host.insightRecentMemory(surface, bounds(limit));
				if (!read.ok) return read;
				return { ...read, data: read.data.map((entry) => ({ id: entry.id, scope: entry.scope, repo: entry.repo ?? null, kind: entry.kind, subject: entry.subject ?? null, writer: entry.writer, created: entry.created, needs_reverification: entry.needs_reverification })) };
			}),
		corpusGaps: () =>
			bounded(async () => {
				const reply = await host.corpusGaps(null, surface);
				if (!reply.ok) return { ok: false, reason: `status-${reply.status}` };
				const data = reply.body.gaps.map((gap) => ({ text: gap.text, searches: gap.searches, last_seen: gap.lastSeen, best: gap.best }));
				return { ok: true, data, ...(reply.body.truncated ? { partial: "list-truncated" } : {}) };
			}),
		docsFreshness: () =>
			bounded(async (stop) => {
				if ((await host.scopedDocsRefusal("insight_run", surface)) !== null) return { ok: false, reason: "repo-not-granted" };
				stop.throwIfAborted();
				const rows = await host.evaluateDocsFreshness();
				return { ok: true, data: rows.map((row) => ({ dataset: row.dataset, newest_ingested_at: row.newest_ingested_at, age_s: row.freshness_seconds, stale: row.stale })) };
			}),
		brief: (repo, graphId) =>
			bounded(async (stop) => {
				const request = { surface, repo, ...(graphId === undefined ? {} : { graph_id: graphId }) };
				if ((await host.scopedBriefRefusal(surface, request)) !== null) return { ok: false, reason: "repo-not-granted" };
				stop.throwIfAborted();
				const detail = await host.briefDetailed(request, undefined, surface);
				return { ok: true, data: { state: detail.state, failed: [...detail.failed], sections: sectionSizes(detail.text) } };
			}),
		consumerLags: () =>
			bounded(async () => {
				const read = fromReply(await host.consumerLagReply(caller, {}), lagBody);
				return read.ok ? { ok: true, data: read.data.consumers } : read;
			}),
		deadLetters: (limit) =>
			operator(async () => {
				const list = host.listDeadLetters({ limit: bounds(limit) });
				const data = list.dead_letters.map((letter) => ({ cause: letter.cause, attempts: letter.attempts, last_reason: letter.last_reason, dead_at: new Date(letter.dead_at).toISOString(), session_id: letter.session_id }));
				return { ok: true, data, ...(list.count > data.length ? { partial: `${data.length}-of-${list.count}` } : {}) };
			}),
		forgetPlan: (selector) =>
			operator(async () => {
				const read = fromReply(await host.memoryForgetPlan(surface, caller.isOperator, selector), forgetBody);
				return read.ok ? { ok: true, data: read.data } : read;
			}),
		memoryReceipts: (limit) => operator(() => host.insightMemoryReceipts(bounds(limit))),
		outboxLag: () =>
			operator(async () => {
				const read = await host.insightOutboxLag();
				return read.ok ? { ok: true, data: { pending: read.data.pending, oldest_created_at: read.data.oldestCreatedAt, relay_drained: read.data.relayDrained } } : read;
			}),
		planes: () =>
			operator(async () => {
				const health = await host.health({ greptimeTimeoutMs: 1_000 });
				const data = Object.entries(health.planes).map(([plane, state]) => ({ plane, ok: state.ok, breaker: state.breaker?.state ?? null, last_error_at: state.lastErrorAt }));
				return { ok: true, data: [{ plane: "index", ok: health.index, breaker: null, last_error_at: null }, { plane: "ledger", ok: health.greptime, breaker: null, last_error_at: null }, ...data] };
			}),
		warehouse: () =>
			operator(async () => {
				const read = await host.warehouseCoverage();
				if (read.state !== "ok") return { ok: false, reason: `warehouse-${read.state}` };
				const tables = read.tables.map((table) => ({ table: table.table, rows: table.rows, newest_ingested_at: table.newestIngestedAt }));
				return { ok: true, data: { tables, docs_stale: read.docsStale, total_rows: read.totalRows } };
			}),
		retentionPlan: () =>
			operator(async () => {
				const read = fromReply(await host.retentionPlanReply(caller.isOperator), retentionBody);
				return read.ok ? { ok: true, data: read.data } : read;
			}),
		ledgerJobs: () =>
			operator(async () => {
				const { ledger, reason } = await host.ledgerJobs();
				if (ledger === null) return { ok: false, reason: reason ?? "ledger-unavailable" };
				return { ok: true, data: { anchor_lag_hours: ledger.anchorLagHours, uncovered_hours: ledger.uncoveredHours, more: ledger.more, newest_anchored_hour: ledger.newestAnchoredHour, last_archive_day: ledger.lastArchiveDay } };
			}),
		scaleSuggestion: (environmentId, serviceId) =>
			operator(async () => {
				const { status, current, p95, suggested, samples } = await host.railway.suggestScale({ environmentId, serviceId });
				return { ok: true, data: { status, current, p95, suggested, samples } };
			}),
		denials: () =>
			operator(async () => {
				const gates = [
					["repo-scope", fromReply(host.repoScopeStatus(surface, caller.isOperator), denialBody)],
					["memory-scope", fromReply(host.memoryScopeStatus(surface, caller.isOperator), denialBody)],
				] as const;
				const data: DenialFacts[] = [];
				for (const [gate, read] of gates) {
					if (!read.ok) return read;
					for (const [dimension, tally] of [["reason", read.data.refusals.byReason], ["route", read.data.refusals.byRoute]] as const) {
						for (const [name, count] of Object.entries(tally)) data.push({ gate, dimension, name, count });
					}
				}
				return { ok: true, data };
			}),
		tokenInventory: () => operator(async () => ({ ok: true, data: host.insightTokenInventory() })),
		flags: () => operator(async () => ({ ok: true, data: flagFacts(process.env) })),
		goldenSet: () =>
			operator(async () => {
				const read = host.insightGoldenSet();
				return read.ok ? { ok: true, data: read.data.rows.map((row) => ({ query: row.query, intent: row.intent ?? null, planes: Object.keys(row.expected) })) } : read;
			}),
		embeddingPlanes: () =>
			operator(async () => ({
				ok: true,
				data: host.insightEmbeddingPlanes().map((plane) => ({ plane: plane.plane, configured: plane.configured, state: plane.state, reason: plane.reason, model: plane.model, dim: plane.dim, served: plane.stats.served, failures: plane.stats.failures, latency_p95_ms: plane.stats.latencyP95Ms })),
			})),
	};
}
