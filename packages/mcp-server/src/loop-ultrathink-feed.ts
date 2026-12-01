/**
 * Ultrathink feed (claude-ultrathink Phase 2 pattern, enhance unit 4): FSM
 * graph metadata and reconciler drift findings rendered for the loop brief,
 * plus inferred transitions for Graph-of-Thought node/phase/state projections.
 *
 * Pure functions only. Nothing here writes FSM state — the FSM remains the
 * single writer (one-writer rule). Metadata arrives as projections, so a
 * transition built from them is always inferred (`inferred: true`), never
 * emitted. A missing drift section never reads as clean: unknown findings
 * render "unknown", never "no drift".
 */
import type { LoopPhase, LoopTransitionEvent } from "./loop-event.ts";

/** The transition schema major this feed stamps on inferred events; mirrors `LOOP_TRANSITION_SCHEMA_VERSION` in loop-event.ts. */
const LOOP_TRANSITION_SCHEMA_VERSION = "1";

/** Actor stamped on inferred events: the feed, never an FSM emitter. */
const ULTRATHINK_FEED_ACTOR = "ultrathink-feed";

/** One reconciler view's drift input: its name, finding count and last reconcile instant. */
export interface DriftFindingInput {
	view: string;
	count: number;
	lastReconcileAtMs: number | null;
}

/** Input to `driftFindingToBrief`. `findings` absent or null means unknown, never clean. */
export interface DriftBriefInput {
	graphId: string;
	findings?: ReadonlyArray<DriftFindingInput> | null;
	lagMs: number | null;
}

/** The brief drift render: one section string, lines joined by `\n`. */
export interface DriftBrief {
	section: string;
}

/** A valid epoch-ms instant: a finite, in-range, non-negative number. */
function isEpochMs(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 8.64e15;
}

/** A valid drift count: a finite, non-negative number. Anything else is unknown, never zero. */
function isCount(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/** An instant as ISO, or the literal unknown. */
function instantOf(ms: unknown): string {
	return isEpochMs(ms) ? new Date(ms).toISOString() : "unknown";
}

/** A view name trimmed, falling back to unknown when blank. */
function viewOf(value: unknown): string {
	return typeof value === "string" && value.trim().length > 0 ? value.trim() : "unknown";
}

function compareViews(a: DriftFindingInput, b: DriftFindingInput): number {
	const [av, bv] = [viewOf(a.view), viewOf(b.view)];
	return av < bv ? -1 : av > bv ? 1 : 0;
}

/**
 * Render the brief drift section for one graph: per-view counts with the
 * last reconcile instant, plus lag. A clean graph (every count zero, or an empty
 * findings list) renders one explicit "no drift, fresh" line. Missing
 * or malformed findings render "unknown" — a missing section is never clean.
 * Never throws; never writes.
 */
export function driftFindingToBrief(input: DriftBriefInput): DriftBrief {
	const graphId = typeof input.graphId === "string" && input.graphId.trim().length > 0 ? input.graphId.trim() : "unknown";
	const lagMs = isCount(input.lagMs) ? input.lagMs : null;
	const lag = lagMs === null ? "unknown" : `${lagMs} ms`;

	if (!Array.isArray(input.findings)) {
		return { section: `Drift: unknown (graph ${graphId}, no findings supplied, lag ${lag})` };
	}

	const sorted = [...input.findings].sort(compareViews);
	const malformed = sorted.some((f) => !isCount(f.count));

	if (malformed) {
		const lines = sorted.map((f) => `- ${viewOf(f.view)}: count unknown (last reconcile ${instantOf(f.lastReconcileAtMs)})`);
		return { section: [`Drift: unknown (graph ${graphId})`, ...lines, `lag: ${lag}`].join("\n") };
	}

	const total = sorted.reduce((sum, f) => sum + f.count, 0);
	if (total === 0) {
		const freshness = lagMs === null ? `lag unknown` : `fresh, lag ${lag}`;
		return { section: `Drift: no drift, ${freshness} (graph ${graphId})` };
	}

	const lines = sorted.map((f) => `- ${viewOf(f.view)}: count ${f.count} (last reconcile ${instantOf(f.lastReconcileAtMs)})`);
	return { section: [`Drift (graph ${graphId})`, ...lines, `lag: ${lag}`].join("\n") };
}

/** Input to `ultrathinkToLoopTransition`: FSM metadata as projected, never as emitted. */
export interface UltrathinkTransitionInput {
	graphId: string;
	nodeId: string;
	phase: LoopPhase;
	fromState: string;
	toState: string;
	correlationId: string;
	seq: number;
}

/** An inferred loop transition event: the loop event schema plus the always-true inferred marker. */
export type InferredLoopTransition = LoopTransitionEvent & { inferred: true };

/** The idempotency key rule from event.ts (`/^[A-Za-z0-9._:-]{8,128}$/`), applied to a derived key. */
const IDEMPOTENCY_KEY_CHARS = /[^A-Za-z0-9._:-]/g;

/** A feed-derived idempotency key: deterministic per graph/node/seq, shape-valid by construction. */
function idempotencyKeyOf(graphId: string, nodeId: string, seq: number): string {
	const raw = `ultrathink:${graphId}:${nodeId}:${seq}`.replace(IDEMPOTENCY_KEY_CHARS, "-");
	return raw.slice(0, 128);
}

/**
 * Build an inferred loop transition from projected Graph-of-Thought metadata.
 * FSM metadata arrives as projections, so `inferred: true` always — this
 * function never emits and never writes FSM state (one-writer rule). The
 * result is the full loop transition event; a downstream
 * `parseLoopTransition(event, "inferred")` is the gate, not this constructor.
 */
export function ultrathinkToLoopTransition(input: UltrathinkTransitionInput): InferredLoopTransition {
	return {
		graph_id: input.graphId,
		node_id: input.nodeId,
		phase: input.phase,
		from_state: input.fromState,
		to_state: input.toState,
		correlation_id: input.correlationId,
		actor: ULTRATHINK_FEED_ACTOR,
		evidence_refs: [],
		idempotency_key: idempotencyKeyOf(input.graphId, input.nodeId, input.seq),
		wall_ts: new Date().toISOString(),
		seq: input.seq,
		schema_version: LOOP_TRANSITION_SCHEMA_VERSION,
		inferred: true,
	};
}
