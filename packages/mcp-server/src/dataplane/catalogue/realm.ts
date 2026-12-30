/**
 * Realm features of the data plane catalogue: control and review lifecycles around the sandbox.
 * A catalogue entry is a specification, not an implementation; each entry's `status` says how far it got (ADR 0033).
 */
import type { FeatureSpec } from "./spec.ts";

type Brand<T, B extends string> = T & { readonly __brand: B };

export type SessionId = Brand<string, "SessionId">;
export type ActorId = Brand<string, "ActorId">;
export type IsoTime = Brand<string, "IsoTime">;
export type Sha256 = Brand<string, "Sha256">;

// Held Mutation Review
export type HeldWriteId = Brand<string, "HeldWriteId">;
export type HeldWriteState =
	| { readonly status: "staged" }
	| { readonly status: "under_review"; readonly reviewer: ActorId; }
	| { readonly status: "approved"; readonly by: ActorId; }
	| { readonly status: "applied" }
	| { readonly status: "rejected"; readonly by: ActorId; readonly why: string; }
	| { readonly status: "stale"; readonly currentDigest: Sha256; };
export interface HeldWrite {
	readonly id: HeldWriteId;
	readonly sessionId: SessionId;
	readonly path: string;
	readonly beforeDigest: Sha256;
	readonly afterDigest: Sha256;
	readonly rule: string;
	readonly state: HeldWriteState;
}

// Running Exec Steering
export type ExecControlId = Brand<string, "ExecControlId">;
export type ExecDirective =
	| { readonly kind: "pause" }
	| { readonly kind: "resume" }
	| { readonly kind: "stdin"; readonly chunkDigest: Sha256; }
	| { readonly kind: "stop"; readonly graceMs: number; };
export type ExecControlState =
	| { readonly status: "running" }
	| { readonly status: "pausing" }
	| { readonly status: "paused"; readonly since: IsoTime; }
	| { readonly status: "terminating"; readonly signal: "TERM" | "KILL"; }
	| { readonly status: "exited"; readonly code: number; }
	| { readonly status: "lost"; readonly why: string; };
export interface ExecControl {
	readonly id: ExecControlId;
	readonly sessionId: SessionId;
	readonly execId: string;
	readonly directiveSeq: number;
	readonly state: ExecControlState;
}

// Live Policy Epoch Rollout
export type PolicyEpochId = Brand<string, "PolicyEpochId">;
export type PolicyEpochState =
	| { readonly status: "proposed" }
	| { readonly status: "approved"; readonly by: ActorId; }
	| { readonly status: "draining"; readonly waiting: readonly SessionId[]; }
	| { readonly status: "active" }
	| { readonly status: "rolled_back"; readonly why: string; };
export interface PolicyEpoch {
	readonly id: PolicyEpochId;
	readonly epoch: number;
	readonly policyDigest: Sha256;
	readonly narrowing: boolean;
	readonly sessions: readonly SessionId[];
	readonly state: PolicyEpochState;
}

// Egress Access Request Tickets
export type EgressTicketId = Brand<string, "EgressTicketId">;
export type EgressTicketState =
	| { readonly status: "requested" }
	| { readonly status: "granted"; readonly until: IsoTime; readonly by: ActorId; }
	| { readonly status: "denied"; readonly by: ActorId; }
	| { readonly status: "revoked"; readonly by: ActorId; }
	| { readonly status: "expired" };
export interface EgressTicket {
	readonly id: EgressTicketId;
	readonly sessionId: SessionId;
	readonly host: string;
	readonly port: number;
	readonly purpose: string;
	readonly state: EgressTicketState;
}

// Scoped Secret Leases
export type SecretLeaseId = Brand<string, "SecretLeaseId">;
export type SecretLeaseState =
	| { readonly status: "requested" }
	| { readonly status: "issued"; readonly expiresAt: IsoTime; readonly uses: number; }
	| { readonly status: "exhausted" }
	| { readonly status: "revoked"; readonly why: string; }
	| { readonly status: "expired" };
export interface SecretLease {
	readonly id: SecretLeaseId;
	readonly sessionId: SessionId;
	readonly secretName: string;
	readonly audience: string;
	readonly maxUses: number;
	readonly state: SecretLeaseState;
}

