/**
 * Steering directives as loop citizens (S5 5.1).
 *
 * A directive targets a graph / node / session and is recorded as a durable
 * ledger note plus a loop event. This module is pure: it performs no store
 * I/O, never calls `Date.now()` (every entry point takes `nowMs`), and never
 * drops a directive — position gating and expiry are explicit outcomes.
 *
 * Lifecycle: issued → delivered → acknowledged → applied, with expiry as the
 * explicit undelivered outcome: issued → expired. Delivery is
 * position-aware: a directive addressed to a node phase delivers only while
 * the node is at that phase; at any other phase the caller gets
 * `not-yet` with a reason. A directive past `expiresAtMs` while still
 * `issued` is `expired` with a board finding input, never a silent drop.
 */

import type { LoopPhase } from "./loop-event.ts";

/** The action a steering-directive loop event maps onto. */
export const STEERING_DIRECTIVE_ACTION = "loop.steering-directive";

/** The closed set of lifecycle states a directive can be in. */
export const STEERING_DIRECTIVE_STATUSES = [
	"issued",
	"delivered",
	"acknowledged",
	"applied",
	"expired",
] as const;
export type SteeringDirectiveStatus = (typeof STEERING_DIRECTIVE_STATUSES)[number];

/** The closed set of refusal codes, so callers branch on code, not prose. */
export const STEERING_DIRECTIVE_REFUSAL_CODES = [
	"duplicate-id",
	"invalid-directive",
	"illegal-transition",
	"unknown-directive",
] as const;
export type SteeringDirectiveRefusalCode = (typeof STEERING_DIRECTIVE_REFUSAL_CODES)[number];

/** A refusal: `code` is from the closed set; `field` names the offending field when one does. */
export interface SteeringDirectiveRefusal {
	code: SteeringDirectiveRefusalCode;
	field?: string;
	message: string;
}

/** What a directive targets. `nodeId` gates delivery on the node's phase. */
export interface DirectiveTarget {
	graphId: string;
	nodeId?: string;
	sessionId?: string;
}

/** Input for issuing a directive. Times are epoch milliseconds. */
export interface IssueDirectiveInput {
	id: string;
	text: string;
	target: DirectiveTarget;
	/** The phase the node must be at for delivery; absent means any phase. */
	phase?: LoopPhase;
	expiresAtMs: number;
}

/** One steering directive. Lifecycle timestamps are set as it advances. */
export interface SteeringDirective extends IssueDirectiveInput {
	status: SteeringDirectiveStatus;
	issuedAtMs: number;
	deliveredAtMs?: number;
	acknowledgedAtMs?: number;
	appliedAtMs?: number;
	expiredAtMs?: number;
}

/** The durable ledger note a directive is recorded as. */
export interface SteeringLedgerNote {
	kind: "steering-directive";
	directiveId: string;
	graphId: string;
	nodeId: string | null;
	sessionId: string | null;
	text: string;
	issuedAtMs: number;
	expiresAtMs: number;
}

/** The loop event a directive is recorded as. */
export interface SteeringLoopEvent {
	action: typeof STEERING_DIRECTIVE_ACTION;
	graphId: string;
	directiveId: string;
	nodeId: string | null;
	status: SteeringDirectiveStatus;
	wallTs: string;
}

/** Board finding input for an expired-undelivered directive. */
export interface SteeringBoardFinding {
	kind: "expired-undelivered";
	text: string;
	graphId: string;
	nodeId: string | null;
	sessionId: string | null;
	directiveId: string;
	ageMs: number;
}

/** What `issueDirective` returns. */
export type IssueDirectiveResult =
	| { type: "issued"; directive: SteeringDirective; ledgerNote: SteeringLedgerNote; loopEvent: SteeringLoopEvent }
	| { type: "refused"; reason: SteeringDirectiveRefusal };

/** What `tryDeliver` returns: delivered, still waiting, or expired — never dropped. */
export type DeliverDirectiveResult =
	| { type: "delivered"; directive: SteeringDirective; loopEvent: SteeringLoopEvent }
	| { type: "not-yet"; directive: SteeringDirective; reason: string }
	| { type: "expired"; directive: SteeringDirective; finding: SteeringBoardFinding; loopEvent: SteeringLoopEvent }
	| { type: "refused"; reason: SteeringDirectiveRefusal };

