/** Swarm surface of the Continuum data plane catalogue: coordination, supervision and fleet scheduling. */
import type { FeatureSpec } from "./spec.ts";

export type SwarmWaitReason = "dependency" | "input" | "realm" | "foreign" | "bus" | "plane";
export interface SwarmTaskSnapshot {
	readonly taskId: string;
	readonly runId: string;
	readonly state: string;
	readonly waitReason?: SwarmWaitReason;
	readonly chartVersion: string;
	readonly revision: number;
}
export interface SwarmChartDivergence {
	readonly taskId: string;
	readonly tableState: string;
	readonly chartState: string;
	readonly event: string;
	readonly observedAt: string;
}
export interface SwarmPhaseRegions {
	readonly stage: string;
	readonly verdict: "unverified" | "passed" | "gaps_found" | "human_needed" | "failed" | "not_run";
	readonly hold: "none" | "held" | "blocked_hold";
}
export interface SwarmPhaseHistory {
	readonly phaseId: string;
	readonly resumeStage: string;
	readonly heldAt: string;
	readonly heldBy: string;
	readonly reason: string;
}
export interface SwarmTransitionRecord {
	readonly taskId: string;
	readonly seq: number;
	readonly from: string;
	readonly to: string;
	readonly event: string;
	readonly actor: string;
	readonly host: string;
	readonly at: string;
}
export interface SwarmExportCursor {
	readonly host: string;
	readonly store: string;
	readonly lastSeq: number;
	readonly updatedAt: string;
}
export type SwarmRestartStrategy = "one_for_one" | "one_for_all" | "escalate";
export interface SwarmSupervisorNode {
	readonly poolId: string;
	readonly children: readonly string[];
	readonly strategy: SwarmRestartStrategy;
	readonly restartLimit: number;
	readonly windowSeconds: number;
	readonly restarts: readonly string[];
}
export interface SwarmHeartbeat {
	readonly subagentId: string;
	readonly parentSessionId: string;
	readonly epoch: number;
	readonly progressSeq: number;
	readonly at: string;
}
export interface SwarmAdoption {
	readonly subagentId: string;
	readonly fromSessionId: string;
	readonly toSessionId: string;
	readonly epoch: number;
	readonly decision: "adopt" | "cancel";
}
export interface SwarmActorSnapshot {
	readonly actorId: string;
	readonly kind: "task" | "pool" | "phase";
	readonly chartVersion: string;
	readonly snapshot: unknown;
	readonly mailboxSeq: number;
	readonly takenAt: string;
}
export interface SwarmRestorePlan {
	readonly actorId: string;
	readonly snapshotSeq: number;
	readonly replayFrom: number;
	readonly pendingTimers: readonly { name: string; dueAt: string }[];
}
export interface SwarmLaneLoad {
	readonly lane: string;
	readonly queued: number;
	readonly inFlight: number;
	readonly etaSeconds: number;
	readonly sampledAt: string;
}
export interface SwarmStealOffer {
	readonly taskId: string;
	readonly fromLane: string;
	readonly toLane: string;
	readonly leaseEpoch: number;
	readonly expiresAt: string;
}
export interface SwarmBid {
	readonly taskId: string;
	readonly bidder: string;
	readonly score: number;
	readonly warmContextTokens: number;
	readonly estimatedCost: number;
	readonly expiresAt: string;
}
export interface SwarmAward {
	readonly taskId: string;
	readonly winner: string;
	readonly bids: number;
	readonly policy: string;
	readonly awardedAt: string;
}
export interface SwarmRealmOffer {
	readonly dispatchId: string;
	readonly taskId: string;
	readonly workspaceRef: string;
	readonly leaseEpoch: number;
	readonly deadline: string;
}
export interface SwarmRealmReturn {
	readonly dispatchId: string;
	readonly outcome: "completed" | "failed" | "refused";
	readonly evidence: readonly string[];
	readonly diffRef?: string;
}
export interface SwarmPriorGraphQuery {
	readonly operation: "list" | "history" | "similarity";
	readonly repo: string;
	readonly goal: string;
	readonly limit: number;
}
export interface SwarmPriorGraphHit {
	readonly graphId: string;
	readonly similarity: number;
	readonly outcome: string;
	readonly lessonRefs: readonly string[];
}
export interface SwarmHitlRelay {
	readonly questionId: string;
	readonly swarmTaskId: string;
	readonly fingerprint: string;
	readonly relayedAt?: string;
	readonly expiresAt: string;
}
export interface SwarmHitlAnswer {
	readonly questionId: string;
	readonly answer: string;
	readonly answeredBy: string;
	readonly answeredAt: string;
}
export interface SwarmContractPin {
	readonly name: string;
	readonly version: string;
	readonly digest: string;
	readonly source: "file" | "registry";
}
export interface SwarmContractDrift {
	readonly name: string;
	readonly localDigest: string;
	readonly registryDigest: string;
	readonly host: string;
	readonly detectedAt: string;
}
export interface SwarmRunRoot {
	readonly runId: string;
	readonly root: string;
	readonly leafCount: number;
	readonly sealedAt: string;
}
export interface SwarmRunProof {
	readonly runId: string;
	readonly leaf: string;
	readonly siblings: readonly string[];
	readonly anchorRoot: string;
	readonly anchorTx?: string;
}
export interface SwarmBudget {
	readonly runId: string;
	readonly tokenLimit: number;
	readonly costLimit: number;
	readonly spentTokens: number;
	readonly spentCost: number;
	readonly reservedTokens: number;
}
export interface SwarmBudgetDecision {
	readonly runId: string;
	readonly taskId: string;
	readonly action: "admit" | "downshift" | "defer" | "stop";
	readonly reason: string;
}
export interface SwarmAmendment {
	readonly amendmentId: string;
	readonly runId: string;
	readonly baseRevision: number;
	readonly added: readonly string[];
	readonly removed: readonly string[];
	readonly rewired: readonly { node: string; after: readonly string[] }[];
}
export interface SwarmAmendmentVerdict {
	readonly amendmentId: string;
	readonly accepted: boolean;
	readonly conflicts: readonly string[];
}
export interface SwarmHedge {
	readonly taskId: string;
	readonly primary: string;
	readonly secondary: string;
	readonly triggerAfterSeconds: number;
	readonly winner?: string;
}
export interface SwarmHedgeCancel {
	readonly taskId: string;
	readonly loser: string;
	readonly cancelledAt: string;
	readonly discardedRefs: readonly string[];
}
export interface SwarmFailureSignature {
	readonly digest: string;
	readonly errorCode: string;
	readonly stage: string;
	readonly occurrences: number;
}
export interface SwarmQuarantine {
	readonly taskId: string;
	readonly signature: string;
	readonly attempts: readonly string[];
	readonly diagnosisRef?: string;
}
export interface SwarmWindowRef {
	readonly sessionId: string;
	readonly streamId: string;
	readonly fromSeq: number;
	readonly toSeq: number;
	readonly tokens: number;
}
export interface SwarmHandoverPackage {
	readonly taskId: string;
	readonly note: string;
	readonly window: SwarmWindowRef;
	readonly pinned: readonly string[];
	readonly budgetTokens: number;
}
export interface SwarmMergeCandidate {
	readonly taskId: string;
	readonly head: string;
	readonly position: number;
	readonly speculativeBase: string;
}
export interface SwarmMergeBatch {
	readonly batchId: string;
	readonly candidates: readonly SwarmMergeCandidate[];
	readonly gateRef?: string;
	readonly ejected: readonly string[];
}
export interface SwarmRegion {
	readonly repo: string;
	readonly pathPrefix: string;
	readonly mode: "read" | "write";
}
export interface SwarmRegionLease {
	readonly leaseId: string;
	readonly regions: readonly SwarmRegion[];
	readonly holder: string;
	readonly epoch: number;
	readonly expiresAt: string;
}
export interface SwarmReplayFrame {
	readonly runId: string;
	readonly seq: number;
	readonly source: "task" | "gate" | "message" | "tool";
	readonly ref: string;
	readonly stateDigest: string;
}
export interface SwarmReplaySession {
	readonly replayId: string;
	readonly runId: string;
	readonly cursor: number;
	readonly forkedRunId?: string;
}
export interface SwarmShare {
	readonly project: string;
	readonly weight: number;
	readonly inFlight: number;
	readonly ceiling: number;
}
export interface SwarmAdmissionTicket {
	readonly ticketId: string;
	readonly project: string;
	readonly host: string;
	readonly provider: string;
	readonly grantedAt?: string;
	readonly expiresAt: string;
}