// Supervised Sandbox Services
export type ServiceUnitId = Brand<string, "ServiceUnitId">;
export type ServiceUnitState =
	| { readonly status: "declared" }
	| { readonly status: "starting" }
	| { readonly status: "ready"; readonly port: number | null; }
	| { readonly status: "backing_off"; readonly retryAt: IsoTime; readonly failures: number; }
	| { readonly status: "stopped"; readonly by: ActorId; }
	| { readonly status: "failed"; readonly why: string; };
export interface ServiceUnit {
	readonly id: ServiceUnitId;
	readonly sessionId: SessionId;
	readonly serviceName: string;
	readonly argv: readonly string[];
	readonly restartBudget: number;
	readonly state: ServiceUnitState;
}

// Crew Path Intent Claims
export type PathIntentId = Brand<string, "PathIntentId">;
export type PathIntentState =
	| { readonly status: "claimed"; readonly expiresAt: IsoTime; }
	| { readonly status: "waiting"; readonly behind: PathIntentId; }
	| { readonly status: "released" }
	| { readonly status: "revoked"; readonly by: ActorId; }
	| { readonly status: "expired" };
export interface PathIntent {
	readonly id: PathIntentId;
	readonly crewId: string;
	readonly member: SessionId;
	readonly pathPrefix: string;
	readonly mode: "read" | "write";
	readonly state: PathIntentState;
}

// Unverifiable Audit Chain Recovery
export type AuditRepairId = Brand<string, "AuditRepairId">;
export type AuditRepairState =
	| { readonly status: "detected"; readonly symptom: "broken" | "truncated" | "unreadable"; }
	| { readonly status: "quarantined" }
	| { readonly status: "adjudicating"; readonly by: ActorId; }
	| { readonly status: "resealed"; readonly newSegmentRoot: Sha256; }
	| { readonly status: "refused"; readonly why: string; };
export interface AuditRepair {
	readonly id: AuditRepairId;
	readonly projectId: string;
	readonly lastGoodSeq: number;
	readonly headDigest: Sha256;
	readonly state: AuditRepairState;
}

// External Effect Journal and Compensation
export type EffectUndoId = Brand<string, "EffectUndoId">;
export type EffectUndoState =
	| { readonly status: "recorded" }
	| { readonly status: "irreversible"; readonly why: string; }
	| { readonly status: "pending_undo"; readonly requestedBy: ActorId; }
	| { readonly status: "undoing"; readonly attempt: number; }
	| { readonly status: "undone" }
	| { readonly status: "undo_failed"; readonly why: string; };
export interface EffectUndo {
	readonly id: EffectUndoId;
	readonly sessionId: SessionId;
	readonly callSeq: number;
	readonly effect: string;
	readonly compensator: string | null;
	readonly state: EffectUndoState;
}

// Mid-Run Budget Extension
export type BudgetRaiseId = Brand<string, "BudgetRaiseId">;
export type BudgetRaiseState =
	| { readonly status: "open" }
	| { readonly status: "granted"; readonly extra: number; readonly by: ActorId; }
	| { readonly status: "denied"; readonly by: ActorId; }
	| { readonly status: "applied"; readonly newLimit: number; }
	| { readonly status: "expired" };
export interface BudgetRaise {
	readonly id: BudgetRaiseId;
	readonly sessionId: SessionId;
	readonly resource: "disk" | "wall_clock" | "exec";
	readonly used: number;
	readonly requested: number;
	readonly state: BudgetRaiseState;
}

// Checkpoint Fork Race
export type ForkRaceId = Brand<string, "ForkRaceId">;
export interface Fork {
	readonly sessionId: SessionId;
	readonly passed: boolean | null;
}
export type ForkRaceState =
	| { readonly status: "forking" }
	| { readonly status: "racing"; readonly running: number; }
	| { readonly status: "judging" }
	| { readonly status: "adopted"; readonly winner: SessionId; }
	| { readonly status: "discarded"; readonly why: string; };
export interface ForkRace {
	readonly id: ForkRaceId;
	readonly originCheckpoint: string;
	readonly forks: readonly Fork[];
	readonly judge: ActorId;
	readonly state: ForkRaceState;
}

// Sandbox Artefact Release Quarantine
export type ArtefactId = Brand<string, "ArtefactId">;
export type ArtefactState =
	| { readonly status: "quarantined" }
	| { readonly status: "scanning" }
	| { readonly status: "flagged"; readonly findings: readonly string[]; }
	| { readonly status: "released"; readonly destination: string; readonly by: ActorId; }
	| { readonly status: "destroyed"; readonly why: string; };
