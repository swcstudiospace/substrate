/** Loops surface of the Continuum data plane catalogue: health policy, halts, budgets, checkpoints, transition integrity and FSM conformance. */
import type { FeatureSpec } from "./spec.ts";

export interface LoopPolicy {
	readonly graphId: string;
	readonly maxIterations: number;
	readonly churnLimit: number;
	readonly stallS: number;
	readonly reason: string;
	readonly supersedes?: string;
}
export interface LoopHaltAdvice {
	readonly graphId: string;
	readonly signature: string;
	readonly convergence: "exhausted" | "churning" | "stalled" | "over-budget";
	readonly nodeId: string | null;
	readonly adviceEventId: string;
	readonly lastSeqAtAdvice: number;
	readonly transitionsAfter: number;
	readonly overrideReason?: string;
}
export interface LoopBudgetChange {
	readonly graphId: string;
	readonly scope: string;
	readonly from: { maxTokens: number | null; maxCostUsd: number | null; maxWallS: number | null };
	readonly to: { maxTokens: number | null; maxCostUsd: number | null; maxWallS: number | null };
	readonly reason: string;
	readonly appliedEventId?: string;
}
export interface LoopBudgetHold {
	readonly graphId: string;
	readonly nodeId: string;
	readonly scope: string;
	readonly binding: "tokens" | "cost_usd" | "wall_s";
	readonly spent: number;
	readonly limit: number;
	readonly waivedUntilSeq?: number;
}
export interface LoopSpendCoverage {
	readonly graphId: string;
	readonly executions: number;
	readonly executionsWithUsage: number;
	readonly unattributedTokens: number;
	readonly surfacesSilent: readonly string[];
	readonly requiredShare: number;
}
export interface LoopObjective {
	readonly repo: string | null;
	readonly indicator: "convergence_rate" | "gate_pass_rate" | "cost_per_landed_node";
	readonly target: number;
	readonly windowDays: number;
	readonly errorBudget: number;
	readonly burned: number;
}
export interface LoopObjectiveSample {
	readonly at: string;
	readonly value: number | null;
	readonly loopsJudged: number;
	readonly loopsSkipped: number;
}
export interface LoopFoldAccumulator {
	readonly graphId: string;
	readonly cursor: { ts: string; id: string };
	readonly eventsFolded: number;
	readonly nodes: Readonly<Record<string, { executions: number; reworks: number; tokens: number; costUsd: number; state: string }>>;
	readonly digest: string;
}
export interface LoopCheckpointManifest {
	readonly graphId: string;
	readonly throughSeq: number;
	readonly segments: readonly { index: number; eventId: string; digest: string; nodes: number }[];
	readonly nodeCount: number;
}
export interface LoopWorktreeBinding {
	readonly sessionId: string;
	readonly checkpointId: string;
	readonly graphId: string;
	readonly snapshotEventId: string;
	readonly throughSeq: number;
}
export interface LoopForeignTransition {
	readonly graphId: string;
	readonly nodeId: string;
	readonly eventId: string;
	readonly writer: string;
	readonly writerSession: string | null;
	readonly holder: string;
	readonly holderSession: string | null;
	readonly leaseEpoch: number;
	readonly ruling?: string;
}
export interface LoopSeqAnomaly {
	readonly graphId: string;
	readonly seq: number;
	readonly kind: "gap" | "collision";
	readonly eventIds: readonly string[];
	readonly ruledEventId?: string;
	readonly ruling?: string;
}
export interface LoopRetryBudget {
	readonly graphId: string;
	readonly nodeId: string;
	readonly attempts: number;
	readonly maxAttempts: number;
	readonly failingEventIds: readonly string[];
	readonly eligibleAt: string | null;
	readonly grantReason?: string;
}
export interface LoopDependencyEdge {
	readonly graphId: string;
	readonly nodeId: string | null;
	readonly onGraph: string;
	readonly onNode: string | null;
	readonly holderSurface?: string;
	readonly lastTargetState: string | null;
}
export interface LoopCertification {
	readonly project: string;
	readonly tableName: string;
	readonly pinDigest: string;
	readonly corpusVersion: number;
	readonly verdictId?: string;
	readonly failingWalkIds: readonly string[];
	readonly graceUntil: string;
}
export interface LoopConformanceWaiver {
	readonly repo: string;
	readonly project: string;
	readonly tableName: string;
	readonly refusedStatus: string;
	readonly pinDigest: string | null;
	readonly expiresAt: string;
	readonly reason: string;
}
export interface LoopTableDrift {
	readonly graphId: string;
	readonly project: string;
	readonly tableName: string;
	readonly pinDigest: string;
	readonly transitionEventId: string;
	readonly fromState: string;
	readonly toState: string;
}
export interface LoopWritebackObligation {
	readonly graphId: string;
	readonly nodeId: string;
	readonly mergedEventId: string;
	readonly reworkCauses: readonly string[];
	readonly lessonEventId?: string;
	readonly dueAt: string;
	readonly waiverReason?: string;
}

