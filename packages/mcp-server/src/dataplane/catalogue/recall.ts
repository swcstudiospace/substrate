/** Recall surface of the Continuum data plane catalogue: served answers, recall quality, the embedding planes and Nexus cognition. */
import type { FeatureSpec } from "./spec.ts";

export interface RecallServedSet {
	readonly recallId: string;
	readonly caller: string;
	readonly queryDigest: string;
	readonly intent: string;
	readonly items: readonly { key: string; entryId?: string; contentDigest: string; ranks: Readonly<Record<string, number>> }[];
	readonly servedAt: string;
}
export interface RecallItemVerdict {
	readonly recallId: string;
	readonly itemKey: string;
	readonly entryId?: string;
	readonly outcome: "used" | "helpful" | "ignored" | "contradicted";
	readonly verdictBy: string;
}
export interface RecallGoldenQuestion {
	readonly questionId: string;
	readonly query: string;
	readonly intent: string;
	readonly expected: Readonly<Record<string, readonly string[]>>;
	readonly scope: string;
}
export interface RecallGoldenProposal {
	readonly questionId: string;
	readonly supportingRecallIds: readonly string[];
	readonly distinctCallers: number;
	readonly curatedBy?: string;
}
export interface RecallGoldenRun {
	readonly runId: string;
	readonly setDigest: string;
	readonly perPlane: readonly { plane: string; hits: number; expected: number; answered: number }[];
	readonly skippedPlanes: readonly string[];
	readonly ranAt: string;
}
export interface RecallRegressionEpisode {
	readonly questionId: string;
	readonly plane: string;
	readonly missingIds: readonly string[];
	readonly firstRunId: string;
	readonly lastRunId: string;
}
export interface RecallMixCandidate {
	readonly intent: string;
	readonly weights: Readonly<Record<string, number>>;
	readonly baseline: Readonly<Record<string, number>>;
	readonly windowStart: string;
	readonly windowEnd: string;
}
export interface RecallMixEvidence {
	readonly judged: number;
	readonly baselineHitRate: number;
	readonly candidateHitRate: number;
	readonly topChanged: number;
	readonly goldenRegressions: number;
}
export interface RecallWeightCheckpoint {
	readonly intent: string;
	readonly arms: readonly { source: string; alpha: number; beta: number }[];
	readonly verdictHighWater: string;
	readonly takenAt: string;
}
export interface RecallWeightRevert {
	readonly intent: string;
	readonly checkpointKey: string;
	readonly excludedWriters: readonly string[];
	readonly reason: string;
}
export interface RecallFollowUpPrediction {
	readonly lane: string;
	readonly intent: string;
	readonly queryDigest: string;
	readonly query: string;
	readonly observedTransitions: number;
}
export interface RecallWarmResult {
	readonly cacheKey: string;
	readonly epoch: number;
	readonly warmedAt: string;
	readonly consumedAt?: string;
}
export interface RecallWarmFallback {
	readonly surface: string;
	readonly repo: string;
	readonly bank: string;
	readonly snapshotAt: string;
	readonly lineDigests: readonly string[];
}
export interface RecallFallbackServe {
	readonly briefId: string;
	readonly liveOutcome: "cold" | "dropped_by_cap" | "error";
	readonly ageSeconds: number;
}
export interface RecallPhasePack {
	readonly graphId: string;
	readonly nodeId: string;
	readonly phase: "discuss" | "plan";
	readonly kind: string;
	readonly sourceDigest: string;
}
export interface RecallPhasePackItem {
	readonly source: "prior-node" | "lesson" | "failure-pattern";
	readonly ref: string;
	readonly text: string;
	readonly similarity?: number;
}
export interface RecallVisibilityProbe {
	readonly plane: "index" | "hindsight" | "anda";
	readonly sentinelId: string;
	readonly writtenAt: string;
	readonly visibleAt?: string;
}
export interface RecallPlaneLag {
	readonly plane: string;
	readonly lagMs: number;
	readonly samples: number;
	readonly measuredAt: string;
}
export interface RecallEmbeddingBaseline {
	readonly model: string;
	readonly dim: number;
	readonly sentinelDigest: string;
	readonly vectors: readonly string[];
	readonly pinnedAt: string;
}
export interface RecallEmbeddingCheck {
	readonly plane: string;
	readonly minCosine: number;
	readonly meanCosine: number;
	readonly checkedAt: string;
}
export interface RecallPlaneParity {
	readonly primary: string;
	readonly peer: string;
	readonly fixturesDigest: string;
	readonly comparable: number;
	readonly minCosine: number;
	readonly tolerance: number;
}
export interface RecallPlaneQuarantine {
	readonly plane: string;
	readonly since: string;
	readonly releaseEvidence?: string;
}
export interface RecallVectorGeneration {
	readonly model: string;
	readonly generation: number;
	readonly reason: string;
	readonly faultFrom: string;
	readonly raisedBy: string;
}
export interface RecallVectorPurgeProof {
	readonly generation: number;
	readonly sentinelsRecomputed: number;
	readonly semanticCacheCleared: boolean;
	readonly verifiedAt: string;
}
export interface RecallDeferredDecision {
	readonly decisionKey: string;
	readonly payloadDigest: string;
	readonly salience: number;
	readonly deferredReason: "no-submitter" | "submit-failed" | "outcome-unknown";
}
export interface RecallDecisionSettlement {
	readonly decisionKey: string;
	readonly memo: string;
	readonly signature?: string;
	readonly checkedAt: string;
}
export interface RecallNexusCapability {
	readonly operation: string;
	readonly space: string;
	readonly serverVersion: string;
	readonly lastReason?: string;
}
export interface RecallWireFixture {
	readonly operation: string;
	readonly requestDigest: string;
	readonly expectedShape: string;
}
export interface RecallAttentionItem {
	readonly elementId: string;
	readonly space: string;
	readonly kind: "commitment" | "watch";
	readonly summary: string;
	readonly dueAt?: string;
}
export interface RecallAttentionAck {
	readonly elementId: string;
	readonly by: string;
	readonly disposition: "done" | "snoozed" | "dismissed";
	readonly until?: string;
}
export interface RecallReverification {
	readonly memoryId: string;
	readonly writer: string;
	readonly scope: string;
	readonly dueSince: string;
	readonly holder?: string;
	readonly leaseUntil?: string;
}
export interface RecallReverificationVerdict {
	readonly memoryId: string;
	readonly outcome: "holds" | "no-longer-holds";
	readonly by: string;
	readonly evidenceRef: string;
	readonly nextReverifyAfter?: string;
}
export interface RecallReinforcement {
	readonly memoryId: string;
	readonly writer: string;
	readonly kind: string;
	readonly decayFactor: number;
	readonly utility: number;
	readonly scheduledAt: string;
}
export interface RecallReinforcementOutcome {
	readonly memoryId: string;
	readonly briefId?: string;
	readonly recallId?: string;
	readonly reaffirmedAt?: string;
	readonly dismissedBy?: string;
}

