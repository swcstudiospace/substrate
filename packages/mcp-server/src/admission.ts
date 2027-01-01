/**
 * Per-surface admission budgets (uplift-3 N3, Build Plan C8).
 *
 * One token bucket per authenticated surface × class, kept in the cache plane
 * under `substrate:v1:budget:<surface>:<class>` and stepped by one atomic Lua
 * `EVAL` (refill, check, debit, `PEXPIRE`). The classes are `read`, `write`
 * and `coordination`, and the third exists for one reason: a heartbeat or a
 * release must never queue behind a storm of briefs, because a lease that
 * lapses while its holder is throttled is a lease the holder loses.
 *
 * What this module decides and what it does not:
 *
 *   - **Identity is the bearer's surface.** A body-claimed `surface` is never the
 *     bucket: a caller could otherwise spend another surface's budget by naming
 *     it. Accepted untokened callers on the bridge share one `anonymous` bucket.
 *   - **The cache failing is not a refusal.** Cache off, cooldown, timeout, a
 *     malformed reply — every one admits the request and counts a `bypass`. So does
 *     a breaker refusal, unless its class is `fail-closed` (`AdmissionBreakerPolicy`).
 *     Admission control bounds load on the planes; it must not become a way for
 *     the cache plane to fail every other plane's callers.
 *   - **Shadow first.** `shadow` evaluates and records `shadow_limited` and never
 *     refuses, so the budgets are tuned from the metric before `enforce` turns a
 *     wrong number into a 429. `off` skips the eval entirely.
 *   - **Time comes from the process.** `now_ms` is an argument, not
 *     `redis.call('TIME')`, so the bucket is deterministic under a fake clock and
 *     the TS reference below and the Lua text decide the same way.
 *
 * `bucketStep` is the reference the Lua mirrors line for line; `admission.test.ts`
 * drives both through a fake `EVAL`, and the orchestrator's smoke runs the Lua
 * against a real redis. Keep them in step.
 */
import { ADMISSION_CLASSES, type AdmissionClass, type AdmissionDecision } from "@substrate/observability";
import { CACHE_PREFIX, type ScriptOutcome } from "./cache.ts";
import { INSIGHT_ROUTE, routeKey } from "./insights/route.ts";
import { ANONYMOUS_SURFACE, type Surface } from "./types.ts";

export type AdmissionMode = "off" | "shadow" | "enforce";
export const ADMISSION_MODES: readonly AdmissionMode[] = ["off", "shadow", "enforce"];

/** Tokens per second and the most a bucket holds. `rps` > 0, `burst` ≥ 1. */
export interface BucketLimit {
	rps: number;
	burst: number;
}

/**
 * What a decision does when the cache plane's breaker refuses the bucket step. `fail-open` admits and counts a `bypass`
 * (the default: the budgets always did that); `fail-closed` refuses it.
 */
export type AdmissionBreakerPolicy = "fail-open" | "fail-closed";
export const ADMISSION_BREAKER_POLICIES: readonly AdmissionBreakerPolicy[] = ["fail-open", "fail-closed"];
/** Every class fail-open: an open breaker admits, as it always has. */
export const DEFAULT_ADMISSION_BREAKER_POLICY: Readonly<Record<AdmissionClass, AdmissionBreakerPolicy>> = { read: "fail-open", write: "fail-open", coordination: "fail-open" };

/** From `SUBSTRATE_BUDGETS` and `SUBSTRATE_BUDGET_*`; parsed in `config.ts`. */
export interface AdmissionSettings {
	mode: AdmissionMode;
	/** The default limit per class, for every surface without an override. */
	classes: Record<AdmissionClass, BucketLimit>;
	/** Every class of the shared `anonymous` bucket. */
	anonymous: BucketLimit;
	/** What an open cache breaker does to each class (`SUBSTRATE_BUDGET_<CLASS>_BREAKER`). */
	breakerPolicy: Record<AdmissionClass, AdmissionBreakerPolicy>;
	/** `SUBSTRATE_BUDGET_<SURFACE>_<CLASS>_RPS|_BURST`, by surface then class. */
	overrides: Partial<Record<Surface, Partial<Record<AdmissionClass, BucketLimit>>>>;
}

