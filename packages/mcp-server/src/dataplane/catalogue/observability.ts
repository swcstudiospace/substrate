/** Observability surface of the Continuum data plane catalogue: derived, fail-open telemetry. */
import type { FeatureSpec } from "./spec.ts";

export interface ObsTraceCarrier {
	readonly traceparent: string;
	readonly tracestate?: string;
	readonly origin: "http" | "nats" | "subagent" | "hook";
}
export interface ObsTraceLink {
	readonly traceId: string;
	readonly spanId: string;
	readonly parentSpanId?: string;
	readonly eventId: string;
}
export interface ObsExemplar {
	readonly metric: string;
	readonly bucket: number;
	readonly value: number;
	readonly traceId: string;
	readonly eventId: string;
	readonly at: string;
}
export interface ObsExemplarPolicy {
	readonly metric: string;
	readonly perBucket: number;
	readonly windowSeconds: number;
}
export interface ObsSamplingRule {
	readonly name: string;
	readonly when: "error" | "slow" | "denied" | "baseline";
	readonly thresholdMs?: number;
	readonly keepRatio: number;
}
export interface ObsSamplingDecision {
	readonly traceId: string;
	readonly kept: boolean;
	readonly rule: string;
	readonly spanCount: number;
}
export interface ObsToolRollup {
	readonly tool: string;
	readonly surface: string;
	readonly bucket: string;
	readonly calls: number;
	readonly errors: number;
	readonly p95Ms: number;
}
export interface ObsToolObjective {
	readonly tool: string;
	readonly maxErrorRatio: number;
	readonly maxP95Ms: number;
	readonly windowHours: number;
}
export interface ObsCaptureExpectation {
	readonly sessionId: string;
	readonly surface: string;
	readonly harnessCalls: number;
	readonly receipts: number;
	readonly lastSeq: number;
}
export interface ObsCaptureGap {
	readonly sessionId: string;
	readonly fromSeq: number;
	readonly toSeq: number;
	readonly cause: "queue_drop" | "hook_missing" | "offline" | "unknown";
}
export interface ObsDropRecord {
	readonly queue: string;
	readonly host: string;
	readonly reason: "full" | "refused" | "shutdown";
	readonly count: number;
	readonly firstKey: string;
	readonly lastKey: string;
	readonly window: string;
}
export interface ObsBackfillTask {
	readonly queue: string;
	readonly window: string;
	readonly status: string;
}
export interface ObsTurnTrace {
	readonly sessionId: string;
	readonly turn: number;
	readonly generations: readonly string[];
	readonly receipts: readonly string[];
	readonly recalls: readonly string[];
}
export interface ObsScore {
	readonly turnRef: string;
	readonly name: string;
	readonly value: number;
	readonly source: "gate" | "human" | "eval";
}
export interface ObsRecallImpression {
	readonly recallId: string;
	readonly memoryId: string;
	readonly rank: number;
	readonly tokens: number;
	readonly sessionId: string;
}
export interface ObsRecallOutcome {
	readonly recallId: string;
	readonly memoryId: string;
	readonly signal: "cited" | "used" | "ignored" | "contradicted";
	readonly evidenceRef: string;
}
export interface ObsDwellBaseline {
	readonly machine: string;
	readonly state: string;
	readonly p99Seconds: number;
	readonly samples: number;
}
export interface ObsStuckActor {
	readonly actorId: string;
	readonly machine: string;
	readonly state: string;
	readonly sinceAt: string;
	readonly expectedSeconds: number;
}
export interface ObsCostLine {
	readonly graphId: string;
	readonly nodeId: string;
	readonly attempt: number;
	readonly model: string;
	readonly inputTokens: number;
	readonly outputTokens: number;
	readonly usd: number;
}
export interface ObsBurnAlert {
	readonly graphId: string;
	readonly projectedUsd: number;
	readonly limitUsd: number;
	readonly topNodes: readonly string[];
}
export interface ObsIncidentCapture {
	readonly captureId: string;
	readonly alert: string;
	readonly from: string;
	readonly to: string;
	readonly artefactRefs: readonly string[];
	readonly digest: string;
}
export interface ObsRecorderRing {
	readonly host: string;
	readonly capacity: number;
	readonly seconds: number;
}
export interface ObsCardinalityBudget {
	readonly metric: string;
	readonly maxSeries: number;
	readonly guardedLabels: readonly string[];
}
export interface ObsCardinalityBreach {
	readonly metric: string;
	readonly label: string;
	readonly series: number;
	readonly action: "aggregate" | "hash_bucket";
}

