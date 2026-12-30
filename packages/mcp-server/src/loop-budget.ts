/**
 * The loop budget governor (Substrate 40 F35): token, cost and time budgets per loop and per phase, with a burn forecast and a graceful halt at the next phase seam.
 *
 * A budget is a ledger note (`loop.budget.set`, reserved, so only the service writes it) on the chain `loop-budget:<graph>`, attributed to the surface that set it; the current budgets are
 * the fold of that chain in chain order, the latest note for a scope winning. Spend is not stored here: it is what J1's loop-health fold already computes from the ledger (`payload.usage`),
 * so there is one source of truth for cost. This module is the pure part: the input check, the fold, and the evaluation of one budget against what was spent.
 *
 * Evaluation, per limit: `used = spent / limit`. A budget is `exceeded` at 1 or more, `warn` at 0.8 or more, else `ok`; the budget's state is its worst limit's. A burn forecast is the spend per
 * second of active time so far, and the seconds until each limit would be reached at that rate (null when nothing was spent). "Graceful" means the halt is *at the next seam*: the advice is that
 * the runner stops at the next phase boundary, never mid-phase.
 */
import { envFlag } from "./env-flag.ts";

export const BUDGET_SET_ACTION = "loop.budget.set";
export const BUDGET_SESSION_PREFIX = "loop-budget:";
export const BUDGET_WARN_RATIO = 0.8;
export const BUDGET_READ_LIMIT = 100;

export const budgetSessionOf = (graphId: string): string => `${BUDGET_SESSION_PREFIX}${graphId}`;

/** `SUBSTRATE_LOOP_BUDGET`: on for 1, true, yes or on (any case, trimmed); anything else is off. */
export function loopBudgetFromEnv(raw: string | undefined): boolean {
	return envFlag(raw);
}

export interface BudgetLimits {
	maxTokens: number | null;
	maxCostUsd: number | null;
	/** Elapsed wall seconds: for a loop, since its first transition; for a phase, since the phase's first transition (to its last once landed). */
	maxWallS: number | null;
}

export type BudgetScope = "loop" | `phase:${string}`;

export interface BudgetRecord {
	scope: BudgetScope;
	limits: BudgetLimits;
	set_by: string;
	set_at: string;
}

export type BudgetInput = { ok: true; scope: BudgetScope; limits: BudgetLimits; clear: boolean } | { ok: false; problem: string };

const NODE_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/;

/** Validates a set request. `clear` removes the scope's budget; otherwise at least one positive limit is required. */
export function parseBudgetInput(input: { node_id?: unknown; max_tokens?: unknown; max_cost_usd?: unknown; max_wall_s?: unknown; clear?: unknown }): BudgetInput {
	let scope: BudgetScope = "loop";
	if (input.node_id !== undefined) {
		if (typeof input.node_id !== "string" || !NODE_RE.test(input.node_id)) return { ok: false, problem: "node_id must be a phase node id" };
		scope = `phase:${input.node_id}`;
	}
	const positive = (value: unknown, name: string, max: number, integer: boolean): number | null | string => {
		if (value === undefined || value === null) return null;
		if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > max || (integer && !Number.isInteger(value))) return `${name} must be a positive ${integer ? "whole " : ""}number no larger than ${max}`;
		return value;
	};
	const tokens = positive(input.max_tokens, "max_tokens", 1e12, true);
	const cost = positive(input.max_cost_usd, "max_cost_usd", 1e6, false);
	const wall = positive(input.max_wall_s, "max_wall_s", 31_536_000, true);
	for (const value of [tokens, cost, wall]) if (typeof value === "string") return { ok: false, problem: value };
	const limits: BudgetLimits = { maxTokens: tokens as number | null, maxCostUsd: cost as number | null, maxWallS: wall as number | null };
	const clear = input.clear === true;
	if (clear && (limits.maxTokens !== null || limits.maxCostUsd !== null || limits.maxWallS !== null)) return { ok: false, problem: "clear takes no limits" };
	if (!clear && limits.maxTokens === null && limits.maxCostUsd === null && limits.maxWallS === null) return { ok: false, problem: "name at least one of max_tokens, max_cost_usd, max_wall_s (or clear)" };
	return { ok: true, scope, limits, clear };
}

export interface BudgetRow {
	surface: string;
	ts: string;
	payload: Record<string, unknown>;
}

