/** Events surface of the Continuum data plane catalogue: schemas, delivery guarantees and replay on JetStream. */
import type { FeatureSpec } from "./spec.ts";

export interface EventSchema {
	readonly subject: string;
	readonly version: number;
	readonly digest: string;
	readonly compatibility: "backward" | "forward" | "full";
	readonly fields: readonly { name: string; type: string; required: boolean }[];
}
export interface EventSchemaViolation {
	readonly subject: string;
	readonly version: number;
	readonly eventId: string;
	readonly path: string;
	readonly problem: string;
}
export interface EventWatermark {
	readonly stream: string;
	readonly lastLedgerAt: string;
	readonly lastPublishedId: string;
	readonly checkedAt: string;
}
export interface EventGap {
	readonly gapId: string;
	readonly from: string;
	readonly to: string;
	readonly missing: readonly string[];
	readonly republished: number;
}
export interface EventReplayRequest {
	readonly consumer: string;
	readonly fromSeq: number;
	readonly toSeq?: number;
	readonly reason: string;
	readonly requestedBy: string;
}
export interface EventReplayCursor {
	readonly consumer: string;
	readonly generation: number;
	readonly position: number;
	readonly target: number;
}
export interface EventDeadLetter {
	readonly id: string;
	readonly consumer: string;
	readonly subject: string;
	readonly streamSeq: number;
	readonly attempts: number;
	readonly error: string;
	readonly firstFailedAt: string;
}
export interface EventRedrive {
	readonly letterId: string;
	readonly action: "redrive" | "discard";
	readonly decidedBy: string;
	readonly note: string;
}
export interface EventStreamPolicy {
	readonly stream: string;
	readonly subjects: readonly string[];
	readonly maxAgeSeconds: number;
	readonly duplicateWindowSeconds: number;
	readonly maxBytes: number;
}
export interface EventPolicyDrift {
	readonly stream: string;
	readonly field: string;
	readonly expected: string;
	readonly actual: string;
	readonly severity: "info" | "data_loss_risk";
}
export interface EventCausality {
	readonly eventId: string;
	readonly correlationId: string;
	readonly causationId?: string;
	readonly sequence: number;
	readonly producer: string;
}
export interface EventCausalChain {
	readonly correlationId: string;
	readonly events: readonly string[];
	readonly orphans: readonly string[];
}
export interface EventUpcaster {
	readonly subject: string;
	readonly fromVersion: number;
	readonly toVersion: number;
	readonly fields: readonly { from: string; to: string }[];
	readonly defaults: Readonly<Record<string, string>>;
}
export interface EventUpcastFailure {
	readonly eventId: string;
	readonly fromVersion: number;
	readonly reason: string;
}
export interface EventLagBudget {
	readonly consumer: string;
	readonly maxPending: number;
	readonly maxAgeSeconds: number;
	readonly priority: "essential" | "optional";
}
export interface EventBackpressure {
	readonly consumer: string;
	readonly pending: number;
	readonly oldestSeconds: number;
	readonly shed: readonly string[];
}
export interface EventViewGrant {
	readonly principal: string;
	readonly subjects: readonly string[];
	readonly graphIds: readonly string[];
	readonly fields: readonly string[];
	readonly expiresAt: string;
}
export interface EventView {
	readonly subject: string;
	readonly eventId: string;
	readonly payload: Readonly<Record<string, unknown>>;
	readonly redacted: number;
}
export interface EventPattern {
	readonly patternId: string;
	readonly steps: readonly { subject: string; match: Readonly<Record<string, string>> }[];
	readonly withinSeconds: number;
	readonly absent?: string;
}
export interface EventTriggerState {
	readonly patternId: string;
	readonly correlationId: string;
	readonly matchedStep: number;
	readonly deadline: string;
}