export interface RecallTypes {
	RecallServedSet: RecallServedSet;
	RecallItemVerdict: RecallItemVerdict;
	RecallGoldenQuestion: RecallGoldenQuestion;
	RecallGoldenProposal: RecallGoldenProposal;
	RecallGoldenRun: RecallGoldenRun;
	RecallRegressionEpisode: RecallRegressionEpisode;
	RecallMixCandidate: RecallMixCandidate;
	RecallMixEvidence: RecallMixEvidence;
	RecallWeightCheckpoint: RecallWeightCheckpoint;
	RecallWeightRevert: RecallWeightRevert;
	RecallFollowUpPrediction: RecallFollowUpPrediction;
	RecallWarmResult: RecallWarmResult;
	RecallWarmFallback: RecallWarmFallback;
	RecallFallbackServe: RecallFallbackServe;
	RecallPhasePack: RecallPhasePack;
	RecallPhasePackItem: RecallPhasePackItem;
	RecallVisibilityProbe: RecallVisibilityProbe;
	RecallPlaneLag: RecallPlaneLag;
	RecallEmbeddingBaseline: RecallEmbeddingBaseline;
	RecallEmbeddingCheck: RecallEmbeddingCheck;
	RecallPlaneParity: RecallPlaneParity;
	RecallPlaneQuarantine: RecallPlaneQuarantine;
	RecallVectorGeneration: RecallVectorGeneration;
	RecallVectorPurgeProof: RecallVectorPurgeProof;
	RecallDeferredDecision: RecallDeferredDecision;
	RecallDecisionSettlement: RecallDecisionSettlement;
	RecallNexusCapability: RecallNexusCapability;
	RecallWireFixture: RecallWireFixture;
	RecallAttentionItem: RecallAttentionItem;
	RecallAttentionAck: RecallAttentionAck;
	RecallReverification: RecallReverification;
	RecallReverificationVerdict: RecallReverificationVerdict;
	RecallReinforcement: RecallReinforcement;
	RecallReinforcementOutcome: RecallReinforcementOutcome;
}

