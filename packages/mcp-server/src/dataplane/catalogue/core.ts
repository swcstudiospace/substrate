/**
 * Core (gsd-pstack) features of the data plane catalogue: run, phase and record lifecycles.
 * A catalogue entry is a specification, not an implementation; each entry's `status` says how far it got (ADR 0033).
 */
import type { FeatureSpec } from "./spec.ts";

type Brand<T, B extends string> = T & { readonly __brand: B };

export type RunId = Brand<string, "RunId">;
export type ActorId = Brand<string, "ActorId">;
export type IsoTime = Brand<string, "IsoTime">;
export type Sha256 = Brand<string, "Sha256">;

// Phase Loop Live Control
export type PhaseControlId = Brand<string, "PhaseControlId">;
export type PhaseControlCommand =
	| { readonly kind: "pause" }
	| { readonly kind: "resume" }
	| { readonly kind: "redirect"; readonly instruction: string; }
	| { readonly kind: "abort"; readonly why: string; };
export type PhaseControlState =
	| { readonly status: "issued" }
	| { readonly status: "delivered"; readonly worker: ActorId; }
	| { readonly status: "acknowledged"; readonly at: IsoTime; }
	| { readonly status: "applied"; readonly outcome: string; }
	| { readonly status: "refused"; readonly why: string; }
	| { readonly status: "expired" };
export interface PhaseControl {
	readonly id: PhaseControlId;
	readonly runId: RunId;
	readonly phase: string;
	readonly step: string;
	readonly directiveSeq: number;
	readonly issuedBy: ActorId;
	readonly state: PhaseControlState;
}

// Run Ownership Lease and Takeover
export type RunLeaseId = Brand<string, "RunLeaseId">;
export type RunLeaseState =
	| { readonly status: "held" }
	| { readonly status: "suspect"; readonly missed: number; }
	| { readonly status: "contested"; readonly challenger: ActorId; }
	| { readonly status: "transferred"; readonly to: ActorId; }
	| { readonly status: "reaped" };
export interface RunLease {
	readonly id: RunLeaseId;
	readonly runId: RunId;
	readonly holder: ActorId;
	readonly fence: number;
	readonly heartbeatAt: IsoTime;
	readonly state: RunLeaseState;
}

// Cross-Host HITL Question Routing
export type RemoteQuestionId = Brand<string, "RemoteQuestionId">;
export type RemoteQuestionState =
	| { readonly status: "asked" }
	| { readonly status: "routed"; readonly surfaces: readonly string[]; }
	| { readonly status: "answered"; readonly answer: string; readonly by: ActorId; }
	| { readonly status: "delivered" }
	| { readonly status: "withdrawn"; readonly why: string; };
export interface RemoteQuestion {
	readonly id: RemoteQuestionId;
	readonly runId: RunId;
	readonly questionId: string;
	readonly options: readonly string[];
	readonly blocking: boolean;
	readonly state: RemoteQuestionState;
}

// Held Rollback Adjudication
export type RollbackHoldId = Brand<string, "RollbackHoldId">;
export type RollbackHoldState =
	| { readonly status: "held"; readonly why: string; }
	| { readonly status: "diagnosed"; readonly divergent: readonly string[]; }
	| { readonly status: "approved"; readonly action: "complete" | "revert"; readonly by: ActorId; }
	| { readonly status: "recovering" }
	| { readonly status: "recovered" }
	| { readonly status: "abandoned"; readonly by: ActorId; };
export interface RollbackHold {
	readonly id: RollbackHoldId;
	readonly intentId: string;
	readonly checkpointId: string;
	readonly backupCheckpointId: string;
	readonly projects: readonly string[];
	readonly state: RollbackHoldState;
}

// Checkpoint Anchor Backfill Queue
export type AnchorBackfillId = Brand<string, "AnchorBackfillId">;
export type AnchorBackfillState =
	| { readonly status: "pending" }
	| { readonly status: "submitting"; readonly cluster: string; }
	| { readonly status: "anchored"; readonly signature: string; readonly slot: number; }
	| { readonly status: "deferred"; readonly retryAt: IsoTime; }
	| { readonly status: "abandoned"; readonly why: string; };
export interface AnchorBackfill {
	readonly id: AnchorBackfillId;
	readonly checkpointId: string;
	readonly manifestDigest: Sha256;
	readonly attempts: number;
	readonly state: AnchorBackfillState;
}

