/**
 * Ultrathink features of the data plane catalogue: planning lifecycles that outlive one prompt.
 * A catalogue entry is a specification, not an implementation; each entry's `status` says how far it got (ADR 0033).
 */
import type { FeatureSpec } from "./spec.ts";

type Brand<T, B extends string> = T & { readonly __brand: B };

export type PlanSessionId = Brand<string, "PlanSessionId">;
export type PlanNodeId = Brand<string, "PlanNodeId">;
export type ActorId = Brand<string, "ActorId">;
export type IsoTime = Brand<string, "IsoTime">;
export type Sha256 = Brand<string, "Sha256">;

// Live Plan Amendment
export type PlanAmendmentId = Brand<string, "PlanAmendmentId">;
export type PlanAmendmentCommand =
	| { readonly kind: "propose"; readonly invalidates: readonly PlanNodeId[]; readonly reason: string; }
	| { readonly kind: "ack"; readonly executor: ActorId; }
	| { readonly kind: "reject"; readonly why: string; };
export type PlanAmendmentState =
	| { readonly status: "proposed" }
	| { readonly status: "awaiting_ack"; readonly unacked: readonly ActorId[]; }
	| { readonly status: "applied"; readonly revision: number; }
	| { readonly status: "rejected"; readonly by: ActorId; readonly why: string; }
	| { readonly status: "superseded"; readonly by: PlanAmendmentId; };
export interface PlanAmendment {
	readonly id: PlanAmendmentId;
	readonly planSessionId: PlanSessionId;
	readonly baseRevision: number;
	readonly proposedBy: ActorId;
	readonly invalidatedNodes: readonly PlanNodeId[];
	readonly reason: string;
	readonly state: PlanAmendmentState;
}

// Wave Gate Pause and Redirect
export type WaveGateId = Brand<string, "WaveGateId">;
export type WaveGateCommand =
	| { readonly kind: "hold" }
	| { readonly kind: "redirect"; readonly instruction: string; }
	| { readonly kind: "resume" };
export type WaveGateState =
	| { readonly status: "open" }
	| { readonly status: "hold_requested" }
	| { readonly status: "held"; readonly heldAt: IsoTime; }
	| { readonly status: "redirecting"; readonly instruction: string; }
	| { readonly status: "released"; readonly releasedBy: ActorId; };
export interface WaveGate {
	readonly id: WaveGateId;
	readonly planSessionId: PlanSessionId;
	readonly wave: number;
	readonly directiveSeq: number;
	readonly issuedBy: ActorId;
	readonly state: WaveGateState;
}

// Assumption Ledger with Late-Answer Reversal
export type AssumptionId = Brand<string, "AssumptionId">;
export type AssumptionState =
	| { readonly status: "assumed"; readonly since: IsoTime; }
	| { readonly status: "confirmed"; readonly by: ActorId; }
	| { readonly status: "contradicted"; readonly answer: string; readonly by: ActorId; }
	| { readonly status: "rework_scheduled"; readonly amendment: PlanAmendmentId; }
	| { readonly status: "closed" };
export interface Assumption {
	readonly id: AssumptionId;
	readonly planSessionId: PlanSessionId;
	readonly questionId: string;
	readonly defaultAnswer: string;
	readonly dependents: readonly PlanNodeId[];
	readonly state: AssumptionState;
}

// Client-Answered Prompt Work Queue
export type PromptWorkItemId = Brand<string, "PromptWorkItemId">;
export type PromptWorkItemState =
	| { readonly status: "pending" }
	| { readonly status: "claimed"; readonly by: ActorId; readonly leaseUntil: IsoTime; readonly fence: number; }
	| { readonly status: "answered"; readonly digest: Sha256; }
	| { readonly status: "rejected"; readonly reasons: readonly string[]; }
	| { readonly status: "abandoned" };
export interface PromptWorkItem {
	readonly id: PromptWorkItemId;
	readonly planSessionId: PlanSessionId;
	readonly stage: string;
	readonly attempt: number;
	readonly state: PromptWorkItemState;
}

// Token Ceiling Extension Approval
export type CeilingRequestId = Brand<string, "CeilingRequestId">;
export type CeilingRequestState =
	| { readonly status: "requested"; readonly deadline: IsoTime; }
	| { readonly status: "granted"; readonly tokens: number; readonly by: ActorId; }
	| { readonly status: "denied"; readonly by: ActorId; }
	| { readonly status: "expired" }
	| { readonly status: "consumed" };
export interface CeilingRequest {
	readonly id: CeilingRequestId;
	readonly planSessionId: PlanSessionId;
	readonly stage: string;
	readonly spentTokens: number;
	readonly requestedTokens: number;
	readonly state: CeilingRequestState;
}

// Cross-Session Plan Overlap Arbitration
export type PlanOverlapId = Brand<string, "PlanOverlapId">;
export type PlanOverlapState =
	| { readonly status: "detected" }
	| { readonly status: "notified"; readonly acked: readonly PlanSessionId[]; }
	| { readonly status: "sequenced"; readonly first: PlanSessionId; }
	| { readonly status: "split"; readonly owners: Readonly<Record<string, PlanSessionId>>; }
	| { readonly status: "dismissed"; readonly by: ActorId; };
