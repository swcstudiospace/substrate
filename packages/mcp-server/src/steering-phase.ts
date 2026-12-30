/**
 * Phase-aware steering (Substrate 40 F24, SPE-51542): the delta over the steering queue.
 *
 * A directive can be addressed to a loop-phase boundary ("when you leave `execute`") instead of to "now". It is staged here, held out of the
 * steering inbox, and handed to the inbox only when the target session declares that seam itself. Until then it exists nowhere the session can
 * read: not in the inbox, not in the directive overlays, not in the long poll. At the seam it is enqueued through the ordinary inbox path, so
 * every rule the inbox already has (principal allowlist, agent kinds, byte cap, hazard filter, rate limit, audit, acknowledgement) applies at
 * that moment.
 *
 * Pure apart from the injected clock: the env parse, the boundary and precondition parsers, the framed body, the in-process board, the
 * precondition verdict, the fold of the durable notes and the node-state read test without a service. Who may stage, the target's own-session
 * proof at the seam and the ledger writes are the service's.
 */
import { envFlag } from "./env-flag.ts";
import type { LoopPhase } from "./loop-event.ts";
import { LOOP_PHASES } from "./loop-event.ts";
import { projectLoopTransitions } from "./loop-graph.ts";
import { transitionEventsFromLedger } from "./loop-graph-query.ts";
import { STEERING_AGENT_BODY_MAX, STEERING_AGENT_HAZARD_RE, STEERING_BODY_MAX } from "./planning/steering.ts";
import { redact } from "./redact.ts";
import type { ParseOutcome } from "./repo-scope.ts";

export const PHASE_STAGED_ACTION = "steering.phase.staged";
export const PHASE_DELIVERED_ACTION = "steering.phase.delivered";
export const PHASE_CANCELLED_ACTION = "steering.phase.cancelled";
export const PHASE_EXPIRED_ACTION = "steering.phase.expired";
export const PHASE_ACTIONS: readonly string[] = [PHASE_STAGED_ACTION, PHASE_DELIVERED_ACTION, PHASE_CANCELLED_ACTION, PHASE_EXPIRED_ACTION];

export const PHASE_TTL_DEFAULT_S = 86_400;
export const PHASE_TTL_MIN_S = 60;
export const PHASE_TTL_MAX_S = 604_800;
/** Staged items one target session may hold, and across the process. */
export const PHASE_PER_TARGET_MAX = 10;
export const PHASE_BOARD_MAX = 500;
/** Note rows one hydration reads for one target. */
export const PHASE_HYDRATE_LIMIT = 200;

export const PHASE_KINDS = ["annotate", "redirect", "pause"] as const;
export type PhaseKind = (typeof PHASE_KINDS)[number];
export const PHASE_PRIORITIES = ["low", "normal", "high"] as const;
export type PhasePriority = (typeof PHASE_PRIORITIES)[number];
export const PHASE_EDGES = ["enter", "exit"] as const;
export type PhaseEdge = (typeof PHASE_EDGES)[number];
export type StagedState = "staged" | "delivered" | "cancelled" | "expired";

/** `SUBSTRATE_STEERING_PHASES`: off unless exactly `on`. It rides on `SUBSTRATE_PLANNING_STEERING`: with steering off there is no queue. */
export interface SteeringPhasesSettings {
	enabled: boolean;
	ttlS: number;
}

export function steeringPhasesFromEnv(env: Record<string, string | undefined> = process.env): SteeringPhasesSettings {
	const raw = Number(env.SUBSTRATE_STEERING_PHASES_TTL_S?.trim());
	const ttlS = Number.isFinite(raw) && raw > 0 ? Math.min(PHASE_TTL_MAX_S, Math.max(PHASE_TTL_MIN_S, Math.floor(raw))) : PHASE_TTL_DEFAULT_S;
	return { enabled: envFlag(env.SUBSTRATE_STEERING_PHASES), ttlS };
}

export interface PhaseBoundary {
	phase: LoopPhase | "any";
	edge: PhaseEdge;
}

export function parseBoundary(input: unknown): ParseOutcome<PhaseBoundary> {
	if (typeof input !== "object" || input === null) return { ok: false, problem: "at must be {phase, edge}" };
	const { phase, edge } = input as { phase?: unknown; edge?: unknown };
	const phaseOk = phase === "any" || (typeof phase === "string" && (LOOP_PHASES as readonly string[]).includes(phase));
	const edgeOk = typeof edge === "string" && (PHASE_EDGES as readonly string[]).includes(edge);
	if (!phaseOk || !edgeOk) return { ok: false, problem: `at.phase must be one of ${LOOP_PHASES.join(", ")} or any, and at.edge enter or exit` };
	return { ok: true, value: { phase: phase as PhaseBoundary["phase"], edge: edge as PhaseEdge } };
}

/** Whether a seam the session declared reaches a staged boundary: the same edge, and the same phase or an `any` boundary. */
export function boundaryMatches(staged: PhaseBoundary, seam: { phase: string; edge: string }): boolean {
	return staged.edge === seam.edge && (staged.phase === "any" || staged.phase === seam.phase);
}