export interface EventsTypes {
	EventSchema: EventSchema;
	EventSchemaViolation: EventSchemaViolation;
	EventWatermark: EventWatermark;
	EventGap: EventGap;
	EventReplayRequest: EventReplayRequest;
	EventReplayCursor: EventReplayCursor;
	EventDeadLetter: EventDeadLetter;
	EventRedrive: EventRedrive;
	EventStreamPolicy: EventStreamPolicy;
	EventPolicyDrift: EventPolicyDrift;
	EventCausality: EventCausality;
	EventCausalChain: EventCausalChain;
	EventUpcaster: EventUpcaster;
	EventUpcastFailure: EventUpcastFailure;
	EventLagBudget: EventLagBudget;
	EventBackpressure: EventBackpressure;
	EventViewGrant: EventViewGrant;
	EventView: EventView;
	EventPattern: EventPattern;
	EventTriggerState: EventTriggerState;
}

export const EVENTS_FEATURES = [
	{
		id: "CF-EVENTS-01",
		surface: "events",
		name: "Event subject schema registry",
		problem: "Fabric subjects carry hand-built payloads with no versioned schema, so a producer change can silently break every consumer.",
		types: ["EventSchema", "EventSchemaViolation"],
		states: ["draft", "checking", "active", "rejected", "retired"],
		transitions: ["draft->checking when a version is proposed", "checking->active when it is compatible with every live consumer", "checking->rejected when a required field was removed or retyped", "active->retired when no consumer reads that version"],
		store: "postgres:event_schemas",
		derived: ["dragonfly:events:schema:{subject}"],
		idempotencyKey: "subject + schema digest",
		events: ["proposed:fabric.events.schema.activated", "proposed:fabric.events.schema.violated"],
		authz: "Publishing a schema is an operator or CI action; producers and consumers only read.",
		degradation: "If the registry is unreachable events publish unchecked and the skip is counted.",
		acceptance: [
			"Given a change that removes a required field, when proposed, then it is rejected with the consumers affected.",
			"Given an invalid payload, when published in shadow, then it is delivered and a violation is recorded.",
		],
		dependsOn: [],
		phase: 161,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-EVENTS-02",
		surface: "events",
		name: "Ledger to stream gap repair",
		problem: "An event is stored before it is published, so a broker outage leaves ledger rows that no consumer ever receives and nothing notices.",
		types: ["EventWatermark", "EventGap"],
		states: ["aligned", "scanning", "repairing", "failed"],
		transitions: ["aligned->scanning when the reconcile interval elapses or the broker reconnects", "scanning->aligned when every stored id is present", "scanning->repairing when ids are missing", "repairing->aligned when the missing events are republished", "repairing->failed when the broker refuses past the retry budget", "failed->scanning when the broker recovers"],
		store: "greptime:agent_events",
		derived: ["postgres:event_watermarks", "nats:FABRIC"],
		idempotencyKey: "event id as Nats-Msg-Id",
		events: ["proposed:fabric.events.gap.detected", "proposed:fabric.events.gap.repaired"],
		authz: "The reconciler runs as a service principal with publish rights and no ledger write beyond its report.",
		degradation: "Writes never depend on repair; while the broker is down gaps accumulate and are bounded per pass.",
		acceptance: [
			"Given the broker was down, when it returns, then every stored event is delivered at least once.",
			"Given a republish inside the dedupe window, when the original did arrive, then the consumer sees one copy.",
		],
		dependsOn: [],
		phase: 161,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-EVENTS-03",
		surface: "events",
		name: "Fenced consumer replay",
		problem: "A consumer cannot be rewound safely to reprocess history without racing its own live deliveries.",
		types: ["EventReplayRequest", "EventReplayCursor"],
		states: ["live", "pausing", "replaying", "catching_up"],
		transitions: ["live->pausing when a replay is approved", "pausing->replaying when the old generation is drained and the new one holds the cursor", "replaying->catching_up when the target is reached", "catching_up->live when lag returns to zero", "pausing->live when draining times out and the replay is abandoned"],
		store: "postgres:event_cursors",
		derived: ["nats:FABRIC"],
		idempotencyKey: "consumer + generation",
		events: ["proposed:fabric.events.replay.started", "proposed:fabric.events.replay.completed"],
		authz: "Only operators start a replay, and the consumer must declare itself replay safe.",
		degradation: "If the range has aged out of the stream it is read from the ledger or the replay is refused.",
		acceptance: [
			"Given a consumer is rewound, when an old-generation worker acknowledges, then the cursor does not move.",
			"Given events are redelivered, when applied, then effects are not duplicated.",
		],
		dependsOn: ["CF-EVENTS-02"],
		phase: 161,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-EVENTS-04",
		surface: "events",
		name: "Dead letter triage and redrive for all consumers",
		problem: "Only recall feedback has a dead letter subject, so other consumers retry or drop poison messages with no triage.",
		types: ["EventDeadLetter", "EventRedrive"],
		states: ["parked", "triaged", "redriven", "discarded"],
		transitions: ["parked->triaged when a failure class is assigned", "triaged->redriven when an operator or policy republishes it", "triaged->discarded when it is judged unrecoverable", "redriven->parked when it fails again"],
		store: "postgres:event_dead_letters",
		derived: ["nats:fabric.dlq", "greptime:metrics"],
		idempotencyKey: "consumer + stream sequence",
		events: ["fabric.dlq.parked", "fabric.dlq.redriven"],
		authz: "Discard needs a human; redrive by policy is limited to declared transient classes.",
		degradation: "If the letter cannot be stored the message is not acknowledged and the broker redelivers.",
		acceptance: [
			"Given a message exceeds its delivery limit, when parked, then redelivery stops and one letter exists.",
			"Given a redrive succeeds, when it is processed, then the original idempotency key prevents a double effect.",
		],
		dependsOn: [],
		phase: 161,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-EVENTS-05",
		surface: "events",
		name: "Stream policy drift audit",
		problem: "An externally supplied stream is never altered by the plane, so wrong retention or dedupe windows go unnoticed until data is lost.",
		types: ["EventStreamPolicy", "EventPolicyDrift"],
		states: ["unchecked", "compliant", "drifted", "unreachable"],
		transitions: ["unchecked->compliant when broker settings match the declared policy", "unchecked->drifted when a field differs", "drifted->compliant when the operator corrects it", "compliant->unreachable when the broker does not answer", "unreachable->unchecked when it returns"],
		store: "postgres:event_stream_policies",
		derived: ["greptime:metrics"],
		idempotencyKey: "stream + policy digest",
		events: ["proposed:fabric.events.policy.drifted"],
		authz: "The audit has stream read rights only; it never creates or alters a stream.",
		degradation: "Unreachable is reported as unknown, never as compliant.",
		acceptance: [
			"Given retention shorter than the longest consumer outage budget, when audited, then it is flagged as data loss risk.",
			"Given the broker is down, when audited, then the result is unreachable.",
		],
		dependsOn: [],
		phase: 161,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-EVENTS-06",
		surface: "events",
		name: "Causal envelope across subjects",
		problem: "Events from different subjects have only timestamps, so cause and effect cannot be ordered across hosts with skewed clocks.",
		types: ["EventCausality", "EventCausalChain"],
		states: ["stamped", "resolved", "orphaned"],
		transitions: ["stamped->resolved when the cause is present", "stamped->orphaned when the cause is absent after the grace window", "orphaned->resolved when the cause arrives late"],
		store: "greptime:agent_events",
		derived: ["postgres:event_causality", "databend:event_causality"],
		idempotencyKey: "eventId",
		events: ["proposed:fabric.events.causal.orphaned"],
		authz: "Producers set only their own sequence; causation ids are not an authorisation input.",
		degradation: "Events without an envelope are accepted and ordered by ingest time, marked as unordered.",
		acceptance: [
			"Given an effect arrives before its cause, when the cause lands, then the chain orders correctly.",
			"Given two hosts with skewed clocks, when a chain is read, then causal order wins over timestamps.",
		],
		dependsOn: [],
		phase: 156,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-EVENTS-07",
		surface: "events",
		name: "Schema upcasting on replay",
		problem: "Old event shapes must be handled by ad hoc branches in every reader, so replaying history breaks newer consumers.",
		types: ["EventUpcaster", "EventUpcastFailure"],
		states: ["original", "upcasting", "current", "unconvertible"],
		transitions: ["original->current when the stored version is the reader version", "original->upcasting when a conversion path exists", "upcasting->current when every step succeeds", "upcasting->unconvertible when a step cannot derive a required field"],
		store: "postgres:event_upcasters",
		derived: ["dragonfly:events:upcast:{subject}"],
		idempotencyKey: "eventId + target version",
		events: ["proposed:fabric.events.upcast.failed"],
		authz: "Converters ship with the schema registry and cannot read other events.",
		degradation: "An unconvertible event is parked for triage; the stored original is never rewritten.",
		acceptance: [
			"Given a version one event, when replayed to a version three reader, then it is converted in order.",
			"Given a missing required value, when converting, then it is parked and not guessed.",
		],
		dependsOn: ["CF-EVENTS-01"],
		phase: 161,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-EVENTS-08",
		surface: "events",
		name: "Consumer lag budget and backpressure",
		problem: "Lag grows unseen until derived data is hours stale, and producers never slow optional traffic.",
		types: ["EventLagBudget", "EventBackpressure"],
		states: ["healthy", "lagging", "shedding", "recovering"],
		transitions: ["healthy->lagging when pending or age passes the budget", "lagging->shedding when lag persists and optional producers exist", "shedding->recovering when lag falls", "recovering->healthy when it stays within budget for the hold period"],
		store: "postgres:event_lag_budgets",
		derived: ["greptime:metrics", "dragonfly:events:lag:{consumer}"],
		idempotencyKey: "consumer + window start",
		events: ["proposed:fabric.alert.events.lag"],
		authz: "Budgets are operator configuration; consumers report only their own position.",
		degradation: "Essential ledger events are never shed; without lag data nothing is shed.",
		acceptance: [
			"Given an optional projection falls behind, when the budget is passed, then optional traffic is sampled and counted.",
			"Given essential events, when shedding, then none is dropped.",
		],
		dependsOn: [],
		phase: 161,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-EVENTS-09",
		surface: "events",
		name: "Principal scoped redacted fan-out",
		problem: "A subscriber to a wildcard subject sees every payload, so dashboards and foreign agents cannot safely listen.",
		types: ["EventViewGrant", "EventView"],
		states: ["requested", "granted", "revoked", "expired"],
		transitions: ["requested->granted when an authorised principal approves", "granted->revoked when the grant is withdrawn", "granted->expired when its lifetime ends", "expired->requested when renewal is asked"],
		store: "postgres:event_view_grants",
		derived: ["nats:fabric.view", "dragonfly:events:grant:{principal}"],
		idempotencyKey: "principal + grant digest",
		events: ["proposed:fabric.events.view.granted", "proposed:fabric.events.view.revoked"],
		authz: "Payloads are projected through the grant field list after redaction; deny is the default.",
		degradation: "If grants cannot be read the projector publishes nothing.",
		acceptance: [
			"Given a grant for one graph, when another graph emits, then the subscriber receives nothing.",
			"Given a grant is revoked, when the next event is projected, then it is withheld.",
		],
		dependsOn: ["CF-EVENTS-01"],
		phase: 161,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-EVENTS-10",
		surface: "events",
		name: "Durable event pattern triggers",
		problem: "Waiting for a sequence such as review requested without approval needs a polling script that dies with its session.",
		types: ["EventPattern", "EventTriggerState"],
		states: ["armed", "matching", "fired", "timed_out", "cancelled"],
		transitions: ["armed->matching when the first step is seen", "matching->fired when the last step matches inside the window", "matching->timed_out when the window closes", "armed->cancelled when the owner withdraws it", "matching->cancelled when the absent event appears"],
		store: "postgres:event_triggers",
		derived: ["timescale:actor_transitions", "nats:FABRIC"],
		idempotencyKey: "patternId + correlationId",
		events: ["proposed:fabric.events.trigger.fired", "proposed:fabric.events.trigger.timed_out"],
		authz: "A trigger may only notify or wake its owner; it cannot perform writes as another principal.",
		degradation: "After a restart state is restored from the table and missed events are replayed from the stream.",
		acceptance: [
			"Given a request with no approval, when the window closes, then the owner is woken once.",
			"Given the service restarts mid window, when the last step arrives, then the trigger still fires once.",
		],
		dependsOn: ["CF-EVENTS-06"],
		phase: 162,
		priority: "P2",
		status: "catalogued",
	},
] as const satisfies readonly FeatureSpec<EventsTypes>[];