export interface PlanOverlap {
	readonly id: PlanOverlapId;
	readonly left: PlanSessionId;
	readonly right: PlanSessionId;
	readonly repo: string;
	readonly paths: readonly string[];
	readonly state: PlanOverlapState;
}

// Competing Plan Contest
export type PlanContestId = Brand<string, "PlanContestId">;
export type PlanCandidateId = Brand<string, "PlanCandidateId">;
export interface PlanCandidate {
	readonly id: PlanCandidateId;
	readonly engine: string;
	readonly score: number | null;
}
export type PlanContestState =
	| { readonly status: "collecting"; readonly deadline: IsoTime; }
	| { readonly status: "judging"; readonly judge: ActorId; }
	| { readonly status: "selected"; readonly winner: PlanCandidateId; }
	| { readonly status: "tied"; readonly between: readonly PlanCandidateId[]; }
	| { readonly status: "cancelled" };
export interface PlanContest {
	readonly id: PlanContestId;
	readonly planSessionId: PlanSessionId;
	readonly candidates: readonly PlanCandidate[];
	readonly rubric: string;
	readonly state: PlanContestState;
}

// Spec Revision Acknowledgement
export type SpecRevisionId = Brand<string, "SpecRevisionId">;
export type SpecRevisionState =
	| { readonly status: "published" }
	| { readonly status: "acknowledged"; readonly by: readonly ActorId[]; }
	| { readonly status: "stale"; readonly laggards: readonly ActorId[]; }
	| { readonly status: "retired" };
export interface SpecRevision {
	readonly id: SpecRevisionId;
	readonly planSessionId: PlanSessionId;
	readonly revision: number;
	readonly specDigest: Sha256;
	readonly changedSections: readonly string[];
	readonly state: SpecRevisionState;
}

// Tracker Write Saga Reconciliation
export type TrackerSagaId = Brand<string, "TrackerSagaId">;
export interface TrackerTarget {
	readonly system: "linear" | "notion" | "plane";
	readonly nodeKey: string;
}
export type TrackerSagaState =
	| { readonly status: "intended" }
	| { readonly status: "writing"; readonly done: readonly string[]; }
	| { readonly status: "partial"; readonly failed: readonly string[]; }
	| { readonly status: "reconciled"; readonly externalIds: Readonly<Record<string, string>>; }
	| { readonly status: "compensated" };
export interface TrackerSaga {
	readonly id: TrackerSagaId;
	readonly planSessionId: PlanSessionId;
	readonly targets: readonly TrackerTarget[];
	readonly state: TrackerSagaState;
}

// Stale Plan Drift Watch
export type PlanDriftId = Brand<string, "PlanDriftId">;
export type PlanDriftState =
	| { readonly status: "fresh" }
	| { readonly status: "drifted"; readonly paths: readonly string[]; }
	| { readonly status: "revalidating"; readonly by: ActorId; }
	| { readonly status: "accepted"; readonly by: ActorId; }
	| { readonly status: "invalidated"; readonly amendment: PlanAmendmentId; };
export interface PlanDrift {
	readonly id: PlanDriftId;
	readonly planSessionId: PlanSessionId;
	readonly baseCommit: string;
	readonly headCommit: string;
	readonly touched: readonly PlanNodeId[];
	readonly state: PlanDriftState;
}

// Node Outcome Calibration Loop
export type NodeCalibrationId = Brand<string, "NodeCalibrationId">;
export type NodeCalibrationState =
	| { readonly status: "predicted" }
	| { readonly status: "observed"; readonly actualSteps: number; readonly failed: boolean; }
	| { readonly status: "labelled"; readonly by: ActorId; readonly verdict: "accurate" | "under" | "over"; }
	| { readonly status: "applied"; readonly rubricVersion: number; }
	| { readonly status: "excluded"; readonly why: string; };
export interface NodeCalibration {
	readonly id: NodeCalibrationId;
	readonly planSessionId: PlanSessionId;
	readonly nodeId: PlanNodeId;
	readonly predictedSteps: number;
	readonly predictedRisk: number;
	readonly state: NodeCalibrationState;
}

// Fenced Cross-Host Plan Pickup
export type PlanHandoffId = Brand<string, "PlanHandoffId">;
export type PlanHandoffState =
	| { readonly status: "offered"; readonly expiresAt: IsoTime; }
	| { readonly status: "accepted"; readonly fence: number; }
	| { readonly status: "transferred" }
	| { readonly status: "declined"; readonly why: string; }
	| { readonly status: "expired" };
export interface PlanHandoff {
	readonly id: PlanHandoffId;
	readonly planSessionId: PlanSessionId;
	readonly fromHost: ActorId;
	readonly toHost: ActorId;
	readonly completedNodes: readonly PlanNodeId[];
	readonly state: PlanHandoffState;
}

// Review Finding Dispute Loop
export type FindingDisputeId = Brand<string, "FindingDisputeId">;
export type FindingDisputeState =
	| { readonly status: "open" }
	| { readonly status: "fixed"; readonly commit: string; }
	| { readonly status: "disputed"; readonly rebuttal: string; readonly by: ActorId; }
	| { readonly status: "upheld"; readonly judge: ActorId; }
	| { readonly status: "withdrawn"; readonly judge: ActorId; }
	| { readonly status: "waived"; readonly by: ActorId; readonly why: string; };
export interface FindingDispute {
	readonly id: FindingDisputeId;
	readonly reviewId: string;
	readonly findingKey: string;
	readonly severity: "low" | "medium" | "high";
	readonly state: FindingDisputeState;
}

