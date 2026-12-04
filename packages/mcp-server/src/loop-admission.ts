/**
 * GSPL loop admission under host pressure (Phase 7, unit U1): pure policy for
 * the loop write paths.
 *
 * Existing admission (`admission.ts`, read-only reference) meters requests per
 * surface with tokens and a breaker. This module is a different concern: when
 * the host is under pressure (near-full disk or saturated load), the loop
 * degrades record-only instead of halting. Transitions keep being recorded;
 * recall and anchor work are paused, never corrupted and never halted.
 *
 * `AdmissionMode` is imported as a type from `admission.ts` so the loop
 * honours the same `off`/`shadow`/`enforce` modes: `off` allows everything,
 * `shadow` allows everything but marks the verdict `shadow: true`, `enforce`
 * applies the record-only policy.
 *
 * Pressure detection (`hostPressure`) uses stack-known thresholds: free disk
 * below 10% or 1-minute load average above 8 means high pressure.
 */
import type { AdmissionMode } from "./admission.ts";
import { leaseState, sameHolder, type LeaseHolder, type LeaseSnapshot } from "./lease.ts";

/** Host pressure level driving the record-only degradation. */
export type HostPressure = "normal" | "high";

/** The loop write-path operations admitted by this policy. */
export type LoopOperation = "record" | "recall" | "anchor";

/** What the loop may do for one operation under the given pressure. */
export type LoopAdmissionDecision = "allow" | "record-only" | "deny";

/** Free disk percent below which the host is under high pressure. */
export const HOST_PRESSURE_DISK_FREE_PCT_THRESHOLD = 10;

/** Load average above which the host is under high pressure. */
export const HOST_PRESSURE_LOAD_AVG_THRESHOLD = 8;

/** Steady-state host signals the pressure detector reads. */
export interface HostPressureInput {
	diskFreePct: number;
	loadAvg: number;
}

/** One request to the loop admission policy. */
export interface LoopAdmissionInput {
	pressure: HostPressure;
	operation: LoopOperation;
	mode: AdmissionMode;
}

/** The loop admission verdict: the decision plus which activities pause. */
export interface LoopAdmissionResult {
	decision: LoopAdmissionDecision;
	pauseRecall: boolean;
	pauseAnchor: boolean;
	/** Present and `true` only in `shadow` mode: allowed, but would degrade. */
	shadow?: boolean;
}

/**
 * Detect host pressure from steady-state signals. High pressure when free disk
 * is below 10% or load average is above 8 (both stack-known thresholds);
 * boundary values (exactly 10% / exactly 8) are still normal.
 */
export function hostPressure(input: HostPressureInput): HostPressure {
	return input.diskFreePct < HOST_PRESSURE_DISK_FREE_PCT_THRESHOLD ||
		input.loadAvg > HOST_PRESSURE_LOAD_AVG_THRESHOLD
		? "high"
		: "normal";
}

/**
 * Admit one loop operation under host pressure.
 *
 * - `off`: allow everything; nothing pauses.
 * - `shadow`: allow everything, mark `shadow: true`; the pause flags carry the
 *   enforce-equivalent values so the would-be degradation stays observable.
 * - `enforce`: normal pressure allows everything; high pressure pauses recall
 *   and anchor. Under high pressure `record` still allows (transitions are
 *   recorded) while `recall`/`anchor` are `record-only`: paused, never
 *   corrupted and never halted.
 */
export function loopAdmission(input: LoopAdmissionInput): LoopAdmissionResult {
	const { pressure, operation, mode } = input;

	if (mode === "off") {
		return { decision: "allow", pauseRecall: false, pauseAnchor: false };
	}

	const paused = pressure === "high";
	const recordOnly = pressure === "high" && operation !== "record";

	if (mode === "shadow") {
		return { decision: "allow", pauseRecall: paused, pauseAnchor: paused, shadow: true };
	}

	return {
		decision: recordOnly ? "record-only" : "allow",
		pauseRecall: paused,
		pauseAnchor: paused,
	};
}

/** Why the record-only policy applies (or does not) for one operation. */
export function recordOnlyReason(pressure: HostPressure, operation: LoopOperation): string {
	if (pressure !== "high") {
		return "normal host pressure: no record-only degradation";
	}
	if (operation === "record") {
		return "high host pressure: record continues; transitions are still recorded";
	}
	return `high host pressure: ${operation} is paused (record-only); transitions are still recorded`;
}
// ---------------------------------------------------------------------------
// S4 lane checkpoint grant (lane lease fencing, fenced)
// ---------------------------------------------------------------------------

/** A lane write that may be fenced by the node's lease. Checkpoint and verify act on the lane's leased node worktree. */
export type LaneCheckpointAction = "session_checkpoint" | "checkpoint_verify";

/** Every lane write this fence judges: checkpoints and verify, plus the rollback a lane is never granted. */
export type LaneWriteAction = LaneCheckpointAction | "session_rollback";