export interface PhaseRequires {
	graph_id?: string;
	node_id?: string;
	/** The target node must be in one of these loop-graph states for the directive to be handed over. */
	node_state_in?: string[];
	/** The target session must be in one of these steering states. */
	session_state_in?: string[];
}

const ID_RE = /^[A-Za-z0-9._:/-]{1,200}$/;
const SESSION_STATE_RE = /^[A-Z_]{1,40}$/;
/** Loop-graph node states are lowercase words (`running`, `verifying`). */
const NODE_STATE_RE = /^[a-z][a-z0-9_-]{0,39}$/;

export function parseRequires(input: unknown): ParseOutcome<PhaseRequires> {
	if (input === undefined || input === null) return { ok: true, value: {} };
	if (typeof input !== "object" || Array.isArray(input)) return { ok: false, problem: "requires must be an object" };
	const raw = input as Record<string, unknown>;
	for (const key of Object.keys(raw)) if (!["graph_id", "node_id", "node_state_in", "session_state_in"].includes(key)) return { ok: false, problem: `requires has no field ${key}` };
	const value: PhaseRequires = {};
	for (const key of ["graph_id", "node_id"] as const) {
		const field = raw[key];
		if (field === undefined) continue;
		if (typeof field !== "string" || !ID_RE.test(field)) return { ok: false, problem: `requires.${key} must be an id` };
		value[key] = field;
	}
	for (const [key, pattern] of [["node_state_in", NODE_STATE_RE], ["session_state_in", SESSION_STATE_RE]] as const) {
		const field = raw[key];
		if (field === undefined) continue;
		if (!Array.isArray(field) || field.length === 0 || field.length > 10 || !field.every((entry) => typeof entry === "string" && pattern.test(entry))) return { ok: false, problem: `requires.${key} must be 1 to 10 state names` };
		value[key] = [...new Set(field as string[])];
	}
	if (value.node_state_in !== undefined && (value.graph_id === undefined || value.node_id === undefined)) return { ok: false, problem: "requires.node_state_in needs graph_id and node_id" };
	return { ok: true, value };
}

/**
 * The body as the inbox will receive it: redacted, prefixed with the boundary it was staged for, and checked against the size cap and (for an
 * agent author) the hazard filter after the prefix, so the enqueue at the seam cannot fail on either. Refuses with a code, never the body.
 */
export function framedBody(body: string, boundary: PhaseBoundary, authorKind: "human" | "agent"): ParseOutcome<string> {
	const framed = `[phase ${boundary.edge}:${boundary.phase}] ${redact(body)}`;
	const cap = authorKind === "agent" ? STEERING_AGENT_BODY_MAX : STEERING_BODY_MAX;
	if (Buffer.byteLength(framed, "utf8") > cap) return { ok: false, problem: `the framed body is over ${cap} bytes` };
	if (authorKind === "agent" && STEERING_AGENT_HAZARD_RE.test(framed)) return { ok: false, problem: "the body is refused by the agent hazard filter" };
	return { ok: true, value: framed };
}

export interface StagedItem {
	id: string;
	to_session_id: string;
	repo: string;
	author: { principal: string; kind: "human" | "agent" };
	action: PhaseKind;
	priority: PhasePriority;
	/** Redacted and already framed. */
	body: string;
	at: PhaseBoundary;
	requires: PhaseRequires;
	staged_at_ms: number;
	expires_at_ms: number;
}

const PRIORITY_RANK: Readonly<Record<PhasePriority, number>> = { high: 0, normal: 1, low: 2 };

export type StageRefusal = "duplicate" | "target-full" | "board-full";

/** The staged items this process holds. A cache: the ledger notes are the truth, and a restart rebuilds it with {@link foldPhaseNotes}. */
export class PhaseBoard {
	private readonly items = new Map<string, StagedItem>();

	stage(item: StagedItem): { ok: true } | { ok: false; reason: StageRefusal } {
		if (this.items.has(item.id)) return { ok: false, reason: "duplicate" };
		if (this.items.size >= PHASE_BOARD_MAX) return { ok: false, reason: "board-full" };
		if (this.listFor(item.to_session_id).length >= PHASE_PER_TARGET_MAX) return { ok: false, reason: "target-full" };
		this.items.set(item.id, item);
		return { ok: true };
	}

	get(id: string): StagedItem | undefined {
		return this.items.get(id);
	}

	remove(id: string): boolean {
		return this.items.delete(id);
	}

	listFor(toSessionId: string): StagedItem[] {
		return [...this.items.values()].filter((item) => item.to_session_id === toSessionId);
	}

	/** Items for the target whose boundary the seam reaches, highest priority first, then oldest, then by id. Expired items are not due. */
	due(toSessionId: string, seam: { phase: string; edge: string }, nowMs: number): StagedItem[] {
		return this.listFor(toSessionId)
			.filter((item) => item.expires_at_ms > nowMs && boundaryMatches(item.at, seam))
			.sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.staged_at_ms - b.staged_at_ms || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
	}