/** What `transitionDirective` / `acknowledge` / `apply` return. */
export type TransitionDirectiveResult =
	| { type: "transitioned"; directive: SteeringDirective; loopEvent: SteeringLoopEvent }
	| { type: "refused"; reason: SteeringDirectiveRefusal };

/** Legal lifecycle edges, keyed by from-state. `expired` and `applied` are terminal. */
const LEGAL_TRANSITIONS: Readonly<Record<SteeringDirectiveStatus, readonly SteeringDirectiveStatus[]>> = {
	issued: ["delivered", "expired"],
	delivered: ["acknowledged"],
	acknowledged: ["applied"],
	applied: [],
	expired: [],
};

function refused(
	code: SteeringDirectiveRefusalCode,
	field: string | undefined,
	message: string,
): { type: "refused"; reason: SteeringDirectiveRefusal } {
	return { type: "refused", reason: field === undefined ? { code, message } : { code, field, message } };
}

function loopEvent(directive: SteeringDirective): SteeringLoopEvent {
	return {
		action: STEERING_DIRECTIVE_ACTION,
		graphId: directive.target.graphId,
		nodeId: directive.target.nodeId ?? null,
		directiveId: directive.id,
		status: directive.status,
		wallTs: new Date(directive.issuedAtMs).toISOString(),
	};
}

function ledgerNote(directive: SteeringDirective): SteeringLedgerNote {
	return {
		kind: "steering-directive",
		directiveId: directive.id,
		graphId: directive.target.graphId,
		nodeId: directive.target.nodeId ?? null,
		sessionId: directive.target.sessionId ?? null,
		text: directive.text,
		issuedAtMs: directive.issuedAtMs,
		expiresAtMs: directive.expiresAtMs,
	};
}

function expiredFinding(directive: SteeringDirective, nowMs: number): SteeringBoardFinding {
	return {
		kind: "expired-undelivered",
		text: `Steering directive ${directive.id} expired undelivered for graph ${directive.target.graphId}` +
			`${directive.target.nodeId ? ` node ${directive.target.nodeId}` : ""}` +
			`${directive.target.sessionId ? ` session ${directive.target.sessionId}` : ""}`,
		graphId: directive.target.graphId,
		nodeId: directive.target.nodeId ?? null,
		sessionId: directive.target.sessionId ?? null,
		directiveId: directive.id,
		ageMs: Math.max(0, nowMs - directive.expiresAtMs),
	};
}

function isNonEmpty(value: unknown): value is string {
	return typeof value === "string" && value.length > 0;
}

/**
 * Issue a directive. `existing` is the registry to check for a duplicate id;
 * the returned directive is new (`issued`). Pure and total: malformed input
 * and a duplicate id come back as a typed refusal, never a throw.
 */
export function issueDirective(
	existing: readonly SteeringDirective[],
	input: IssueDirectiveInput,
	nowMs: number,
): IssueDirectiveResult {
	if (typeof input !== "object" || input === null) {
		return refused("invalid-directive", "input", "directive input must be an object");
	}
	if (!isNonEmpty(input.id)) {
		return refused("invalid-directive", "id", "directive id must be a non-empty string");
	}
	if (!isNonEmpty(input.text)) {
		return refused("invalid-directive", "text", "directive text must be a non-empty string");
	}
	if (!isNonEmpty(input.target?.graphId)) {
		return refused("invalid-directive", "target.graphId", "directive target graphId must be a non-empty string");
	}
	if (!Number.isFinite(input.expiresAtMs) || !Number.isFinite(nowMs)) {
		return refused("invalid-directive", "expiresAtMs", "expiresAtMs and nowMs must be finite numbers");
	}
	if (existing.some((d) => d.id === input.id)) {
		return refused("duplicate-id", "id", `directive id ${input.id} already exists`);
	}
	const directive: SteeringDirective = {
		...input,
		target: { ...input.target },
		status: "issued",
		issuedAtMs: nowMs,
	};
	return { type: "issued", directive, ledgerNote: ledgerNote(directive), loopEvent: loopEvent(directive) };
}