// Roadmap Number Reservation
export type RoadmapReservationId = Brand<string, "RoadmapReservationId">;
export type RoadmapReservationState =
	| { readonly status: "reserved"; readonly expiresAt: IsoTime; }
	| { readonly status: "committed"; readonly commit: string; }
	| { readonly status: "released" }
	| { readonly status: "conflicted"; readonly with: RoadmapReservationId; };
export interface RoadmapReservation {
	readonly id: RoadmapReservationId;
	readonly project: string;
	readonly phaseNumber: number;
	readonly title: string;
	readonly reservedBy: ActorId;
	readonly state: RoadmapReservationState;
}

// Verification Record Freshness Reconciliation
export type RecordDriftId = Brand<string, "RecordDriftId">;
export interface StatusClaim {
	readonly source: string;
	readonly status: string;
	readonly observedAt: IsoTime;
}
export type RecordDriftState =
	| { readonly status: "consistent" }
	| { readonly status: "divergent"; readonly fields: readonly string[]; }
	| { readonly status: "proposed"; readonly patch: string; }
	| { readonly status: "resolved"; readonly by: ActorId; }
	| { readonly status: "waived"; readonly by: ActorId; readonly why: string; };
export interface RecordDrift {
	readonly id: RecordDriftId;
	readonly project: string;
	readonly phase: string;
	readonly claims: readonly StatusClaim[];
	readonly state: RecordDriftState;
}

// Capture Queue Triage Lifecycle
export type SeedId = Brand<string, "SeedId">;
export type SeedState =
	| { readonly status: "captured" }
	| { readonly status: "claimed"; readonly by: ActorId; readonly until: IsoTime; }
	| { readonly status: "promoted"; readonly planRef: string; }
	| { readonly status: "dismissed"; readonly by: ActorId; readonly why: string; }
	| { readonly status: "duplicate"; readonly of: SeedId; };
export interface Seed {
	readonly id: SeedId;
	readonly project: string;
	readonly textDigest: Sha256;
	readonly kind: "note" | "backlog" | "seed";
	readonly state: SeedState;
}

// Fanout Circuit Breaker with Half-Open Probe
export type FanoutBreakerId = Brand<string, "FanoutBreakerId">;
export type FanoutBreakerState =
	| { readonly status: "closed"; readonly failures: number; }
	| { readonly status: "open"; readonly until: IsoTime; }
	| { readonly status: "half_open"; readonly probeUnit: string; }
	| { readonly status: "forced_open"; readonly by: ActorId; };
export interface FanoutBreaker {
	readonly id: FanoutBreakerId;
	readonly runId: RunId;
	readonly poolId: string;
	readonly failureClass: string;
	readonly threshold: number;
	readonly state: FanoutBreakerState;
}

// Memory Fabric Outbox Delivery
export type FabricDeliveryId = Brand<string, "FabricDeliveryId">;
export type FabricDeliveryState =
	| { readonly status: "queued" }
	| { readonly status: "claimed"; readonly by: ActorId; }
	| { readonly status: "accepted"; readonly eventId: string; }
	| { readonly status: "rejected"; readonly why: string; }
	| { readonly status: "dead"; readonly attempts: number; };
export interface FabricDelivery {
	readonly id: FabricDeliveryId;
	readonly runId: RunId;
	readonly seq: number;
	readonly scope: string;
	readonly payloadDigest: Sha256;
	readonly state: FabricDeliveryState;
}

// Submodule Pin Bump Train
export type PinBumpId = Brand<string, "PinBumpId">;
export type PinBumpState =
	| { readonly status: "proposed" }
	| { readonly status: "testing"; readonly combination: Sha256; }
	| { readonly status: "green"; readonly evidence: string; }
	| { readonly status: "red"; readonly failure: string; }
	| { readonly status: "merged"; readonly commit: string; }
	| { readonly status: "superseded"; readonly by: PinBumpId; };
export interface PinBump {
	readonly id: PinBumpId;
	readonly repo: string;
	readonly submodule: string;
	readonly fromSha: string;
	readonly toSha: string;
	readonly state: PinBumpState;
}

// Speculative Merge Train
export type MergeTrainId = Brand<string, "MergeTrainId">;
export type MergeTrainState =
	| { readonly status: "queued" }
	| { readonly status: "speculating"; readonly baseStack: readonly string[]; }
	| { readonly status: "passed" }
	| { readonly status: "ejected"; readonly why: string; }
	| { readonly status: "landed"; readonly commit: string; };
