/**
 * Loop truth discipline (GSPL Phase 4, unit U2).
 *
 * Pure policy module: every Dragonfly read has a Hindsight/Timescale fallback, cached values are
 * hints with an age, and steering re-validates against truth before acting. This module carries no
 * I/O, no store access and no clock: the caller passes `nowMs` / ages so each decision is a
 * deterministic function of its inputs, and the same inputs always yield the same answer.
 *
 * - `resolveFrontier` — a cache hint is used only while fresh (not stale, age within `maxStaleMs`);
 *   a stale, aged or missing hint always falls back to the truth frontier. A stale/aged hint is
 *   never trusted.
 * - `steeringActionGate` — a fresh hint may drive the effective gate state; a stale or missing hint
 *   never does. In those cases the action proceeds only on the truth gate state and is marked
 *   revalidated.
 * - `fallbackChain` — the truth-discipline adapter: tries sources in order (Dragonfly first, then
 *   Hindsight/Timescale) and returns the first non-null value with its source name. A source that
 *   throws or returns nullish is skipped, so a dead Dragonfly read falls through to the next truth
 *   source instead of failing the read. Falsy-but-present values (0, false, "") count as present:
 *   only null and undefined signal a miss.
 *
 * Cache shape: the sibling hotstate unit's `readFrontierCache` returns `{ frontier, ageMs, stale }`,
 * which is exactly the `cached` field `resolveFrontier` takes.
 */
import type { Frontier } from "../../graph/src/frontier.ts";

/** A frontier as the graph package computes it: every node classified exactly once. */
export type FrontierLike = Frontier;

/** A cache hint with its age and staleness, as `readFrontierCache` reports it. */
export interface FrontierCacheHint<F extends FrontierLike = FrontierLike> {
	frontier: F;
	ageMs: number;
	stale: boolean;
}

/** Where a resolved frontier came from: a fresh cache hint, or the truth. */
export type FrontierSource = "cache" | "truth";

export interface ResolveFrontierInput<F extends FrontierLike = FrontierLike> {
	cached: FrontierCacheHint<F> | null;
	truth: F;
	/** Current time; accepted so callers can pass one clock explicitly and keep decisions auditable. */
	nowMs: number;
	/** Maximum hint age in milliseconds; a hint older than this is never trusted. */
	maxStaleMs: number;
}

export interface ResolveFrontierResult<F extends FrontierLike = FrontierLike> {
	frontier: F;
	source: FrontierSource;
	/** Age of the returned frontier: the hint's age for a cache hit, 0 for truth. */
	ageMs: number;
}

/**
 * Resolve the frontier to act on. The cache hint is used only when it is present, not stale and
 * within `maxStaleMs`; in every other case the truth frontier wins, so a stale or aged hint can
 * never be acted on as if it were current.
 */
export function resolveFrontier<F extends FrontierLike>(
	input: ResolveFrontierInput<F>,
): ResolveFrontierResult<F> {
	const { cached, truth, maxStaleMs } = input;
	if (
		cached !== null &&
		!cached.stale &&
		cached.ageMs >= 0 &&
		cached.ageMs <= maxStaleMs
	) {
		return { frontier: cached.frontier, source: "cache", ageMs: cached.ageMs };
	}
	return { frontier: truth, source: "truth", ageMs: 0 };
}

/** Gate state a steering decision is made against: truth, or a fresh hint. */
export type GateState = string | boolean;

export type SteeringGateReason =
	| "hint-fresh"
	| "hint-stale-revalidated"
	| "hint-missing-truth-checked";

export interface SteeringActionGateInput<S extends GateState = GateState> {
	/** Gate state from the cache hint; null/undefined when the hint is missing. */
	hintedGateState: S | null | undefined;
	/** Age of the hint in milliseconds; null/undefined when the hint is missing. */
	hintAgeMs: number | null | undefined;
	/** Maximum hint age in milliseconds; a hint older than this is never trusted. */
	maxStaleMs: number;
	/** Gate state re-read from truth (Hindsight/Timescale). */
	truthGateState: S;
}
export interface SteeringActionGateResult<S extends GateState = GateState> {
	/** Whether the steering action may proceed against the effective state. */
	allowed: boolean;
	/** Why this state was decided on: a fresh hint, or the truth after revalidating a stale or missing hint. */
	reason: SteeringGateReason;
	/** The state the decision was made against: the hint when fresh, otherwise the truth state. */
	effectiveState: S;
}
/** Gate states that never permit a steering action, matched case-insensitively. */
const BLOCKED_GATE_STATES: Record<string, true> = {
	blocked: true,
	closed: true,
	denied: true,
	paused: true,
	refused: true,
};
function gateAllows(state: GateState): boolean {
	if (typeof state === "boolean") {
		return state;
	}
	return BLOCKED_GATE_STATES[state.trim().toLowerCase()] !== true;
}

/**
 * Decide whether a steering action may proceed. A fresh hint drives the effective state; a stale or
 * missing hint never does — the action is decided on the truth state instead, marked with the
 * revalidated reason so callers can tell the hint did not decide it.
 */
export function steeringActionGate<S extends GateState>(
	input: SteeringActionGateInput<S>,
): SteeringActionGateResult<S> {
	const { hintedGateState, hintAgeMs, maxStaleMs, truthGateState } = input;
	if (hintedGateState === null || hintedGateState === undefined || hintAgeMs === null || hintAgeMs === undefined) {
		return { allowed: gateAllows(truthGateState), reason: "hint-missing-truth-checked", effectiveState: truthGateState };
	}
	if (hintAgeMs < 0 || hintAgeMs > maxStaleMs) {
		return { allowed: gateAllows(truthGateState), reason: "hint-stale-revalidated", effectiveState: truthGateState };
	}
	return { allowed: gateAllows(hintedGateState), reason: "hint-fresh", effectiveState: hintedGateState };
}

/** One fallback source: a name and a synchronous or asynchronous read. */
export interface FallbackSource {
	name: string;
	read: () => unknown | Promise<unknown> | null | undefined;
}

export interface FallbackResult<T = unknown> {
	value: T;
	source: string;
}

/**
 * Try each source in order and return the first non-null value with its source name, or null when
 * every source misses. A source that throws (a dead Dragonfly read, say) is treated as a miss and
 * the chain falls through to the next truth source, so one unavailable store never fails the read.
 */
export async function fallbackChain<T = unknown>(
	sources: Array<FallbackSource>,
): Promise<FallbackResult<T> | null> {
	for (const source of sources) {
		let value: unknown;
		try {
			value = await source.read();
		} catch {
			continue;
		}
		if (value !== null && value !== undefined) {
			return { value: value as T, source: source.name };
		}
	}
	return null;
}