/**
 * Attempt delivery of a node directive at `currentPhase`. Position-aware:
 * a directive addressed to `phase` delivers only while the node is at that
 * phase; otherwise `not-yet` with the expected and actual phases. A
 * directive past its expiry while still `issued` is `expired` with a board
 * finding input, checked before the phase gate.
 */
export function tryDeliver(
	directive: SteeringDirective,
	currentPhase: LoopPhase,
	nowMs: number,
): DeliverDirectiveResult {
	if (!Number.isFinite(nowMs)) {
		return refused("invalid-directive", "nowMs", "nowMs must be a finite number");
	}
	if (directive.status !== "issued") {
		return refused(
			"illegal-transition",
			"status",
			`directive ${directive.id} is ${directive.status}, only issued directives can be delivered`,
		);
	}
	if (nowMs > directive.expiresAtMs) {
		const expired: SteeringDirective = { ...directive, status: "expired", expiredAtMs: nowMs };
		return { type: "expired", directive: expired, finding: expiredFinding(directive, nowMs), loopEvent: loopEvent(expired) };
	}
	if (directive.phase !== undefined && directive.phase !== currentPhase) {
		return {
			type: "not-yet",
			directive,
			reason: `directive ${directive.id} addresses phase ${directive.phase}, node is at ${currentPhase}`,
		};
	}
	const delivered: SteeringDirective = { ...directive, status: "delivered", deliveredAtMs: nowMs };
	return { type: "delivered", directive: delivered, loopEvent: loopEvent(delivered) };
}

/**
 * Transition a directive to `to`, legal edges only. Every other edge —
 * skipping acknowledged, re-delivering, touching a terminal state — is a
 * typed refusal.
 */
export function transitionDirective(
	directive: SteeringDirective,
	to: SteeringDirectiveStatus,
	nowMs: number,
): TransitionDirectiveResult {
	if (!Number.isFinite(nowMs)) {
		return refused("invalid-directive", "nowMs", "nowMs must be a finite number");
	}
	if (!LEGAL_TRANSITIONS[directive.status]?.includes(to)) {
		return refused(
			"illegal-transition",
			"status",
			`directive ${directive.id} cannot move from ${directive.status} to ${to}`,
		);
	}
	const stamp =
		to === "acknowledged"
			? { acknowledgedAtMs: nowMs }
			: to === "applied"
				? { appliedAtMs: nowMs }
				: to === "expired"
					? { expiredAtMs: nowMs }
					: { deliveredAtMs: nowMs };
	const next: SteeringDirective = { ...directive, status: to, ...stamp };
	return { type: "transitioned", directive: next, loopEvent: loopEvent(next) };
}

/** Acknowledge a delivered directive. Legal only from `delivered`. */
export function acknowledgeDirective(directive: SteeringDirective, nowMs: number): TransitionDirectiveResult {
	return transitionDirective(directive, "acknowledged", nowMs);
}

/** Apply an acknowledged directive. Legal only from `acknowledged`. */
export function applyDirective(directive: SteeringDirective, nowMs: number): TransitionDirectiveResult {
	return transitionDirective(directive, "applied", nowMs);
}

/**
 * Expire every `issued` directive past its expiry at `nowMs`. Directives
 * already delivered or terminal are untouched. Each expiry yields the
 * updated directive plus its board finding input, so nothing drops silently.
 */
export function sweepExpired(
	directives: readonly SteeringDirective[],
	nowMs: number,
): { directives: SteeringDirective[]; findings: SteeringBoardFinding[] } {
	const out: SteeringDirective[] = [];
	const findings: SteeringBoardFinding[] = [];
	for (const directive of directives) {
		if (directive.status === "issued" && Number.isFinite(nowMs) && nowMs > directive.expiresAtMs) {
			out.push({ ...directive, status: "expired", expiredAtMs: nowMs });
			findings.push(expiredFinding(directive, nowMs));
		} else {
			out.push(directive);
		}
	}
	return { directives: out, findings };
}

/** Find one directive by id in a registry. */
export function findDirective(
	directives: readonly SteeringDirective[],
	id: string,
): { type: "found"; directive: SteeringDirective } | { type: "refused"; reason: SteeringDirectiveRefusal } {
	const directive = directives.find((d) => d.id === id);
	if (directive === undefined) {
		return refused("unknown-directive", "id", `unknown directive ${id}`);
	}
	return { type: "found", directive };
}