export const RECALL_FEATURES = [
	{
		id: "CF-RECALL-01",
		surface: "recall",
		name: "Served-set bound recall verdicts",
		problem: "An issued recall stores only its id and caller, so a verdict is accepted for an item that recall never served and then moves source weights and decay, while verdicts on derived hits are never tied to a memory entry.",
		types: ["RecallServedSet", "RecallItemVerdict"],
		states: ["issued", "judged", "sealed"],
		transitions: [
			"issued->judged when a verdict names an item key in the stored served set and comes from the caller it was served to",
			"judged->judged when a further served item receives its first verdict",
			"issued->sealed when the verdict window passes with no verdict",
			"judged->sealed when the verdict window passes",
		],
		store: "postgres:recall_served_sets",
		derived: ["dragonfly:recall:served:{recallId}"],
		idempotencyKey: "recallId; one verdict per recallId + item key",
		events: ["recall.served.recorded", "recall.verdict.accepted", "recall.verdict.refused"],
		authz: "The server records the served set; only the surface it was served to (owner) may judge it; operators may read.",
		degradation: "If the set cannot be stored the recall is still served and marked unjudgeable; a verdict for it is refused, never accepted unchecked.",
		acceptance: [
			"Given a recall served items A and B, when a verdict names item C, then it is refused and no bandit arm or kind utility changes.",
			"Given a derived hit that carries an entry id, when it is judged helpful, then the verdict counts towards that entry's memory kind.",
			"Given two identical verdicts race, when both commit, then one is counted.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-RECALL-02",
		surface: "recall",
		name: "Golden question curation from judged recalls",
		problem: "The standing golden recall set ships empty and the canary only reads a hand-written file, so recall quality is unmeasured unless an operator invents expected ids.",
		types: ["RecallGoldenProposal", "RecallGoldenQuestion"],
		states: ["proposed", "approved", "stale", "retired"],
		transitions: [
			"proposed->approved when a peer approves and every expected id is returned by its plane on a live read",
			"approved->stale when an expected id is forgotten or superseded in the index",
			"stale->approved when replacement ids pass the live read",
			"proposed->retired when a curator rejects it",
			"stale->retired when no replacement exists",
			"approved->retired when withdrawn",
		],
		store: "postgres:recall_golden_questions",
		derived: [],
		idempotencyKey: "query digest + scope",
		events: ["recall.golden.proposed", "recall.golden.approved", "recall.golden.stale", "recall.golden.retired"],
		authz: "Any surface may propose from its own judged recalls; a peer or operator approves; the text is redacted before storage.",
		degradation: "A plane that cannot be read leaves the proposal unapproved; approved questions are kept.",
		acceptance: [
			"Given two distinct callers judged the same item helpful for one query, when proposals are swept, then one proposal exists with both recall ids.",
			"Given an expected id is forgotten, when the sweep runs, then the question is stale and no run scores it as a regression.",
			"Given the proposer approves their own question, when submitted, then it is refused.",
		],
		dependsOn: ["CF-RECALL-01"],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-RECALL-03",
		surface: "recall",
		name: "Golden recall regression episodes",
		problem: "A golden or canary run prints a report or fires a broadcast and keeps nothing, the governed index is never judged, and a regression has no open, acknowledged or resolved state.",
		types: ["RecallGoldenRun", "RecallRegressionEpisode"],
		states: ["open", "acknowledged", "resolved", "waived"],
		transitions: [
			"open->acknowledged when an owner is named",
			"open->resolved when a later run returns every missing id",
			"acknowledged->resolved when a later run returns every missing id",
			"acknowledged->waived when an operator accepts the loss with a reason",
			"resolved->open when the same question and plane regresses again",
		],
		store: "postgres:recall_regression_episodes",
		derived: ["greptime:recall.golden.hits"],
		idempotencyKey: "question id + plane for the episode; run id for a run",
		events: ["recall.golden.run_recorded", "recall.regression.opened", "recall.regression.resolved", "recall.regression.waived"],
		authz: "The server opens and resolves from run results; any surface may acknowledge; only an operator waives.",
		degradation: "A skipped or failed plane neither opens nor resolves an episode and is listed as skipped in the run.",
		acceptance: [
			"Given an approved question whose id drops out of the index top K, when a run completes, then one episode opens for the index plane.",
			"Given Hindsight is down during a run, when it completes, then its open episodes are unchanged.",
			"Given two runs overlap, when both see the same miss, then only one episode exists.",
		],
		dependsOn: ["CF-RECALL-02"],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-RECALL-04",
		surface: "recall",
		name: "Source mix trial and promotion",
		problem: "Per-intent base source weights are constants in code, varied only by a random bandit draw, and the counterfactual replay is a manual script whose report is discarded, so a named mix cannot be trialled, adopted or reverted on evidence.",
		types: ["RecallMixCandidate", "RecallMixEvidence"],
		states: ["proposed", "evaluated", "rejected", "promoted", "reverted"],
		transitions: [
			"proposed->evaluated when the replay over stored served sets has at least the minimum judged recalls",
			"evaluated->promoted when a peer approves, the candidate hit rate is above baseline and no golden regression episode is open",
			"evaluated->rejected when the hit rate does not improve",
			"promoted->reverted when a golden episode opens after promotion or an operator withdraws it",
		],
		store: "postgres:recall_mix_candidates",
		derived: ["dragonfly:recall:mix:{intent}"],
		idempotencyKey: "intent + candidate weights digest + window",
		events: ["recall.mix.evaluated", "recall.mix.promoted", "recall.mix.reverted"],
		authz: "Any surface may propose; a peer or operator promotes; only the server reverts automatically.",
		degradation: "With no readable promoted mix the built-in static mix is served; evaluation waits for the database.",
		acceptance: [
			"Given a candidate with a higher hit rate over enough judged recalls, when a peer promotes it, then the next routed search for that intent uses it.",
			"Given two candidates for one intent are promoted at once, when both commit, then one holds and the other is refused with a conflict.",
			"Given a regression after promotion, when the sweep runs, then the previous mix is restored.",
		],
		dependsOn: ["CF-RECALL-01", "CF-RECALL-03"],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-RECALL-05",
		surface: "recall",
		name: "Source weight checkpoints and rollback",
		problem: "The source bandit keeps only the latest mass per arm and any granted writer's verdicts move it, so a run of bad or hostile feedback cannot be undone.",
		types: ["RecallWeightCheckpoint", "RecallWeightRevert"],
		states: ["captured", "reverting", "applied", "superseded"],
		transitions: [
			"captured->reverting when an operator requests a revert naming this checkpoint",
			"reverting->applied when the arms rebuilt from the checkpoint plus later non-excluded verdicts are written and read back",
			"reverting->captured when the write cannot be verified",
			"captured->superseded when it falls outside the retention count",
		],
		store: "postgres:recall_weight_checkpoints",
		derived: ["dragonfly:substrate:recall-bandit:v1"],
		idempotencyKey: "intent + verdict high water",
		events: ["recall.weights.checkpointed", "recall.weights.reverted", "recall.weights.revert_failed"],
		authz: "The server captures; only an operator reverts or excludes a writer.",
		degradation: "With Dragonfly down the revert stays unapplied and the static mix is served; checkpoints are unaffected.",
		acceptance: [
			"Given one writer's verdicts skewed an intent, when reverted with that writer excluded, then the arms equal the checkpoint plus every other writer's later verdicts.",
			"Given a verdict lands during a revert, when the revert applies, then that verdict is counted exactly once.",
		],
		dependsOn: ["CF-RECALL-01"],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-RECALL-06",
		surface: "recall",
		name: "Predicted follow-up cache warming",
		problem: "Recall prefetch publishes predicted follow-up queries on a subject that nothing consumes, so the predictions never warm a cache and their accuracy is unknown.",
		types: ["RecallFollowUpPrediction", "RecallWarmResult"],
		states: ["predicted", "warmed", "consumed", "expired"],
		transitions: [
			"predicted->warmed when the server runs the query under the predicting caller's grants and stores it in the recall cache",
			"warmed->consumed when a later search by that caller hits the stored cache key at the same epoch",
			"warmed->expired when the cache entry lapses or a memory write bumps the epoch",
			"predicted->expired when the warm budget does not admit it in time",
		],
		store: "postgres:recall_warm_predictions",
		derived: ["dragonfly:recall-prefetch", "greptime:recall.prefetch.hit_rate"],
		idempotencyKey: "caller + intent + query digest + epoch",
		events: ["recall.prefetch.warmed", "recall.prefetch.consumed", "recall.prefetch.expired"],
		authz: "Server only; a warmed entry is readable only by the caller and scope it was computed for.",
		degradation: "With Dragonfly down nothing is predicted or warmed; with a recall plane degraded the partial answer is not cached.",
		acceptance: [
			"Given query B usually follows query A, when A is searched, then B is warmed and a following B is served from cache.",
			"Given a memory write lands between warming and use, when B is searched, then the warmed entry is not served.",
			"Given the hit rate stays below the floor, when predictions are swept, then warming for that lane stops.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-RECALL-07",
		surface: "recall",
		name: "Warm snapshot fallback for missed brief recall",
		problem: "The prefetcher keeps a warm recall snapshot per surface and repository that the brief's recall section never reads, so a brief for which no bank answers within the cap carries no recall at all.",
		types: ["RecallWarmFallback", "RecallFallbackServe"],
		states: ["held", "serving", "refused", "expired"],
		transitions: [
			"held->serving when the live recall returned nothing within the cap and the snapshot is within its TTL",
			"serving->held when a later live recall succeeds",
			"held->refused when a line's source entry is forgotten or the forgotten check cannot run",
			"refused->held when a newer snapshot passes the check",
			"held->expired when older than twice the TTL",
			"serving->expired when older than twice the TTL",
		],
		store: "postgres:recall_warm_fallbacks",
		derived: ["dragonfly:recall-snapshot"],
		idempotencyKey: "surface + repo + snapshot instant",
		events: ["recall.fallback.served", "recall.fallback.refused"],
		authz: "Server only; lines are restricted to the surface's own bank and the repository of the brief.",
		degradation: "Fails closed: if forgotten entries cannot be checked no fallback line is served.",
		acceptance: [
			"Given the live fan-out times out and a fresh snapshot exists, when the brief is composed, then it carries the snapshot lines labelled with their age.",
			"Given a snapshot line was forgotten after prefetch, when composing, then the fallback is refused.",
			"Given no snapshot, when composing, then the brief is served without a recall section.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-RECALL-08",
		surface: "recall",
		name: "Phase recall packs from recorded node outcomes",
		problem: "The discuss and plan recall pack and its brief section have no production sources or caller, so prior similar nodes, lessons and failure patterns never reach a node before it is planned.",
		types: ["RecallPhasePack", "RecallPhasePackItem"],
		states: ["assembling", "ready", "delivered", "stale"],
		transitions: [
			"assembling->ready when prior nodes, lessons and failure patterns have been read from the graph and ledger",
			"ready->delivered when a brief for the claiming session includes it",
			"ready->stale when a new completion or lesson changes the source digest",
			"delivered->stale when the source digest changes",
			"stale->assembling when the next brief asks for the node",
		],
		store: "postgres:recall_phase_packs",
		derived: [],
		idempotencyKey: "graph + node + phase + source digest",
		events: ["recall.pack.built", "recall.pack.delivered", "recall.pack.stale"],
		authz: "Any surface may read a pack for a node it can see; repository scope applies; only the server builds.",
		degradation: "A source that cannot be read is named in the pack and the pack is labelled partial; an empty history yields a zero-count pack.",
		acceptance: [
			"Given a completed node with a similar title and a recorded failure, when a new node is briefed for planning, then both appear with their refs.",
			"Given the failure source is down, when building, then the pack names it rather than reporting zero failures.",
			"Given a completion lands while assembling, when the sweep runs, then the pack is rebuilt.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-RECALL-09",
		surface: "recall",
		name: "Measured memory plane visibility lag",
		problem: "Recall staleness down-weighting receives a lag only for the document planes, so a Hindsight or Nexus write that is not yet recallable is ranked as if the plane were current.",
		types: ["RecallVisibilityProbe", "RecallPlaneLag"],
		states: ["written", "visible", "overdue", "cleared"],
		transitions: [
			"written->visible when the plane's recall returns the sentinel",
			"written->overdue when the lag budget passes without it",
			"overdue->visible when a later read returns it",
			"visible->cleared when the sentinel is forgotten in that plane",
			"overdue->cleared when the sentinel is forgotten in that plane",
		],
		store: "postgres:recall_visibility_probes",
		derived: ["greptime:recall.plane.lag_ms"],
		idempotencyKey: "plane + probe window",
		events: ["recall.probe.visible", "recall.probe.overdue"],
		authz: "Server only; sentinels live in a dedicated scope that no caller's recall reads.",
		degradation: "A plane that refuses the sentinel write records no sample; with no sample no lag is assumed.",
		acceptance: [
			"Given Hindsight retains slowly, when the probe is overdue, then composition receives a Hindsight lag and flags its hits stale past the threshold.",
			"Given the plane is unreachable at write time, when probing, then no lag figure is produced.",
			"Given a sentinel, when an agent searches, then it is never returned.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-RECALL-10",
		surface: "recall",
		name: "Persisted embedding fingerprint baseline",
		problem: "Embedding drift baselines live in process memory and are relearned after a restart, so a changed model build under the same name and width is absorbed as the new normal.",
		types: ["RecallEmbeddingBaseline", "RecallEmbeddingCheck"],
		states: ["learning", "pinned", "drifted", "retired"],
		transitions: [
			"learning->pinned when two successive embeddings of the sentinel texts agree",
			"pinned->drifted when any sentinel cosine falls below tolerance",
			"drifted->pinned when the sentinels match the baseline again",
			"drifted->retired when an operator accepts the new model and a new baseline is learned",
			"pinned->retired when the configured model changes",
		],
		store: "postgres:recall_embedding_baselines",
		derived: ["greptime:recall.embedding.cosine"],
		idempotencyKey: "model + dim + sentinel digest",
		events: ["recall.embedding.pinned", "recall.embedding.drifted", "recall.embedding.retired"],
		authz: "Server only for checks; only an operator accepts a new model.",
		degradation: "With TEI down the last verdict stands and its age is reported; no baseline is learned from a failed call.",
		acceptance: [
			"Given a pinned baseline, when the server restarts onto a model with altered weights, then the first check reports drift.",
			"Given a transient TEI timeout, when checking, then the state does not change.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-RECALL-11",
		surface: "recall",
		name: "Standby embedding parity quarantine",
		problem: "The router admits the standby plane on model name and width alone and numeric parity is a hand-run report, so a diverging standby can serve vectors that do not compare with the stored ones.",
		types: ["RecallPlaneParity", "RecallPlaneQuarantine"],
		states: ["unverified", "admitted", "quarantined"],
		transitions: [
			"unverified->admitted when every fixture embeds on both planes with cosine at or above tolerance",
			"unverified->quarantined when a fixture is below tolerance",
			"admitted->quarantined when a periodic check is below tolerance",
			"admitted->unverified when the verdict is older than its validity",
			"quarantined->unverified when an operator requests a recheck",
		],
		store: "postgres:recall_plane_parity",
		derived: [],
		idempotencyKey: "primary + peer + fixtures digest",
		events: ["recall.plane.admitted", "recall.plane.quarantined"],
		authz: "The server checks and quarantines; only an operator releases.",
		degradation: "If either plane is down the previous verdict stands until it expires; a never-verified peer is not used for spillover.",
		acceptance: [
			"Given a standby with the right name and width but different weights, when checked, then it is quarantined and the router stops selecting it.",
			"Given the primary is down and the peer is unverified, when embedding, then the call fails closed rather than mixing vectors.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-RECALL-12",
		surface: "recall",
		name: "Vector cache generation purge after a plane fault",
		problem: "Cached embeddings are keyed by model and text only and do not record their origin, so vectors produced during a faulty period keep being served until their TTL.",
		types: ["RecallVectorGeneration", "RecallVectorPurgeProof"],
		states: ["raised", "active", "verified", "superseded"],
		transitions: [
			"raised->active when the cache key generation has been switched and the semantic cache cleared",
			"active->verified when recomputed sentinel vectors match the pinned baseline",
			"active->superseded when a newer generation is raised",
			"verified->superseded when a newer generation is raised",
		],
		store: "postgres:recall_vector_generations",
		derived: ["dragonfly:substrate:v1:emb"],
		idempotencyKey: "model + generation",
		events: ["recall.vectors.generation_raised", "recall.vectors.verified"],
		authz: "An operator raises; the server raises automatically on fingerprint drift or plane quarantine.",
		degradation: "If the generation cannot be read the embedding cache is bypassed rather than read.",
		acceptance: [
			"Given a quarantined plane served some vectors, when the generation is raised, then the same text is recomputed and no earlier entry is read.",
			"Given an embed started before the switch, when it writes afterwards, then it writes under the old generation and is never read.",
		],
		dependsOn: ["CF-RECALL-10", "CF-RECALL-11"],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-RECALL-13",
		surface: "recall",
		name: "Memory reverification queue",
		problem: "An entry past its reverify_after is only labelled and counted, no code ever moves that deadline and the advised index sweep has no reverify step, so it stays marked needs reverification for ever.",
		types: ["RecallReverification", "RecallReverificationVerdict"],
		states: ["due", "claimed", "confirmed", "refuted"],
		transitions: [
			"due->claimed when a surface other than the entry's writer takes it and no other lease is live",
			"claimed->due when the lease lapses",
			"claimed->confirmed when the holder or an operator cites a ledger event or artefact that exists and is newer than the deadline, and the entry is still live",
			"claimed->refuted when the holder or an operator records that it no longer holds and a governed write supersedes or forgets the entry",
			"due->refuted when the index shows the entry superseded or forgotten",
			"claimed->refuted when the index shows the entry superseded or forgotten",
			"confirmed->due when the newly stamped deadline passes",
		],
		store: "postgres:recall_reverifications",
		derived: [],
		idempotencyKey: "memory id + reverify deadline",
		events: ["recall.reverify.due", "recall.reverify.confirmed", "recall.reverify.refuted"],
		authz: "The server opens items from the index and stamps the new deadline; a peer of the writer or an operator confirms or refutes; the writer cannot confirm its own entry.",
		degradation: "If the index cannot be read no item is opened or closed and entries keep their label.",
		acceptance: [
			"Given an entry past its deadline, when a peer confirms it with evidence, then the deadline moves forward and the next recall no longer marks it.",
			"Given the writer confirms its own entry, when submitted, then it is refused and the deadline is unchanged.",
			"Given the entry is superseded while claimed, when the holder then confirms, then it is refused and the item reads refuted.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-RECALL-14",
		surface: "recall",
		name: "Deferred decision ledger settlement",
		problem: "A decision recorded as deferred or of unknown outcome is answered as already seen forever, so it is never submitted once a submitter exists and an unknown send is never reconciled.",
		types: ["RecallDeferredDecision", "RecallDecisionSettlement"],
		states: ["deferred", "submitting", "unknown", "ledgered", "abandoned"],
		transitions: [
			"deferred->submitting when a devnet submitter is enforcing and the decision is claimed",
			"submitting->ledgered when a signature is returned",
			"submitting->unknown when the send deadline fires",
			"submitting->deferred when the send is refused before leaving",
			"unknown->ledgered when the memo is found among the signer's transactions",
			"unknown->deferred when it is absent after the blockhash validity window",
			"deferred->abandoned when an operator gives up with a reason",
		],
		store: "postgres:recall_deferred_decisions",
		derived: ["greptime:anda_decision_links"],
		idempotencyKey: "space + subject + payload digest",
		events: ["recall.decision.deferred", "recall.decision.ledgered", "recall.decision.unknown", "recall.decision.abandoned"],
		authz: "The server submits and reconciles; only an operator abandons. Devnet only.",
		degradation: "With the RPC down decisions stay deferred or unknown; an unknown one is never resent before reconciliation.",
		acceptance: [
			"Given decisions deferred while no submitter was wired, when one is enabled, then each is sent exactly once.",
			"Given a send times out but lands, when reconciled, then it is ledgered and not resent.",
			"Given two instances claim one decision, when both submit, then only one claim wins.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-RECALL-15",
		surface: "recall",
		name: "Nexus capability attestation",
		problem: "Operations the pinned Nexus cannot answer, and spaces that were never provisioned, are discovered only by repeated refusals, so the sleep job keeps asking for settlements that cannot succeed and formations burn their attempts.",
		types: ["RecallNexusCapability", "RecallWireFixture"],
		states: ["unknown", "supported", "unsupported", "unprovisioned"],
		transitions: [
			"unknown->supported when the probe returns the expected shape",
			"unknown->unsupported when it returns a bad response for a well-formed request",
			"unknown->unprovisioned when the space is refused",
			"unprovisioned->unknown when the space appears in the space list",
			"supported->unknown when the server version changes",
			"unsupported->unknown when the server version changes",
		],
		store: "postgres:recall_nexus_capabilities",
		derived: [],
		idempotencyKey: "operation + space + server version",
		events: ["recall.nexus.attested", "recall.nexus.unsupported", "recall.nexus.unprovisioned"],
		authz: "Server only; probes are read-only or dry-run; an operator may force a re-probe.",
		degradation: "An unreachable sidecar leaves every verdict unchanged; unknown operations are attempted as today.",
		acceptance: [
			"Given a Nexus without settlement counts, when attested, then the sleep job stops requesting maintenance and says why.",
			"Given an unprovisioned space, when formations wait for it, then no attempt is consumed until it is listed.",
			"Given the sidecar is upgraded, when its version changes, then every operation is probed again.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-RECALL-16",
		surface: "recall",
		name: "Spaced memory reinforcement follow-through",
		problem: "The hourly reinforcement round computes which useful memories are about to lose their rank and discards the list, so nothing is ever resurfaced and its cooldown lives only in process memory.",
		types: ["RecallReinforcement", "RecallReinforcementOutcome"],
		states: ["due", "surfaced", "reaffirmed", "dismissed", "lapsed"],
		transitions: [
			"due->surfaced when a brief for the writing surface carries the entry",
			"surfaced->reaffirmed when a later served recall of the entry is judged used or helpful",
			"surfaced->dismissed when the writing surface or an operator dismisses it",
			"due->lapsed when the decay factor falls below the floor or the entry is superseded or forgotten",
			"surfaced->lapsed when the decay factor falls below the floor or the entry is superseded or forgotten",
			"reaffirmed->due when the entry falls due again after the cooldown",
		],
		store: "postgres:recall_reinforcements",
		derived: [],
		idempotencyKey: "memory id",
		events: ["recall.reinforcement.due", "recall.reinforcement.surfaced", "recall.reinforcement.reaffirmed", "recall.reinforcement.lapsed"],
		authz: "The server schedules and surfaces; only the writing surface or an operator dismisses; decay age is measured from the last reaffirmation.",
		degradation: "Without kind utility or the index nothing is scheduled and ranking is unchanged.",
		acceptance: [
			"Given a due entry, when its writer is next briefed, then it is carried once and reads surfaced.",
			"Given the server restarts inside the cooldown, when the round runs, then the entry is not scheduled again.",
			"Given the entry is forgotten after scheduling, when the brief is composed, then it is not carried and reads lapsed.",
		],
		dependsOn: ["CF-RECALL-01"],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-RECALL-17",
		surface: "recall",
		name: "Commitment attention acknowledgement",
		problem: "Commitments and watches are delivered as steering items that refuse acknowledgement, so a finished or irrelevant one is re-presented until the Nexus condition clears on its own.",
		types: ["RecallAttentionItem", "RecallAttentionAck"],
		states: ["open", "delivered", "snoozed", "closed"],
		transitions: [
			"open->delivered when steering returns it to the owning surface",
			"delivered->snoozed when the owner sets a later time",
			"snoozed->open when that time passes",
			"delivered->closed when the owner marks it done or dismissed",
			"open->closed when the Nexus no longer lists it",
			"delivered->closed when the Nexus no longer lists it",
			"closed->open when its due time or summary changes in the Nexus",
		],
		store: "postgres:recall_attention_items",
		derived: [],
		idempotencyKey: "space + element id",
		events: ["recall.attention.delivered", "recall.attention.snoozed", "recall.attention.closed"],
		authz: "Only the owning surface or an operator may acknowledge.",
		degradation: "With the Nexus down stored open items are still listed with their age; acknowledgements are recorded and applied to later delivery.",
		acceptance: [
			"Given a due commitment, when the owner marks it done, then the next steering read omits it.",
			"Given it is snoozed, when the time passes, then it is delivered again once.",
			"Given an acknowledgement races a Nexus change of due time, when both apply, then the item is open with the new time.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
] as const satisfies readonly FeatureSpec<RecallTypes>[];