// Recalled Constraint Override Trail
export type PlanConstraintId = Brand<string, "PlanConstraintId">;
export type PlanConstraintState =
	| { readonly status: "attached" }
	| { readonly status: "honoured"; readonly evidence: string; }
	| { readonly status: "override_requested"; readonly why: string; readonly by: ActorId; }
	| { readonly status: "overridden"; readonly approvedBy: ActorId; }
	| { readonly status: "violated"; readonly evidence: string; };
export interface PlanConstraint {
	readonly id: PlanConstraintId;
	readonly planSessionId: PlanSessionId;
	readonly nodeId: PlanNodeId;
	readonly sourceMemory: string;
	readonly binding: boolean;
	readonly state: PlanConstraintState;
}

// Acceptance Criterion Evidence Binding
export type CriterionEvidenceId = Brand<string, "CriterionEvidenceId">;
export type CriterionEvidenceState =
	| { readonly status: "unclaimed" }
	| { readonly status: "claimed" }
	| { readonly status: "proven"; readonly verifier: ActorId; readonly proofRoot: Sha256; }
	| { readonly status: "refuted"; readonly verifier: ActorId; readonly why: string; }
	| { readonly status: "voided"; readonly because: PlanAmendmentId; };
export interface CriterionEvidence {
	readonly id: CriterionEvidenceId;
	readonly planSessionId: PlanSessionId;
	readonly criterion: string;
	readonly receipts: readonly string[];
	readonly claimedBy: ActorId;
	readonly state: CriterionEvidenceState;
}

// Plan Record Erasure Request
export type ErasureRequestId = Brand<string, "ErasureRequestId">;
export type ErasureRequestState =
	| { readonly status: "requested" }
	| { readonly status: "approved"; readonly by: ActorId; }
	| { readonly status: "erasing"; readonly done: readonly string[]; }
	| { readonly status: "erased"; readonly tombstone: Sha256; }
	| { readonly status: "blocked"; readonly surface: string; readonly why: string; };
export interface ErasureRequest {
	readonly id: ErasureRequestId;
	readonly planSessionId: PlanSessionId;
	readonly requestedBy: ActorId;
	readonly surfaces: readonly string[];
	readonly state: ErasureRequestState;
}

// Failed Wave Compensation
export type WaveCompensationId = Brand<string, "WaveCompensationId">;
export type WaveCompensationState =
	| { readonly status: "detected" }
	| { readonly status: "planning" }
	| { readonly status: "awaiting_approval"; readonly steps: readonly string[]; }
	| { readonly status: "compensating"; readonly done: readonly string[]; }
	| { readonly status: "restored" }
	| { readonly status: "kept"; readonly by: ActorId; };
export interface WaveCompensation {
	readonly id: WaveCompensationId;
	readonly planSessionId: PlanSessionId;
	readonly wave: number;
	readonly succeeded: readonly PlanNodeId[];
	readonly failed: readonly PlanNodeId[];
	readonly state: WaveCompensationState;
}

// Mid-Planning Follow-Up Interjection
export type FollowUpId = Brand<string, "FollowUpId">;
export type FollowUpState =
	| { readonly status: "queued" }
	| { readonly status: "classified"; readonly effect: "amend" | "replace" | "aside"; }
	| { readonly status: "folded"; readonly revision: number; }
	| { readonly status: "restarted"; readonly newSession: PlanSessionId; }
	| { readonly status: "answered_aside" };
export interface FollowUp {
	readonly id: FollowUpId;
	readonly planSessionId: PlanSessionId;
	readonly seq: number;
	readonly promptDigest: Sha256;
	readonly state: FollowUpState;
}

export interface UltrathinkTypes {
	PlanSessionId: PlanSessionId;
	PlanNodeId: PlanNodeId;
	ActorId: ActorId;
	IsoTime: IsoTime;
	Sha256: Sha256;
	PlanAmendmentId: PlanAmendmentId;
	PlanAmendmentCommand: PlanAmendmentCommand;
	PlanAmendmentState: PlanAmendmentState;
	PlanAmendment: PlanAmendment;
	WaveGateId: WaveGateId;
	WaveGateCommand: WaveGateCommand;
	WaveGateState: WaveGateState;
	WaveGate: WaveGate;
	AssumptionId: AssumptionId;
	AssumptionState: AssumptionState;
	Assumption: Assumption;
	PromptWorkItemId: PromptWorkItemId;
	PromptWorkItemState: PromptWorkItemState;
	PromptWorkItem: PromptWorkItem;
	CeilingRequestId: CeilingRequestId;
	CeilingRequestState: CeilingRequestState;
	CeilingRequest: CeilingRequest;
	PlanOverlapId: PlanOverlapId;
	PlanOverlapState: PlanOverlapState;
	PlanOverlap: PlanOverlap;
	PlanContestId: PlanContestId;
	PlanCandidateId: PlanCandidateId;
	PlanCandidate: PlanCandidate;
	PlanContestState: PlanContestState;
	PlanContest: PlanContest;
	SpecRevisionId: SpecRevisionId;
	SpecRevisionState: SpecRevisionState;
	SpecRevision: SpecRevision;
	TrackerSagaId: TrackerSagaId;
	TrackerTarget: TrackerTarget;
	TrackerSagaState: TrackerSagaState;
	TrackerSaga: TrackerSaga;
	PlanDriftId: PlanDriftId;
	PlanDriftState: PlanDriftState;
	PlanDrift: PlanDrift;
	NodeCalibrationId: NodeCalibrationId;
	NodeCalibrationState: NodeCalibrationState;
	NodeCalibration: NodeCalibration;
	PlanHandoffId: PlanHandoffId;
	PlanHandoffState: PlanHandoffState;
	PlanHandoff: PlanHandoff;
	FindingDisputeId: FindingDisputeId;
	FindingDisputeState: FindingDisputeState;
	FindingDispute: FindingDispute;
	PlanConstraintId: PlanConstraintId;
	PlanConstraintState: PlanConstraintState;
	PlanConstraint: PlanConstraint;
	CriterionEvidenceId: CriterionEvidenceId;
	CriterionEvidenceState: CriterionEvidenceState;
	CriterionEvidence: CriterionEvidence;
	ErasureRequestId: ErasureRequestId;
	ErasureRequestState: ErasureRequestState;
	ErasureRequest: ErasureRequest;
	WaveCompensationId: WaveCompensationId;
	WaveCompensationState: WaveCompensationState;
	WaveCompensation: WaveCompensation;
	FollowUpId: FollowUpId;
	FollowUpState: FollowUpState;
	FollowUp: FollowUp;
}