/** Folds the budget notes, oldest first (chain order), into the current budget per scope. A clear removes the scope. A note with no readable scope or limits is skipped. */
export function foldBudgets(rows: readonly BudgetRow[]): Map<BudgetScope, BudgetRecord> {
	const current = new Map<BudgetScope, BudgetRecord>();
	for (const row of rows) {
		if (row.payload["action"] !== BUDGET_SET_ACTION) continue;
		const scope = row.payload["scope"];
		if (scope !== "loop" && !(typeof scope === "string" && scope.startsWith("phase:") && NODE_RE.test(scope.slice(6)))) continue;
		if (row.payload["clear"] === true) {
			current.delete(scope as BudgetScope);
			continue;
		}
		const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null);
		const limits: BudgetLimits = { maxTokens: num(row.payload["max_tokens"]), maxCostUsd: num(row.payload["max_cost_usd"]), maxWallS: num(row.payload["max_wall_s"]) };
		if (limits.maxTokens === null && limits.maxCostUsd === null && limits.maxWallS === null) continue;
		current.set(scope as BudgetScope, { scope: scope as BudgetScope, limits, set_by: row.surface, set_at: row.ts });
	}
	return current;
}

export interface Spent {
	tokens: number;
	costUsd: number;
	/** Elapsed seconds on the budget's clock (see {@link BudgetLimits.maxWallS}). */
	wallS: number;
	/** Seconds of active time the burn rate is taken over: the first transition to the last. */
	activeS: number;
}

export type BudgetState = "ok" | "warn" | "exceeded";

export interface LimitStatus {
	limit: number;
	spent: number;
	remaining: number;
	used: number;
	/** Spend per active second; null when no active time has passed. */
	burn_per_s: number | null;
	/** Active seconds until the limit at the current burn; 0 when already reached; null with no burn. */
	eta_s: number | null;
}

export interface BudgetStatus {
	scope: BudgetScope;
	state: BudgetState;
	/** `next-seam` when the budget is exceeded: stop at the next phase boundary, not mid-phase. */
	halt_at: "next-seam" | null;
	/** The limit that decided the state. */
	binding: "tokens" | "cost_usd" | "wall_s" | null;
	tokens: LimitStatus | null;
	cost_usd: LimitStatus | null;
	wall_s: LimitStatus | null;
	set_by: string;
	set_at: string;
}

const round = (value: number): number => Math.round(value * 1e6) / 1e6;

function limitStatus(limit: number | null, spent: number, activeS: number, burnBasis: "active" | "wall"): LimitStatus | null {
	if (limit === null) return null;
	// A wall limit burns one second per second by definition; the others burn at the loop's measured rate.
	const burn = burnBasis === "wall" ? 1 : activeS > 0 && spent > 0 ? spent / activeS : null;
	const remaining = Math.max(0, limit - spent);
	return { limit, spent: round(spent), remaining: round(remaining), used: round(spent / limit), burn_per_s: burn === null ? null : round(burn), eta_s: burn === null ? null : remaining === 0 ? 0 : Math.round(remaining / burn) };
}

/** Evaluates one budget against what was spent. Exactly at a ratio is the worse state (a budget used to the limit is exceeded). */
export function evaluateBudget(record: BudgetRecord, spent: Spent): BudgetStatus {
	const tokens = limitStatus(record.limits.maxTokens, spent.tokens, spent.activeS, "active");
	const cost = limitStatus(record.limits.maxCostUsd, spent.costUsd, spent.activeS, "active");
	const wall = limitStatus(record.limits.maxWallS, spent.wallS, spent.activeS, "wall");
	let state: BudgetState = "ok";
	let binding: BudgetStatus["binding"] = null;
	let worst = -1;
	for (const [name, status] of [["tokens", tokens], ["cost_usd", cost], ["wall_s", wall]] as const) {
		if (status === null) continue;
		if (status.used > worst) {
			worst = status.used;
			binding = name;
		}
	}
	if (worst >= 1) state = "exceeded";
	else if (worst >= BUDGET_WARN_RATIO) state = "warn";
	return { scope: record.scope, state, halt_at: state === "exceeded" ? "next-seam" : null, binding, tokens, cost_usd: cost, wall_s: wall, set_by: record.set_by, set_at: record.set_at };
}

/** The signature a budget halt advice is deduplicated on. */
export const budgetHaltSignature = (graphId: string, status: Pick<BudgetStatus, "scope" | "binding">): string => `${graphId}|over-budget|${status.scope}|${status.binding ?? ""}`;