export interface SwarmTypes {
	SwarmWaitReason: SwarmWaitReason;
	SwarmTaskSnapshot: SwarmTaskSnapshot;
	SwarmChartDivergence: SwarmChartDivergence;
	SwarmPhaseRegions: SwarmPhaseRegions;
	SwarmPhaseHistory: SwarmPhaseHistory;
	SwarmTransitionRecord: SwarmTransitionRecord;
	SwarmExportCursor: SwarmExportCursor;
	SwarmRestartStrategy: SwarmRestartStrategy;
	SwarmSupervisorNode: SwarmSupervisorNode;
	SwarmHeartbeat: SwarmHeartbeat;
	SwarmAdoption: SwarmAdoption;
	SwarmActorSnapshot: SwarmActorSnapshot;
	SwarmRestorePlan: SwarmRestorePlan;
	SwarmLaneLoad: SwarmLaneLoad;
	SwarmStealOffer: SwarmStealOffer;
	SwarmBid: SwarmBid;
	SwarmAward: SwarmAward;
	SwarmRealmOffer: SwarmRealmOffer;
	SwarmRealmReturn: SwarmRealmReturn;
	SwarmPriorGraphQuery: SwarmPriorGraphQuery;
	SwarmPriorGraphHit: SwarmPriorGraphHit;
	SwarmHitlRelay: SwarmHitlRelay;
	SwarmHitlAnswer: SwarmHitlAnswer;
	SwarmContractPin: SwarmContractPin;
	SwarmContractDrift: SwarmContractDrift;
	SwarmRunRoot: SwarmRunRoot;
	SwarmRunProof: SwarmRunProof;
	SwarmBudget: SwarmBudget;
	SwarmBudgetDecision: SwarmBudgetDecision;
	SwarmAmendment: SwarmAmendment;
	SwarmAmendmentVerdict: SwarmAmendmentVerdict;
	SwarmHedge: SwarmHedge;
	SwarmHedgeCancel: SwarmHedgeCancel;
	SwarmFailureSignature: SwarmFailureSignature;
	SwarmQuarantine: SwarmQuarantine;
	SwarmWindowRef: SwarmWindowRef;
	SwarmHandoverPackage: SwarmHandoverPackage;
	SwarmMergeCandidate: SwarmMergeCandidate;
	SwarmMergeBatch: SwarmMergeBatch;
	SwarmRegion: SwarmRegion;
	SwarmRegionLease: SwarmRegionLease;
	SwarmReplayFrame: SwarmReplayFrame;
	SwarmReplaySession: SwarmReplaySession;
	SwarmShare: SwarmShare;
	SwarmAdmissionTicket: SwarmAdmissionTicket;
}

