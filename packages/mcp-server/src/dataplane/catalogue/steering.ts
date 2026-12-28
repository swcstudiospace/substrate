/**
 * Catalogue surface `steering`: live session steering and the SpacetimeDB live layer.
 * PostgreSQL stays the authority for sessions and directives; SpacetimeDB carries live
 * state and hashes, and durable facts leave it through an outbox.
 */

import type { LiveSessionSnapshot } from "../../planning/steering-sessions-store.ts";
import type { SteeringDirective as PlanningDirective, SteeringRecord } from "../../planning/steering.ts";
import type { SteeringSubscription } from "../../planning/steering-subscriptions.ts";
import type { SteeringDirective as LoopDirective } from "../../loop-steering.ts";
import type { MessageMeta, Receipt } from "../../steering-messaging.ts";

import type { FeatureSpec } from "./spec.ts";

export interface UnifiedDirective {
	directiveId: string;
	sequence: number;
	targetSessionId: string;
	verb: PlanningDirective["action"] | "resume" | "kill";
	source: "inbox" | "loop" | "control-plane";
	loopTarget: LoopDirective["target"] | null;
	state: "issued" | "delivered" | "acknowledged" | "applied" | "declined" | "expired";
}
export interface InboxProjection {
	sessionId: string;
	record: SteeringRecord;
	sequence: number;
}
export interface DeliveryReceipt extends Receipt {
	meta: MessageMeta;
}
export interface LiveDirectiveRow {
	directiveId: string;
	sessionId: string;
	sequence: number;
	bodyHash: string;
	deliveredAt: string | null;
}
export interface SteeringOutboxRow {
	requestId: number;
	kind: "directive" | "ack" | "presence";
	payloadHash: string;
	attempts: number;
	state: "pending" | "dispatched" | "done" | "failed";
}
export interface ToolBoundaryCheckpoint {
	sessionId: string;
	toolCallId: string;
	pendingDirectiveIds: string[];
	decision: "proceed" | "hold" | "redirect";
}
export interface PauseGate {
	sessionId: LiveSessionSnapshot["session"];
	directiveId: string;
	enforcedBy: "hook" | "gateway" | "advisory";
	violations: string[];
}
export interface EffectEvidence {
	directiveId: string;
	claimedOutcome: "applied" | "declined";
	eventIds: string[];
	verdict: "corroborated" | "contradicted" | "no-evidence";
}
export interface DirectiveSupersession {
	directiveId: string;
	supersededBy: string | null;
	revokedBy: string;
}
export interface DirectiveFanout {
	fanoutId: string;
	selector: { graphId?: string; repo?: string; surface?: string };
	targets: { sessionId: string; directiveId: string }[];
	quorum: number;
}
export interface DirectiveRetarget {
	directiveId: string;
	fromSessionId: string;
	toSessionId: string;
	lineage: SteeringSubscription["sessionId"][];
}
export interface DirectiveSequence {
	sequenceId: string;
	steps: { directiveId: string; dependsOn: string[] }[];
	cursor: number;
}
export interface DirectiveContention {
	sessionId: string;
	directiveIds: string[];
	resolvedBy: string | null;
	winner: string | null;
}
export interface ConditionalDirective {
	directive: PlanningDirective;
	trigger: { eventKind: string; pathScope?: string; notBefore?: string };
	expiresAt: string;
}
export interface LivenessView {
	sessionId: string;
	leaseExpiresAt: LiveSessionSnapshot["expiresAt"];
	presenceSeenAt: string | null;
	boardSeenAt: string | null;
	verdict: "live" | "quiet" | "lost";
}
export interface SessionTailSubscription {
	sessionId: string;
	operator: string;
	fromSequence: number;
	dropped: number;
}
export interface KillOrder {
	directiveId: string;
	sessionId: string;
	graceMs: number;
	approvedBy: string | null;
	revokedLeaseEpochs: number[];
}
export interface SteeringContextItem {
	directive: PlanningDirective;
	priority: 0 | 1 | 2 | 3;
	tokens: number;
}