export interface Artefact {
	readonly id: ArtefactId;
	readonly sessionId: SessionId;
	readonly path: string;
	readonly digest: Sha256;
	readonly bytes: number;
	readonly state: ArtefactState;
}

export interface RealmTypes {
	SessionId: SessionId;
	ActorId: ActorId;
	IsoTime: IsoTime;
	Sha256: Sha256;
	HeldWriteId: HeldWriteId;
	HeldWriteState: HeldWriteState;
	HeldWrite: HeldWrite;
	ExecControlId: ExecControlId;
	ExecDirective: ExecDirective;
	ExecControlState: ExecControlState;
	ExecControl: ExecControl;
	PolicyEpochId: PolicyEpochId;
	PolicyEpochState: PolicyEpochState;
	PolicyEpoch: PolicyEpoch;
	EgressTicketId: EgressTicketId;
	EgressTicketState: EgressTicketState;
	EgressTicket: EgressTicket;
	SecretLeaseId: SecretLeaseId;
	SecretLeaseState: SecretLeaseState;
	SecretLease: SecretLease;
	ServiceUnitId: ServiceUnitId;
	ServiceUnitState: ServiceUnitState;
	ServiceUnit: ServiceUnit;
	PathIntentId: PathIntentId;
	PathIntentState: PathIntentState;
	PathIntent: PathIntent;
	AuditRepairId: AuditRepairId;
	AuditRepairState: AuditRepairState;
	AuditRepair: AuditRepair;
	EffectUndoId: EffectUndoId;
	EffectUndoState: EffectUndoState;
	EffectUndo: EffectUndo;
	BudgetRaiseId: BudgetRaiseId;
	BudgetRaiseState: BudgetRaiseState;
	BudgetRaise: BudgetRaise;
	ForkRaceId: ForkRaceId;
	Fork: Fork;
	ForkRaceState: ForkRaceState;
	ForkRace: ForkRace;
	ArtefactId: ArtefactId;
	ArtefactState: ArtefactState;
	Artefact: Artefact;
}

