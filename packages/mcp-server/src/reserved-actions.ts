/**
 * The ledger actions an ordinary caller may not write through `events_emit` or `POST /events`.
 *
 * A reader of the ledger trusts some notes by their `payload.action` alone: a signer rotation retires a key, a forget batch
 * names memory to forget, a checkpoint or a rollback note is the record a rollback is judged by. The event carries no proof of
 * who wrote it (its `surface` is attribution a non-swarm token may choose, its `actor` is self-declared), so the only point
 * that can keep those notes honest is the door callers write through. These actions are written by the server itself
 * (`Substrate.emit` from `session_checkpoint`, `session_rollback_commit` and `memoryForget`, which do not pass this check) or,
 * for the signer rotation and the re-anchor record, by an operator; a tokened caller that is not an operator is refused, and an operator is held to its
 * own authenticated surface (the surface `operatorSurfaces` reads rotations and re-anchors from).
 * The docs canary's report (`docs.canary`) is the one host-job action: only the `substrate` token acting as itself may write it.
 * The cross-layer reconcile's records (`reconcile.plan`, `reconcile.applied`) are written only by the reconcile run, straight to the ledger; no caller emits them through this door, an operator included.
 *
 * ONE list: add an action here when a reader starts to treat it as authoritative.
 */
import { ANCHOR_SIGNER_ROTATE_ACTION } from "@substrate/ledger";
import { RECONCILE_APPLIED_ACTION, RECONCILE_PLAN_ACTION } from "./cross-layer-reconcile.ts";
import { DOCS_CANARY_ACTION, DOCS_CANARY_SURFACE } from "./corpus/slo.ts";
import { CORPUS_ROOT_ACTION } from "./corpus/root.ts";
import { FORGET_ACTION } from "./memory-forget.ts";
import {
	ACTIONS_WORK_ORDER_CLAIMED_ACTION,
	ACTIONS_WORK_ORDER_COMPLETED_ACTION,
	ACTIONS_WORK_ORDER_FAILED_ACTION,
	ACTIONS_WORK_ORDER_OPENED_ACTION,
} from "./loop-actions-queue.ts";
import { MESSAGE_DELIVERED_ACTION, MESSAGE_QUEUED_ACTION, MESSAGE_READ_ACTION } from "./steering-messaging.ts";
import { HTIL_ANSWER_ACTION, HTIL_ASK_ACTION, HTIL_ESCALATED_ACTION, HTIL_EXPIRED_ACTION } from "./loop-htil-bus.ts";
import { CONFORMANCE_SUBMIT_ACTION, CONFORMANCE_VERDICT_ACTION } from "./loop-conformance.ts";
import { ANCHOR_REANCHOR_ACTION } from "./reanchor-plan.ts";
import { SESSION_CHECKPOINT_ACTION, SESSION_ROLLBACK_ACTION, SESSION_ROLLBACK_REFUSED_ACTION } from "./session-events.ts";
import { FORGET_BATCH_ACTION } from "./session-rollback.ts";
import { LOOP_PHASE_SNAPSHOT_ACTION } from "./loop-phase-checkpoint.ts";
import { EVENT_ACK_ACTION } from "./event-ack.ts";
import { CONSUMER_CHECKPOINT_ACTION, CONSUMER_RESET_ACTION } from "./consumer-checkpoint.ts";
import { CONSUMER_REGISTER_ACTION, CONSUMER_RETIRE_ACTION } from "./consumer-registry.ts";
import { VERDICT_RECORD_ACTION } from "./verdict-graph.ts";
import { PRECEDENT_APPLIED_ACTION } from "./gate-precedent.ts";
import { DIFF_RISK_ACTION } from "./diff-risk.ts";
import { FAILURE_ACTION } from "./failure-modes.ts";
import { BUDGET_SET_ACTION } from "./loop-budget.ts";
import { DEPENDENCY_ACTION } from "./loop-dependencies.ts";
import { PROGRAMME_ACTION } from "./programme-graph.ts";
import { SUBGRAPH_ACTION } from "./subgraph-library.ts";
import { HALT_ADVISED_ACTION } from "./loop-health.ts";
import { LEASE_ACQUIRE_ACTION, LEASE_RELEASE_ACTION, LEASE_RENEW_ACTION, LEASE_VIOLATION_ACTION } from "./aggregate-lease.ts";
import { DRILL_DIVERGENCE_ACTION } from "./drills.ts";
import { EVENT_GATE_ACTION } from "./event-gate.ts";
import { EVENT_SCHEMA_ACTION } from "./event-schema.ts";
import { PHASE_CANCELLED_ACTION, PHASE_DELIVERED_ACTION, PHASE_EXPIRED_ACTION, PHASE_STAGED_ACTION } from "./steering-phase.ts";
import { HUDDLE_CLOSED_ACTION, HUDDLE_HELD_ACTION, HUDDLE_OPENED_ACTION, HUDDLE_TURN_ACTION, HUDDLE_WAKE_ACTION } from "./huddle.ts";
import { ROOM_MESSAGE_ACTION, ROOM_POST_ACTION, ROOM_POST_FAILED_ACTION, ROOM_WAKE_ACTION, ROOM_WATCH_ACTION, ROOM_WATCHED_ACTION } from "./room-record.ts";