export const SWARM_FEATURES = [
	{
		id: "CF-SWARM-01",
		surface: "swarm",
		name: "Unified task and run statechart",
		problem: "Swarm projects RunState separately from TaskState, so waiting reasons and task status can disagree and no single chart refuses an illegal combination.",
		types: ["SwarmWaitReason", "SwarmTaskSnapshot", "SwarmChartDivergence"],
		states: ["shadow", "equivalent", "diverged", "authoritative"],
		transitions: ["shadow->equivalent when the soak window folds every stored transition with no divergence", "shadow->diverged when the chart refuses a transition the table accepted", "diverged->shadow when the chart or table is corrected and the replay is clean", "equivalent->authoritative when the owner enables enforcement"],
		store: "sqlite:swarm.tasks",
		derived: ["timescale:actor_transitions", "greptime:agent_events"],
		idempotencyKey: "taskId + transition revision",
		events: ["proposed:fabric.swarm.task.diverged", "proposed:fabric.swarm.task.transitioned"],
		authz: "Only the lane lease holder may send events for a task; enforcement is an operator switch.",
		degradation: "In shadow the chart never blocks a write; if its actor fails the table write proceeds and the drop is counted.",
		acceptance: [
			"Given a task waiting on a dependency, when the run projection is read, then it reports the same superstate as the task chart.",
			"Given two workers send CLAIM for one revision, when both are folded, then one is applied and the other is refused as stale.",
			"Given the chart and table disagree, when shadow mode runs, then a divergence is recorded and the table result stands.",
		],
		dependsOn: [],
		phase: 162,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-SWARM-02",
		surface: "swarm",
		name: "Parallel phase regions with hold history",
		problem: "Phase stage, verdict and hold are flat columns reconciled by hand, so resuming from a hold can lose the stage it came from.",
		types: ["SwarmPhaseRegions", "SwarmPhaseHistory"],
		states: ["running", "held", "resumed", "verified"],
		transitions: ["running->held when a hold event arrives in any stage", "held->resumed when the holder or a human releases and history names the origin stage", "resumed->running when the origin stage is re-entered", "running->verified when the verdict region reaches passed and no hold is active"],
		store: "sqlite:swarm.phase_state",
		derived: ["timescale:actor_transitions"],
		idempotencyKey: "phaseId + delivery id",
		events: ["proposed:fabric.swarm.phase.held", "proposed:fabric.swarm.phase.resumed"],
		authz: "Release requires the principal that placed the hold or a human principal.",
		degradation: "If history is missing the phase stays held and asks for a human; it never guesses a stage.",
		acceptance: [
			"Given a phase held during verification, when it is released, then verification resumes and not execution.",
			"Given a verdict arrives while the phase is held, when it is applied, then the verdict region updates and the stage does not move.",
		],
		dependsOn: ["CF-SWARM-01"],
		phase: 162,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-SWARM-03",
		surface: "swarm",
		name: "Task transition history export",
		problem: "Task transitions live only in a per-host SQLite file, so fleet-wide history, dwell time and audit queries are impossible.",
		types: ["SwarmTransitionRecord", "SwarmExportCursor"],
		states: ["pending", "exporting", "exported", "dead_lettered"],
		transitions: ["pending->exporting when the drainer takes rows after the cursor", "exporting->exported when the hypertable insert commits and the cursor advances", "exporting->pending when the destination is unreachable", "exporting->dead_lettered when a row is rejected as invalid"],
		store: "timescale:swarm_task_transitions",
		derived: ["databend:swarm_task_transitions"],
		idempotencyKey: "host + store id + transition seq",
		events: ["proposed:fabric.swarm.transition.exported"],
		authz: "A host principal appends only rows that carry its own host name.",
		degradation: "The local transition always commits; export backs off in the bounded sync outbox and counts overflow.",
		acceptance: [
			"Given the database is down, when tasks move, then transitions commit locally and export later in order.",
			"Given the drainer crashes after insert and before the cursor moves, when it restarts, then no duplicate row appears.",
		],
		dependsOn: [],
		phase: 161,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-SWARM-04",
		surface: "swarm",
		name: "Workpool supervision tree",
		problem: "A worker that dies leaves its workpool waiting on a join that never completes, because nothing supervises children with a restart policy.",
		types: ["SwarmRestartStrategy", "SwarmSupervisorNode"],
		states: ["supervising", "restarting", "degraded", "escalated"],
		transitions: ["supervising->restarting when a child exits abnormally within the restart budget", "restarting->supervising when the replacement child is claimed", "restarting->degraded when a replacement cannot be admitted", "degraded->escalated when the restart limit is exceeded inside the window", "restarting->escalated when the strategy is escalate"],
		store: "sqlite:swarm.workpools",
		derived: ["timescale:actor_transitions", "dragonfly:swarm:pool:{poolId}"],
		idempotencyKey: "poolId + child id + restart ordinal",
		events: ["proposed:fabric.swarm.pool.child_restarted", "proposed:fabric.swarm.pool.escalated"],
		authz: "Only the pool coordinator spawns or stops children; escalation opens a human question.",
		degradation: "Without the supervisor the existing join watchdog still applies; no child is restarted twice.",
		acceptance: [
			"Given one of five children crashes, when the strategy is one_for_one, then only that child restarts and siblings keep their results.",
			"Given a child crashes repeatedly, when the limit is passed, then restarts stop and one escalation is raised.",
			"Given the old child reports after its replacement was claimed, when the result arrives, then it is refused by lease epoch.",
		],
		dependsOn: ["CF-SWARM-01"],
		phase: 162,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-SWARM-05",
		surface: "swarm",
		name: "Subagent heartbeat and orphan adoption",
		problem: "The overdue watchdog is in process memory, so when a parent session ends its running subagents are neither cancelled nor owned by anyone.",
		types: ["SwarmHeartbeat", "SwarmAdoption"],
		states: ["owned", "suspect", "orphaned", "adopted", "cancelled"],
		transitions: ["owned->suspect when a heartbeat is one interval late", "suspect->owned when a heartbeat with the current epoch arrives", "suspect->orphaned when the grace period lapses", "adopted->suspect when the successor misses a heartbeat", "orphaned->adopted when a successor session claims it by compare-and-swap", "orphaned->cancelled when no successor claims before the deadline"],
		store: "sqlite:swarm.subagents",
		derived: ["dragonfly:swarm:hb:{subagentId}", "timescale:actor_transitions"],
		idempotencyKey: "subagentId + epoch",
		events: ["proposed:fabric.swarm.subagent.orphaned", "proposed:fabric.swarm.subagent.adopted"],
		authz: "Adoption needs a session on the same graph node with the same surface principal, or a human.",
		degradation: "If the heartbeat cache is down the store timestamps are used and suspicion windows lengthen.",
		acceptance: [
			"Given a parent session is killed, when the grace period passes, then its subagents are listed as orphaned.",
			"Given two successors adopt at once, when both write, then exactly one epoch wins.",
			"Given the original parent returns after adoption, when it sends a result, then it is fenced out.",
		],
		dependsOn: [],
		phase: 162,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-SWARM-06",
		surface: "swarm",
		name: "Actor snapshot restore after crash",
		problem: "A coordinator restart loses timers, mailboxes and in-flight join state that no table row captures.",
		types: ["SwarmActorSnapshot", "SwarmRestorePlan"],
		states: ["cold", "restoring", "live", "refused"],
		transitions: ["cold->restoring when a coordinator boots and finds a snapshot", "restoring->live when replay reaches the mailbox head", "restoring->refused when the chart version has no migration", "refused->cold when the snapshot is discarded and state is rebuilt from tables"],
		store: "sqlite:swarm.actor_snapshots",
		derived: ["timescale:actor_transitions"],
		idempotencyKey: "actorId + mailboxSeq",
		events: ["proposed:fabric.swarm.actor.restored", "proposed:fabric.swarm.actor.restore_refused"],
		authz: "Snapshots are readable only by the owning coordinator principal.",
		degradation: "A missing or unreadable snapshot falls back to rebuilding from the authoritative tables.",
		acceptance: [
			"Given a pool with two joined children, when the coordinator restarts, then only the remaining joins are awaited.",
			"Given a timer fell due while down, when restore completes, then it fires once.",
			"Given an older chart version with no migration, when restore runs, then it is refused and tables are used.",
		],
		dependsOn: ["CF-SWARM-01", "CF-SWARM-04"],
		phase: 162,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-SWARM-07",
		surface: "swarm",
		name: "Live lane work stealing",
		problem: "A lane is fixed at dispatch, so idle workers wait while one worker holds a long queue.",
		types: ["SwarmLaneLoad", "SwarmStealOffer"],
		states: ["balanced", "offered", "migrating", "migrated", "declined"],
		transitions: ["balanced->offered when one lane exceeds the skew threshold and another is idle", "offered->migrating when the idle lane accepts before expiry", "offered->declined when the offer expires or capabilities mismatch", "migrating->migrated when the lease moves with a new epoch", "migrating->declined when the task started on the source lane first"],
		store: "sqlite:swarm.tasks",
		derived: ["dragonfly:swarm:lane-load"],
		idempotencyKey: "taskId + lease epoch",
		events: ["proposed:fabric.swarm.lane.offered", "proposed:fabric.swarm.lane.stolen"],
		authz: "Only unstarted tasks move, and only between lanes of one run and capability scope.",
		degradation: "Without load samples no offers are made and dispatch behaves as today.",
		acceptance: [
			"Given an idle lane and a queue of six, when the threshold is crossed, then an unstarted task moves once.",
			"Given the source lane starts the task during migration, when the thief commits, then the move is refused.",
		],
		dependsOn: ["CF-SWARM-05"],
		phase: 165,
		priority: "P2",
		status: "built",
	},
	{
		id: "CF-SWARM-08",
		surface: "swarm",
		name: "Capability bid dispatch",
		problem: "Assignment picks a model or agent from static routing and ignores live capacity, warm context and past success on similar files.",
		types: ["SwarmBid", "SwarmAward"],
		states: ["open", "bidding", "awarded", "fallback"],
		transitions: ["open->bidding when the call for bids is published", "bidding->awarded when the window closes with at least one eligible bid", "bidding->fallback when the window closes with none", "awarded->open when the winner does not claim in time"],
		store: "sqlite:swarm.awards",
		derived: ["databend:swarm_bid_outcomes", "langfuse:swarm-dispatch"],
		idempotencyKey: "taskId + round",
		events: ["proposed:fabric.swarm.bid.requested", "proposed:fabric.swarm.bid.awarded"],
		authz: "Bidders must hold the capability scope the task declares; bids cannot widen scope.",
		degradation: "On bus loss or timeout the current static router assigns the task.",
		acceptance: [
			"Given two eligible bidders, when one holds warm context for the files, then the policy records why it won.",
			"Given a bid arrives after the window, when awarding, then it is ignored.",
			"Given no bidder answers, when the window closes, then static routing is used.",
		],
		dependsOn: [],
		phase: 165,
		priority: "P2",
		status: "built",
	},
	{
		id: "CF-SWARM-09",
		surface: "swarm",
		name: "Realm foreign dispatch receiver",
		problem: "The Realm side of foreign dispatch is deferred, so a task cannot actually be handed to a sandboxed worker and returned.",
		types: ["SwarmRealmOffer", "SwarmRealmReturn"],
		states: ["offered", "accepted", "running", "returned", "expired"],
		transitions: ["offered->accepted when the receiver acknowledges within the window", "accepted->running when the sandbox is bound", "accepted->expired when the deadline passes before the sandbox is bound", "running->returned when evidence is delivered with the current epoch", "offered->expired when no acknowledgement arrives", "running->expired when the deadline passes"],
		store: "sqlite:swarm.foreign_dispatch",
		derived: ["timescale:actor_transitions", "greptime:agent_events"],
		idempotencyKey: "dispatchId",
		events: ["proposed:fabric.swarm.realm.offered", "proposed:fabric.swarm.realm.returned"],
		authz: "The receiver is authenticated per realm and may act only on the offered workspace.",
		degradation: "If no receiver is live the dispatch stays refused as today and the task runs locally or waits.",
		acceptance: [
			"Given an offered task, when the receiver returns evidence, then the task moves to review.",
			"Given the return carries an old epoch, when it arrives, then it is rejected.",
			"Given the same return is delivered twice, when processed, then one result is stored.",
		],
		dependsOn: ["CF-SWARM-05"],
		phase: 165,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-SWARM-10",
		surface: "swarm",
		name: "Live prior-graph retrieval transport",
		problem: "The Substrate prior-graph list, history and similarity calls raise a deferred error, so planning cannot learn from earlier graphs.",
		types: ["SwarmPriorGraphQuery", "SwarmPriorGraphHit"],
		states: ["disabled", "querying", "served", "degraded"],
		transitions: ["disabled->querying when the transport flag is on and planning starts", "querying->served when results pass the schema", "querying->degraded when the call times out or is refused", "served->querying when a later planning round asks again"],
		store: "postgres:graphs",
		derived: ["dragonfly:swarm:prior-graph:{digest}"],
		idempotencyKey: "query digest + repo head",
		events: ["proposed:fabric.swarm.priorgraph.queried"],
		authz: "Results are filtered to repositories the planner principal may read.",
		degradation: "On failure planning proceeds with the local library and marks the answer degraded.",
		acceptance: [
			"Given a similar past graph, when planning, then its lessons are cited by reference.",
			"Given the plane is down, when planning, then a plan is still produced and marked degraded.",
		],
		dependsOn: [],
		phase: 165,
		priority: "P2",
		status: "built",
	},
	{
		id: "CF-SWARM-11",
		surface: "swarm",
		name: "Live Substrate HITL transport",
		problem: "SubstrateHitlTransport writes nothing, so a swarm question never reaches the operator channels Substrate already serves.",
		types: ["SwarmHitlRelay", "SwarmHitlAnswer"],
		states: ["local", "relayed", "answered", "expired"],
		transitions: ["local->relayed when Substrate accepts the question", "relayed->answered when an authorised answer returns", "relayed->expired when the deadline passes", "local->answered when answered at the terminal before relay"],
		store: "postgres:htil_questions",
		derived: ["sqlite:swarm.hitl_queue", "greptime:agent_events"],
		idempotencyKey: "question fingerprint",
		events: ["proposed:fabric.swarm.hitl.relayed", "proposed:fabric.swarm.hitl.answered"],
		authz: "Only human principals answer; agents can ask and read.",
		degradation: "If Substrate is unreachable the question stays in the local queue and is relayed later.",
		acceptance: [
			"Given a gated task, when the operator answers remotely, then the task resumes once.",
			"Given answers arrive locally and remotely, when both are applied, then the first wins and the second is recorded as late.",
		],
		dependsOn: [],
		phase: 165,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-SWARM-12",
		surface: "swarm",
		name: "Live loop-contract registry transport",
		problem: "The loop contract registry only reads files, so hosts can run different versions of one contract without noticing.",
		types: ["SwarmContractPin", "SwarmContractDrift"],
		states: ["pinned", "verifying", "conformant", "drifted"],
		transitions: ["pinned->verifying when a run starts", "verifying->conformant when digests match", "verifying->drifted when digests differ", "drifted->pinned when the host adopts the published version"],
		store: "postgres:contract_guards",
		derived: ["dragonfly:swarm:contract:{name}"],
		idempotencyKey: "name + version + digest",
		events: ["proposed:fabric.swarm.contract.drift"],
		authz: "Publishing stays with the registry owner; swarm hosts only read.",
		degradation: "If the registry is unreachable the pinned file is used and the run records it as unverified.",
		acceptance: [
			"Given a host with a stale file, when a run starts, then drift is reported with both digests.",
			"Given the registry is down, when a run starts, then it is not reported as conformant.",
		],
		dependsOn: [],
		phase: 165,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-SWARM-13",
		surface: "swarm",
		name: "Swarm run roots in the hourly anchor",
		problem: "Live swarm anchor publishing is deferred, so a run has no externally checkable inclusion proof for its gate evidence.",
		types: ["SwarmRunRoot", "SwarmRunProof"],
		states: ["open", "sealed", "submitted", "anchored"],
		transitions: ["open->sealed when the run is terminal and its leaves are hashed", "sealed->submitted when the root is appended to the ledger", "submitted->anchored when the hourly anchor containing it confirms", "submitted->sealed when the append is rejected"],
		store: "greptime:agent_events",
		derived: ["postgres:anchor_index"],
		idempotencyKey: "runId + root",
		events: ["proposed:fabric.swarm.run.sealed", "fabric.ledger.anchor.sent"],
		authz: "Only the Substrate anchor signer submits transactions; swarm supplies roots.",
		degradation: "A run completes without its proof; proof status stays pending until an anchor confirms.",
		acceptance: [
			"Given a finished run, when the hour is anchored, then each gate evidence leaf verifies against the memo root.",
			"Given a leaf is altered later, when verified, then the proof fails.",
		],
		dependsOn: ["CF-SWARM-03"],
		phase: 159,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-SWARM-14",
		surface: "swarm",
		name: "Run token budget governor",
		problem: "Cost is estimated before a run and never enforced during it, so fan-out can overspend without any backpressure.",
		types: ["SwarmBudget", "SwarmBudgetDecision"],
		states: ["within", "warning", "throttled", "exhausted"],
		transitions: ["within->warning when spend plus reservations pass the soft threshold", "warning->throttled when the projected total exceeds the limit", "throttled->within when reservations are released below the soft threshold", "throttled->exhausted when spend reaches the limit", "exhausted->within when a human raises the limit"],
		store: "sqlite:swarm.budgets",
		derived: ["greptime:metrics", "langfuse:swarm-run"],
		idempotencyKey: "runId + task attempt",
		events: ["proposed:fabric.swarm.budget.warning", "proposed:fabric.swarm.budget.exhausted"],
		authz: "Only a human raises a limit; agents can only release reservations.",
		degradation: "If usage reports are missing the reservation is charged in full.",
		acceptance: [
			"Given two admissions race for the last budget, when both reserve, then at most one succeeds.",
			"Given the limit is reached, when more work is ready, then it is deferred and running tasks finish.",
		],
		dependsOn: [],
		phase: 165,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-SWARM-15",
		surface: "swarm",
		name: "Mid-flight plan amendment",
		problem: "Plan differences can be computed but not applied to a running graph, so new findings mean cancelling and replanning.",
		types: ["SwarmAmendment", "SwarmAmendmentVerdict"],
		states: ["proposed", "validating", "applied", "rejected"],
		transitions: ["proposed->validating when the diff is submitted", "validating->applied when no touched node is running and the graph stays acyclic", "validating->rejected when the base revision moved or a cycle appears", "rejected->proposed when the author rebases"],
		store: "sqlite:swarm.graphs",
		derived: ["timescale:actor_transitions"],
		idempotencyKey: "amendmentId",
		events: ["proposed:fabric.swarm.plan.amended", "proposed:fabric.swarm.plan.amend_rejected"],
		authz: "Proposal needs the planner role; removing gated work needs a human.",
		degradation: "If validation cannot complete the graph is left unchanged.",
		acceptance: [
			"Given a running graph, when a node is added after unfinished work, then it runs in order without restarting others.",
			"Given two amendments share a base revision, when applied, then the second is rejected.",
		],
		dependsOn: ["CF-SWARM-01"],
		phase: 165,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-SWARM-16",
		surface: "swarm",
		name: "Hedged execution with loser cancellation",
		problem: "A stalled critical-path task blocks the wave because no second attempt can race it safely.",
		types: ["SwarmHedge", "SwarmHedgeCancel"],
		states: ["single", "racing", "settled", "cancelled"],
		transitions: ["single->racing when a critical task exceeds its expected duration and budget allows", "cancelled->single when the losing attempt is gone and the task may be hedged again", "racing->settled when the first attempt passes its gate", "settled->cancelled when the losing attempt acknowledges cancellation", "racing->single when one attempt fails"],
		store: "sqlite:swarm.hedges",
		derived: ["timescale:actor_transitions"],
		idempotencyKey: "taskId + hedge ordinal",
		events: ["proposed:fabric.swarm.hedge.started", "proposed:fabric.swarm.hedge.settled"],
		authz: "Each attempt runs in its own worktree and only the winner may request a merge.",
		degradation: "If budget or isolation is unavailable no hedge starts.",
		acceptance: [
			"Given both attempts pass at once, when settling, then one compare-and-swap wins.",
			"Given the loser finishes later, when it requests a merge, then it is refused.",
		],
		dependsOn: ["CF-SWARM-14"],
		phase: 165,
		priority: "P2",
		status: "built",
	},
	{
		id: "CF-SWARM-17",
		surface: "swarm",
		name: "Poison task quarantine and diagnosis",
		problem: "A task that fails the same way repeatedly consumes retries and then escalates without its failure history grouped.",
		types: ["SwarmFailureSignature", "SwarmQuarantine"],
		states: ["retrying", "quarantined", "diagnosed", "released"],
		transitions: ["retrying->quarantined when one signature repeats past the threshold", "quarantined->diagnosed when a diagnosis is attached", "diagnosed->released when an input or contract changed", "released->retrying when the scheduler readmits it"],
		store: "sqlite:swarm.quarantine",
		derived: ["databend:swarm_failure_signatures"],
		idempotencyKey: "taskId + signature digest",
		events: ["proposed:fabric.swarm.task.quarantined", "proposed:fabric.swarm.task.released"],
		authz: "Release needs a human or a changed input digest.",
		degradation: "If signature grouping fails the existing retry ceiling still applies.",
		acceptance: [
			"Given three identical failures, when the next retry is due, then it is quarantined instead.",
			"Given nothing changed, when an agent asks to release, then it is refused.",
		],
		dependsOn: [],
		phase: 162,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-SWARM-18",
		surface: "swarm",
		name: "Context window handover between workers",
		when: ["my context window is filling up, pass the task to a fresh worker"],
		problem: "A handover carries a written note but not the bounded context the previous worker was using, so the successor re-reads everything.",
		types: ["SwarmWindowRef", "SwarmHandoverPackage"],
		states: ["packaging", "offered", "accepted", "stale"],
		transitions: ["packaging->offered when the window is summarised within budget", "offered->accepted when the successor claims the task", "offered->stale when the window expires first", "stale->packaging when it is rebuilt from the ledger"],
		store: "postgres:handoffs",
		derived: ["dragonfly:ctx:{surface}:{session}", "greptime:agent_events"],
		idempotencyKey: "taskId + lease epoch",
		events: ["proposed:fabric.swarm.handover.offered", "proposed:fabric.swarm.handover.accepted"],
		authz: "Only the successor named by the lease may read the window.",
		degradation: "If the stream is gone the successor receives the note alone and is told so.",
		acceptance: [
			"Given a handover, when the successor starts, then pinned and steering entries are present within budget.",
			"Given the stream expired, when accepted, then nothing is silently presented as complete context.",
		],
		dependsOn: [],
		phase: 160,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-SWARM-19",
		surface: "swarm",
		name: "Speculative merge queue",
		problem: "Merge leasing serialises one branch at a time, so a green wave waits for each gate run in turn.",
		types: ["SwarmMergeCandidate", "SwarmMergeBatch"],
		states: ["queued", "speculating", "gating", "merged", "ejected"],
		transitions: ["queued->speculating when a candidate is stacked on its predecessors", "speculating->gating when the combined tree builds", "gating->merged when the gate passes and the base is unchanged", "gating->ejected when this candidate is isolated as the cause", "ejected->queued when a new head is pushed"],
		store: "sqlite:swarm.merge_queue",
		derived: ["timescale:actor_transitions"],
		idempotencyKey: "batchId + head sha",
		events: ["proposed:fabric.swarm.merge.batched", "proposed:fabric.swarm.merge.ejected"],
		authz: "Only the merge lease holder updates the base, with an expected old sha.",
		degradation: "If speculation fails the queue falls back to one candidate at a time.",
		acceptance: [
			"Given three green candidates, when batched, then one gate run merges all three.",
			"Given one breaks the batch, when bisected, then only it is ejected.",
			"Given the base moves externally, when merging, then the ref update is refused and the batch rebuilds.",
		],
		dependsOn: [],
		phase: 165,
		priority: "P2",
		status: "built",
	},
	{
		id: "CF-SWARM-20",
		surface: "swarm",
		name: "Cross-host file region leases",
		when: ["claim files before editing shared code", "avoid a file conflict with another agent", "two agents editing the same files", "lock a directory while I work on it", "another agent on another machine is editing the same file", "lease a region of a file before editing it"],
		problem: "Blast radius is checked per host, so workers on different hosts can edit overlapping files and collide at merge.",
		types: ["SwarmRegion", "SwarmRegionLease"],
		states: ["requested", "held", "contended", "released", "expired"],
		transitions: ["requested->held when no overlapping write lease exists", "requested->contended when an overlap exists", "contended->held when the blocker releases", "held->released when the task finishes", "held->expired when heartbeats stop"],
		store: "postgres:swarm_region_leases",
		derived: ["dragonfly:swarm:regions:{repo}"],
		idempotencyKey: "holder task + region set digest",
		events: ["proposed:fabric.swarm.region.granted", "proposed:fabric.swarm.region.contended"],
		authz: "Holders release only their own leases; forced release needs a human.",
		degradation: "If the store is unreachable remote admission is refused and single-host checks continue.",
		acceptance: [
			"Given two hosts request overlapping write prefixes, when both commit, then one is contended.",
			"Given a holder dies, when its lease expires, then the next waiter is granted with a higher epoch.",
		],
		dependsOn: ["CF-SWARM-05"],
		phase: 165,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-SWARM-21",
		surface: "swarm",
		name: "Run replay and time travel",
		problem: "A failed run cannot be stepped through, because the order of task, gate and message events across stores is not reconstructed.",
		types: ["SwarmReplayFrame", "SwarmReplaySession"],
		states: ["assembling", "ready", "replaying", "forked"],
		transitions: ["assembling->ready when sources are merged into one ordered sequence", "ready->replaying when a cursor is requested", "replaying->ready when the cursor is released", "replaying->forked when a new run is started from a frame"],
		store: "sqlite:swarm.replays",
		derived: ["timescale:swarm_task_transitions", "greptime:agent_events"],
		idempotencyKey: "runId + source watermark",
		events: ["proposed:fabric.swarm.run.replayed", "proposed:fabric.swarm.run.forked"],
		authz: "Replay is read-only and redacted; forking needs the permission to start a run.",
		degradation: "Missing sources appear as explicit gaps and a run cannot be forked from a frame after a gap.",
		acceptance: [
			"Given a failed run, when replayed to a frame, then task states match the recorded digest.",
			"Given a replay reaches a tool call, when the frame is shown, then the tool is not executed.",
		],
		dependsOn: ["CF-SWARM-03"],
		phase: 165,
		priority: "P2",
		status: "built",
	},
	{
		id: "CF-SWARM-22",
		surface: "swarm",
		name: "Fleet-wide fair-share admission",
		problem: "Admission and project fairness are computed per host, so one project can take every provider slot across the fleet.",
		types: ["SwarmShare", "SwarmAdmissionTicket"],
		states: ["waiting", "granted", "refused", "returned"],
		transitions: ["waiting->granted when the project is under its weighted share", "waiting->refused when the hard ceiling is reached", "granted->returned when the task ends or the ticket expires", "refused->waiting when capacity frees", "waiting->returned when the ticket expires unserved", "refused->returned when the ticket expires unserved"],
		store: "postgres:swarm_admission_tickets",
		derived: ["dragonfly:swarm:share:{provider}", "greptime:metrics"],
		idempotencyKey: "ticketId",
		events: ["proposed:fabric.swarm.admission.granted", "proposed:fabric.swarm.admission.refused"],
		authz: "Weights are operator configuration; hosts request only for their own tasks.",
		degradation: "Without the shared store each host applies its local limiter at a reduced ceiling.",
		acceptance: [
			"Given two projects contend with equal weights, when slots free, then grants alternate within one ticket.",
			"Given a host dies holding tickets, when they expire, then capacity returns once.",
		],
		dependsOn: [],
		phase: 165,
		priority: "P1",
		status: "built",
	},
] as const satisfies readonly FeatureSpec<SwarmTypes>[];