/** The bucket identity of an untokened caller the bridge accepted. */
export const ANONYMOUS_IDENTITY = "anonymous";

export function budgetKey(identity: string, klass: AdmissionClass): string {
	return `${CACHE_PREFIX}:budget:${identity}:${klass}`;
}

/**
 * The atomic bucket step. `KEYS[1]` is the bucket; `ARGV` is `rps`, `burst`,
 * `now_ms`, `cost`. Replies `{allowed, tokens_left, retry_after_ms}` as
 * integers: `tokens_left` floored, `retry_after_ms` the wait until `cost` tokens
 * have refilled (0 when allowed). The TTL is the time an empty bucket takes to
 * refill to `burst`, never under one second, so a counter never outlives the
 * state it carries and an idle surface costs no key.
 *
 * A `cost` above `burst` is never admitted: the bucket cannot hold that many
 * tokens at once. The reply's wait is the time to refill `cost` anyway, so a
 * caller that retries learns the same answer; split the batch instead.
 */
export const BUDGET_SCRIPT = `local rps = tonumber(ARGV[1])
local burst = tonumber(ARGV[2])
local now = tonumber(ARGV[3])
local cost = tonumber(ARGV[4])
local state = redis.call('HMGET', KEYS[1], 't', 'at')
local tokens = tonumber(state[1])
local at = tonumber(state[2])
if tokens == nil or at == nil then
  tokens = burst
  at = now
end
local elapsed = now - at
if elapsed < 0 then elapsed = 0 end
tokens = math.min(burst, tokens + elapsed * rps / 1000)
local allowed = 0
local retry = 0
if tokens >= cost then
  tokens = tokens - cost
  allowed = 1
else
  retry = math.ceil((cost - tokens) * 1000 / rps)
end
local ttl = math.max(1000, math.ceil(burst * 1000 / rps))
redis.call('HSET', KEYS[1], 't', tostring(tokens), 'at', tostring(now))
redis.call('PEXPIRE', KEYS[1], ttl)
return {allowed, math.floor(tokens), retry}`;

/** What the script keeps per bucket: the token count and when it was last stepped (epoch ms). */
export interface BucketState {
	tokens: number;
	at: number;
}

export interface BucketStep {
	allowed: boolean;
	/** Floored, as the script replies it. */
	tokensLeft: number;
	/** 0 when allowed; otherwise the wait until `cost` tokens have refilled. */
	retryAfterMs: number;
	ttlMs: number;
	/** The state the script writes back, refilled and (when allowed) debited. */
	state: BucketState;
}

/** The key's TTL: the refill time of a full burst, never under one second. */
export function bucketTtlMs(limit: BucketLimit): number {
	return Math.max(1000, Math.ceil((limit.burst * 1000) / limit.rps));
}

/**
 * The reference the Lua mirrors. A null `state` is a bucket that does not exist
 * yet, which starts full. Refill is `elapsed ms × rps / 1000`, capped at the
 * burst; a clock that went backwards refills nothing rather than debiting.
 */
export function bucketStep(state: BucketState | null, limit: BucketLimit, nowMs: number, cost: number): BucketStep {
	let tokens = state === null ? limit.burst : Math.min(limit.burst, state.tokens + (Math.max(0, nowMs - state.at) * limit.rps) / 1000);
	let allowed = false;
	let retryAfterMs = 0;
	if (tokens >= cost) {
		tokens -= cost;
		allowed = true;
	} else {
		retryAfterMs = Math.ceil(((cost - tokens) * 1000) / limit.rps);
	}
	return {
		allowed,
		tokensLeft: Math.floor(tokens),
		retryAfterMs,
		ttlMs: bucketTtlMs(limit),
		state: { tokens, at: nowMs },
	};
}

/** `Retry-After` in whole seconds: the ceiling, and never 0 for a refusal. */
export function retryAfterSeconds(retryAfterMs: number): number {
	return Math.max(1, Math.ceil(retryAfterMs / 1000));
}