export interface SteeringTypes {
	UnifiedDirective: UnifiedDirective;
	InboxProjection: InboxProjection;
	DeliveryReceipt: DeliveryReceipt;
	LiveDirectiveRow: LiveDirectiveRow;
	SteeringOutboxRow: SteeringOutboxRow;
	ToolBoundaryCheckpoint: ToolBoundaryCheckpoint;
	PauseGate: PauseGate;
	EffectEvidence: EffectEvidence;
	DirectiveSupersession: DirectiveSupersession;
	DirectiveFanout: DirectiveFanout;
	DirectiveRetarget: DirectiveRetarget;
	DirectiveSequence: DirectiveSequence;
	DirectiveContention: DirectiveContention;
	ConditionalDirective: ConditionalDirective;
	LivenessView: LivenessView;
	SessionTailSubscription: SessionTailSubscription;
	KillOrder: KillOrder;
	SteeringContextItem: SteeringContextItem;
}

export const STEERING_FEATURES = [
	{
		id: "CF-STEERING-01",
		surface: "steering",
		name: "One directive lifecycle across the three steering models",
		problem: "The live inbox, loop directives and the SpacetimeDB control plane use different verbs and states, so one instruction cannot be followed across them.",
		types: ["UnifiedDirective"],
		states: ["issued", "delivered", "acknowledged", "applied", "declined", "expired"],
		transitions: [
			"issued->delivered when the target session receives it",
			"delivered->acknowledged when the session answers",
			"acknowledged->applied when the outcome is applied",
			"acknowledged->declined when the outcome is declined",
			"issued->expired when the TTL passes",
			"delivered->expired when the TTL passes",
		],
		store: "postgres:planning_steering_audit",
		derived: ["spacetime:cp_steering", "timescale:actor_transitions"],
		idempotencyKey: "directive_id",
		events: ["steering.issued", "steering.delivered", "steering.applied"],
		authz: "existing operator and agent principal rules per source",
		degradation: "A source that cannot be mapped stays on its own model and is reported as unmapped.",
		acceptance: [
			"Given a loop directive, when acknowledged through the inbox, then both views show one lifecycle.",
			"Given conflicting terminal reports from two sources, then the first stands and the second is refused.",
		],
		dependsOn: ["CF-STEERING-02"],
		phase: 162,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-STEERING-02",
		surface: "steering",
		name: "Inbox that survives restart without opting in to audit",
		problem: "The inbox is process memory restored from an opt-in audit table, so with the table off every queued directive is lost on restart.",
		types: ["InboxProjection"],
		states: ["queued", "restored", "acknowledged", "expired"],
		transitions: [
			"queued->restored when the server reloads it",
			"queued->acknowledged when the session answers",
			"restored->acknowledged when the session answers",
			"queued->expired when the TTL passes",
			"restored->expired when the TTL passes",
		],
		store: "postgres:steering_inbox",
		derived: ["dragonfly:steering-inbox"],
		idempotencyKey: "directive_id",
		events: ["steering.queued", "steering.restored"],
		authz: "unchanged queue and ack checks",
		degradation: "Database down: queue is refused 503 before effect.",
		acceptance: [
			"Given a queued directive, when the server restarts, then it is delivered once in its original sequence.",
			"Given an ack racing the reload, then it applies once.",
		],
		dependsOn: [],
		phase: 156,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-STEERING-03",
		surface: "steering",
		name: "Durable delivery receipts per directive",
		problem: "Sender-visible queued, delivered and read receipts come from a 2000-entry in-memory index, so older or pre-restart messages show nothing.",
		types: ["DeliveryReceipt"],
		states: ["queued", "delivered", "read", "resolved"],
		transitions: [
			"queued->delivered when the recipient hook receives it",
			"delivered->read when the recipient marks it",
			"read->resolved when applied or declined",
			"delivered->resolved when acknowledged without a read mark",
		],
		store: "timescale:steering_receipts",
		derived: ["greptime:agent_events"],
		idempotencyKey: "(directive_id, kind)",
		events: ["steering.message.queued", "steering.message.delivered", "steering.message.read"],
		authz: "sender and recipient surfaces only",
		degradation: "Hypertable down: receipts buffer in a bounded queue with counted drops.",
		acceptance: [
			"Given 5000 directives and a restart, then the first still reports its receipts.",
			"Given a duplicate delivered report, then one receipt exists.",
		],
		dependsOn: ["CF-STEERING-02"],
		phase: 161,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-STEERING-04",
		surface: "steering",
		name: "Push delivery through SpacetimeDB subscriptions",
		problem: "Delivery relies on long-poll waiters capped at 4 per session and 256 in total, and on hooks that run only at tool boundaries.",
		types: ["LiveDirectiveRow"],
		states: ["published", "subscribed", "delivered", "retired"],
		transitions: [
			"published->subscribed when the session's client subscribes",
			"subscribed->delivered when the client confirms the row",
			"published->retired when the directive expires",
			"delivered->retired when acknowledged",
		],
		store: "spacetime:live_directive",
		derived: ["postgres:steering_inbox"],
		idempotencyKey: "(directive_id, sequence)",
		events: ["steering.delivered"],
		authz: "session identity sees only its own rows; bodies fetched from the server",
		degradation: "SpacetimeDB down: long-poll and piggyback delivery carry on unchanged.",
		acceptance: [
			"Given 500 live sessions, then each receives its directive without a waiter-cap refusal.",
			"Given push and long-poll both deliver, then the hook injects it once.",
		],
		dependsOn: ["CF-STEERING-02"],
		phase: 163,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-STEERING-05",
		surface: "steering",
		name: "Exactly-once export of live steering state",
		problem: "Live-state changes made in SpacetimeDB have no steering path into the durable stores, and a mirror that drops writes cannot be a record.",
		types: ["SteeringOutboxRow"],
		states: ["pending", "dispatched", "done", "failed"],
		transitions: [
			"pending->dispatched when the exporter claims it",
			"dispatched->done when Timescale commits",
			"dispatched->pending when the claim times out",
			"dispatched->failed when attempts are exhausted",
			"failed->pending when an operator replays",
		],
		store: "spacetime:cp_seam_request",
		derived: ["timescale:steering_history"],
		idempotencyKey: "(request_id, payload_hash)",
		events: ["steering.exported", "steering.export.failed"],
		authz: "exporter writer identity only",
		degradation: "Timescale down: rows stay pending; reducers keep working.",
		acceptance: [
			"Given an exporter crash after commit, when replayed, then no duplicate row appears.",
			"Given five failures, then the row is failed and listed, never discarded.",
		],
		dependsOn: ["CF-STEERING-04"],
		phase: 163,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-STEERING-06",
		surface: "steering",
		name: "Tool-boundary steering checkpoints",
		problem: "Whether a pending directive is seen before the next side effect depends on the harness, and no record shows what was pending when a tool ran.",
		types: ["ToolBoundaryCheckpoint"],
		states: ["clear", "pending", "held", "released"],
		transitions: [
			"clear->pending when a directive arrives",
			"pending->held when the verb is pause and the next tool is about to run",
			"pending->clear when injected",
			"held->released when resumed",
			"released->clear when acknowledged",
		],
		store: "timescale:steering_checkpoints",
		derived: [],
		idempotencyKey: "(session_id, tool_call_id)",
		events: ["steering.checkpoint"],
		authz: "the session's own binding proof",
		degradation: "Server unreachable: the hook proceeds and records an unchecked boundary.",
		acceptance: [
			"Given a redirect queued before a tool call, then the agent sees it before that call runs.",
			"Given a directive arriving mid-call, then it is applied at the next boundary and the gap is recorded.",
		],
		dependsOn: ["CF-STEERING-02", "CF-LEDGER-01"],
		phase: 162,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-STEERING-07",
		surface: "steering",
		name: "Enforced pause with violation detection",
		problem: "A directive is advice and hooks fail open, so a paused agent can keep editing and nothing notices.",
		types: ["PauseGate"],
		states: ["requested", "enforced", "violated", "lifted"],
		transitions: [
			"requested->enforced when the gate is armed at the boundary",
			"enforced->violated when a mutating tool receipt arrives during the pause",
			"violated->enforced when the operator re-arms",
			"enforced->lifted when resume is applied",
		],
		store: "postgres:pause_gates",
		derived: ["timescale:actor_transitions"],
		idempotencyKey: "directive_id",
		events: ["steering.paused", "steering.pause.violated", "steering.resumed"],
		authz: "operator only",
		degradation: "Gate unreadable: the gate is advisory and labelled so.",
		acceptance: [
			"Given a paused session, when it attempts an edit through a supporting hook, then the edit is refused.",
			"Given an unsupported harness edits anyway, then a violation is raised within one receipt.",
		],
		dependsOn: ["CF-STEERING-06"],
		phase: 162,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-STEERING-08",
		surface: "steering",
		name: "Corroboration of applied acknowledgements",
		problem: "applied is self-reported by the agent and no check compares it with what the session then did.",
		types: ["EffectEvidence"],
		states: ["claimed", "corroborated", "contradicted", "unverifiable"],
		transitions: [
			"claimed->corroborated when later receipts match the directive",
			"claimed->contradicted when receipts violate it",
			"claimed->unverifiable when the session ends with no receipts",
			"unverifiable->corroborated when spooled receipts arrive late",
		],
		store: "timescale:directive_effects",
		derived: [],
		idempotencyKey: "(directive_id, evidence_window)",
		events: ["steering.effect"],
		authz: "operators and the target surface read",
		degradation: "Receipts unavailable: verdict is unverifiable, never corroborated.",
		acceptance: [
			"Given a redirect acknowledged applied and unchanged behaviour, then the verdict is contradicted.",
			"Given late receipts, then the verdict is revised and both versions are kept.",
		],
		dependsOn: ["CF-LEDGER-01", "CF-STEERING-06"],
		phase: 159,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-STEERING-09",
		surface: "steering",
		name: "Revoke and supersede queued directives",
		problem: "A queued directive cannot be withdrawn or replaced, so a mistaken instruction is delivered alongside its correction.",
		types: ["DirectiveSupersession"],
		states: ["queued", "revoked", "superseded", "acknowledged"],
		transitions: [
			"queued->revoked when the author or operator revokes before ack",
			"queued->superseded when a replacement names it",
			"queued->acknowledged when the ack commits first",
		],
		store: "postgres:steering_inbox",
		derived: [],
		idempotencyKey: "(directive_id, superseded_by)",
		events: ["steering.revoked", "steering.superseded"],
		authz: "original author or operator",
		degradation: "Database down: revoke is refused and the directive stands.",
		acceptance: [
			"Given revoke and ack race, then exactly one wins and the loser is told which.",
			"Given a revoked directive already delivered, then the session receives a retraction.",
		],
		dependsOn: ["CF-STEERING-02"],
		phase: 156,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-STEERING-10",
		surface: "steering",
		name: "Fan-out to many sessions with quorum",
		problem: "A directive addresses one session id, so stopping every agent on a task means finding and queueing each by hand.",
		types: ["DirectiveFanout"],
		states: ["resolving", "dispatched", "satisfied", "partial"],
		transitions: [
			"resolving->dispatched when targets are snapshotted",
			"dispatched->satisfied when acks reach the quorum",
			"dispatched->partial when the TTL ends below quorum",
			"partial->satisfied when late acks arrive",
		],
		store: "postgres:steering_fanouts",
		derived: [],
		idempotencyKey: "(author, idempotency_key)",
		events: ["steering.fanout", "steering.fanout.satisfied"],
		authz: "operator only",
		degradation: "Registry unreadable: nothing is dispatched.",
		acceptance: [
			"Given 5 live sessions on a graph, then each gets one directive and one shared fanout id.",
			"Given a session starting after the snapshot, then it is reported as not targeted.",
		],
		dependsOn: ["CF-STEERING-02"],
		phase: 162,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-STEERING-11",
		surface: "steering",
		name: "Retargeting across session rotation",
		problem: "Closed and expired session ids are never reused, so directives queued for an agent that restarted are stranded until they time out.",
		types: ["DirectiveRetarget"],
		states: ["stranded", "proposed", "moved", "expired"],
		transitions: [
			"stranded->proposed when a successor session is found for the lineage",
			"proposed->moved when policy or an operator accepts",
			"proposed->stranded when refused",
			"stranded->expired when the TTL passes",
		],
		store: "postgres:steering_retargets",
		derived: [],
		idempotencyKey: "(directive_id, to_session_id)",
		events: ["steering.retargeted"],
		authz: "same owner surface and repository; redirect needs operator confirmation",
		degradation: "Lineage unknown: the directive stays stranded and the author is told.",
		acceptance: [
			"Given a restarted session with proven lineage, then the annotate moves once.",
			"Given two candidate successors, then nothing moves without an operator.",
		],
		dependsOn: ["CF-STEERING-02", "CF-STEERING-15"],
		phase: 162,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-STEERING-12",
		surface: "steering",
		name: "Ordered multi-step directive sequences",
		problem: "Steps such as pause, annotate then resume are independent messages that can be applied out of order or partially.",
		types: ["DirectiveSequence"],
		states: ["drafted", "running", "completed", "aborted"],
		transitions: [
			"drafted->running when the first step is queued",
			"running->running when a step applies and its dependents unlock",
			"running->completed when the last step applies",
			"running->aborted when a step is declined or expires",
		],
		store: "postgres:steering_sequences",
		derived: [],
		idempotencyKey: "(sequence_id, cursor)",
		events: ["steering.sequence.step", "steering.sequence.aborted"],
		authz: "operator only",
		degradation: "Database down: no further steps are released.",
		acceptance: [
			"Given step 2 depends on step 1, then it is not delivered before step 1 applies.",
			"Given an abort mid-sequence that left the session paused, then a resume is offered to the operator.",
		],
		dependsOn: ["CF-STEERING-09"],
		phase: 162,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-STEERING-13",
		surface: "steering",
		name: "Arbitration of contradicting operator directives",
		problem: "Conflict detection compares a directive with the active plan, not with other pending directives, so two operators can send opposite redirects.",
		types: ["DirectiveContention"],
		states: ["contended", "held", "resolved"],
		transitions: [
			"contended->held when a second incompatible directive queues",
			"held->resolved when an operator picks one",
			"held->resolved when priority and author rank decide",
			"contended->resolved when the later author withdraws",
		],
		store: "postgres:steering_contentions",
		derived: [],
		idempotencyKey: "(session_id, directive_id_set)",
		events: ["steering.contended", "steering.resolved"],
		authz: "operators",
		degradation: "Arbiter down: both are delivered marked contended.",
		acceptance: [
			"Given two pending redirects, then neither is injected until resolved.",
			"Given a pause among them, then the pause applies immediately.",
		],
		dependsOn: ["CF-STEERING-09"],
		phase: 162,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-STEERING-14",
		surface: "steering",
		name: "Conditional and scheduled directives",
		problem: "An operator can only steer now, so telling an agent something when it touches a path or finishes a phase means watching and waiting.",
		types: ["ConditionalDirective"],
		states: ["armed", "triggered", "queued", "expired"],
		transitions: [
			"armed->triggered when a matching event is observed",
			"triggered->queued when the target is live",
			"armed->expired when expiresAt passes",
			"triggered->expired when the target closed",
		],
		store: "postgres:steering_conditionals",
		derived: ["jetstream:continuum.steering"],
		idempotencyKey: "(conditional_id, trigger_event_id)",
		events: ["steering.armed", "steering.triggered"],
		authz: "operator only",
		degradation: "Event consumer down: triggers are evaluated on catch-up and late ones are labelled.",
		acceptance: [
			"Given a path trigger, when the matching edit receipt lands, then one directive queues.",
			"Given two matching events at once, then it fires once.",
		],
		dependsOn: ["CF-STEERING-02", "CF-LEDGER-01"],
		phase: 162,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-STEERING-15",
		surface: "steering",
		name: "Reconciled session liveness",
		problem: "Lease registry, Dragonfly presence and the SpacetimeDB board disagree about whether a session is alive and nothing reconciles them.",
		types: ["LivenessView"],
		states: ["live", "quiet", "lost", "closed"],
		transitions: [
			"live->quiet when presence lapses with a valid lease",
			"quiet->live when any proof of life arrives",
			"quiet->lost when the grace window passes",
			"live->closed when the session closes",
			"lost->closed when the lease expires",
		],
		store: "spacetime:session_liveness",
		derived: ["postgres:live_session_bindings", "dragonfly:presence"],
		idempotencyKey: "(session_id, observed_at)",
		events: ["session.liveness"],
		authz: "metadata only, as session discovery",
		degradation: "One source down: the verdict uses the rest and names the missing source.",
		acceptance: [
			"Given presence stale and lease valid, then the session shows quiet, not live.",
			"Given an out-of-order older heartbeat, then the verdict does not regress.",
		],
		dependsOn: [],
		phase: 163,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-STEERING-16",
		surface: "steering",
		name: "Operator live tail of a session's tool activity",
		problem: "An operator deciding how to steer sees presence and intent but not the calls the agent is making.",
		types: ["SessionTailSubscription"],
		states: ["requested", "streaming", "lagging", "ended"],
		transitions: [
			"requested->streaming when authorised",
			"streaming->lagging when the buffer overflows",
			"lagging->streaming when the reader catches up",
			"streaming->ended when the session or subscription closes",
		],
		store: "spacetime:session_tail",
		derived: ["timescale:tool_call_receipts"],
		idempotencyKey: "(session_id, operator, from_sequence)",
		events: ["session.tail.opened", "session.tail.closed"],
		authz: "operator only, audited, redacted summaries only",
		degradation: "SpacetimeDB down: poll the receipts hypertable.",
		acceptance: [
			"Given a secret in tool arguments, then it never appears in the tail.",
			"Given a slow reader, then the dropped count is shown and the agent is not slowed.",
		],
		dependsOn: ["CF-STEERING-15", "CF-LEDGER-01"],
		phase: 163,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-STEERING-17",
		surface: "steering",
		name: "Escalated stop with lease revocation",
		problem: "The control plane has a kill kind but the live inbox does not, and a runaway session keeps its node leases until they expire.",
		types: ["KillOrder"],
		states: ["proposed", "approved", "terminating", "terminated", "rejected"],
		transitions: [
			"proposed->approved when a second operator or HITL approves",
			"proposed->rejected when refused",
			"approved->terminating when the pause gate arms and the grace starts",
			"terminating->terminated when leases are revoked and the session closed",
		],
		store: "postgres:steering_kill_orders",
		derived: ["timescale:actor_transitions"],
		idempotencyKey: "directive_id",
		events: ["steering.kill.proposed", "steering.kill.terminated"],
		authz: "operator only, HITL approval",
		degradation: "Approval path down: fall back to pause; nothing is revoked.",
		acceptance: [
			"Given an approved kill, then lease epochs advance and the old holder's writes are refused.",
			"Given the session closes during grace, then the order completes without error.",
		],
		dependsOn: ["CF-STEERING-07", "CF-STEERING-10"],
		phase: 162,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-STEERING-18",
		surface: "steering",
		name: "Budgeted steering priority in the context window",
		problem: "Piggyback notices are cut to 3 entries of 200 characters regardless of priority, so a high-priority redirect can be truncated or crowded out.",
		types: ["SteeringContextItem"],
		states: ["queued", "included", "truncated", "consumed"],
		transitions: [
			"queued->included when it fits the budget",
			"queued->truncated when only a pointer fits",
			"truncated->included when budget frees",
			"included->consumed when acknowledged",
		],
		store: "dragonfly:ctx:<surface>:<session>",
		derived: ["timescale:context_assemblies"],
		idempotencyKey: "(session_id, directive_id)",
		events: ["context.steering.included"],
		authz: "the target session only",
		degradation: "Cache down: the existing fixed piggyback notice is used.",
		acceptance: [
			"Given more notes than fit, then high priority is included first and the rest are counted.",
			"Given a truncated directive, then the agent is given the id to read it in full.",
		],
		dependsOn: ["CF-STEERING-02"],
		phase: 160,
		priority: "P1",
		status: "catalogued",
	},
] as const satisfies readonly FeatureSpec<SteeringTypes>[];