	/** Removes and returns the target's items past their expiry. */
	expire(toSessionId: string, nowMs: number): StagedItem[] {
		const gone = this.listFor(toSessionId).filter((item) => item.expires_at_ms <= nowMs);
		for (const item of gone) this.items.delete(item.id);
		return gone;
	}

	size(): number {
		return this.items.size;
	}
}

export interface PreconditionFacts {
	sessionState: string;
	/** The target node's state, null when the node has no transition, or "unavailable" when the ledger could not answer. */
	nodeState: string | null | "unavailable";
}

export type PreconditionReason = "session-state" | "node-state" | "graph-unavailable";
export type PreconditionVerdict = { met: true } | { met: false; reasons: PreconditionReason[] };

/**
 * Whether a due item may be handed over now. A paused or refreshing session never takes a directive; `requires` adds to that. A node state
 * the ledger could not give counts as unmet, so an item is held and never delivered on a guess. Reasons are codes only: a session cannot read
 * graph state through them.
 */
export function evaluatePreconditions(requires: PhaseRequires, facts: PreconditionFacts): PreconditionVerdict {
	const reasons: PreconditionReason[] = [];
	if (facts.sessionState === "PAUSED" || facts.sessionState === "CONTEXT_REFRESH") reasons.push("session-state");
	else if (requires.session_state_in !== undefined && !requires.session_state_in.includes(facts.sessionState)) reasons.push("session-state");
	if (requires.node_state_in !== undefined) {
		if (facts.nodeState === "unavailable") reasons.push("graph-unavailable");
		else if (facts.nodeState === null || !requires.node_state_in.includes(facts.nodeState)) reasons.push("node-state");
	}
	return reasons.length === 0 ? { met: true } : { met: false, reasons };
}

/** The node's current state from the graph's ledger rows (read ascending, payload included): its state, null with no transition, "unavailable" when the read was truncated. */
export function nodeStateFromRows(rows: readonly unknown[], truncated: boolean, nodeId: string): string | null | "unavailable" {
	if (truncated) return "unavailable";
	const parsed = transitionEventsFromLedger([...rows]);
	const delta = projectLoopTransitions(parsed.events, null);
	const node = delta.nodes.find((candidate) => candidate.id === nodeId);
	return node?.state ?? null;
}

export interface PhaseNoteRow {
	action: string;
	payload: Record<string, unknown>;
}

function stagedFromPayload(payload: Record<string, unknown>): StagedItem | null {
	const { staged_id, to_session_id, repo, author_principal, author_kind, kind, priority, body, at, requires, staged_at_ms, expires_at_ms } = payload as Record<string, unknown>;
	if (typeof staged_id !== "string" || typeof to_session_id !== "string" || typeof repo !== "string" || typeof author_principal !== "string" || typeof body !== "string") return null;
	if (author_kind !== "human" && author_kind !== "agent") return null;
	if (!(PHASE_KINDS as readonly unknown[]).includes(kind) || !(PHASE_PRIORITIES as readonly unknown[]).includes(priority)) return null;
	const boundary = parseBoundary(at);
	const need = parseRequires(requires);
	if (!boundary.ok || !need.ok || typeof staged_at_ms !== "number" || typeof expires_at_ms !== "number") return null;
	return { id: staged_id, to_session_id, repo, author: { principal: author_principal, kind: author_kind }, action: kind as PhaseKind, priority: priority as PhasePriority, body, at: boundary.value, requires: need.value, staged_at_ms, expires_at_ms };
}

/**
 * The open items of one target's note chain: staged, minus the ones a later delivered, cancelled or expired note closed. Duplicate,
 * out-of-order and malformed rows are tolerated (a close note that arrives before its staged note still closes it), and it never throws.
 */
export function foldPhaseNotes(rows: readonly PhaseNoteRow[]): StagedItem[] {
	const staged = new Map<string, StagedItem>();
	const closed = new Set<string>();
	for (const row of rows) {
		if (typeof row.payload !== "object" || row.payload === null) continue;
		if (row.action === PHASE_STAGED_ACTION) {
			const item = stagedFromPayload(row.payload);
			if (item !== null && !staged.has(item.id)) staged.set(item.id, item);
		} else if (row.action === PHASE_DELIVERED_ACTION || row.action === PHASE_CANCELLED_ACTION || row.action === PHASE_EXPIRED_ACTION) {
			const id = row.payload.staged_id;
			if (typeof id === "string") closed.add(id);
		}
	}
	return [...staged.values()].filter((item) => !closed.has(item.id));
}

/** The metadata a list may show: never the body, and the keys of `requires` rather than its values. */
export function listView(item: StagedItem, nowMs: number): Record<string, unknown> {
	return { staged_id: item.id, at: item.at, kind: item.action, priority: item.priority, requires: Object.keys(item.requires).sort(), author: { principal: item.author.principal, kind: item.author.kind }, staged_at: new Date(item.staged_at_ms).toISOString(), expires_at: new Date(item.expires_at_ms).toISOString(), state: item.expires_at_ms <= nowMs ? "expired" : "staged" };
}