export interface ObservabilityTypes {
	ObsTraceCarrier: ObsTraceCarrier;
	ObsTraceLink: ObsTraceLink;
	ObsExemplar: ObsExemplar;
	ObsExemplarPolicy: ObsExemplarPolicy;
	ObsSamplingRule: ObsSamplingRule;
	ObsSamplingDecision: ObsSamplingDecision;
	ObsToolRollup: ObsToolRollup;
	ObsToolObjective: ObsToolObjective;
	ObsCaptureExpectation: ObsCaptureExpectation;
	ObsCaptureGap: ObsCaptureGap;
	ObsDropRecord: ObsDropRecord;
	ObsBackfillTask: ObsBackfillTask;
	ObsTurnTrace: ObsTurnTrace;
	ObsScore: ObsScore;
	ObsRecallImpression: ObsRecallImpression;
	ObsRecallOutcome: ObsRecallOutcome;
	ObsDwellBaseline: ObsDwellBaseline;
	ObsStuckActor: ObsStuckActor;
	ObsCostLine: ObsCostLine;
	ObsBurnAlert: ObsBurnAlert;
	ObsIncidentCapture: ObsIncidentCapture;
	ObsRecorderRing: ObsRecorderRing;
	ObsCardinalityBudget: ObsCardinalityBudget;
	ObsCardinalityBreach: ObsCardinalityBreach;
}