export const REALM_FEATURES = [
	{
		id: "CF-REALM-01",
		surface: "realm",
		name: "Held Mutation Review",
		problem: "Policy can only allow or refuse a write, so a risky mutation cannot be staged, shown to a reviewer and applied or discarded.",
		types: ["HeldWrite", "HeldWriteState"],
		states: ["staged", "under_review", "approved", "applied", "rejected", "stale"],
		transitions: [
			"staged->under_review when a reviewer claims it",
			"under_review->approved when the reviewer accepts",
			"under_review->rejected when the reviewer declines",
			"approved->applied when the target still has the before digest",
			"approved->stale when the target changed",
			"staged->rejected when the review deadline passes",
		],
		store: "postgres:realm_held_writes",
		derived: ["dragonfly:realm:held:{sessionId}", "greptime:substrate_events"],
		idempotencyKey: "(sessionId, path, beforeDigest, afterDigest)",
		events: ["realm.write.held", "realm.write.applied"],
		authz: "the writer cannot approve its own change",
		degradation: "The write stays staged and is never applied without a recorded approval.",
		acceptance: [
			"Given the file changes after approval, When applying, Then it is marked stale and left alone.",
			"Given the daemon restarts between approval and apply, When recovering, Then the write is applied once or found already applied.",
		],
		dependsOn: [],
		phase: 162,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-REALM-02",
		surface: "realm",
		name: "Running Exec Steering",
		problem: "A running command can only be left to finish, time out or be killed with the sandbox; it cannot be paused, sent input or stopped with an acknowledgement.",
		types: ["ExecControl", "ExecDirective", "ExecControlState"],
		states: ["running", "pausing", "paused", "terminating", "exited", "lost"],
		transitions: [
			"running->pausing when a pause directive has a newer sequence",
			"pausing->paused when the process group is frozen",
			"paused->running when resume is acknowledged",
			"running->terminating when a stop directive arrives",
			"paused->terminating when a stop directive arrives",
			"pausing->terminating when a stop directive arrives",
			"terminating->exited when the process group is reaped",
			"running->exited when the command returns",
			"running->lost when the daemon restarts and cannot adopt it",
		],
		store: "postgres:realm_exec_control",
		derived: ["spacetimedb:exec_presence", "dragonfly:realm:exec:{sessionId}"],
		idempotencyKey: "(execId, directiveSeq)",
		events: ["realm.exec.paused", "realm.exec.stopped"],
		authz: "the lease holder and the session owner",
		degradation: "Directives are refused rather than queued when the control socket cannot prove delivery.",
		acceptance: [
			"Given stop then a late resume with a lower sequence, When applied, Then the process stays stopped.",
			"Given the daemon crashes while paused, When it returns, Then the exec is adopted or reported lost, never silently thawed.",
		],
		dependsOn: [],
		phase: 162,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-REALM-03",
		surface: "realm",
		name: "Live Policy Epoch Rollout",
		problem: "Changing confinement for running sessions is not versioned or acknowledged, so it is unclear which policy a given operation ran under.",
		types: ["PolicyEpoch", "PolicyEpochState"],
		states: ["proposed", "approved", "draining", "active", "rolled_back"],
		transitions: [
			"proposed->approved when an operator confirms, always for widening",
			"approved->draining when in-flight operations of affected sessions finish",
			"draining->active when every session proves the new confinement",
			"draining->rolled_back when a session cannot apply it",
			"proposed->rolled_back when the proposal is withdrawn",
		],
		store: "postgres:realm_policy_epochs",
		derived: ["greptime:substrate_events"],
		idempotencyKey: "(policyDigest, epoch)",
		events: ["realm.policy.proposed", "realm.policy.activated"],
		authz: "operator only; agents cannot widen their own policy",
		degradation: "Sessions keep the old epoch and narrowing changes fail closed by refusing new operations.",
		acceptance: [
			"Given a narrowing epoch, When a session cannot apply it, Then that session refuses further writes.",
			"Given two proposals for one epoch, When stored, Then one wins.",
		],
		dependsOn: [],
		phase: 162,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-REALM-04",
		surface: "realm",
		name: "Egress Access Request Tickets",
		when: ["network access is blocked, request access to a host"],
		problem: "A blocked network destination fails inside the sandbox with no way to request, time-box and revoke access.",
		types: ["EgressTicket", "EgressTicketState"],
		states: ["requested", "granted", "denied", "revoked", "expired"],
		transitions: [
			"requested->granted when an approver allows it for a bounded time",
			"requested->denied when the approver refuses",
			"granted->revoked when the approver withdraws it",
			"granted->expired when the deadline passes",
			"requested->expired when nobody decides in time",
		],
		store: "postgres:realm_egress_tickets",
		derived: ["dragonfly:realm:egress:{sessionId}"],
		idempotencyKey: "(sessionId, host, port, request ordinal)",
		events: ["realm.egress.requested", "realm.egress.granted"],
		authz: "approver is not the requesting agent; grants never exceed the policy ceiling",
		degradation: "Egress stays closed.",
		acceptance: [
			"Given a revocation while a connection is open, When enforced, Then that connection is cut and audited.",
			"Given a daemon restart, When rules are rebuilt, Then expired tickets are not restored.",
		],
		dependsOn: [],
		phase: 162,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-REALM-05",
		surface: "realm",
		name: "Scoped Secret Leases",
		when: ["I need a secret or credential for a command"],
		problem: "Credential brokering covers git only; other tools need long-lived secrets placed in the workspace or environment.",
		types: ["SecretLease", "SecretLeaseState"],
		states: ["requested", "issued", "exhausted", "revoked", "expired"],
		transitions: [
			"requested->issued when policy permits the audience",
			"issued->exhausted when use count reaches the maximum",
			"issued->revoked when the session stops or an operator revokes",
			"issued->expired when the lifetime passes",
			"requested->revoked when policy refuses",
		],
		store: "postgres:realm_secret_leases",
		derived: ["greptime:substrate_events"],
		idempotencyKey: "(sessionId, secretName, request ordinal)",
		events: ["realm.secret.issued", "realm.secret.revoked"],
		authz: "operator-declared names only; values never enter events or checkpoints",
		degradation: "No lease is issued and existing leases expire on schedule.",
		acceptance: [
			"Given a sandbox is snapshotted during a lease, When restored, Then no secret value is present.",
			"Given concurrent uses of the last permit, When served, Then one succeeds.",
		],
		dependsOn: [],
		phase: 165,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-REALM-06",
		surface: "realm",
		name: "Supervised Sandbox Services",
		problem: "Dev servers and watchers started by exec are not tracked, restarted or re-adopted after a daemon restart.",
		types: ["ServiceUnit", "ServiceUnitState"],
		states: ["declared", "starting", "ready", "backing_off", "stopped", "failed"],
		transitions: [
			"declared->starting when the sandbox is active",
			"starting->ready when the readiness probe passes",
			"starting->backing_off when the process exits early",
			"ready->backing_off when the process dies",
			"backing_off->starting when the delay elapsed within budget",
			"backing_off->failed when the budget is spent",
			"ready->stopped when the owner stops it",
		],
		store: "postgres:realm_services",
		derived: ["spacetimedb:sandbox_services"],
		idempotencyKey: "(sessionId, serviceName, argv digest)",
		events: ["realm.service.ready", "realm.service.failed"],
		authz: "the lease holder declares; the owner may stop any",
		degradation: "Services run on; status is reported stale.",
		acceptance: [
			"Given a daemon restart, When reconciling, Then a live service is adopted and not started twice.",
			"Given an explicit stop during backoff, When the timer fires, Then nothing starts.",
		],
		dependsOn: [],
		phase: 162,
		priority: "P2",
		status: "built",
	},
	{
		id: "CF-REALM-07",
		surface: "realm",
		name: "Crew Path Intent Claims",
		when: ["claim a path for my crew", "stop crew members editing the same directory"],
		problem: "Crew members sharing a repository coordinate admission but not paths, so two members can edit one file and clobber each other.",
		types: ["PathIntent", "PathIntentState"],
		states: ["claimed", "waiting", "released", "revoked", "expired"],
		transitions: [
			"claimed->released when the member finishes",
			"claimed->expired when the member stops renewing",
			"waiting->claimed when the conflicting claim ends",
			"claimed->revoked when the crew leader intervenes",
			"waiting->expired when the wait deadline passes",
		],
		store: "postgres:realm_path_intents",
		derived: ["dragonfly:realm:intents:{crewId}"],
		idempotencyKey: "(crewId, member, pathPrefix, mode)",
		events: ["realm.intent.claimed", "realm.intent.released"],
		authz: "members claim for themselves; only the leader revokes",
		degradation: "Claims are advisory-unavailable and the crew is told before writing.",
		acceptance: [
			"Given two write claims on overlapping prefixes, When issued together, Then one waits.",
			"Given two members each waiting on the other, When detected, Then the newer claim is refused.",
		],
		dependsOn: [],
		phase: 162,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-REALM-08",
		surface: "realm",
		name: "Unverifiable Audit Chain Recovery",
		problem: "A broken or truncated audit chain leaves every dependent action refused with no governed way to seal the damaged segment and continue.",
		types: ["AuditRepair", "AuditRepairState"],
		states: ["detected", "quarantined", "adjudicating", "resealed", "refused"],
		transitions: [
			"detected->quarantined when writes to the segment are fenced",
			"quarantined->adjudicating when an operator opens the case",
			"adjudicating->resealed when the gap is recorded and a new segment links the last good head",
			"adjudicating->refused when anchored roots contradict the local copy",
		],
		store: "postgres:realm_audit_repairs",
		derived: ["greptime:anchors"],
		idempotencyKey: "(projectId, lastGoodSeq, headDigest)",
		events: ["realm.audit.quarantined", "realm.audit.resealed"],
		authz: "operator only, with a second confirmation",
		degradation: "The chain stays unverifiable and actions that need it stay refused.",
		acceptance: [
			"Given an anchor covers events missing locally, When adjudicated, Then resealing is refused.",
			"Given a crash after quarantine, When restarted, Then no new entry is appended to the damaged segment.",
		],
		dependsOn: [],
		phase: 159,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-REALM-09",
		surface: "realm",
		name: "External Effect Journal and Compensation",
		problem: "Tool-call rollback replays file writes only and stops at actions with effects outside the workspace, which are neither journalled nor reversible.",
		types: ["EffectUndo", "EffectUndoState"],
		states: ["recorded", "irreversible", "pending_undo", "undoing", "undone", "undo_failed"],
		transitions: [
			"recorded->irreversible when no compensator is registered",
			"recorded->pending_undo when a rollback reaches the call",
			"recorded->undone when the call changed nothing",
			"irreversible->undone when the call changed nothing",
			"pending_undo->undoing when the owner approves",
			"undoing->undone when the compensator confirms",
			"undoing->undo_failed when the compensator errors",
			"undo_failed->undoing when an operator retries",
		],
		store: "timescale:realm_effect_journal",
		derived: ["greptime:substrate_events"],
		idempotencyKey: "(sessionId, callSeq, effect digest)",
		events: ["realm.effect.recorded", "realm.effect.undone"],
		authz: "the session owner approves compensation",
		degradation: "Rollback stops at the unjournalled or unreachable effect and reports it.",
		acceptance: [
			"Given an irreversible effect in range, When rollback is planned, Then it is listed before anything runs.",
			"Given a crash during compensation, When resumed, Then the compensator receives the same idempotency token.",
		],
		dependsOn: [],
		phase: 162,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-REALM-10",
		surface: "realm",
		name: "Mid-Run Budget Extension",
		problem: "A session that exhausts its resource budget is refused further work, with no request, approval and bounded extension path.",
		types: ["BudgetRaise", "BudgetRaiseState"],
		states: ["open", "granted", "denied", "applied", "expired"],
		transitions: [
			"open->granted when host capacity admits the increase",
			"open->denied when an approver refuses",
			"granted->applied when the daemon enforces the new limit",
			"open->expired when no decision in time",
			"granted->expired when the session ends first",
		],
		store: "postgres:realm_budget_requests",
		derived: ["databend:realm_usage"],
		idempotencyKey: "(sessionId, resource, limit epoch)",
		events: ["realm.budget.requested", "realm.budget.applied"],
		authz: "operator approves; the agent only requests",
		degradation: "The current limit stays in force.",
		acceptance: [
			"Given two grants race for the last host capacity, When admitted, Then one is denied.",
			"Given a daemon restart after grant, When reconciled, Then the extension applies once.",
		],
		dependsOn: [],
		phase: 161,
		priority: "P2",
		status: "built",
	},
	{
		id: "CF-REALM-11",
		surface: "realm",
		name: "Checkpoint Fork Race",
		problem: "An agent cannot fork several sandboxes from one checkpoint, compare the results and adopt one while discarding the others safely.",
		types: ["ForkRace", "Fork", "ForkRaceState"],
		states: ["forking", "racing", "judging", "adopted", "discarded"],
		transitions: [
			"forking->racing when each fork is admitted and bound",
			"racing->judging when every fork finishes or times out",
			"judging->adopted when the origin is unchanged and one fork passes",
			"judging->discarded when no fork passes or the origin moved",
			"forking->discarded when capacity refuses the set",
		],
		store: "postgres:realm_fork_races",
		derived: ["spacetimedb:fork_presence", "databend:realm_fork_scores"],
		idempotencyKey: "(originCheckpoint, race key)",
		events: ["realm.fork.started", "realm.fork.adopted"],
		authz: "the origin lease holder starts; the judge is not a fork worker",
		degradation: "No forks start; the origin workspace is untouched.",
		acceptance: [
			"Given the origin is written during the race, When adopting, Then adoption is refused.",
			"Given a crash after adoption, When resumed, Then losing forks are reaped once.",
		],
		dependsOn: [],
		phase: 165,
		priority: "P2",
		status: "built",
	},
	{
		id: "CF-REALM-12",
		surface: "realm",
		name: "Sandbox Artefact Release Quarantine",
		problem: "Files leaving the sandbox are not scanned, reviewed or bound to the run that produced them.",
		types: ["Artefact", "ArtefactState"],
		states: ["quarantined", "scanning", "flagged", "released", "destroyed"],
		transitions: [
			"quarantined->scanning when a scanner claims it",
			"scanning->flagged when secrets or forbidden types are found",
			"scanning->released when the scan is clean and policy allows the destination",
			"flagged->released when an operator overrides with a reason",
			"flagged->destroyed when the operator rejects it",
			"quarantined->destroyed when retention lapses",
		],
		store: "postgres:realm_artefacts",
		derived: ["greptime:substrate_events"],
		idempotencyKey: "(sessionId, digest, destination)",
		events: ["realm.artefact.flagged", "realm.artefact.released"],
		authz: "the producing agent cannot override a flag",
		degradation: "The artefact stays quarantined.",
		acceptance: [
			"Given the file changes after scanning, When released, Then only the scanned bytes are copied.",
			"Given a release is retried, When the destination already has the digest, Then no second copy is made.",
		],
		dependsOn: [],
		phase: 165,
		priority: "P1",
		status: "built",
	},
] as const satisfies readonly FeatureSpec<RealmTypes>[];