// ── class mapping ────────────────────────────────────────────────────────────

/**
 * Every REST route `server.ts` serves, by pathname. The monitor GETs are exempt
 * and `/mcp` is metered per tool call in `handleMcp`, so neither has a class
 * here; `admission.test.ts` reads `server.ts` and fails when a route is served
 * that none of the three tables names, so a new route is classified on purpose
 * rather than falling into `read` by accident.
 */
export const ROUTE_CLASSES: Readonly<Record<string, AdmissionClass>> = {
	"/brief": "read",
	"/evidence": "read",
	"/superset/view": "read",
	"/superset/alert": "write",
	"/events/query": "read",
	"/events/stream": "read",
	"/memory/recall": "read",
	"/context/append": "write",
	"/presence/publish": "write",
	"/nudges": "read",
	"/verify": "read",
	"/drift": "read",
	"/docs/search": "read",
	"/.well-known/agent-card.json": "read",
	"/events": "write",
	"/memory": "write",
	"/docs/ingest": "write",
	"/docs/merge-trigger": "write",
	"/skills/propose": "write",
	"/skills": "read",
	"/skills/approve": "write",
	"/handoff": "write",
"/handoffs": "read",
	"/slo/history": "read",
	"/docs/lightrag/query": "read",
	// Phase 67 (live steering GA): the steering routes are classed as the steering tools are. `GET /steering/wait` is not in
	// this table: a long poll is admitted by its own concurrency slot (`LongPollSlots`), not by a token of the shared budget.
	// The other steering routes mirror the steering tools.
	"/steering/sessions": "read",
	"/steering/sessions/heartbeat": "write",
	"/steering/sessions/close": "write",
	"/steering/directives": "read",
	"/steering/queue": "write",
	"/steering/acknowledge": "write",
	"/session/context": "read",
	"/worktrees": "read",
	"/worktrees/claims": "read",
	"/worktrees/report": "write",
	"/corpus/plan": "read",
	"/corpus/neardup": "read",
	"/corpus/status": "read",
	"/corpus/ingest": "write",
	"/corpus/reconcile": "write",
	"/corpus/reflect": "write",
	"/corpus/gaps": "read",
	"/docs/feedback": "write",
	"/corpus/root": "read",
	"/cross-repo/fanout": "write",
	"/cross-repo/status": "read",
	"/cross-repo/compensate": "write",
	"/corpus/proof": "read",
	"/corpus/anchor": "read",
	// Phase 76 dead letters: the operator list is a read, the replay a write, mirroring their MCP tools.
	"/events/dead-letters": "read",
	"/events/dead-letters/replay": "write",
	"/repo-scope/status": "read",
	// The templated `/insights/<id>` is classed in `routeClass`, since this table is exact paths.
	// insights:begin
	"/insights": "read",
	// insights:end
};

/** Monitoring traffic. Exempt on GET only: a POST to one of these is a 404, and a 404 is metered like any other unknown path. */
export const MONITOR_ROUTES: Readonly<Record<string, true>> = { "/healthz": true, "/metrics": true, "/slo": true, "/livez": true, "/rag/state": true };

// ── long-poll slots ──────────────────────────────────────────────────────────

/**
 * The class a held `GET /steering/wait` is admitted under. It takes no token of a metered class, so a poll cannot spend the
 * shared budget and a read cannot starve a poll. It is not an `AdmissionClass`: it has no budget knob and no metric label.
 */
export const LONG_POLL_CLASS = "poll";
/** Long polls the process holds at once, across sessions. A poll past it is refused at once; the waiter registry's bounds still apply inside it. */
export const LONG_POLL_SLOTS_MAX = 32;
/** The route a long poll holds. `routeClass` does not meter it. */
export const LONG_POLL_ROUTE = "/steering/wait";
/** `Retry-After` of a refused poll: a slot frees on a directive, the timeout or a disconnect, none of which has a computed wait. */
export const LONG_POLL_RETRY_AFTER_S = 1;