export const ULTRATHINK_FEATURES = [
	{
		id: "CF-ULTRATHINK-01",
		surface: "ultrathink",
		name: "Live Plan Amendment",
		when: ["change the plan while it is running", "requirements changed, amend the plan"],
		problem: "A planned graph is fixed once the agent starts, so a changed requirement means replanning from scratch or silently diverging from the plan.",
		types: ["PlanAmendment", "PlanAmendmentCommand", "PlanAmendmentState"],
		states: ["proposed", "awaiting_ack", "applied", "rejected", "superseded"],
		transitions: [
			"proposed->awaiting_ack when baseRevision equals the plan head",
			"proposed->rejected when a completed node is invalidated without an owner override",
			"awaiting_ack->applied when every executor of an invalidated node acknowledged",
			"awaiting_ack->superseded when a newer amendment wins the revision CAS",
			"awaiting_ack->rejected when the plan owner declines",
		],
		store: "postgres:ultrathink_plan_amendments",
		derived: ["dragonfly:ultrathink:plan:{planSessionId}", "greptime:substrate_events"],
		idempotencyKey: "(planSessionId, client amendment key)",
		events: ["ultrathink.plan.amend.proposed", "ultrathink.plan.amend.applied"],
		authz: "plan owner or a principal the owner delegated; executors only acknowledge",
		degradation: "The amendment stays proposed and the current revision keeps executing; nothing applies from a cache.",
		acceptance: [
			"Given two amendments on revision 4, When both apply, Then one becomes revision 5 and the other is superseded.",
			"Given an executor dies before acknowledging, When its lease expires, Then its node is released and the amendment can apply.",
			"Given a crash after commit, When the same key is replayed, Then no second revision is created.",
		],
		dependsOn: [],
		phase: 162,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-ULTRATHINK-02",
		surface: "ultrathink",
		name: "Wave Gate Pause and Redirect",
		problem: "A wave tree runs to the end unless the whole session is interrupted; an operator cannot hold the next wave, redirect it and get an acknowledgement.",
		types: ["WaveGate", "WaveGateCommand", "WaveGateState"],
		states: ["open", "hold_requested", "held", "redirecting", "released"],
		transitions: [
			"open->hold_requested when a hold directive has a higher sequence than the last",
			"hold_requested->held when no node of the wave is mid-dispatch",
			"held->redirecting when a redirect instruction is attached",
			"redirecting->released when the executor acknowledged the instruction",
			"held->released when the issuer resumes",
			"open->released when the wave starts with no hold",
		],
		store: "postgres:ultrathink_wave_gates",
		derived: ["dragonfly:ultrathink:gate:{planSessionId}"],
		idempotencyKey: "(planSessionId, wave, directiveSeq)",
		events: ["ultrathink.wave.held", "ultrathink.wave.released"],
		authz: "plan owner and steering principals; every directive records its issuer",
		degradation: "An unreadable gate counts as held for waves known to have a hold and open otherwise, and the executor reports which.",
		acceptance: [
			"Given a hold on wave 2 while wave 1 runs, When wave 1 completes, Then no wave 2 node is dispatched.",
			"Given a stale resume with a lower sequence, When it arrives after a newer hold, Then the gate stays held.",
		],
		dependsOn: [],
		phase: 162,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-ULTRATHINK-03",
		surface: "ultrathink",
		name: "Assumption Ledger with Late-Answer Reversal",
		when: ["record an assumption and keep working", "no answer to my question yet, go on with a default"],
		problem: "Unanswered clarifying questions fall back to stated defaults that are not tracked against work, so a later owner answer cannot find what was built on the wrong assumption.",
		types: ["Assumption", "AssumptionState"],
		states: ["assumed", "confirmed", "contradicted", "rework_scheduled", "closed"],
		transitions: [
			"assumed->confirmed when the owner answer matches the default",
			"assumed->contradicted when the owner answer differs",
			"contradicted->rework_scheduled when at least one dependent node has started",
			"contradicted->closed when no dependent node has started",
			"confirmed->closed when dependents are complete",
			"rework_scheduled->closed when the amendment is applied",
		],
		store: "postgres:ultrathink_assumptions",
		derived: ["hindsight:topic-ct2-decisions"],
		idempotencyKey: "(planSessionId, questionId)",
		events: ["ultrathink.assumption.recorded", "ultrathink.assumption.contradicted"],
		authz: "only the session owner confirms or contradicts; agents record",
		degradation: "The default is still used and the assumption is queued locally for later recording.",
		acceptance: [
			"Given an assumed default with a finished dependent node, When the owner answers differently, Then an amendment naming that node is scheduled.",
			"Given two answers from two surfaces, When both arrive, Then the first committed one is kept and the second is reported late.",
		],
		dependsOn: ["CF-ULTRATHINK-01"],
		phase: 162,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-ULTRATHINK-04",
		surface: "ultrathink",
		name: "Client-Answered Prompt Work Queue",
		problem: "Pending planning prompts carry no claim, so two client sessions can answer the same prompt and an abandoned one stalls the plan with no takeover.",
		types: ["PromptWorkItem", "PromptWorkItemState"],
		states: ["pending", "claimed", "answered", "rejected", "abandoned"],
		transitions: [
			"pending->claimed when no live lease exists",
			"claimed->answered when the answer validates and the fence is current",
			"claimed->rejected when the answer fails validation",
			"rejected->pending when attempt is below the retry cap",
			"claimed->pending when the lease expired",
			"rejected->abandoned when the retry cap is reached",
		],
		store: "postgres:ultrathink_prompt_queue",
		derived: ["dragonfly:ultrathink:prompts:{planSessionId}"],
		idempotencyKey: "(planSessionId, stage, attempt)",
		events: ["ultrathink.prompt.claimed", "ultrathink.prompt.answered"],
		authz: "principals bound to the planning session",
		degradation: "Planning falls back to the single local answerer; no claim is assumed to exist.",
		acceptance: [
			"Given a claimant whose lease expired, When it submits late with the old fence, Then the answer is refused.",
			"Given a retried submit of an accepted answer, When it arrives, Then the same receipt is returned.",
		],
		dependsOn: [],
		phase: 162,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-ULTRATHINK-05",
		surface: "ultrathink",
		name: "Token Ceiling Extension Approval",
		when: ["ran out of token budget", "ask for more tokens", "token ceiling reached, request an extension"],
		problem: "Hitting a planning token ceiling ends the stage; there is no way to pause, ask for more budget and continue from the same point.",
		types: ["CeilingRequest", "CeilingRequestState"],
		states: ["requested", "granted", "denied", "expired", "consumed"],
		transitions: [
			"requested->granted when an owner approves no more than the daily remainder",
			"requested->denied when the owner declines",
			"requested->expired when no decision before the deadline",
			"granted->consumed when the resumed stage reports usage",
		],
		store: "postgres:ultrathink_ceiling_requests",
		derived: ["databend:ultrathink_usage"],
		idempotencyKey: "(planSessionId, stage, ceiling epoch)",
		events: ["ultrathink.budget.requested", "ultrathink.budget.decided"],
		authz: "owner of the billing account only; agents may request",
		degradation: "The ceiling stays enforced and the stage stops with its checkpoint intact.",
		acceptance: [
			"Given a grant of 20k tokens, When the stage resumes twice after a crash, Then the grant is applied once.",
			"Given no answer by the deadline, When the request expires, Then nothing further is spent.",
		],
		dependsOn: [],
		phase: 162,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-ULTRATHINK-06",
		surface: "ultrathink",
		name: "Cross-Session Plan Overlap Arbitration",
		when: ["another session plans the same work", "two plans overlap"],
		problem: "Two sessions can plan edits to the same files and neither learns of it until merge time.",
		types: ["PlanOverlap", "PlanOverlapState"],
		states: ["detected", "notified", "sequenced", "split", "dismissed"],
		transitions: [
			"detected->notified when both sessions are live",
			"notified->sequenced when both accept one order",
			"notified->split when path ownership is partitioned",
			"notified->dismissed when an owner declares the overlap harmless",
			"detected->dismissed when either plan ends first",
		],
		store: "postgres:ultrathink_plan_overlaps",
		derived: ["dragonfly:ultrathink:paths:{repo}"],
		idempotencyKey: "(sorted session pair, repo, path set digest)",
		events: ["ultrathink.overlap.detected", "ultrathink.overlap.resolved"],
		authz: "the owners of the two sessions; neither reassigns the paths of the other alone",
		degradation: "Detection is skipped with a counted miss; planning proceeds.",
		acceptance: [
			"Given two plans naming one file, When the second is planned, Then both sessions receive one overlap record.",
			"Given the sessions propose opposite orders, When the CAS resolves, Then exactly one order is stored.",
		],
		dependsOn: [],
		phase: 162,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-ULTRATHINK-07",
		surface: "ultrathink",
		name: "Competing Plan Contest",
		problem: "There is one plan per prompt; several engines cannot propose alternatives that are scored and selected with the losers kept for audit.",
		types: ["PlanContest", "PlanCandidateId", "PlanCandidate", "PlanContestState"],
		states: ["collecting", "judging", "selected", "tied", "cancelled"],
		transitions: [
			"collecting->judging when at least two candidates arrived by the deadline",
			"judging->selected when one candidate has the highest score",
			"judging->tied when top scores are equal",
			"tied->selected when the owner picks",
			"collecting->cancelled when fewer than two candidates at the deadline",
		],
		store: "postgres:ultrathink_plan_contests",
		derived: ["databend:ultrathink_contest_scores"],
		idempotencyKey: "(planSessionId, contest ordinal, engine)",
		events: ["ultrathink.contest.opened", "ultrathink.contest.selected"],
		authz: "a proposer cannot judge; the owner breaks ties",
		degradation: "The first valid candidate is used and the contest is recorded as cancelled.",
		acceptance: [
			"Given an engine submits twice, When both arrive, Then one candidate is stored for that engine.",
			"Given the judge is also a proposer, When it scores, Then the score is refused.",
		],
		dependsOn: [],
		phase: 165,
		priority: "P2",
		status: "built",
	},
	{
		id: "CF-ULTRATHINK-08",
		surface: "ultrathink",
		name: "Spec Revision Acknowledgement",
		problem: "The uplifted XML spec can change between agent turns or resumed sessions without executors knowing which revision they built against.",
		types: ["SpecRevision", "SpecRevisionState"],
		states: ["published", "acknowledged", "stale", "retired"],
		transitions: [
			"published->acknowledged when all registered executors quote the digest",
			"published->stale when an executor reports output against an older digest",
			"stale->acknowledged when laggards re-read and quote the digest",
			"acknowledged->retired when a newer revision is published",
			"published->retired when a newer revision is published",
		],
		store: "postgres:ultrathink_spec_revisions",
		derived: ["hindsight:topic-ct2-ultrathink"],
		idempotencyKey: "(planSessionId, specDigest)",
		events: ["ultrathink.spec.published", "ultrathink.spec.stale"],
		authz: "the planner publishes; executors acknowledge only as themselves",
		degradation: "Executors keep the digest they hold and tag results with it for later checking.",
		acceptance: [
			"Given an executor finishes against revision 2 after revision 3, When it reports, Then the result is marked stale.",
			"Given the same spec bytes are republished, When stored, Then no new revision appears.",
		],
		dependsOn: [],
		phase: 162,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-ULTRATHINK-09",
		surface: "ultrathink",
		name: "Tracker Write Saga Reconciliation",
		problem: "Planning writes to several trackers, and a partial failure can leave duplicate or orphaned rows with no durable record of what remains.",
		types: ["TrackerSaga", "TrackerTarget", "TrackerSagaState"],
		states: ["intended", "writing", "partial", "reconciled", "compensated"],
		transitions: [
			"intended->writing when an outbox row is claimed",
			"writing->reconciled when every target returned an external id",
			"writing->partial when a target failed",
			"partial->writing when retry finds no existing row by stable key",
			"partial->compensated when the owner cancels and created rows are closed",
		],
		store: "postgres:ultrathink_tracker_sagas",
		derived: ["greptime:substrate_events"],
		idempotencyKey: "(planSessionId, target, node key)",
		events: ["ultrathink.tracker.partial", "ultrathink.tracker.reconciled"],
		authz: "the tracker credential of the session owner; no cross-workspace writes",
		degradation: "Planning completes and the outbox retries later; the agent is never blocked.",
		acceptance: [
			"Given a timeout after the tracker accepted a create, When retried, Then the existing row is adopted.",
			"Given the worker crashes mid-saga, When restarted, Then only unfinished targets are written.",
		],
		dependsOn: [],
		phase: 165,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-ULTRATHINK-10",
		surface: "ultrathink",
		name: "Stale Plan Drift Watch",
		problem: "A plan resumed after the repository moved still cites old files and interfaces, and nothing marks the affected nodes.",
		types: ["PlanDrift", "PlanDriftState"],
		states: ["fresh", "drifted", "revalidating", "accepted", "invalidated"],
		transitions: [
			"fresh->drifted when a cited path changed between base and head",
			"drifted->revalidating when an executor claims the check",
			"revalidating->accepted when cited interfaces are unchanged",
			"revalidating->invalidated when an interface the node relies on changed",
			"drifted->accepted when the owner accepts the drift",
		],
		store: "postgres:ultrathink_plan_drift",
		derived: ["dragonfly:ultrathink:drift:{planSessionId}"],
		idempotencyKey: "(planSessionId, baseCommit, headCommit)",
		events: ["ultrathink.plan.drifted", "ultrathink.plan.revalidated"],
		authz: "executors revalidate; only the owner accepts unrevalidated drift",
		degradation: "The plan is labelled drift unknown, never fresh.",
		acceptance: [
			"Given a rename of a cited file, When the plan resumes, Then dependent nodes are blocked until revalidated.",
			"Given HEAD moves again during revalidation, When the verdict lands, Then it applies only to the commit it checked.",
		],
		dependsOn: ["CF-ULTRATHINK-01"],
		phase: 162,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-ULTRATHINK-11",
		surface: "ultrathink",
		name: "Node Outcome Calibration Loop",
		problem: "Predicted effort and risk per node are never compared with what happened, so the planner repeats the same misjudgements.",
		types: ["NodeCalibration", "NodeCalibrationState"],
		states: ["predicted", "observed", "labelled", "applied", "excluded"],
		transitions: [
			"predicted->observed when the node reaches a terminal state",
			"observed->labelled when an independent scorer compares the two",
			"labelled->applied when enough labels accumulate for a rubric revision",
			"observed->excluded when the node was amended mid-flight",
		],
		store: "timescale:ultrathink_node_outcomes",
		derived: ["databend:ultrathink_calibration"],
		idempotencyKey: "(planSessionId, nodeId, plan revision)",
		events: ["ultrathink.calibration.observed", "ultrathink.calibration.applied"],
		authz: "the scorer differs from the executor; rubric changes need owner approval",
		degradation: "Outcomes buffer locally with counted drops; planning uses the last rubric.",
		acceptance: [
			"Given an executor scores its own node, When submitted, Then it is refused.",
			"Given duplicate terminal events, When recorded, Then one observation exists.",
		],
		dependsOn: [],
		phase: 164,
		priority: "P2",
		status: "built",
	},
	{
		id: "CF-ULTRATHINK-12",
		surface: "ultrathink",
		name: "Fenced Cross-Host Plan Pickup",
		when: ["pick up a plan started on another machine", "take over another agent's plan"],
		problem: "A plan lives with the host that made it; another host cannot take it over without risking both executing the same nodes.",
		types: ["PlanHandoff", "PlanHandoffState"],
		states: ["offered", "accepted", "transferred", "declined", "expired"],
		transitions: [
			"offered->accepted when the target claims before expiry",
			"accepted->transferred when the source acknowledges and stops dispatch",
			"offered->declined when the target refuses",
			"offered->expired when no claim before the deadline",
			"accepted->expired when the source never releases and its lease is still live",
		],
		store: "postgres:ultrathink_plan_handoffs",
		derived: ["dragonfly:ultrathink:owner:{planSessionId}"],
		idempotencyKey: "(planSessionId, fence)",
		events: ["ultrathink.handoff.offered", "ultrathink.handoff.transferred"],
		authz: "both hosts authenticate as the plan owner",
		degradation: "No transfer happens; the source host keeps ownership.",
		acceptance: [
			"Given the old host dispatches after transfer, When its fence is checked, Then the dispatch is refused.",
			"Given two hosts claim one offer, When resolved, Then exactly one gets the fence.",
		],
		dependsOn: [],
		phase: 162,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-ULTRATHINK-13",
		surface: "ultrathink",
		name: "Review Finding Dispute Loop",
		when: ["my PR review failed", "a code review found a problem to fix", "dispute a review finding", "answer a reviewer's comment on my pull request"],
		problem: "A review finding the author believes is wrong can only be ignored or fixed; there is no tracked rebuttal, re-judgement or waiver.",
		types: ["FindingDispute", "FindingDisputeState"],
		states: ["open", "fixed", "disputed", "upheld", "withdrawn", "waived"],
		transitions: [
			"open->fixed when a commit changes the cited lines",
			"open->disputed when the author files a rebuttal",
			"disputed->upheld when an independent judge agrees with the finding",
			"disputed->withdrawn when the judge agrees with the rebuttal",
			"upheld->waived when the repository owner records a reason",
			"upheld->fixed when a commit resolves it",
		],
		store: "postgres:ultrathink_finding_disputes",
		derived: ["hindsight:topic-ct2-warnings", "databend:ultrathink_review_findings"],
		idempotencyKey: "(reviewId, findingKey)",
		events: ["ultrathink.finding.disputed", "ultrathink.finding.ruled"],
		authz: "the judge is neither reviewer nor author; only the owner waives",
		degradation: "The finding stays open and merge gates treat it as unresolved.",
		acceptance: [
			"Given a dispute while a new review runs, When the same finding recurs, Then it joins the dispute instead of reopening.",
			"Given the judge is the author, When it rules, Then the ruling is refused.",
		],
		dependsOn: [],
		phase: 165,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-ULTRATHINK-14",
		surface: "ultrathink",
		name: "Recalled Constraint Override Trail",
		when: ["a remembered rule blocks what I need to do", "ask to override a constraint"],
		problem: "Recalled warnings and lessons enter a plan as prose, so an agent can ignore a binding one and leave no record of why.",
		types: ["PlanConstraint", "PlanConstraintState"],
		states: ["attached", "honoured", "override_requested", "overridden", "violated"],
		transitions: [
			"attached->honoured when node evidence shows the constraint held",
			"attached->override_requested when the executor asks to depart from it",
			"override_requested->overridden when the owner approves",
			"override_requested->attached when the owner refuses",
			"attached->violated when verification shows a breach without approval",
		],
		store: "postgres:ultrathink_plan_constraints",
		derived: ["hindsight:topic-ct2-lessons-learnt"],
		idempotencyKey: "(planSessionId, nodeId, sourceMemory)",
		events: ["ultrathink.constraint.attached", "ultrathink.constraint.violated"],
		authz: "binding constraints are overridden only by the owner",
		degradation: "Recall failure is recorded on the plan so a missing constraint is visible.",
		acceptance: [
			"Given a binding constraint without approval, When the node reports success while breaching it, Then the node is not closed.",
			"Given the same memory is recalled twice, When attached, Then one constraint exists.",
		],
		dependsOn: [],
		phase: 157,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-ULTRATHINK-15",
		surface: "ultrathink",
		name: "Acceptance Criterion Evidence Binding",
		when: ["verify a test run", "prove the tests passed", "bind test evidence to an acceptance criterion", "check a claim that work is done"],
		problem: "Completion reports claim acceptance criteria are met without binding each to tool receipts that an independent verifier can check.",
		types: ["CriterionEvidence", "CriterionEvidenceState"],
		states: ["unclaimed", "claimed", "proven", "refuted", "voided"],
		transitions: [
			"unclaimed->claimed when at least one receipt is attached",
			"claimed->proven when a verifier inspects the receipts",
			"claimed->refuted when the receipts do not support the claim",
			"refuted->claimed when new receipts are attached",
			"proven->voided when an amendment changes the criterion or its inputs",
		],
		store: "postgres:ultrathink_criterion_evidence",
		derived: ["greptime:substrate_events", "databend:ultrathink_evidence"],
		idempotencyKey: "(planSessionId, criterion digest, receipt set digest)",
		events: ["ultrathink.criterion.claimed", "ultrathink.criterion.proven"],
		authz: "the claimant cannot verify",
		degradation: "Claims stay claimed; nothing is auto-proven while receipts are unreadable.",
		acceptance: [
			"Given a claim citing a receipt from another session, When checked, Then it is refuted.",
			"Given an amendment lands after proof, When applied, Then the criterion is voided and blocks closure.",
		],
		dependsOn: ["CF-ULTRATHINK-01"],
		phase: 159,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-ULTRATHINK-16",
		surface: "ultrathink",
		name: "Plan Record Erasure Request",
		problem: "Retention only prunes by age; a prompt that leaked sensitive text cannot be erased on request across local records, trackers and memory with proof.",
		types: ["ErasureRequest", "ErasureRequestState"],
		states: ["requested", "approved", "erasing", "erased", "blocked"],
		transitions: [
			"requested->approved when the data owner confirms",
			"approved->erasing when a worker claims the job",
			"erasing->erased when every surface confirms removal",
			"erasing->blocked when a surface is append-only or unreachable",
			"blocked->erasing when the block is cleared",
		],
		store: "postgres:ultrathink_erasures",
		derived: ["greptime:substrate_events"],
		idempotencyKey: "(planSessionId, request digest)",
		events: ["ultrathink.erasure.approved", "ultrathink.erasure.completed"],
		authz: "the data owner plus a second approver; content never appears in events",
		degradation: "Stays erasing and retries; never reports erased without every confirmation.",
		acceptance: [
			"Given an anchored event holds only a digest, When content is erased, Then the inclusion proof still verifies.",
			"Given a crash mid-erase, When resumed, Then finished surfaces are not reprocessed.",
		],
		dependsOn: [],
		phase: 165,
		priority: "P2",
		status: "built",
	},
	{
		id: "CF-ULTRATHINK-17",
		surface: "ultrathink",
		name: "Failed Wave Compensation",
		when: ["a step of the plan failed, undo the partial changes"],
		problem: "When a wave fails partway, sibling nodes keep their side effects and the next wave cannot tell what to undo.",
		types: ["WaveCompensation", "WaveCompensationState"],
		states: ["detected", "planning", "awaiting_approval", "compensating", "restored", "kept"],
		transitions: [
			"detected->planning when no node of the wave is still running",
			"planning->awaiting_approval when each side effect has a compensating step or is listed as irreversible",
			"awaiting_approval->compensating when the owner approves",
			"awaiting_approval->kept when the owner keeps partial results",
			"compensating->restored when all steps confirm",
		],
		store: "postgres:ultrathink_wave_compensations",
		derived: ["greptime:substrate_events"],
		idempotencyKey: "(planSessionId, wave, plan revision)",
		events: ["ultrathink.wave.failed", "ultrathink.wave.compensated"],
		authz: "owner approval for any destructive step",
		degradation: "Later waves stay held until compensation is decided.",
		acceptance: [
			"Given a crash after the second compensating step, When resumed, Then steps one and two are not repeated.",
			"Given a sibling is still running, When a failure is detected, Then compensation waits for it.",
		],
		dependsOn: ["CF-ULTRATHINK-02"],
		phase: 162,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-ULTRATHINK-18",
		surface: "ultrathink",
		name: "Mid-Planning Follow-Up Interjection",
		problem: "A follow-up sent while planning is in flight either starts a competing plan or misses the one being built.",
		types: ["FollowUp", "FollowUpState"],
		states: ["queued", "classified", "folded", "restarted", "answered_aside"],
		transitions: [
			"queued->classified when the planner reaches a stage boundary",
			"classified->folded when the effect is amend",
			"classified->restarted when the effect is replace",
			"classified->answered_aside when the effect is aside",
		],
		store: "postgres:ultrathink_followups",
		derived: ["dragonfly:ultrathink:followups:{planSessionId}"],
		idempotencyKey: "(planSessionId, host message id)",
		events: ["ultrathink.followup.queued", "ultrathink.followup.applied"],
		authz: "the same user and host session as the plan",
		degradation: "The follow-up passes to the agent with the plan marked possibly outdated; the prompt is never blocked.",
		acceptance: [
			"Given two follow-ups in one stage, When folded, Then they apply in sequence order.",
			"Given a redelivered hook call, When queued, Then one record exists.",
		],
		dependsOn: [],
		phase: 162,
		priority: "P2",
		status: "built",
	},
] as const satisfies readonly FeatureSpec<UltrathinkTypes>[];