export const RESERVED_NOTE_ACTIONS: ReadonlySet<string> = new Set([
	// A huddle's state is read from these notes alone (v1.20 HC-30).
	HUDDLE_OPENED_ACTION,
	HUDDLE_TURN_ACTION,
	HUDDLE_HELD_ACTION,
	HUDDLE_CLOSED_ACTION,
	HUDDLE_WAKE_ACTION,
	ANCHOR_SIGNER_ROTATE_ACTION,
	EVENT_ACK_ACTION,
	CONSUMER_CHECKPOINT_ACTION,
	CONSUMER_RESET_ACTION,
	CONSUMER_REGISTER_ACTION,
	CONSUMER_RETIRE_ACTION,
	VERDICT_RECORD_ACTION,
	PRECEDENT_APPLIED_ACTION,
	DIFF_RISK_ACTION,
	FAILURE_ACTION,
	BUDGET_SET_ACTION,
	DEPENDENCY_ACTION,
	PROGRAMME_ACTION,
	SUBGRAPH_ACTION,
	HALT_ADVISED_ACTION,
	LEASE_ACQUIRE_ACTION,
	LEASE_RENEW_ACTION,
	LEASE_RELEASE_ACTION,
	LEASE_VIOLATION_ACTION,
	DRILL_DIVERGENCE_ACTION,
	EVENT_GATE_ACTION,
	EVENT_SCHEMA_ACTION,
	PHASE_STAGED_ACTION,
	PHASE_DELIVERED_ACTION,
	PHASE_CANCELLED_ACTION,
	PHASE_EXPIRED_ACTION,
	ANCHOR_REANCHOR_ACTION,
	SESSION_CHECKPOINT_ACTION,
	SESSION_ROLLBACK_ACTION,
	SESSION_ROLLBACK_REFUSED_ACTION,
	FORGET_BATCH_ACTION,
	FORGET_ACTION,
	DOCS_CANARY_ACTION,
	CORPUS_ROOT_ACTION,
	RECONCILE_PLAN_ACTION,
	RECONCILE_APPLIED_ACTION,
	// FSM Program SB-4: the HTIL bus's lifecycle records. The asking graph resumes from an answer note and the
	// operator trusts the queue's asks and expiry findings, so all three are written only by the bus itself
	// (server-side emits through the `htil_ask` / `htil_answer` tools and the bus sweep).
	HTIL_ASK_ACTION,
	HTIL_ANSWER_ACTION,
	HTIL_EXPIRED_ACTION,
	// F19 (SPE-51527): an escalation raises a question's severity and widens who may answer it, so it is written only by the bus.
	HTIL_ESCALATED_ACTION,
	// F11 (SPE-51524): a receipt is evidence the sender relies on, so the three message actions are written only by the service itself.
	MESSAGE_QUEUED_ACTION,
	MESSAGE_DELIVERED_ACTION,
	MESSAGE_READ_ACTION,
	// FSM Program SB-3: the conformance runner's records. A verdict is the hosted evaluation's word on a
	// project's table, so both actions are written only by the conformance facade itself (server-side emits
	// through the `conformance_submit` / `conformance_evaluate` tools and the operator seed).
	CONFORMANCE_SUBMIT_ACTION,
	CONFORMANCE_VERDICT_ACTION,
	// Muse Code Actions (programme design §7): the work-order queue's lifecycle records. A drainer trusts a
	// claim or a result by its action alone, so all four are written only by the queue itself
	// (server-side emits through the `actions_work_order_*` tools).
	ACTIONS_WORK_ORDER_OPENED_ACTION,
	ACTIONS_WORK_ORDER_CLAIMED_ACTION,
	ACTIONS_WORK_ORDER_COMPLETED_ACTION,
	ACTIONS_WORK_ORDER_FAILED_ACTION,
	// F21 (SPE-51539): a phase snapshot is the state a resuming agent starts from, so it is written only by the service itself.
	LOOP_PHASE_SNAPSHOT_ACTION,
	// v1.20 HC-20, HC-11: what agents said to each other and who was noticed; the room recorder reads its own notes back.
	ROOM_POST_ACTION,
	ROOM_POST_FAILED_ACTION,
	ROOM_WAKE_ACTION,
	ROOM_WATCH_ACTION,
	ROOM_WATCHED_ACTION,
	ROOM_MESSAGE_ACTION,
	// Client doors never carry the anchor job's notes: run sealing and forget commitments read them as on-chain proof.
	"anchor",
	// The data plane's flag evidence (CF-SUBSTRATE-02) and writer evidence (CF-SUBSTRATE-01): the server's own counts.
	"substrate.flag.comparison",
	"substrate.authority.write",
	// The data plane's server-written notes: a court ruling hint, a loop checkpoint segment and a dependency notice.
	"court.ruled",
	"loops.checkpoint.segment",
	"loops.dependency.notice",
]);