export interface MergeTrain {
	readonly id: MergeTrainId;
	readonly repo: string;
	readonly position: number;
	readonly branch: string;
	readonly head: string;
	readonly state: MergeTrainState;
}

// Operator Live Window Scheduling
export type LiveWindowId = Brand<string, "LiveWindowId">;
export type LiveWindowState =
	| { readonly status: "requested" }
	| { readonly status: "scheduled"; readonly window: IsoTime; readonly approver: ActorId; }
	| { readonly status: "running"; readonly step: number; }
	| { readonly status: "passed"; readonly evidence: string; }
	| { readonly status: "rolled_back"; readonly why: string; }
	| { readonly status: "lapsed" };
export interface LiveWindow {
	readonly id: LiveWindowId;
	readonly phase: string;
	readonly steps: readonly string[];
	readonly rollback: string;
	readonly state: LiveWindowState;
}

// Cross-Run Budget Reservation
export type BudgetReservationId = Brand<string, "BudgetReservationId">;
export type BudgetReservationState =
	| { readonly status: "requested" }
	| { readonly status: "reserved"; readonly expiresAt: IsoTime; }
	| { readonly status: "settled"; readonly used: number; }
	| { readonly status: "denied"; readonly remaining: number; }
	| { readonly status: "released" };
export interface BudgetReservation {
	readonly id: BudgetReservationId;
	readonly runId: RunId;
	readonly tokens: number;
	readonly poolKey: string;
	readonly state: BudgetReservationState;
}

// Confirmed Dashboard Action Intents
export type BoardActionId = Brand<string, "BoardActionId">;
export type BoardActionState =
	| { readonly status: "drafted" }
	| { readonly status: "confirmed"; readonly nonce: string; }
	| { readonly status: "executing" }
	| { readonly status: "done"; readonly version: number; }
	| { readonly status: "rejected"; readonly why: string; };
export interface BoardAction {
	readonly id: BoardActionId;
	readonly runId: RunId;
	readonly action: "pause" | "retry" | "cancel";
	readonly requestedBy: ActorId;
	readonly expectedVersion: number;
	readonly state: BoardActionState;
}

// Acknowledged Phase Handoff
export type HandoffId = Brand<string, "HandoffId">;
export type HandoffState =
	| { readonly status: "offered" }
	| { readonly status: "claimed"; readonly by: ActorId; readonly fence: number; }
	| { readonly status: "questioned"; readonly question: string; }
	| { readonly status: "accepted" }
	| { readonly status: "bounced"; readonly why: string; };
export interface Handoff {
	readonly id: HandoffId;
	readonly runId: RunId;
	readonly fromActor: ActorId;
	readonly toRole: string;
	readonly packetDigest: Sha256;
	readonly state: HandoffState;
}

export interface CoreTypes {
	RunId: RunId;
	ActorId: ActorId;
	IsoTime: IsoTime;
	Sha256: Sha256;
	PhaseControlId: PhaseControlId;
	PhaseControlCommand: PhaseControlCommand;
	PhaseControlState: PhaseControlState;
	PhaseControl: PhaseControl;
	RunLeaseId: RunLeaseId;
	RunLeaseState: RunLeaseState;
	RunLease: RunLease;
	RemoteQuestionId: RemoteQuestionId;
	RemoteQuestionState: RemoteQuestionState;
	RemoteQuestion: RemoteQuestion;
	RollbackHoldId: RollbackHoldId;
	RollbackHoldState: RollbackHoldState;
	RollbackHold: RollbackHold;
	AnchorBackfillId: AnchorBackfillId;
	AnchorBackfillState: AnchorBackfillState;
	AnchorBackfill: AnchorBackfill;
	RoadmapReservationId: RoadmapReservationId;
	RoadmapReservationState: RoadmapReservationState;
	RoadmapReservation: RoadmapReservation;
	RecordDriftId: RecordDriftId;
	StatusClaim: StatusClaim;
	RecordDriftState: RecordDriftState;
	RecordDrift: RecordDrift;
	SeedId: SeedId;
	SeedState: SeedState;
	Seed: Seed;
	FanoutBreakerId: FanoutBreakerId;
	FanoutBreakerState: FanoutBreakerState;
	FanoutBreaker: FanoutBreaker;
	FabricDeliveryId: FabricDeliveryId;
	FabricDeliveryState: FabricDeliveryState;
	FabricDelivery: FabricDelivery;
	PinBumpId: PinBumpId;
	PinBumpState: PinBumpState;
	PinBump: PinBump;
	MergeTrainId: MergeTrainId;
	MergeTrainState: MergeTrainState;
	MergeTrain: MergeTrain;
	LiveWindowId: LiveWindowId;
	LiveWindowState: LiveWindowState;
	LiveWindow: LiveWindow;
	BudgetReservationId: BudgetReservationId;
	BudgetReservationState: BudgetReservationState;
	BudgetReservation: BudgetReservation;
	BoardActionId: BoardActionId;
	BoardActionState: BoardActionState;
	BoardAction: BoardAction;
	HandoffId: HandoffId;
	HandoffState: HandoffState;
	Handoff: Handoff;
}