/** The bounded body of a refused long poll: `budgetBody`'s shape, with the class the poll is admitted under. */
export function longPollBody(): { error: "budget"; class: typeof LONG_POLL_CLASS; retry_after_s: number } {
	return { error: "budget", class: LONG_POLL_CLASS, retry_after_s: LONG_POLL_RETRY_AFTER_S };
}

/**
 * The held-poll slots of one process. `acquire` takes one and returns its release, or null when the class is full. A release
 * runs at most once, so a path that releases twice cannot free another poll's slot.
 */
export class LongPollSlots {
	private held = 0;

	constructor(private readonly max: number = LONG_POLL_SLOTS_MAX) {}

	/** Slots held right now. */
	get size(): number {
		return this.held;
	}

	acquire(): (() => void) | null {
		if (this.held >= this.max) return null;
		this.held += 1;
		let released = false;
		return () => {
			if (released) return;
			released = true;
			this.held -= 1;
		};
	}
}

/** Metered in `handleMcp`: the cost is the number of `tools/call` members, by each member's class. */
export const MCP_ROUTE = "/mcp";

/**
 * Every tool `mcp.ts` registers. `admission.test.ts` reads `mcp.ts` and fails on
 * a registered name this table lacks, for the same reason as the routes.
 */
export const TOOL_CLASSES: Readonly<Record<string, AdmissionClass>> = {
	memory_brief: "read",
	memory_search: "read",
	memory_recall: "read",
	recall_phase_scoped: "read",
	memory_pending: "read",
	memory_verify: "read",
	memory_receipt_verify: "read",
	memory_provenance: "read",
	checkpoint_verify: "read",
	session_rollback_plan: "read",
	migration_health: "read",
	events_query: "read",
	events_verify: "read",
	// Phase 76 dead letters, operator-gated on both transports.
	events_dead_letter_list: "read",
	events_dead_letter_replay: "write",
	graph_get: "read",
	graph_find: "read",
	graph_frontier: "read",
	graph_node_history: "read",
	graph_blocked_by: "read",
	graph_health: "read",
	graph_trace: "read",
	graph_node_trace: "read",
	graph_replay: "read",
	train_citation: "read",
	corpus_graphs: "read",
	corpus_similar: "read",
	corpus_history: "read",
	corpus_rollups: "read",
	contract_registry: "read",
	htil_queue: "read",
	actions_queue: "read",
	conformance_verdicts: "read",
	conformance_corpus: "read",
	issue_get: "read",
	coord_handoff_verify: "read",
	coord_handoff_list: "read",
	coord_drift_scan: "read",
	docs_search: "read",
	docs_lightrag_query: "read",
	docs_rag_state: "read",
	// insights:begin
	insight_list: "read",
	insight_run: "read",
	// insights:end
	memory_write: "write",
	memory_scope_grant: "write",
	memory_feedback: "write",
	memory_bank_link: "write",
	memory_bank_list: "read",
	events_emit: "write",
	// phase-G16:begin
	events_emit_batch: "write",
	// phase-G16:end
	// phase-G12:begin
	events_attest: "read",
	// phase-G12:end
	// phase-G11:begin
	events_schemas: "read",
	// phase-G11:end
	// phase-G1:begin
	// phase-G18:begin
	retention_plan: "read",
	// phase-G18:end
	// phase-G8:begin
	events_stream_read: "read",
	// phase-G8:end
	events_outbox_status: "read",
	events_outbox_reconcile: "write",
	// phase-G1:end
	// phase-G14:begin
	events_ack: "write",
	events_acks: "read",
	// phase-G14:end
	// phase-G6:begin
	// phase-J4:begin
	verdict_record: "write",
	verdict_trace: "read",
	// phase-J4:end
	// phase-J5:begin
	gate_precedent: "read",
	gate_precedent_record: "write",
	// phase-J5:end
	// phase-J6:begin
	diff_risk_record: "write",
	diff_risk: "read",
	// phase-J6:end
	// phase-J7:begin
	failure_record: "write",
	failure_preflight: "read",
	failure_library: "read",
	// phase-J7:end
	// phase-J8:begin
	phase_entry: "read",
	// phase-J8:end
	// phase-J10:begin
	programme_member: "write",
	programme_frontier: "read",
	// phase-J10:end
	// phase-J9:begin
	loop_dependency_declare: "write",
	loop_dependencies: "read",
	// phase-J9:end
	// phase-J11:begin
	subgraph_publish: "write",
	subgraph_list: "read",
	subgraph_get: "read",
	subgraph_instantiate: "write",
	// phase-J11:end
	// phase-J2:begin
	loop_budget_set: "write",
	loop_budget: "write",
	// phase-J2:end
	// phase-J3:begin
	loop_replay: "read",
	// phase-J3:end
	// phase-J1:begin
	loop_health: "write",
	loop_observatory: "read",
	// phase-J1:end
	// phase-G15:begin
	aggregate_lease: "write",
	// phase-G15:end
	consumer_register: "write",
	consumer_retire: "write",
	consumer_list: "read",
	// phase-G6:end
	// phase-G17:begin
	consumer_lag: "read",
	// phase-G17:end
	// phase-G19:begin
	drill_status: "read",
	drill_run: "write",
	// phase-G19:end
	// phase-G7:begin
	consumer_checkpoint: "write",
	consumer_resume: "read",
	consumer_reset: "write",
	// phase-G7:end
	// phase-G10:begin
	consumer_onboard: "write",
	// phase-G10:end
	htil_ask: "write",
	htil_answer: "write",
	// phase-F19:begin
	htil_escalate: "write",
	htil_sweep: "write",
	// phase-F19:end
	actions_work_order_open: "write",
	actions_work_order_claim: "write",
	actions_work_order_complete: "write",
	actions_work_order_fail: "write",
	conformance_submit: "write",
	conformance_evaluate: "write",
	session_checkpoint: "write",
	session_rollback_commit: "write",
	docs_ingest: "write",
	docs_feedback: "write",
	corpus_status: "read",
	corpus_ingest: "write",
	cross_repo_fanout: "write",
	cross_repo_status: "read",
	cross_repo_compensate: "write",
	repo_scope_status: "read",
	// phase-F15:begin
	memory_subscribe: "write",
	// phase-F15:end
	// phase-F13:begin
	session_shadow_grant: "write",
	session_shadow_read: "read",
	// phase-F13:end
	// phase-F11:begin
	steering_message: "write",
	steering_mark_read: "write",
	steering_receipts: "read",
	// phase-F11:end
	// phase-F24:begin
	steering_phase_queue: "write",
	steering_phase_seam: "write",
	steering_phase_cancel: "write",
	steering_phase_list: "read",
	// phase-F24:end
	// phase-F37:begin
	phase_find: "read",
	// phase-F37:end
	// phase-F5:begin
	court_file: "write",
	court_rule: "write",
	court_cases: "read",
	// phase-F5:end
	// phase-F2:begin
	// Delta rooms: opening and posting write threads off this host; reading lists one thread.
	room_open: "write",
	room_post: "write",
	room_read: "read",
	huddle_open: "write",
	huddle_say: "write",
	huddle_close: "write",
	huddle_status: "read",
	blackboard_post: "write",
	blackboard_read: "read",
	blackboard_close: "write",
	// phase-F2:end
	// phase-F6:begin
	capability_route: "read",
	// phase-F6:end
	// phase-F18:begin
	planning_section_write: "write",
	planning_section_read: "read",
	// phase-F18:end
	// phase-F21:begin
	graph_resume: "read",
	// phase-F21:end
	graph_continuum: "read",
	graph_continuum_report: "read",
	// phase-F22:begin
	fsm_contract_publish: "write",
	fsm_contract_status: "read",
	// phase-F22:end
	// phase-F34:begin
	crew_status: "read",
	crew_declare: "write",
	// phase-F34:end
	// phase-F23:begin
	graph_fence: "read",
	// phase-F23:end
	// phase-F8:begin
	memory_forget_plan: "read",
	memory_forget_commit: "write",
	// phase-F8:end
	// phase-F4:begin
	coord_handoff_ack: "write",
	// phase-F4:end
	// phase-F12:begin
	artefact_put: "write",
	artefact_get: "read",
	artefact_list: "read",
	// phase-F12:end
	// phase-F16:begin
	skill_lend_grant: "write",
	operator_token_revoke: "write",
	operator_token_revocations: "read",
	skill_borrow: "write",
	skill_lend_status: "read",
	// phase-F16:end
	// phase-F7:begin
	graph_state_as_of: "read",
	// phase-F7:end
	memory_scope_status: "read",
	// phase-F1:begin
	presence_publish: "write",
	presence_who: "read",
	// phase-F1:end
	skills_propose: "write",
	docs_steering_session: "write",
	steering_session_heartbeat: "write",
	steering_session_close: "write",
	skills_approve: "write",
	skills_list: "read",
	railway_list: "read",
	railway_monitor: "read",
	railway_scale_suggest: "read",
	railway_cost: "read",
	fabric_status: "read",
	fabric_optimize: "read",
	fabric_compliance: "read",
	warehouse_status: "read",
	warehouse_search: "read",
	warehouse_coverage: "read",
	planning_status: "read",
	planning_sessions: "read",
	steering_queue: "write",
	steering_acknowledge: "write",
	steering_list: "read",
	live_session_discovery: "read",
	steering_wait: "read",
	session_context: "read",
	context_append: "write",
	context_window: "read",
	context_peek: "read",
	next_action: "read",
	mesh_describe: "read",
	memory_space_describe: "read",
	registered_clients_describe: "read",
	dataplane_describe: "read",
	dataplane_get: "read",
	dataplane_query: "write",
	dataplane_act: "write",
	session_snapshot: "read",
	worktree_list: "read",
	session_registry: "read",
	railway_scale: "write",
	railway_deploy: "write",
	coord_handoff: "write",
	desktop_run: "write",
	graph_register: "write",
	graph_bind: "write",
	graph_claim: "coordination",
	graph_heartbeat: "coordination",
	graph_release: "coordination",
	graph_complete: "coordination",
	coord_reap_leases: "coordination",
};