/**
 * The reserved actions a host job writes with its own surface token rather than an operator: action to the one surface that may
 * write it. The `substrate` surface is never an operator (`isOperator` in `config.ts`), so the operator rule cannot cover it. The
 * docs canary's readings feed the recall gauge and the `corpus` fabric row, so a breach must not be hideable by any other caller.
 */
const HOST_JOB_ACTIONS: ReadonlyMap<string, string> = new Map([[DOCS_CANARY_ACTION, DOCS_CANARY_SURFACE]]);

/** The reconcile's own records. The reconcile run appends them straight to the ledger, which is not this door, so no caller may emit them here, an operator included. */
const RECONCILE_ACTIONS: ReadonlySet<string> = new Set([RECONCILE_PLAN_ACTION, RECONCILE_APPLIED_ACTION]);

/** The reserved action a payload names, or null. `payload` is whatever the caller sent, so anything that is not an object names none. */
export function reservedActionOf(payload: unknown): string | null {
	if (payload === null || typeof payload !== "object" || Array.isArray(payload)) return null;
	const action = (payload as Record<string, unknown>)["action"];
	return typeof action === "string" && RESERVED_NOTE_ACTIONS.has(action) ? action : null;
}

/**
 * Why an emit naming a reserved action is refused, or null when it may stand (not reserved, or an operator writing as itself).
 *
 * `surface` is the surface the event would be attributed to; `callerSurface` the token's own, null on an untokened local run.
 * Both refusals start with the stable name `reserved-action`, and nothing is written for either.
 */
export function reservedEmitRefusal(input: { payload: unknown; surface: string; callerSurface: string | null; isOperator: boolean }): string | null {
	const action = reservedActionOf(input.payload);
	if (action === null) return null;
	if (RECONCILE_ACTIONS.has(action)) return `reserved-action: "${action}" is written by the substrate's cross-layer reconcile run itself, so this caller cannot emit it; nothing was written`;
	// A host job's report: its own token, acting as itself, is the one authority. An operator is not (its event would carry no
	// weight with the reader), except a bare local run, which has no token to check.
	const hostJob = HOST_JOB_ACTIONS.get(action);
	if (hostJob !== undefined) {
		if (input.callerSurface === hostJob && input.surface === hostJob) return null;
		if (input.callerSurface === null && input.isOperator) return null;
		return `reserved-action: "${action}" is written by the substrate itself or by the ${hostJob} host job's own token, so this token cannot emit it; nothing was written`;
	}
	if (!input.isOperator) return `reserved-action: "${action}" is written by the substrate itself or by an operator, so this token cannot emit it; nothing was written`;
	if (input.callerSurface !== null && input.surface !== input.callerSurface) {
		return `reserved-action: "${action}" is attributed to the operator's own surface ${input.callerSurface}, not ${input.surface}; nothing was written`;
	}
	return null;
}