/**
 * The two new refusal kinds this fence adds. `stale-lease` covers an expired,
 * unheld or holder-mismatched lease; `rollback-controller-only` is the server-side
 * refusal for a lane rollback attempt (the guard alone does not settle it).
 */
export type LaneFenceRefusalKind = "stale-lease" | "rollback-controller-only";

/** A typed lane-fence refusal: the action named, the lease at issue, and the policy. */
export interface LaneFenceRefusal {
	kind: LaneFenceRefusalKind;
	/** The write that was refused, named (e.g. `session_rollback`). */
	action: string;
	/** The lease id the refusal carries: the stored lease id when there is one, else the presented id. */
	lease_id: string | null;
	/** One of `unheld`, `expired`, `holder-mismatch`, `lease-mismatch`, or the controller-only reason for rollback. */
	reason: string;
	/** The policy the refusal enforces, in one sentence. */
	policy: string;
}

/** One lane request to the lease fence. */
export interface LaneLeaseFenceInput {
	action: LaneWriteAction;
	/** The lane acting, as the lease holder identity (surface + session). */
	holder: LeaseHolder;
	/** The lease id the lane presents; must name the stored lease id to pass. */
	presentedLeaseId: string | null | undefined;
	/** The node's lease as the index holds it. */
	lease: LeaseSnapshot;
	/** Epoch millis the lease state is judged against (injected so tests pin it). */
	now: number;
}

/** The fence verdict: an admitted checkpoint carries its ledger note; a refusal is typed. */
export type LaneLeaseFenceDecision =
	| { ok: true; lease_id: string; ledgerNote: LaneLeaseLedgerNote }
	| { ok: false; refusal: LaneFenceRefusal };

/** What the checkpoint ledger note of an admitted lane checkpoint carries: the lease id. */
export interface LaneLeaseLedgerNote {
	lease_id: string;
}

/** The ledger note fragment an admitted lane checkpoint records: the lease id it was granted under. */
export function laneLeaseLedgerNote(leaseId: string): LaneLeaseLedgerNote {
	return { lease_id: leaseId };
}

/** The typed refusal a lane rollback attempt receives at the server: rollback is controller-only. */
export function laneRollbackRefusal(action: string): LaneFenceRefusal {
	return {
		kind: "rollback-controller-only",
		action,
		lease_id: null,
		reason: `${action} refused: rollback is controller-only`,
		policy: "lanes may checkpoint their leased node's worktree; only the controller may roll back",
	};
}

function staleLeaseRefusal(action: string, lease: LeaseSnapshot, presentedLeaseId: string | null | undefined, reason: string): LaneFenceRefusal {
	return {
		kind: "stale-lease",
		action,
		lease_id: lease.lease_id ?? presentedLeaseId ?? null,
		reason,
		policy: "a lane may checkpoint only while its lease on the node is held by it and unexpired",
	};
}

/**
 * Fence one lane write by the node's lease (S4 4.1).
 *
 * - Rollback is refused first and always: a lane never rolls back, whatever its
 *   lease. The refusal names the action and the controller-only policy.
 * - `session_checkpoint` / `checkpoint_verify` are admitted only when the lane
 *   holds a live lease on the node's worktree: the stored lease is held (not
 *   free or expired), held by exactly this lane, and the presented id names it.
 *   The admitted verdict carries the lease id for the checkpoint ledger note.
 * - Anything else is a typed `stale-lease` refusal carrying the lease id and the
 *   reason (`unheld`, `expired`, `holder-mismatch` or `lease-mismatch`).
 *
 * Pure: it reads no store and reaches no worktree; the caller supplies the lease
 * snapshot as the index holds it. Non-lane callers never come through here, so
 * every existing refusal shape is unchanged for them.
 */
export function laneLeaseFence(input: LaneLeaseFenceInput): LaneLeaseFenceDecision {
	const { action, holder, presentedLeaseId, lease, now } = input;

	if (action === "session_rollback") {
		return { ok: false, refusal: laneRollbackRefusal(action) };
	}

	const state = leaseState(lease, now);
	if (state === "free") {
		return { ok: false, refusal: staleLeaseRefusal(action, lease, presentedLeaseId, "unheld") };
	}
	if (state === "expired") {
		return { ok: false, refusal: staleLeaseRefusal(action, lease, presentedLeaseId, "expired") };
	}
	if (!sameHolder(lease, holder)) {
		return { ok: false, refusal: staleLeaseRefusal(action, lease, presentedLeaseId, "holder-mismatch") };
	}
	if (!presentedLeaseId || presentedLeaseId !== lease.lease_id) {
		return { ok: false, refusal: staleLeaseRefusal(action, lease, presentedLeaseId, "lease-mismatch") };
	}

	const leaseId = lease.lease_id as string;
	return { ok: true, lease_id: leaseId, ledgerNote: laneLeaseLedgerNote(leaseId) };
}