export type LoopsTypes = {
	LoopPolicy: LoopPolicy;
	LoopHaltAdvice: LoopHaltAdvice;
	LoopBudgetChange: LoopBudgetChange;
	LoopBudgetHold: LoopBudgetHold;
	LoopSpendCoverage: LoopSpendCoverage;
	LoopObjective: LoopObjective;
	LoopObjectiveSample: LoopObjectiveSample;
	LoopFoldAccumulator: LoopFoldAccumulator;
	LoopCheckpointManifest: LoopCheckpointManifest;
	LoopWorktreeBinding: LoopWorktreeBinding;
	LoopForeignTransition: LoopForeignTransition;
	LoopSeqAnomaly: LoopSeqAnomaly;
	LoopRetryBudget: LoopRetryBudget;
	LoopDependencyEdge: LoopDependencyEdge;
	LoopCertification: LoopCertification;
	LoopConformanceWaiver: LoopConformanceWaiver;
	LoopTableDrift: LoopTableDrift;
	LoopWritebackObligation: LoopWritebackObligation;
};

export const LOOPS_FEATURES = [
	{
		id: "CF-LOOPS-01",
		surface: "loops",
		name: "Standing loop health policy",
		problem: "A loop's health limits are process-wide environment defaults that any caller overrides per call, so two readers of one loop can get opposite verdicts and no limit is owned by anyone.",
		types: ["LoopPolicy"],
		states: ["proposed", "active", "rejected", "superseded"],
		transitions: ["proposed->active when a surface other than the proposer ratifies it and the graph exists in the index", "proposed->rejected when a peer or operator declines it", "active->superseded when a later policy for the same graph becomes active", "rejected->proposed when the same limits are proposed again", "superseded->proposed when the same limits are proposed again"],
		store: "postgres:loop_health_policies",
		derived: ["dragonfly:loop_policy"],
		idempotencyKey: "graphId + sha256 of the limits",
		events: ["loops.policy.proposed", "loops.policy.activated", "loops.policy.rejected", "loops.policy.superseded"],
		authz: "Any surface with the graph's repository granted proposes; a peer or operator ratifies; the loop_health and loop_budget reads apply the active policy and report a caller override as advisory only.",
		degradation: "With the index down, verdicts use the environment defaults and the reply names the policy source as default.",
		acceptance: [
			"Given an active policy of 8 iterations, when a caller asks loop_health with max_iterations 2, then the standing verdict still uses 8 and the override is reported separately.",
			"Given two proposals for one graph ratified at the same time, when both moves land, then exactly one stays active and the other is superseded.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-LOOPS-02",
		surface: "loops",
		name: "Halt advice disposition tracking",
		problem: "A loop.halt.advised note is written once and never followed up, so nobody can tell whether the runner stopped, deliberately carried on or never saw it.",
		types: ["LoopHaltAdvice"],
		states: ["open", "acknowledged", "complied", "overridden", "ignored"],
		transitions: ["open->acknowledged when the loop's owning surface answers the advice", "open->overridden when a peer or operator records a reason to continue", "acknowledged->complied when the grace period passes with no execution entry on the named node after the advice sequence", "acknowledged->overridden when a peer or operator records a reason to continue", "acknowledged->ignored when a transition entering execution on the named node is observed after the grace period", "open->ignored when a transition entering execution on the named node is observed after the grace period", "open->complied when the grace period passes with no execution entry after the advice sequence"],
		store: "postgres:loop_halt_advices",
		derived: ["greptime:loop_halt_disposition"],
		idempotencyKey: "graphId + advice signature",
		events: ["loops.halt.opened", "loops.halt.acknowledged", "loops.halt.complied", "loops.halt.overridden", "loops.halt.ignored"],
		authz: "The server opens records from the reserved advice event; the loop's surfaces acknowledge; a peer or operator overrides; compliance is judged only from recorded transitions.",
		degradation: "With the ledger unavailable no record moves to complied or ignored; it stays where it was until the sweep can read transitions.",
		acceptance: [
			"Given an advice on node n, when the runner enters execution on n after the grace period, then the record is ignored and names the transition event.",
			"Given an override and a violating transition arriving together, when both are applied, then one compare-and-swap wins and the record carries a single disposition.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-LOOPS-03",
		surface: "loops",
		name: "Ratified loop budget loosening",
		problem: "Any authenticated surface granted the repository can raise or clear a loop's budget, including the loop's own runner, and the latest note silently wins.",
		types: ["LoopBudgetChange"],
		states: ["requested", "approved", "rejected", "applied", "lapsed"],
		transitions: ["requested->approved when a peer or operator other than the requester accepts and the current limits still equal the recorded from values", "requested->rejected when a peer or operator declines", "requested->lapsed when the current limits change or the request expires", "approved->applied when the reserved loop.budget.set note carrying the new limits is stored"],
		store: "postgres:loop_budget_changes",
		derived: [],
		idempotencyKey: "graphId + scope + sha256 of from and to limits",
		events: ["loops.budget_change.requested", "loops.budget_change.approved", "loops.budget_change.rejected", "loops.budget_change.applied", "loops.budget_change.lapsed"],
		authz: "Tightening a limit stays a direct surface write; raising or clearing one goes through this record and needs a peer or operator.",
		degradation: "If the ledger cannot store the budget note the record stays approved and the sweep retries with the same idempotency key.",
		acceptance: [
			"Given a budget of 100 tokens, when its own setter requests 1000 and tries to approve, then the approval is refused and the limit stays 100.",
			"Given two approved loosenings from the same starting limits, when both apply, then the second finds the limits changed and does not overwrite the first.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-LOOPS-04",
		surface: "loops",
		name: "Budget seam claim hold",
		problem: "An exceeded loop budget is only reported as halt_at next-seam and graph_claim never reads it, so the next phase can be claimed and run over budget.",
		types: ["LoopBudgetHold"],
		states: ["held", "waived", "released", "consumed"],
		transitions: ["held->released when the budget fold reports the scope no longer exceeded", "held->waived when an operator or peer grants one more phase seam", "waived->consumed when one phase transition of the node is observed after the waiver", "waived->released when the budget fold reports the scope no longer exceeded", "consumed->held when the scope is still exceeded at the next claim", "released->held when the budget fold reports the scope exceeded again"],
		store: "postgres:loop_budget_holds",
		derived: ["dragonfly:loop_budget_hold"],
		idempotencyKey: "graphId + nodeId + scope",
		events: ["loops.budget_hold.held", "loops.budget_hold.waived", "loops.budget_hold.released", "loops.budget_hold.consumed"],
		authz: "The server opens and releases holds from the ledger fold; a peer or operator waives; graph_claim reads holds under shadow or enforce and never gates a live holder's renewal.",
		degradation: "If spend cannot be folded, enforce keeps existing holds and opens no new ones; shadow only reports.",
		acceptance: [
			"Given an exceeded loop budget under enforce, when another surface claims the next node, then the claim is refused before the lease is taken.",
			"Given one waiver and two concurrent claims, when both run, then exactly one consumes the waiver.",
		],
		dependsOn: ["CF-LOOPS-03"],
		phase: 166,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-LOOPS-05",
		surface: "loops",
		name: "Budget spend measurement coverage",
		problem: "A budget is judged ok when events carry no usage at all, so a surface that reports nothing looks exactly like one that spends nothing.",
		types: ["LoopSpendCoverage"],
		states: ["measuring", "sufficient", "insufficient", "accepted"],
		transitions: ["measuring->sufficient when the share of executions with usage events reaches the required share", "measuring->insufficient when executions exist and the share is below the required share", "insufficient->sufficient when later usage events raise the share", "sufficient->insufficient when new executions without usage drop the share", "insufficient->accepted when an operator records that the unmeasured spend is tolerated"],
		store: "postgres:loop_spend_coverage",
		derived: ["greptime:loop_spend_coverage"],
		idempotencyKey: "graphId",
		events: ["loops.coverage.sufficient", "loops.coverage.insufficient", "loops.coverage.accepted"],
		authz: "The server measures from ledger events only; any granted surface reads; only an operator accepts a gap. loop_budget replies carry the state beside ok, warn or exceeded.",
		degradation: "With the ledger down the last measurement is served with its time and no state changes.",
		acceptance: [
			"Given ten executions and no usage payload, when the budget is read, then spend is flagged insufficient rather than a clean ok.",
			"Given usage arriving while the sweep measures, when the next sweep runs, then the share is recomputed and nothing is counted twice.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-LOOPS-06",
		surface: "loops",
		name: "Loop objective error budgets",
		problem: "The loop observatory is a point-in-time rollup with no stored target or history, so an estate-wide decline in convergence or gate pass rate is never detected.",
		types: ["LoopObjective", "LoopObjectiveSample"],
		states: ["draft", "meeting", "burning", "breached", "retired"],
		transitions: ["draft->meeting when the first sample with judged loops meets the target", "draft->burning when the first sample with judged loops misses the target", "meeting->burning when samples in the window consume error budget", "burning->meeting when the windowed consumption returns below the warn ratio", "burning->breached when the windowed error budget is fully consumed", "breached->meeting when a full window passes with the target met", "meeting->retired when an operator retires the objective", "burning->retired when an operator retires the objective", "breached->retired when an operator retires the objective"],
		store: "timescale:loop_objective_samples",
		derived: ["databend:loop_objective_samples"],
		idempotencyKey: "repo + indicator + windowDays",
		events: ["loops.objective.burning", "loops.objective.breached", "loops.objective.recovered", "loops.objective.retired"],
		authz: "Operators define and retire objectives; granted surfaces read; the sweep samples only repositories inside scope.",
		degradation: "A sample with no judged loops or an unreadable ledger is recorded as missing and neither burns nor restores budget.",
		acceptance: [
			"Given a 0.8 convergence target, when the windowed samples stay at 0.5, then the objective reaches breached once.",
			"Given two server instances sampling the same minute, when both write, then one sample is counted.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-LOOPS-07",
		surface: "loops",
		name: "Incremental fold for oversized loops",
		problem: "A loop with more than five ledger pages of events is refused as too large by health, budget and replay, so the longest running loops are the ones nobody can judge.",
		types: ["LoopFoldAccumulator"],
		states: ["building", "current", "stale", "invalid"],
		transitions: ["building->current when the cursor reaches the newest ledger event of the graph", "current->stale when a newer event of the graph is stored", "stale->current when the events after the cursor are folded", "current->invalid when an event older than the cursor appears", "stale->invalid when an event older than the cursor appears", "invalid->building when the sweep restarts the fold from the first event"],
		store: "postgres:loop_fold_accumulators",
		derived: ["dragonfly:loop_fold"],
		idempotencyKey: "graphId",
		events: ["loops.fold.current", "loops.fold.invalidated"],
		authz: "Server-maintained; health and budget reads of a granted graph use it; an operator may force a rebuild.",
		degradation: "An unreadable page leaves the cursor unmoved and the reply says the verdict is as of the cursor, never as current.",
		acceptance: [
			"Given a loop of 4000 events, when the sweep has caught up, then loop_health answers instead of too-large and equals a full fold.",
			"Given a late event behind the cursor, when it is stored, then the accumulator is invalidated rather than silently missing it.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-LOOPS-08",
		surface: "loops",
		name: "Segmented checkpoints for wide loops",
		problem: "A loop with more than 150 nodes gets no phase snapshot, and once it also outgrows one read graph_resume cannot answer at all.",
		types: ["LoopCheckpointManifest"],
		states: ["writing", "complete", "corrupt", "superseded"],
		transitions: ["writing->complete when every segment note exists and its digest matches", "writing->corrupt when a segment digest does not match", "complete->corrupt when a restore finds a segment missing or altered", "complete->superseded when a manifest with a higher sequence completes", "corrupt->superseded when a manifest with a higher sequence completes"],
		store: "postgres:loop_checkpoint_manifests",
		derived: [],
		idempotencyKey: "graphId + throughSeq",
		events: ["loops.checkpoint.completed", "loops.checkpoint.corrupt", "loops.checkpoint.superseded"],
		authz: "Only the server writes segments and manifests; graph_resume keeps its repository gate.",
		degradation: "Resume uses the newest complete manifest plus its tail and states incompleteness when no complete one exists.",
		acceptance: [
			"Given a 400 node loop, when it transitions, then resume returns all 400 nodes from a complete manifest.",
			"Given a crash after two of three segments, when resume runs, then the partial manifest is ignored and the previous complete one is used.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-LOOPS-09",
		surface: "loops",
		name: "Worktree and loop state checkpoint pairing",
		problem: "A session worktree checkpoint records no loop position, so rolling code back leaves the loop claiming phases whose work no longer exists.",
		types: ["LoopWorktreeBinding"],
		states: ["bound", "diverged", "reconciled", "released"],
		transitions: ["bound->diverged when a rollback to the checkpoint is recorded and the loop has transitions past the bound sequence", "bound->released when the checkpoint is pruned or the session closes without rollback", "diverged->reconciled when every node moved past the bound sequence has a later recorded transition or a ruling", "diverged->released when an operator abandons the loop"],
		store: "postgres:loop_worktree_bindings",
		derived: [],
		idempotencyKey: "sessionId + checkpointId + graphId",
		events: ["loops.binding.bound", "loops.binding.diverged", "loops.binding.reconciled", "loops.binding.released"],
		authz: "The owning session's surface binds and reads; a peer or operator rules on divergence; nothing rewrites recorded transitions.",
		degradation: "Without a snapshot for the graph the binding is refused; with the ledger down divergence is detected on a later sweep.",
		acceptance: [
			"Given a binding at sequence 12 and a loop at 18, when the worktree rolls back to the checkpoint, then the record lists the nodes that moved.",
			"Given a transition arriving while the rollback is recorded, when divergence is computed, then that node is included.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-LOOPS-10",
		surface: "loops",
		name: "Non-holder transition adjudication",
		problem: "The lease fence is checked only when an emit carries one, so a displaced or foreign writer that omits it can record a transition for a node another surface holds, and nothing marks the step.",
		types: ["LoopForeignTransition"],
		states: ["detected", "accepted", "disowned", "corrected"],
		transitions: ["detected->accepted when the surface that held the node or an operator accepts the step", "detected->disowned when the surface that held the node or an operator rejects the step", "disowned->corrected when a later transition by the node's holder moves the node on from the state the disowned step left"],
		store: "postgres:loop_foreign_transitions",
		derived: ["greptime:loop_foreign_transitions"],
		idempotencyKey: "graphId + transition event id",
		events: ["loops.foreign_write.detected", "loops.foreign_write.accepted", "loops.foreign_write.disowned", "loops.foreign_write.corrected"],
		authz: "The server detects from the ledger's claim and release history; the writer of the step cannot rule on it; only the holder at that time, or an operator, rules.",
		degradation: "If the node's claim history cannot be read the transition is queued for the sweep, never marked clean.",
		acceptance: [
			"Given a node claimed by surface A, when surface B records a transition on it without a fence, then one record names both surfaces and the lease epoch.",
			"Given a release by A racing B's transition, when holders are resolved from ledger order, then B is flagged only if A still held the node at that event.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-LOOPS-11",
		surface: "loops",
		name: "Sequence gap and collision rulings",
		problem: "A missing or doubly used transition number stops or forks the fold forever: replay keeps whichever duplicate it reads first and no one can declare a lost number lost.",
		types: ["LoopSeqAnomaly"],
		states: ["open", "filled", "ruled_lost", "ruled_winner"],
		transitions: ["open->filled when the missing sequence is observed", "open->ruled_lost when an operator rules a gap lost after the dead-letter store holds no record of it", "open->ruled_winner when an operator or peer picks one of the colliding events", "ruled_lost->filled when the missing sequence arrives after the ruling"],
		store: "postgres:loop_seq_anomalies",
		derived: [],
		idempotencyKey: "graphId + seq + kind",
		events: ["loops.sequence.opened", "loops.sequence.filled", "loops.sequence.ruled_lost", "loops.sequence.ruled_winner"],
		authz: "The server opens anomalies; neither emitter of a collision may rule alone; replay and resume honour a ruling and label the result as ruled.",
		degradation: "With the ledger down anomalies are neither opened nor closed.",
		acceptance: [
			"Given sequences 1, 2 and 4, when 3 is ruled lost, then resume proceeds past it and reports the ruling.",
			"Given the missing event arriving as the operator rules it lost, when both apply, then the record ends filled.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-LOOPS-12",
		surface: "loops",
		name: "Failed phase retry budget",
		problem: "A node that failed or came back with gaps can be claimed and reworked again at once and without limit, because the repository's backoff and escalation policy is a function nothing calls.",
		types: ["LoopRetryBudget"],
		states: ["backing_off", "eligible", "escalated", "resolved"],
		transitions: ["backing_off->eligible when the computed delay since the newest failing transition has passed", "eligible->backing_off when a further failing transition is observed and the attempt count is under the maximum", "backing_off->escalated when the observed failing transitions reach the maximum", "eligible->escalated when the observed failing transitions reach the maximum", "escalated->eligible when a peer or operator grants more attempts with a reason", "backing_off->resolved when the node lands or is canceled", "eligible->resolved when the node lands or is canceled", "escalated->resolved when the node lands or is canceled"],
		store: "postgres:loop_retry_budgets",
		derived: ["dragonfly:loop_retry_hold"],
		idempotencyKey: "graphId + nodeId",
		events: ["loops.retry.backing_off", "loops.retry.eligible", "loops.retry.escalated", "loops.retry.resolved"],
		authz: "The server counts attempts from distinct failing transition events only; a node's holder cannot grant itself attempts; graph_claim reads the hold under shadow or enforce and never gates a live holder's renewal.",
		degradation: "If failing transitions cannot be read, existing holds stay and no new one is opened.",
		acceptance: [
			"Given a node that just failed under enforce, when it is claimed before the delay has passed, then the claim is refused before the lease is taken.",
			"Given the same failing transition delivered twice at once, when both are counted, then the attempt count rises by one.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-LOOPS-13",
		surface: "loops",
		name: "Durable cross-loop dependency lifecycle",
		problem: "Dependencies are folded from the newest 500 notes so old ones silently stop holding, a dead target holds until someone happens to look, and a target that reopens after the claim is never noticed.",
		types: ["LoopDependencyEdge"],
		states: ["waiting", "met", "dead", "regressed", "retracted"],
		transitions: ["waiting->met when the target node or loop is completed", "waiting->dead when the target is canceled or marked duplicate", "met->regressed when the target leaves completed while the dependent is unfinished", "regressed->met when the target completes again", "waiting->retracted when the declarer or an operator removes it", "met->retracted when the declarer or an operator removes it", "dead->retracted when the declarer or an operator removes it", "regressed->retracted when the declarer or an operator removes it", "retracted->waiting when the dependency is declared again", "dead->waiting when the target is reopened"],
		store: "postgres:loop_dependency_edges",
		derived: ["dragonfly:loop_dependency_hold"],
		idempotencyKey: "graphId + nodeId + onGraph + onNode",
		events: ["loops.dependency.met", "loops.dependency.dead", "loops.dependency.regressed", "loops.dependency.retracted"],
		authz: "A surface granted both repositories declares; the declarer or an operator retracts; dead and regressed states notify the waiting node's claim holder.",
		degradation: "If target state cannot be read the edge keeps its state and enforce continues to hold waiting edges.",
		acceptance: [
			"Given 600 declarations, when the first dependency is evaluated, then it still holds its node.",
			"Given the target reopening while the dependent claim is granted, when the sweep runs, then the edge is regressed and the holder is told once.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-LOOPS-14",
		surface: "loops",
		name: "Staged conformance corpus rollout",
		problem: "Registering a newer corpus makes every pinned table corpus-stale at once, so under enforce all bound repositories are refused claims until an operator republishes each table by hand.",
		types: ["LoopCertification"],
		states: ["due", "evaluating", "certified", "failed", "expired"],
		transitions: ["due->evaluating when the sweep submits the pinned artefact against the new corpus", "evaluating->certified when the stored verdict passes", "evaluating->failed when the stored verdict fails", "due->expired when the grace period ends without a verdict", "failed->evaluating when a new table version is pinned"],
		store: "postgres:loop_certifications",
		derived: [],
		idempotencyKey: "project + tableName + pinDigest + corpusVersion",
		events: ["loops.certification.due", "loops.certification.certified", "loops.certification.failed", "loops.certification.expired"],
		authz: "The server evaluates stored pins; operators set the grace period; during grace the claim gate honours the previous passing verdict.",
		degradation: "If the evaluator or registry is unreadable the record stays due and the gate keeps its current fail-closed rule once grace ends.",
		acceptance: [
			"Given a new corpus and a table that still passes, when the sweep runs, then claims never see corpus-stale.",
			"Given two instances evaluating one pin, when both finish, then one certification holds one verdict id.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-LOOPS-15",
		surface: "loops",
		name: "Time-boxed FSM conformance waiver",
		problem: "The only ways past a fsm-contract-not-conformant claim refusal are turning enforcement off for every repository or editing the environment bindings and restarting.",
		types: ["LoopConformanceWaiver"],
		states: ["requested", "granted", "denied", "expired", "revoked"],
		transitions: ["requested->granted when an operator approves and the table is still not conformant", "requested->denied when an operator declines", "requested->expired when nobody rules before the request deadline", "granted->expired when the expiry passes", "granted->revoked when an operator withdraws it or the pin digest changes", "denied->requested when it is requested again", "expired->requested when it is requested again", "revoked->requested when it is requested again"],
		store: "postgres:loop_conformance_waivers",
		derived: ["dragonfly:loop_waiver"],
		idempotencyKey: "repo + refusedStatus + pinDigest",
		events: ["loops.waiver.requested", "loops.waiver.granted", "loops.waiver.denied", "loops.waiver.expired", "loops.waiver.revoked"],
		authz: "Any granted surface requests; only an operator grants or revokes; each claim admitted by a waiver carries its id.",
		degradation: "If waivers cannot be read the gate refuses as it does today.",
		acceptance: [
			"Given a granted waiver for one repository, when a claim runs there, then it proceeds with an advisory and other repositories stay gated.",
			"Given expiry and a claim at the same instant, when the claim checks, then an expired waiver admits nothing.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-LOOPS-16",
		surface: "loops",
		name: "Runtime adherence to the pinned FSM table",
		problem: "Conformance proves only that a submitted table passes the corpus, and nothing checks that a loop's recorded transitions follow that pinned table.",
		types: ["LoopTableDrift"],
		states: ["detected", "confirmed", "table_updated", "dismissed"],
		transitions: ["detected->confirmed when the pinned artefact still has no such transition on recheck", "detected->dismissed when a state mapping of the contract makes the step legal", "confirmed->table_updated when a newer passing pin allows the step", "confirmed->dismissed when an operator records the step as out of the table's scope"],
		store: "postgres:loop_table_drifts",
		derived: [],
		idempotencyKey: "graphId + transition event id + pinDigest",
		events: ["loops.table_drift.detected", "loops.table_drift.confirmed", "loops.table_drift.resolved", "loops.table_drift.dismissed"],
		authz: "The server checks graphs of bound repositories; granted surfaces read; only an operator dismisses.",
		degradation: "An unpinned or unreadable table yields no verdict and is counted as unchecked.",
		acceptance: [
			"Given a pinned table with no edge from review to queued, when a bound loop records one, then drift is detected with the pin digest.",
			"Given a re-pin while the event is being checked, when the sweep reruns, then the record is judged against the pin current at confirmation and names it.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-LOOPS-17",
		surface: "loops",
		name: "Verified outcome write-back obligation",
		problem: "Write-back is declared a required ship checklist item in code that nothing calls, so phases merge after repeated rework and leave no lesson.",
		types: ["LoopWritebackObligation"],
		states: ["owed", "written", "overdue", "waived"],
		transitions: ["owed->written when a redacted lesson event referencing the graph and node is stored", "owed->overdue when the due time passes with no lesson", "overdue->written when the lesson arrives late", "owed->waived when a peer or operator records why no lesson is needed", "overdue->waived when a peer or operator records why no lesson is needed"],
		store: "postgres:loop_writeback_obligations",
		derived: ["timescale:loop_writeback_age"],
		idempotencyKey: "graphId + nodeId + merged event id",
		events: ["loops.writeback.owed", "loops.writeback.written", "loops.writeback.overdue", "loops.writeback.waived"],
		authz: "The server opens obligations from merge transitions of reworked nodes; the node's surface writes; only a peer or operator waives.",
		degradation: "A lesson that the memory plane cannot yet bank still counts once its ledger event is stored.",
		acceptance: [
			"Given a node merged after two reworks, when no lesson arrives by the due time, then it is overdue and listed for its surface.",
			"Given the lesson and the waiver racing, when both apply, then exactly one outcome is recorded.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
] as const satisfies readonly FeatureSpec<LoopsTypes>[];