export const OBSERVABILITY_FEATURES = [
	{
		id: "CF-OBSERVABILITY-01",
		surface: "observability",
		name: "End to end trace propagation",
		problem: "Trace context is read from inbound HTTP only, so work that crosses JetStream or spawns a subagent starts a new unrelated trace.",
		types: ["ObsTraceCarrier", "ObsTraceLink"],
		states: ["started", "propagated", "broken", "complete"],
		transitions: ["started->propagated when the carrier is written to a message header or child environment", "propagated->complete when the receiver continues the same trace id", "propagated->broken when the carrier is missing or malformed", "broken->complete when the causal envelope relinks the span"],
		store: "greptime:traces",
		derived: ["langfuse:traces"],
		idempotencyKey: "traceId + spanId",
		events: ["substrate.trace.propagated", "substrate.trace.broken"],
		authz: "Trace ids are correlation data only and grant nothing.",
		degradation: "Export fails open and dropped spans are counted.",
		acceptance: [
			"Given a tool call that spawns a subagent, when both finish, then one trace holds parent and child.",
			"Given a malformed carrier, when received, then a new trace starts and the break is counted.",
		],
		dependsOn: [],
		phase: 161,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-OBSERVABILITY-02",
		surface: "observability",
		name: "Metric exemplars to ledger events",
		problem: "A latency spike in a histogram cannot be traced to the calls that caused it.",
		types: ["ObsExemplar", "ObsExemplarPolicy"],
		states: ["collecting", "attached", "expired"],
		transitions: ["collecting->attached when a bucket sample is exported with its event id", "attached->expired when the trace ages out", "expired->collecting when a new window opens"],
		store: "greptime:metrics",
		derived: ["databend:metric_exemplars"],
		idempotencyKey: "metric + bucket + window",
		events: ["substrate.exemplar.attached"],
		authz: "Following an exemplar applies the caller read scope on the event.",
		degradation: "Without tracing, metrics export as today with no exemplar.",
		acceptance: [
			"Given a slow request, when its bucket is opened, then the event id resolves to a ledger row.",
			"Given many samples in one window, when exported, then the per bucket cap holds.",
		],
		dependsOn: ["CF-OBSERVABILITY-01"],
		phase: 161,
		priority: "P2",
		status: "built",
	},
	{
		id: "CF-OBSERVABILITY-03",
		surface: "observability",
		name: "Tail based trace sampling",
		problem: "Sampling decided at span start keeps routine traffic and loses the rare slow or failed traces.",
		types: ["ObsSamplingRule", "ObsSamplingDecision"],
		states: ["buffering", "deciding", "kept", "dropped"],
		transitions: ["buffering->deciding when the root span ends or the wait limit passes", "deciding->kept when a rule matches", "deciding->dropped when only the baseline applies and it does not select", "buffering->dropped when the bounded buffer evicts the trace"],
		store: "greptime:traces",
		derived: ["langfuse:traces", "greptime:metrics"],
		idempotencyKey: "traceId",
		events: ["substrate.trace.sampled"],
		authz: "Rules are operator configuration.",
		degradation: "A full buffer evicts oldest baseline traces first and counts evictions.",
		acceptance: [
			"Given a trace with an error late in its life, when it ends, then every buffered span is kept.",
			"Given memory pressure, when evicting, then error traces outlast baseline ones.",
		],
		dependsOn: ["CF-OBSERVABILITY-01"],
		phase: 161,
		priority: "P2",
		status: "built",
	},
	{
		id: "CF-OBSERVABILITY-04",
		surface: "observability",
		name: "Per tool reliability rollups",
		problem: "Tool calls are counted by decision only, so there is no error rate or latency objective per tool across surfaces.",
		types: ["ObsToolRollup", "ObsToolObjective"],
		states: ["meeting", "burning", "breached", "recovering"],
		transitions: ["meeting->burning when the error budget burn rate passes the alert ratio", "burning->breached when the budget is spent", "burning->meeting when the rate falls", "breached->recovering when new windows meet the objective", "recovering->meeting when the budget is restored"],
		store: "timescale:tool_call_receipts",
		derived: ["timescale:tool_call_rollups", "databend:tool_call_rollups"],
		idempotencyKey: "tool + surface + bucket",
		events: ["proposed:fabric.alert.tool.burn"],
		authz: "Readers see rollups for graphs they may read; objectives are operator set.",
		degradation: "If the continuous aggregate is stale the status is unknown rather than meeting.",
		acceptance: [
			"Given errors spike for one tool, when the window is evaluated, then one burn alert is raised.",
			"Given late receipts, when the bucket refreshes, then the rollup converges without double counting.",
		],
		dependsOn: [],
		phase: 164,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-OBSERVABILITY-05",
		surface: "observability",
		name: "Capture completeness audit",
		problem: "A harness that stops reporting tool calls looks identical to an idle one, so gaps in receipts go unnoticed.",
		types: ["ObsCaptureExpectation", "ObsCaptureGap"],
		states: ["open", "reconciling", "complete", "gapped"],
		transitions: ["open->reconciling when a session ends or goes idle", "reconciling->complete when counts and sequence are continuous", "reconciling->gapped when a sequence range is missing", "gapped->complete when late receipts fill it"],
		store: "timescale:capture_audits",
		derived: ["greptime:metrics"],
		idempotencyKey: "sessionId + reconciliation watermark",
		events: ["proposed:fabric.alert.capture.gap"],
		authz: "Surfaces report only their own session counters.",
		degradation: "A harness that sends no counter is reported as unverifiable, not complete.",
		acceptance: [
			"Given ten calls and eight receipts, when reconciled, then the missing range is listed with a cause.",
			"Given buffered receipts arrive later, when reconciled again, then the gap closes.",
		],
		dependsOn: [],
		phase: 158,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-OBSERVABILITY-06",
		surface: "observability",
		name: "Derived write drop ledger",
		problem: "Bounded derived queues count drops in process memory, so a restart erases the evidence of what never reached its destination.",
		types: ["ObsDropRecord", "ObsBackfillTask"],
		states: ["counting", "persisted", "backfilling", "settled"],
		transitions: ["counting->persisted when the window is flushed", "persisted->backfilling when a rebuild from the authoritative store starts", "backfilling->settled when the derived copy matches", "backfilling->persisted when the rebuild fails"],
		store: "timescale:derived_drops",
		derived: ["greptime:metrics"],
		idempotencyKey: "queue + host + window",
		events: ["proposed:fabric.alert.derived.dropped"],
		authz: "Services record their own drops; backfill is an operator action.",
		degradation: "If the record cannot be written the in-process counter still exports.",
		acceptance: [
			"Given a queue overflows, when the process restarts, then the drop record remains.",
			"Given a backfill runs twice, when it completes, then no duplicate derived rows exist.",
		],
		dependsOn: [],
		phase: 161,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-OBSERVABILITY-07",
		surface: "observability",
		name: "Session trace stitching in Langfuse",
		problem: "Model generations, tool receipts and memory recall sit in separate systems, so one turn cannot be inspected whole.",
		types: ["ObsTurnTrace", "ObsScore"],
		states: ["assembling", "exported", "scored", "failed"],
		transitions: ["assembling->exported when the turn is closed and redacted", "exported->scored when a gate or human result is attached", "assembling->failed when the exporter rejects it", "failed->assembling when retried"],
		store: "greptime:agent_events",
		derived: ["langfuse:sessions"],
		idempotencyKey: "sessionId + turn",
		events: ["substrate.langfuse.turn.exported"],
		authz: "Only redacted content leaves the authoritative store.",
		degradation: "Langfuse being down never delays a request; the export queue is bounded and counts drops.",
		acceptance: [
			"Given a turn with recall and three tools, when exported, then all appear under one session trace.",
			"Given a secret in tool output, when exported, then it is redacted.",
		],
		dependsOn: ["CF-OBSERVABILITY-01"],
		phase: 164,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-OBSERVABILITY-08",
		surface: "observability",
		name: "Recall usefulness attribution",
		problem: "Recalled memories are injected with no measure of whether the agent used them, so ranking cannot learn.",
		types: ["ObsRecallImpression", "ObsRecallOutcome"],
		states: ["shown", "observed", "attributed", "expired"],
		transitions: ["shown->observed when later output in the session is compared", "observed->attributed when a signal passes the confidence threshold", "observed->expired when the session ends with no signal", "shown->expired when no later output exists"],
		store: "timescale:recall_outcomes",
		derived: ["databend:recall_outcomes", "langfuse:scores"],
		idempotencyKey: "recallId + memoryId",
		events: ["fabric.recall.feedback"],
		authz: "Attribution reads only the session owner content and stores references, not text.",
		degradation: "Without attribution, recall ranking is unchanged.",
		acceptance: [
			"Given a recalled decision id appears in the answer, when attributed, then it is marked cited.",
			"Given ambiguous similarity, when evaluated, then nothing is claimed.",
		],
		dependsOn: [],
		phase: 164,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-OBSERVABILITY-09",
		surface: "observability",
		name: "Stuck actor detector",
		when: ["an agent is stuck in a loop", "a worker stopped making progress", "watch for a stalled agent"],
		problem: "A task or phase can sit in a non-final state for days because nothing measures dwell time against what is normal.",
		types: ["ObsDwellBaseline", "ObsStuckActor"],
		states: ["watching", "suspected", "confirmed", "cleared"],
		transitions: ["watching->suspected when dwell passes the baseline", "suspected->cleared when the actor transitions", "suspected->confirmed when no heartbeat or progress is seen", "confirmed->cleared when an operator or supervisor acts"],
		store: "timescale:actor_transitions",
		derived: ["greptime:metrics", "databend:actor_dwell"],
		idempotencyKey: "actorId + state entry time",
		events: ["proposed:fabric.alert.actor.stuck"],
		authz: "Detection only alerts; it never transitions the actor.",
		degradation: "With too few samples a fixed ceiling applies and is labelled as such.",
		acceptance: [
			"Given a node in review far past baseline with no progress, when checked, then one alert is raised.",
			"Given it moves as the alert fires, when rechecked, then it is cleared.",
		],
		dependsOn: [],
		phase: 162,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-OBSERVABILITY-10",
		surface: "observability",
		name: "Cost burn attribution per graph node",
		problem: "Tokens and cost are counted by surface and graph, so the node or retry that burned the budget is invisible.",
		types: ["ObsCostLine", "ObsBurnAlert"],
		states: ["accruing", "projected", "alerted", "settled"],
		transitions: ["accruing->projected when enough usage exists to extrapolate", "projected->alerted when the projection passes the limit", "alerted->accruing when the limit is raised", "accruing->settled when the graph completes"],
		store: "timescale:cost_lines",
		derived: ["greptime:metrics", "databend:cost_lines", "langfuse:costs"],
		idempotencyKey: "usage report id",
		events: ["proposed:fabric.alert.cost.burn"],
		authz: "Cost is visible to principals that can read the graph.",
		degradation: "Unreported usage is shown as unknown and excluded from totals, never zero.",
		acceptance: [
			"Given a node retries three times, when costs are read, then each attempt is separate.",
			"Given a duplicate usage report, when ingested, then it is counted once.",
		],
		dependsOn: [],
		phase: 164,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-OBSERVABILITY-11",
		surface: "observability",
		name: "Incident flight recorder",
		problem: "When an alert fires the surrounding spans, events and queue depths have often already rotated away.",
		types: ["ObsIncidentCapture", "ObsRecorderRing"],
		states: ["recording", "frozen", "exported", "discarded"],
		transitions: ["recording->frozen when an alert fires", "frozen->exported when the bundle is redacted and stored", "frozen->discarded when storage refuses past retries", "exported->recording when the ring resumes"],
		store: "postgres:artefacts",
		derived: ["greptime:agent_events"],
		idempotencyKey: "alert id + window start",
		events: ["proposed:fabric.observability.capture.stored"],
		authz: "Bundles are readable by operators only.",
		degradation: "If storage is down the bundle stays on disk within a size cap.",
		acceptance: [
			"Given a ledger alert, when frozen, then the preceding minutes are in the bundle.",
			"Given ten alerts for one cause, when capturing, then they share one bundle.",
		],
		dependsOn: ["CF-OBSERVABILITY-01"],
		phase: 164,
		priority: "P2",
		status: "built",
	},
	{
		id: "CF-OBSERVABILITY-12",
		surface: "observability",
		name: "Telemetry cardinality governor",
		problem: "Labels such as graph id grow without bound, so metric storage cost and query latency rise until series are dropped arbitrarily.",
		types: ["ObsCardinalityBudget", "ObsCardinalityBreach"],
		states: ["within", "nearing", "limiting", "restored"],
		transitions: ["within->nearing when series pass the warning ratio", "nearing->limiting when the budget is exceeded", "limiting->restored when series fall below the warning ratio", "restored->within when the hold period passes"],
		store: "greptime:metrics",
		derived: ["postgres:cardinality_budgets"],
		idempotencyKey: "metric + window",
		events: ["proposed:fabric.alert.cardinality"],
		authz: "Budgets are operator configuration.",
		degradation: "If counting fails the current labels are emitted unchanged.",
		acceptance: [
			"Given a new graph id beyond the budget, when recorded, then it lands in an other series and totals stay correct.",
			"Given series fall, when the hold passes, then full labels return.",
		],
		dependsOn: [],
		phase: 161,
		priority: "P2",
		status: "built",
	},
] as const satisfies readonly FeatureSpec<ObservabilityTypes>[];