/** A name neither table knows. The cheapest class, so an unclassified addition is throttled like a read, never like a heartbeat. */
export const DEFAULT_CLASS: AdmissionClass = "read";

/**
 * The class of one REST request, or null when it is not metered here: a monitor
 * GET, a long poll (`LONG_POLL_ROUTE`, held by its own slot), or `/mcp`, whose members are metered one by one.
 */
export function routeClass(method: string, pathname: string): AdmissionClass | null {
	if (method === "GET" && Object.hasOwn(MONITOR_ROUTES, pathname)) return null;
	if (method === "GET" && pathname === LONG_POLL_ROUTE) return null;
	if (pathname === MCP_ROUTE) return null;
	if (method === "POST" && pathname === "/steering/sessions") return "write";
	if (routeKey(pathname) === INSIGHT_ROUTE) return "read";
	return (Object.hasOwn(ROUTE_CLASSES, pathname) ? ROUTE_CLASSES[pathname] : undefined) ?? DEFAULT_CLASS;
}

export function toolClass(tool: string): AdmissionClass {
	return (Object.hasOwn(TOOL_CLASSES, tool) ? TOOL_CLASSES[tool] : undefined) ?? DEFAULT_CLASS;
}

// ── the decision ─────────────────────────────────────────────────────────────