export const CORE_FEATURES = [
	{
		id: "CF-CORE-01",
		surface: "core",
		name: "Phase Loop Live Control",
		problem: "An operator cannot pause or redirect a running phase step; steering decisions are computed as advice and never delivered to the worker with an acknowledgement.",
		types: ["PhaseControl", "PhaseControlCommand", "PhaseControlState"],
		states: ["issued", "delivered", "acknowledged", "applied", "refused", "expired"],
		transitions: [
			"issued->delivered when the worker polls at a safe point",
			"delivered->acknowledged when the worker echoes the sequence",
			"acknowledged->applied when the step reports the directive honoured",
			"acknowledged->refused when a gate forbids the change",
			"issued->expired when the step ends before delivery",
		],
		store: "postgres:core_phase_directives",
		derived: ["dragonfly:core:run:{runId}:directives", "greptime:substrate_events"],
		idempotencyKey: "(runId, directiveSeq)",
		events: ["core.phase.directive.issued", "core.phase.directive.applied"],
		authz: "run owner and steering principals; destructive redirects need the owner",
		degradation: "The worker continues its current step and the directive stays issued; delivery is never assumed.",
		acceptance: [
			"Given pause and resume issued out of order, When applied, Then the higher sequence wins.",
			"Given the worker restarts after acknowledging, When it resumes, Then the directive is applied once.",
		],
		dependsOn: [],
		phase: 162,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-CORE-02",
		surface: "core",
		name: "Run Ownership Lease and Takeover",
		problem: "A run is declared orphaned only after a silence window and keeps its active claim until reaped, with no way for a second driver to take it over safely.",
		types: ["RunLease", "RunLeaseState"],
		states: ["held", "suspect", "contested", "transferred", "reaped"],
		transitions: [
			"held->suspect when heartbeats are missed beyond the grace",
			"suspect->held when the holder heartbeats again with a current fence",
			"suspect->contested when a second driver requests takeover",
			"contested->transferred when the holder does not answer before the deadline",
			"contested->held when the holder answers",
			"suspect->reaped when no challenger appears before the reap TTL",
		],
		store: "postgres:core_run_leases",
		derived: ["dragonfly:core:lease:{runId}"],
		idempotencyKey: "(runId, fence)",
		events: ["core.run.takeover", "core.run.reaped"],
		authz: "drivers of the same project owner",
		degradation: "Leases are not extended on guesswork; a driver that cannot renew stops writing.",
		acceptance: [
			"Given the old driver wakes after transfer, When it writes with the old fence, Then the write is refused.",
			"Given two challengers, When resolved, Then one receives the next fence.",
		],
		dependsOn: [],
		phase: 162,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-CORE-03",
		surface: "core",
		name: "Cross-Host HITL Question Routing",
		when: ["ask a human a question and wait for the answer"],
		problem: "The blocking-question queue is a local locked file, so a question raised on one host cannot be answered from another surface.",
		types: ["RemoteQuestion", "RemoteQuestionState"],
		states: ["asked", "routed", "answered", "delivered", "withdrawn"],
		transitions: [
			"asked->routed when the outbox publishes to configured surfaces",
			"routed->answered when a permitted principal replies",
			"answered->delivered when the waiting run reads the answer",
			"asked->withdrawn when the run is cancelled",
			"routed->withdrawn when the run is cancelled",
		],
		store: "postgres:core_hitl_questions",
		derived: ["spacetimedb:hitl_queue", "dragonfly:core:hitl:{runId}"],
		idempotencyKey: "(runId, questionId)",
		events: ["core.hitl.asked", "core.hitl.answered"],
		authz: "only the run owner or an appointed approver answers",
		degradation: "The local queue remains authoritative for that host and the remote route is reported unavailable.",
		acceptance: [
			"Given answers from two surfaces, When both arrive, Then the first wins and the second is told it was late.",
			"Given the host restarts while waiting, When it reconnects, Then the stored answer is delivered once.",
		],
		dependsOn: [],
		phase: 163,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-CORE-04",
		surface: "core",
		name: "Held Rollback Adjudication",
		problem: "An interrupted checkpoint rollback is left held until an operator works out by hand which backup to restore.",
		types: ["RollbackHold", "RollbackHoldState"],
		states: ["held", "diagnosed", "approved", "recovering", "recovered", "abandoned"],
		transitions: [
			"held->diagnosed when each project tree is compared with both snapshots",
			"diagnosed->approved when an operator picks an action",
			"approved->recovering when the store lock is acquired",
			"recovering->recovered when every project verifies",
			"recovering->held when verification fails",
			"diagnosed->abandoned when the operator keeps the current tree",
		],
		store: "postgres:core_rollback_intents",
		derived: ["greptime:substrate_events"],
		idempotencyKey: "(intentId, action)",
		events: ["core.rollback.diagnosed", "core.rollback.recovered"],
		authz: "operator only; agents may diagnose",
		degradation: "The intent stays held and no project is mutated.",
		acceptance: [
			"Given a second rollback request while held, When issued, Then it is refused.",
			"Given a crash during recovery, When restarted, Then the intent returns to held with its backup intact.",
		],
		dependsOn: [],
		phase: 162,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-CORE-05",
		surface: "core",
		name: "Checkpoint Anchor Backfill Queue",
		problem: "A checkpoint anchored as simulated or unavailable is never retried or upgraded, so gaps in the chain stay silent.",
		types: ["AnchorBackfill", "AnchorBackfillState"],
		states: ["pending", "submitting", "anchored", "deferred", "abandoned"],
		transitions: [
			"pending->submitting when credentials and the RPC are available",
			"submitting->anchored when a slot is observed",
			"submitting->deferred when confirmation is missing or times out",
			"deferred->submitting when backoff elapsed and no existing memo is found",
			"deferred->abandoned when the operator closes it",
		],
		store: "postgres:core_anchor_queue",
		derived: ["greptime:anchors"],
		idempotencyKey: "(manifestDigest, cluster)",
		events: ["core.anchor.confirmed", "core.anchor.deferred"],
		authz: "only the configured signer submits",
		degradation: "Checkpoints succeed regardless; entries wait and the gap count is reported.",
		acceptance: [
			"Given a signature seen without a slot, When retried, Then the chain is searched before a second submit.",
			"Given two workers drain the queue, When claiming, Then each digest is submitted once.",
		],
		dependsOn: [],
		phase: 159,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-CORE-06",
		surface: "core",
		name: "Roadmap Number Reservation",
		when: ["reserve the next phase or ADR number so two branches do not collide"],
		problem: "Concurrent milestones allocate the same phase number, leaving two unrelated phases under one identity.",
		types: ["RoadmapReservation", "RoadmapReservationState"],
		states: ["reserved", "committed", "released", "conflicted"],
		transitions: [
			"reserved->committed when the roadmap on the base branch contains the number",
			"reserved->released when the reservation expires or is withdrawn",
			"reserved->conflicted when the number appears on the base branch with another title",
			"conflicted->released when a new number is reserved",
		],
		store: "postgres:core_roadmap_reservations",
		derived: ["hindsight:topic-ct2-plans"],
		idempotencyKey: "(project, phaseNumber)",
		events: ["core.roadmap.reserved", "core.roadmap.conflict"],
		authz: "project contributors reserve; only the holder releases",
		degradation: "Allocation falls back to the local roadmap and marks the number unreserved.",
		acceptance: [
			"Given two sessions ask for the next phase, When served, Then they receive different numbers.",
			"Given a retried request from one session, When served, Then it returns the same reservation.",
		],
		dependsOn: [],
		phase: 162,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-CORE-07",
		surface: "core",
		name: "Verification Record Freshness Reconciliation",
		when: ["is the last verification still valid after new commits"],
		problem: "Roadmap rows, state notes and verification files contradict one another and stale statuses drive the next step.",
		types: ["RecordDrift", "StatusClaim", "RecordDriftState"],
		states: ["consistent", "divergent", "proposed", "resolved", "waived"],
		transitions: [
			"consistent->divergent when two records disagree about one phase",
			"divergent->proposed when the newest evidence-backed status is identified",
			"proposed->resolved when an owner accepts the patch",
			"proposed->waived when the owner records a reason",
			"resolved->divergent when a later edit reintroduces a conflict",
		],
		store: "postgres:core_record_drift",
		derived: ["databend:core_phase_status"],
		idempotencyKey: "(project, phase, claim set digest)",
		events: ["core.records.divergent", "core.records.resolved"],
		authz: "proposals by any agent; records change only on owner acceptance",
		degradation: "The loop reports unverified status and does not advance on the disputed phase.",
		acceptance: [
			"Given a roadmap says complete and verification says human_needed, When checked, Then the phase is divergent.",
			"Given one side changes after a proposal, When accepted, Then the stale patch is refused.",
		],
		dependsOn: [],
		phase: 162,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-CORE-08",
		surface: "core",
		name: "Capture Queue Triage Lifecycle",
		problem: "Captured notes and backlog seeds are appended to a local file and never claimed, promoted or closed.",
		types: ["Seed", "SeedState"],
		states: ["captured", "claimed", "promoted", "dismissed", "duplicate"],
		transitions: [
			"captured->claimed when a triager takes it",
			"claimed->promoted when it becomes a phase or issue",
			"claimed->dismissed when the triager records a reason",
			"claimed->captured when the claim expires",
			"captured->duplicate when an equal digest already exists",
		],
		store: "postgres:core_seeds",
		derived: ["hindsight:topic-ct2-plans"],
		idempotencyKey: "(project, textDigest)",
		events: ["core.seed.captured", "core.seed.promoted"],
		authz: "any project agent captures; promotion needs the owner",
		degradation: "Capture still appends locally and syncs later.",
		acceptance: [
			"Given two triagers claim one seed, When resolved, Then one claim succeeds.",
			"Given a promoted seed is captured again, When stored, Then it links to the original.",
		],
		dependsOn: [],
		phase: 158,
		priority: "P2",
		status: "built",
	},
	{
		id: "CF-CORE-09",
		surface: "core",
		name: "Fanout Circuit Breaker with Half-Open Probe",
		when: ["workers keep failing the same way, stop spawning more", "stop retrying something that keeps failing"],
		problem: "A fanout keeps dispatching units after several fail for the same cause, and nothing records when it is safe to resume.",
		types: ["FanoutBreaker", "FanoutBreakerState"],
		states: ["closed", "open", "half_open", "forced_open"],
		transitions: [
			"closed->open when failures of one class reach the threshold",
			"open->half_open when the cooldown elapsed",
			"half_open->closed when the probe succeeds",
			"half_open->open when the probe fails",
			"closed->forced_open when an operator trips it",
			"forced_open->half_open when the operator releases it",
		],
		store: "postgres:core_breakers",
		derived: ["dragonfly:core:breaker:{poolId}"],
		idempotencyKey: "(runId, poolId, failureClass, epoch)",
		events: ["core.breaker.opened", "core.breaker.closed"],
		authz: "the orchestrator records; only an operator forces or releases",
		degradation: "With no readable state dispatch proceeds one unit at a time.",
		acceptance: [
			"Given the breaker is half-open, When two workers ask to probe, Then one unit is dispatched.",
			"Given a redelivered failure, When counted, Then the count rises once.",
		],
		dependsOn: [],
		phase: 162,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-CORE-10",
		surface: "core",
		name: "Memory Fabric Outbox Delivery",
		problem: "Fabric entries wait in a local outbox for a host to route them, with no acknowledgement that any reader or the substrate received them.",
		types: ["FabricDelivery", "FabricDeliveryState"],
		states: ["queued", "claimed", "accepted", "rejected", "dead"],
		transitions: [
			"queued->claimed when a router leases the head entry",
			"claimed->accepted when the substrate returns an event id",
			"claimed->rejected when redaction or schema refuses it",
			"claimed->queued when the lease expires",
			"rejected->dead when the retry cap is reached",
			"rejected->queued when the entry is repaired",
		],
		store: "postgres:core_fabric_outbox",
		derived: ["greptime:substrate_events", "hindsight:topic-ct2-handoffs"],
		idempotencyKey: "(runId, seq)",
		events: ["core.fabric.accepted", "core.fabric.dead"],
		authz: "the run writer enqueues; routers cannot alter payloads",
		degradation: "Workers keep reading the local log; delivery backs off with a bounded queue and counted drops.",
		acceptance: [
			"Given a router dies after the substrate accepted, When redelivered, Then the same event id is returned.",
			"Given entries 4 and 5 of one scope, When 4 is stuck, Then 5 is not delivered ahead of it.",
		],
		dependsOn: [],
		phase: 156,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-CORE-11",
		surface: "core",
		name: "Submodule Pin Bump Train",
		when: ["bump a git submodule pin"],
		problem: "Superproject submodule pins drift from their upstreams and a bump can combine revisions that were never tested together.",
		types: ["PinBump", "PinBumpState"],
		states: ["proposed", "testing", "green", "red", "merged", "superseded"],
		transitions: [
			"proposed->testing when the combination is checked out in isolation",
			"testing->green when the composed suite passes",
			"testing->red when the composed suite fails",
			"green->merged when the owner merges before upstream moves",
			"proposed->superseded when a newer upstream revision is proposed",
			"green->superseded when the base branch moved",
		],
		store: "postgres:core_pin_bumps",
		derived: ["databend:core_pin_history"],
		idempotencyKey: "(repo, submodule, toSha)",
		events: ["core.pin.proposed", "core.pin.merged"],
		authz: "automation proposes; a repository maintainer merges",
		degradation: "Pins stay where they are.",
		acceptance: [
			"Given two submodules bump at once, When tested, Then the merged combination is one that passed.",
			"Given the base moves after green, When merging, Then it is retested.",
		],
		dependsOn: [],
		phase: 165,
		priority: "P2",
		status: "built",
	},
	{
		id: "CF-CORE-12",
		surface: "core",
		name: "Speculative Merge Train",
		when: ["merge several pull requests in order without breaking main", "queue my PR to merge"],
		problem: "Parallel unit branches are scanned for conflicts one at a time and merged by hand, so a green branch can break the trunk after another lands.",
		types: ["MergeTrain", "MergeTrainState"],
		states: ["queued", "speculating", "passed", "ejected", "landed"],
		transitions: [
			"queued->speculating when entries ahead are in the speculative base",
			"speculating->passed when checks succeed on the stacked base",
			"speculating->ejected when a conflict or failure is found",
			"passed->landed when every entry ahead landed",
			"passed->queued when an entry ahead was ejected",
			"ejected->queued when a new head is pushed",
		],
		store: "postgres:core_merge_train",
		derived: ["dragonfly:core:train:{repo}"],
		idempotencyKey: "(repo, branch, head)",
		events: ["core.merge.landed", "core.merge.ejected"],
		authz: "members enqueue their own branch; only maintainers reorder",
		degradation: "The train halts; no entry lands without a result on its current base.",
		acceptance: [
			"Given entry 1 fails, When ejected, Then entry 2 is retested without it.",
			"Given a push during testing, When results arrive, Then they are discarded for the old head.",
		],
		dependsOn: [],
		phase: 165,
		priority: "P2",
		status: "built",
	},
	{
		id: "CF-CORE-13",
		surface: "core",
		name: "Operator Live Window Scheduling",
		problem: "Operator-gated live proofs accumulate across phases with no queue, preconditions or rollback record.",
		types: ["LiveWindow", "LiveWindowState"],
		states: ["requested", "scheduled", "running", "passed", "rolled_back", "lapsed"],
		transitions: [
			"requested->scheduled when an operator approves a time",
			"scheduled->running when preconditions verify at start",
			"running->passed when every step records evidence",
			"running->rolled_back when a step fails",
			"scheduled->lapsed when the window closes unstarted",
			"lapsed->requested when the request is renewed",
		],
		store: "postgres:core_live_windows",
		derived: ["greptime:substrate_events"],
		idempotencyKey: "(phase, window ordinal)",
		events: ["core.window.approved", "core.window.closed"],
		authz: "only the operator approves and runs; agents prepare",
		degradation: "Nothing runs; the request stays queued.",
		acceptance: [
			"Given two windows touch one service, When scheduled together, Then the second is refused.",
			"Given the runner crashes mid-step, When resumed, Then the step is checked for effect before any repeat.",
		],
		dependsOn: [],
		phase: 165,
		priority: "P2",
		status: "built",
	},
	{
		id: "CF-CORE-14",
		surface: "core",
		name: "Cross-Run Budget Reservation",
		when: ["reserve a token budget for my run", "do not exceed the shared token budget", "record the tokens I used"],
		problem: "Each run schedules against its own budget, so concurrent runs can jointly exceed the shared daily allowance.",
		types: ["BudgetReservation", "BudgetReservationState"],
		states: ["requested", "reserved", "settled", "denied", "released"],
		transitions: [
			"requested->reserved when the pool balance covers it under CAS",
			"requested->denied when the balance is short",
			"reserved->settled when the run reports usage",
			"reserved->released when the run ends or the reservation expires",
		],
		store: "postgres:core_budget_reservations",
		derived: ["dragonfly:core:budget:{poolKey}", "databend:core_spend"],
		idempotencyKey: "(runId, reservation ordinal)",
		events: ["core.budget.reserved", "core.budget.settled"],
		authz: "drivers reserve within their project; limits are owner-set",
		degradation: "Runs use a small fail-closed local allowance and reconcile afterwards.",
		acceptance: [
			"Given two runs request the last 10k tokens, When served, Then one is denied.",
			"Given a run dies holding a reservation, When it expires, Then the tokens return once.",
		],
		dependsOn: [],
		phase: 161,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-CORE-15",
		surface: "core",
		name: "Confirmed Dashboard Action Intents",
		problem: "The web dashboard and bridge are read-only, so any intervention needs a shell and leaves no two-step confirmation trail.",
		types: ["BoardAction", "BoardActionState"],
		states: ["drafted", "confirmed", "executing", "done", "rejected"],
		transitions: [
			"drafted->confirmed when the requester confirms with a one-time nonce",
			"confirmed->executing when the run version still matches",
			"confirmed->rejected when the run changed",
			"executing->done when the transition commits",
			"executing->rejected when a gate refuses it",
			"drafted->rejected when the draft expires",
		],
		store: "postgres:core_action_intents",
		derived: ["greptime:substrate_events"],
		idempotencyKey: "(runId, nonce)",
		events: ["core.action.confirmed", "core.action.done"],
		authz: "bearer principal with an operator role; agents cannot confirm",
		degradation: "The dashboard stays read-only.",
		acceptance: [
			"Given a double-clicked confirm, When processed, Then one transition occurs.",
			"Given the run advances between draft and confirm, When executed, Then it is rejected.",
		],
		dependsOn: ["CF-CORE-01"],
		phase: 162,
		priority: "P2",
		status: "built",
	},
	{
		id: "CF-CORE-16",
		surface: "core",
		name: "Acknowledged Phase Handoff",
		when: ["hand off work to another agent", "handoff a task so the next agent acknowledges it", "take over work handed to me"],
		problem: "A handoff packet is assembled read-only and nobody confirms receiving it, so work can be dropped or picked up twice.",
		types: ["Handoff", "HandoffState"],
		states: ["offered", "claimed", "questioned", "accepted", "bounced"],
		transitions: [
			"offered->claimed when a session of the target role takes it",
			"claimed->questioned when the receiver needs clarification",
			"questioned->claimed when the sender answers",
			"claimed->accepted when the receiver verifies the cited artefacts",
			"claimed->bounced when artefacts are missing",
			"bounced->offered when the sender republishes",
		],
		store: "postgres:core_handoffs",
		derived: ["hindsight:topic-ct2-handoffs", "spacetimedb:dispatch"],
		idempotencyKey: "(runId, packetDigest)",
		events: ["core.handoff.offered", "core.handoff.accepted"],
		authz: "sender publishes; only a member of the target role claims",
		degradation: "The packet stays in the repository and is flagged unacknowledged.",
		acceptance: [
			"Given two sessions claim, When resolved, Then one holds the fence.",
			"Given the receiver crashes after claiming, When the claim lapses, Then another may claim with a higher fence.",
		],
		dependsOn: ["CF-CORE-02"],
		phase: 162,
		priority: "P1",
		status: "built",
	},
] as const satisfies readonly FeatureSpec<CoreTypes>[];
