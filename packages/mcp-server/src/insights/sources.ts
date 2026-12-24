/**
 * The data ports the insights compose, and their adapter over the Substrate service. Nothing here queries a store directly: each port
 * calls an existing service method under the caller's own surface, so repository and memory-scope grants are the ones the matching tool
 * applies. A plane that is off, unconfigured, slow or failing answers `{ ok: false, reason }`, never a thrown error.
 */
import { z } from "zod";
import type { Observation } from "../diff-risk.ts";
import type { Pattern } from "../failure-modes.ts";
import type { PrecedentRow } from "../gate-precedent.ts";
import { canonicalMemoryScope } from "../memory-scope.ts";
import { redact } from "../redact.ts";
import type { Substrate, EventQueryInput, EventQueryResult } from "../service.ts";
import type { Forecast } from "../slo-forecast.ts";
import { MESSAGE_QUEUED_ACTION } from "../steering-messaging.ts";
import type { Surface } from "../types.ts";
import type { VerdictNode } from "../verdict-graph.ts";
import type { Loaded } from "./types.ts";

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
	};
}