/** Runs `BUDGET_SCRIPT` atomically on the cache plane. Production is `ReadThroughCache.script`. */
export type ScriptRunner = (script: string, keys: readonly string[], args: readonly string[]) => Promise<ScriptOutcome>;

export interface AdmissionRequest {
	/** The bearer's surface; null is an accepted untokened caller. */
	surface: Surface | null;
	klass: AdmissionClass;
	/** Tokens to debit: 1 per REST request, one per `tools/call` member of an MCP batch. */
	cost: number;
}

export interface AdmissionVerdict {
	decision: AdmissionDecision;
	/** The bucket identity: the surface, or `anonymous`. Bounded, so it is a metric label. */
	surface: string;
	klass: AdmissionClass;
	cost: number;
	/** What the bucket held after this step; null on a bypass. */
	tokensLeft: number | null;
	retryAfterMs: number;
	/** `Retry-After`: ≥ 1 whenever the bucket refused, 0 otherwise. */
	retryAfterS: number;
}

export interface AdmissionOptions {
	script: ScriptRunner;
	now?: () => number;
	/** Every decision the bucket or its absence produced. `off` records nothing. */
	record?: (verdict: AdmissionVerdict) => void;
	/** A live, expiring limit for one surface and class (CF-IDENTITY-13), or null for the configured one. */
	override?: (surface: Surface, klass: AdmissionClass) => Promise<(BucketLimit & { readonly overrideId: string }) | null>;
	/** What the bucket decided under an override. */
	decided?: (overrideId: string, admitted: boolean) => void;
}

/** The limit one identity has for one class: the surface override, else the class default; `anonymous` has its own. */
export function limitFor(settings: AdmissionSettings, surface: Surface | null, klass: AdmissionClass): BucketLimit {
	if (surface === null || surface === ANONYMOUS_SURFACE) return settings.anonymous;
	return settings.overrides[surface]?.[klass] ?? settings.classes[klass];
}

export class Admission {
	private readonly script: ScriptRunner;
	private readonly now: () => number;
	private readonly record: ((verdict: AdmissionVerdict) => void) | undefined;
	private readonly override: AdmissionOptions["override"];
	private readonly decided: AdmissionOptions["decided"];

	constructor(
		readonly settings: AdmissionSettings,
		options: AdmissionOptions,
	) {
		this.script = options.script;
		this.now = options.now ?? Date.now;
		this.record = options.record;
		this.override = options.override;
		this.decided = options.decided;
	}

	/**
	 * Decide one request. Never throws: the cache failing in any way is a
	 * recorded `bypass`, because a budget that refused when its store was down
	 * would turn a cache outage into an outage of every route.
	 */
	async admit(request: AdmissionRequest): Promise<AdmissionVerdict> {
		const identity = request.surface ?? ANONYMOUS_IDENTITY;
		const override = this.settings.mode === "off" || request.surface === null || this.override === undefined ? null : await this.override(request.surface, request.klass).catch(() => null);
		const limit = override ?? limitFor(this.settings, request.surface, request.klass);
		const base = { surface: identity, klass: request.klass, cost: request.cost };
		if (this.settings.mode === "off") {
			// Today's behaviour, exactly: no eval, no sample.
			return { ...base, decision: "bypass", tokensLeft: null, retryAfterMs: 0, retryAfterS: 0 };
		}
		let outcome: ScriptOutcome;
		try {
			outcome = await this.script(
				BUDGET_SCRIPT,
				[budgetKey(identity, request.klass)],
				[String(limit.rps), String(limit.burst), String(Math.floor(this.now())), String(request.cost)],
			);
		} catch (cause) {
			outcome = { ok: false, reason: cause instanceof Error ? cause.message : String(cause) };
		}
		const reply = outcome.ok ? parseReply(outcome.value) : null;
		let verdict: AdmissionVerdict;
		if (!outcome.ok && outcome.breakerRetryAfterMs !== undefined && this.settings.breakerPolicy[request.klass] === "fail-closed" && this.settings.mode === "enforce") {
			// The breaker refused the bucket step on a fail-closed class, and enforce refuses it as a spent bucket is. Shadow falls through to the bypass below: the cache plane did not answer, and shadow never refuses.
			verdict = { ...base, decision: "refused", tokensLeft: null, retryAfterMs: outcome.breakerRetryAfterMs, retryAfterS: retryAfterSeconds(outcome.breakerRetryAfterMs) };
		} else if (reply === null) {
			verdict = { ...base, decision: "bypass", tokensLeft: null, retryAfterMs: 0, retryAfterS: 0 };
		} else if (reply.allowed) {
			verdict = { ...base, decision: "allowed", tokensLeft: reply.tokensLeft, retryAfterMs: 0, retryAfterS: 0 };
		} else {
			verdict = {
				...base,
				decision: this.settings.mode === "enforce" ? "limited" : "shadow_limited",
				tokensLeft: reply.tokensLeft,
				retryAfterMs: reply.retryAfterMs,
				retryAfterS: retryAfterSeconds(reply.retryAfterMs),
			};
		}
		if (override !== null && reply !== null) this.decided?.(override.overrideId, reply.allowed);
		try {
			this.record?.(verdict);
		} catch {
			// A metric sink must not fail the request it is counting.
		}
		return verdict;
	}
}

/** The script's `{allowed, tokens_left, retry_after_ms}`, or null for anything else — a bypass, never a guess. */
function parseReply(value: unknown): { allowed: boolean; tokensLeft: number; retryAfterMs: number } | null {
	if (!Array.isArray(value) || value.length < 3) return null;
	const [allowed, tokensLeft, retryAfterMs] = value.map((item) => (typeof item === "number" ? item : Number(item)));
	if (allowed === undefined || tokensLeft === undefined || retryAfterMs === undefined) return null;
	if (![allowed, tokensLeft, retryAfterMs].every((item) => Number.isFinite(item))) return null;
	return { allowed: allowed === 1, tokensLeft, retryAfterMs: Math.max(0, retryAfterMs) };
}

/** A verdict that refuses the request: `limited` (a spent bucket, 429) or `refused` (a fail-closed class while the cache plane is open, 503). Shadow never refuses. */
export function isRefusal(verdict: AdmissionVerdict): boolean {
	return verdict.decision === "limited" || verdict.decision === "refused";
}

/**
 * Admit an MCP batch: each `tools/call` member costs one token of its class, and
 * the classes are stepped in `ADMISSION_CLASSES` order — reads first, so the
 * class most likely to be exhausted refuses before a coordination token is
 * spent on a batch that will not run. The first refusal is the batch's answer;
 * a class already debited for a refused batch stays debited (MCP clients send
 * one call per request in practice, so nothing real pays for the simplicity).
 * Null means every member is admitted; a batch with no tool calls costs nothing.
 */
export async function admitBatch(
	admission: Admission,
	surface: Surface | null,
	calls: ReadonlyArray<{ tool: string }>,
): Promise<AdmissionVerdict | null> {
	const costs = new Map<AdmissionClass, number>();
	for (const call of calls) {
		const klass = toolClass(call.tool);
		costs.set(klass, (costs.get(klass) ?? 0) + 1);
	}
	for (const klass of ADMISSION_CLASSES) {
		const cost = costs.get(klass);
		if (cost === undefined) continue;
		const verdict = await admission.admit({ surface, klass, cost });
		if (isRefusal(verdict)) return verdict;
	}
	return null;
}

/** The bounded refusal body: no identity, no limit, no payload — the class and the wait. A fail-closed refusal names the cache, never a budget. */
export function budgetBody(verdict: AdmissionVerdict): { error: "budget" | "cache_unavailable"; class: AdmissionClass; retry_after_s: number } {
	return { error: verdict.decision === "refused" ? "cache_unavailable" : "budget", class: verdict.klass, retry_after_s: verdict.retryAfterS };
}

/**
 * The JSON-RPC error for a refused MCP request, one per member so a batch is
 * refused whole, the way `auditRefusal` shapes an audit denial. `data` is the
 * same bounded body the REST routes answer with.
 */
export function budgetRefusal(body: unknown, verdict: AdmissionVerdict): unknown {
	const elements = Array.isArray(body) ? body : [body];
	const responses = elements.map((element) => {
		const id = element && typeof element === "object" && "id" in element ? (element.id ?? null) : null;
		return {
			jsonrpc: "2.0" as const,
			id,
			error: {
				code: -32000,
				message: verdict.decision === "refused" ? `cache_unavailable: the cache plane is open and the ${verdict.klass} class is fail-closed; retry after ${verdict.retryAfterS} s` : `budget: the ${verdict.klass} budget of this surface is spent; retry after ${verdict.retryAfterS} s`,
				data: budgetBody(verdict),
			},
		};
	});
	return Array.isArray(body) ? responses : responses[0];
}
