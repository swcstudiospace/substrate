/**
 * Insights surface of the Continuum data plane catalogue: stored insight answers and findings, watches and digests,
 * and the measurements and advice the server computes but does not keep.
 */
import type { FeatureSpec } from "./spec.ts";

export interface InsightWatchSpec {
	readonly insightId: string;
	readonly args: Readonly<Record<string, string>>;
	readonly everySeconds: number;
	readonly authority: "surface" | "operator";
}
export interface InsightSnapshot {
	readonly watchKey: string;
	readonly takenAt: string;
	readonly state: "ok" | "partial" | "unavailable";
	readonly reason?: string;
	readonly rowDigests: readonly string[];
	readonly added: number;
	readonly removed: number;
	readonly changed: number;
}
export interface InsightFinding {
	readonly insightId: string;
	readonly fingerprint: string;
	readonly row: Readonly<Record<string, string | number | boolean | null>>;
	readonly firstSeenAt: string;
	readonly lastSeenAt: string;
	readonly seenCount: number;
}
export interface InsightFindingRuling {
	readonly decision: "accepted" | "dismissed";
	readonly by: string;
	readonly reason: string;
	readonly until?: string;
}
export interface InsightThresholdRule {
	readonly insightId: string;
	readonly args: Readonly<Record<string, string>>;
	readonly column: string;
	readonly comparator: "gt" | "lt" | "eq" | "rows_gt";
	readonly threshold: number;
	readonly consecutive: number;
}
export interface InsightThresholdBreach {
	readonly ruleKey: string;
	readonly matchedRows: number;
	readonly observed: number;
	readonly streak: number;
	readonly openedAt: string;
}
export interface InsightDigestSchedule {
	readonly recipient: string;
	readonly insightIds: readonly string[];
	readonly repo?: string;
	readonly everySeconds: number;
}
export interface InsightDigestEdition {
	readonly scheduleKey: string;
	readonly periodStart: string;
	readonly sections: readonly { insightId: string; added: number; removed: number; summary: string }[];
	readonly missing: readonly string[];
}
export interface InsightScan {
	readonly insightId: string;
	readonly repo?: string;
	readonly graphIds: readonly string[];
	readonly cursor: number;
	readonly requestedBy: string;
}
export interface InsightScanChunk {
	readonly scanKey: string;
	readonly index: number;
	readonly rows: readonly Readonly<Record<string, string | number | boolean | null>>[];
	readonly gaps: readonly string[];
}
export interface BriefFindingNotice {
	readonly findingKey: string;
	readonly surface: string;
	readonly repo: string;
	readonly matchedOn: readonly string[];
	readonly line: string;
}
export interface BriefFindingDelivery {
	readonly sessionId: string;
	readonly findingKeys: readonly string[];
	readonly bytes: number;
	readonly at: string;
}
export interface DurableDigestSubscription {
	readonly surface: string;
	readonly scope: string;
	readonly kinds: readonly string[];
	readonly subjectPrefix: string | null;
	readonly since: string;
}
export interface DurableSubscriptionChange {
	readonly key: string;
	readonly action: "set" | "cleared" | "suspended";
	readonly at: string;
}
export interface DigestWatermark {
	readonly surface: string;
	readonly scope: string;
	readonly deliveredThrough: string;
	readonly lastEntryId: string;
	readonly pending: number;
}
export interface DigestBatch {
	readonly surface: string;
	readonly sessionId: string;
	readonly entryIds: readonly string[];
	readonly overflow: number;
}
export interface ObjectiveDay {
	readonly objective: string;
	readonly day: string;
	readonly samples: number;
	readonly breachedSamples: number;
	readonly worstObserved: number | null;
	readonly target: number | null;
}
export interface ObjectiveAttainment {
	readonly objective: string;
	readonly windowDays: number;
	readonly attained: number | null;
	readonly daysCovered: number;
	readonly daysMissing: number;
}
export interface SourceCalibrationSample {
	readonly source: string;
	readonly feedbackEventId: string;
	readonly belief: number;
	readonly outcome: 0 | 1;
	readonly at: string;
}
export interface SourceCalibrationStanding {
	readonly source: string;
	readonly samples: number;
	readonly brier: number | null;
	readonly meanBelief: number | null;
	readonly meanOutcome: number | null;
}
export interface BankHealthSnapshot {
	readonly bank: string;
	readonly takenAt: string;
	readonly stalenessDays: number | null;
	readonly contradictionRate: number | null;
	readonly hitRate: number | null;
	readonly utility: number | null;
	readonly writeRejectionRate: number | null;
}
export interface BankHealthEpisode {
	readonly bank: string;
	readonly signals: readonly string[];
	readonly since: string;
}
export interface ObjectiveOwner {
	readonly objective: string;
	readonly owner: string;
	readonly proposedBy: string;
	readonly reviewBy: string;
}
export interface ObjectiveOwnerGap {
	readonly objective: string;
	readonly unownedSince: string;
}
export interface RollupRefreshRun {
	readonly layer: "ledger" | "index" | "cache";
	readonly bucketStart: string;
	readonly rowCount: number | null;
	readonly failure: string | null;
}
export interface RollupLayerCursor {
	readonly layer: "ledger" | "index" | "cache";
	readonly newestBucket: string | null;
	readonly refreshedAt: string | null;
}
export interface FabricSuggestionRecord {
	readonly suggestionId: string;
	readonly resource: string;
	readonly evidence: string;
	readonly severity: string;
	readonly firstSeenAt: string;
	readonly lastSeenAt: string;
}
export interface FabricSuggestionRuling {
	readonly by: string;
	readonly reason: string;
	readonly until: string | null;
}
export interface CacheClassSample {
	readonly keyClass: string;
	readonly windowStart: string;
	readonly hits: number;
	readonly misses: number;
}
export interface CacheClassEpisode {
	readonly keyClass: string;
	readonly floor: number;
	readonly since: string;
}
export interface UnregisteredAction {
	readonly surface: string;
	readonly kind: string;
	readonly action: string;
	readonly count: number;
	readonly firstSeenAt: string;
}
export interface UnregisteredActionRuling {
	readonly by: string;
	readonly reason: string;
}

export interface InsightsTypes {
	InsightWatchSpec: InsightWatchSpec;
	InsightSnapshot: InsightSnapshot;
	InsightFinding: InsightFinding;
	InsightFindingRuling: InsightFindingRuling;
	InsightThresholdRule: InsightThresholdRule;
	InsightThresholdBreach: InsightThresholdBreach;
	InsightDigestSchedule: InsightDigestSchedule;
	InsightDigestEdition: InsightDigestEdition;
	InsightScan: InsightScan;
	InsightScanChunk: InsightScanChunk;
	BriefFindingNotice: BriefFindingNotice;
	BriefFindingDelivery: BriefFindingDelivery;
	DurableDigestSubscription: DurableDigestSubscription;
	DurableSubscriptionChange: DurableSubscriptionChange;
	DigestWatermark: DigestWatermark;
	DigestBatch: DigestBatch;
	ObjectiveDay: ObjectiveDay;
	ObjectiveAttainment: ObjectiveAttainment;
	SourceCalibrationSample: SourceCalibrationSample;
	SourceCalibrationStanding: SourceCalibrationStanding;
	BankHealthSnapshot: BankHealthSnapshot;
	BankHealthEpisode: BankHealthEpisode;
	ObjectiveOwner: ObjectiveOwner;
	ObjectiveOwnerGap: ObjectiveOwnerGap;
	RollupRefreshRun: RollupRefreshRun;
	RollupLayerCursor: RollupLayerCursor;
	FabricSuggestionRecord: FabricSuggestionRecord;
	FabricSuggestionRuling: FabricSuggestionRuling;
	CacheClassSample: CacheClassSample;
	CacheClassEpisode: CacheClassEpisode;
	UnregisteredAction: UnregisteredAction;
	UnregisteredActionRuling: UnregisteredActionRuling;

}

export const INSIGHTS_FEATURES = [
	{
		id: "CF-INSIGHTS-01",
		surface: "insights",
		name: "Insight Snapshot History",
		problem: "An insight is computed on request and thrown away, so nobody can ask what it answered yesterday or what changed since.",
		types: ["InsightWatchSpec", "InsightSnapshot"],
		states: ["active", "capturing", "degraded", "retired"],
		transitions: ["active->capturing when the watch interval has elapsed since its last capture", "capturing->active when the registry answers ok or partial and the row digests are stored", "capturing->degraded when the registry answers unavailable or the run fails", "degraded->capturing when the next interval elapses", "active->retired when the owner or an operator retires the watch", "degraded->retired when the owner or an operator retires the watch"],
		store: "timescale:insight_snapshots",
		derived: [],
		idempotencyKey: "owner surface + insight id + canonical args",
		events: ["insights.snapshot.captured", "insights.snapshot.unavailable"],
		authz: "A surface watches only insights it may run; the capture runs under the owner's surface and grants, re-checked each time, and only the owner or an operator reads the history.",
		degradation: "An unavailable run keeps the previous rows as the comparison base and records the reason; it is never read as an empty answer.",
		acceptance: [
			"Given two captures with one row added between them, when the diff is queried, then exactly that row is reported as added.",
			"Given a source that is down, when the capture runs, then the watch is degraded and no row is reported as removed.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-INSIGHTS-02",
		surface: "insights",
		name: "Insight Finding Lifecycle",
		problem: "Insight rows are stateless, so a reader cannot dismiss a known one, and the same finding is re-read as new on every run.",
		types: ["InsightFinding", "InsightFindingRuling"],
		states: ["open", "accepted", "dismissed", "resolved"],
		transitions: ["open->accepted when a surface takes ownership of the finding", "open->dismissed when an operator or the watch owner records a reason", "accepted->resolved when a complete snapshot no longer holds the fingerprint", "open->resolved when a complete snapshot no longer holds the fingerprint", "resolved->open when a later snapshot holds the fingerprint again", "dismissed->open when the dismissal has expired and the fingerprint is still present"],
		store: "postgres:insight_findings",
		derived: [],
		idempotencyKey: "watch key + row fingerprint over the insight's identifying columns",
		events: ["insights.finding.opened", "insights.finding.accepted", "insights.finding.dismissed", "insights.finding.resolved"],
		authz: "Whoever may read the snapshot may accept a finding; dismissal needs the watch owner or an operator, and only the server resolves or reopens.",
		degradation: "A partial or unavailable snapshot resolves nothing.",
		acceptance: [
			"Given a dismissed finding still present, when the next snapshot is taken, then it stays dismissed and is not reported as new.",
			"Given a partial snapshot that omits an accepted finding's row, when findings are reconciled, then the finding stays accepted.",
		],
		dependsOn: ["CF-INSIGHTS-01"],
		phase: 166,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-INSIGHTS-03",
		surface: "insights",
		name: "Insight Threshold Watch",
		problem: "Insights are pull only, so a bad value such as uncovered anchor hours or dead letters is seen only if someone happens to run the report.",
		types: ["InsightThresholdRule", "InsightThresholdBreach"],
		states: ["armed", "pending", "firing", "unknown", "retired"],
		transitions: ["armed->pending when a snapshot satisfies the comparator", "pending->firing when the required number of consecutive snapshots satisfy it", "pending->armed when a complete snapshot no longer satisfies it", "firing->armed when a complete snapshot no longer satisfies it", "armed->unknown when the column is absent or the insight is unavailable", "unknown->armed when a later snapshot can be evaluated", "armed->retired when the owner or an operator retires the rule"],
		store: "postgres:insight_threshold_rules",
		derived: [],
		idempotencyKey: "owner surface + insight id + args + column + comparator + threshold",
		events: ["insights.threshold.fired", "insights.threshold.cleared", "insights.threshold.unevaluable"],
		authz: "A rule is created by a surface that may run the insight and changed only by it or an operator.",
		degradation: "A rule that cannot be evaluated is unknown, never cleared; a firing rule that loses its source stays firing.",
		acceptance: [
			"Given a rule needing two consecutive breaches, when only one snapshot breaches, then nothing fires.",
			"Given a firing rule, when the insight turns unavailable, then no cleared event is emitted.",
		],
		dependsOn: ["CF-INSIGHTS-01"],
		phase: 166,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-INSIGHTS-04",
		surface: "insights",
		name: "Scheduled Insight Digest",
		problem: "Nothing composes or delivers insights on a schedule, so a weekly view of what worsened means running each report by hand and comparing from memory.",
		types: ["InsightDigestSchedule", "InsightDigestEdition"],
		states: ["scheduled", "composing", "ready", "read", "failed"],
		transitions: ["scheduled->composing when the period has ended", "composing->ready when at least one section was composed from stored snapshots", "composing->failed when no listed insight has a snapshot in the period", "ready->read when the recipient surface fetches the edition", "ready->scheduled when the next period ends unread", "read->scheduled when the next period opens", "failed->scheduled when the next period opens"],
		store: "postgres:insight_digests",
		derived: [],
		idempotencyKey: "recipient surface + insight set + repo + period start",
		events: ["insights.digest.ready", "insights.digest.read", "insights.digest.failed"],
		authz: "A surface schedules digests for itself; an operator may schedule for any surface; each section is composed only if the recipient may run that insight.",
		degradation: "Missing insights are named in the edition; an edition is never presented as complete when a section is absent.",
		acceptance: [
			"Given two snapshots in a period, when the digest composes, then each section reports rows added and removed between them.",
			"Given two server processes reach the period end together, when both compose, then one edition exists.",
		],
		dependsOn: ["CF-INSIGHTS-01"],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-INSIGHTS-05",
		surface: "insights",
		name: "Resumable Full-Estate Insight Scan",
		problem: "Per-loop insights fold at most 15 graphs within a 15 second run, so on a larger estate they can only ever answer partial.",
		types: ["InsightScan", "InsightScanChunk"],
		states: ["queued", "scanning", "complete", "incomplete", "cancelled"],
		transitions: ["queued->scanning when the graph list is fixed under the requester's grants", "scanning->scanning when the next chunk of graphs is stored", "scanning->complete when the cursor passes the last graph with no gap", "scanning->incomplete when the retry budget of a chunk is spent", "incomplete->scanning when the requester retries the failed chunks", "queued->cancelled when the requester or an operator cancels", "scanning->cancelled when the requester or an operator cancels"],
		store: "postgres:insight_scans",
		derived: [],
		idempotencyKey: "requester surface + insight id + repo + requested day",
		events: ["insights.scan.completed", "insights.scan.incomplete"],
		authz: "The requester needs the insight's authority; grants are re-checked per chunk and only the requester or an operator reads rows.",
		degradation: "A failed chunk is recorded as a gap and the rest of the scan continues; the result is never labelled complete with a gap.",
		acceptance: [
			"Given 40 granted graphs, when a loop-cost scan finishes, then 40 rows are stored and no capped-at gap is reported.",
			"Given a restart halfway, when the sweep resumes, then no graph is folded twice.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-INSIGHTS-06",
		surface: "insights",
		name: "Durable Source Calibration Record",
		problem: "The tracker that scores whether recall source beliefs match feedback outcomes lives in process memory, so every restart drops all samples and each source reads unknown until 30 new verdicts arrive.",
		types: ["SourceCalibrationSample", "SourceCalibrationStanding"],
		states: ["gathering", "calibrated", "fair", "poor"],
		transitions: [
			"gathering->calibrated when at least 30 stored samples give a Brier score of 0.15 or less",
			"gathering->fair when at least 30 samples give a score above 0.15 and at most 0.25",
			"gathering->poor when at least 30 samples give a score above 0.25",
			"calibrated->fair when the rolling window score rises above 0.15",
			"fair->poor when the rolling window score rises above 0.25",
			"fair->calibrated when the rolling window score is 0.15 or less",
			"poor->fair when the rolling window score is 0.25 or less",
			"poor->gathering when fewer than 30 samples remain in the window",
			"fair->gathering when fewer than 30 samples remain in the window",
			"calibrated->gathering when fewer than 30 samples remain in the window",
		],
		store: "postgres:insight_source_calibration",
		derived: [],
		idempotencyKey: "source + feedback event id",
		events: ["insights.calibration.poor", "insights.calibration.recovered"],
		authz: "The server records a sample from each accepted feedback verdict; no surface writes samples; any authenticated surface reads the standing.",
		degradation: "If the store is unreachable the verdict is still applied to the bandit and the sample is counted as dropped, never invented later.",
		acceptance: [
			"Given 40 recorded verdicts and a restart, when the standing is read, then it still counts 40 samples.",
			"Given one feedback verdict delivered twice, when observed, then one sample exists.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-INSIGHTS-07",
		surface: "insights",
		name: "Served Memory Health History",
		problem: "The per-bank memory health scorecard is built and flag-gated in the service but no tool, route or job calls it, so turning the flag on changes nothing and staleness or rejection rates are never seen.",
		types: ["BankHealthSnapshot", "BankHealthEpisode"],
		states: ["healthy", "degraded", "unmeasured", "retired"],
		transitions: [
			"unmeasured->healthy when a scheduled scorecard reads every signal of the bank inside its bound",
			"unmeasured->degraded when a read signal is outside its bound",
			"healthy->degraded when the next scorecard reads a signal outside its bound",
			"degraded->healthy when two consecutive scorecards read all signals inside their bounds",
			"healthy->unmeasured when the bank cannot be read",
			"healthy->retired when the bank is no longer configured",
			"degraded->retired when the bank is no longer configured",
			"unmeasured->retired when the bank is no longer configured",
		],
		store: "timescale:insight_bank_health",
		derived: [],
		idempotencyKey: "bank + snapshot hour",
		events: ["insights.bank_health.degraded", "insights.bank_health.recovered"],
		authz: "The server takes the scorecard; a surface reads only banks its memory scope grants cover, an operator reads all.",
		degradation: "An unreadable bank is unmeasured and keeps its last snapshot with its age; a zero denominator is stored as null, never as a good rate.",
		acceptance: [
			"Given the health flag is on and a bank is configured, when the interval passes, then a snapshot is served for that bank.",
			"Given a degraded bank whose next read times out, when the job runs, then it is not reported healthy.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-INSIGHTS-08",
		surface: "insights",
		name: "Session Brief Finding Notices",
		problem: "Insight results never enter a brief, so an agent starting work is not told of a stale lease or conflicting file unless it thinks to run the right report.",
		types: ["BriefFindingNotice", "BriefFindingDelivery"],
		states: ["candidate", "delivered", "acted", "lapsed"],
		transitions: ["candidate->delivered when a brief for a matching repo, graph or surface includes it", "delivered->acted when the recipient accepts the underlying finding", "candidate->lapsed when the underlying finding is resolved or dismissed", "delivered->lapsed when the underlying finding is resolved or dismissed"],
		store: "postgres:insight_brief_notices",
		derived: [],
		idempotencyKey: "finding key + recipient surface + session id",
		events: ["insights.notice.delivered", "insights.notice.acted"],
		authz: "A notice is offered only to a surface that may run the source insight and holds the repository grant at composition time.",
		degradation: "The brief is composed without the section if notices cannot be read within its budget.",
		acceptance: [
			"Given an open finding on the session's repository, when the brief is composed, then one bounded line with its finding key is included.",
			"Given the grant was revoked after the finding was stored, when the brief is composed, then no line appears.",
		],
		dependsOn: ["CF-INSIGHTS-02"],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-INSIGHTS-09",
		surface: "insights",
		name: "Durable Digest Subscriptions",
		problem: "Memory digest subscriptions live in process memory, so every restart silently empties them and subscribers stop receiving digests until they notice.",
		types: ["DurableDigestSubscription", "DurableSubscriptionChange"],
		states: ["active", "suspended", "cancelled"],
		transitions: ["active->suspended when the surface no longer holds the read grant for the scope", "suspended->active when the grant is held again", "active->cancelled when the surface unsubscribes", "suspended->cancelled when the surface unsubscribes", "cancelled->active when the surface subscribes to the same filter again"],
		store: "postgres:digest_subscriptions",
		derived: [],
		idempotencyKey: "surface + scope + kinds + subject prefix",
		events: ["insights.subscription.set", "insights.subscription.suspended", "insights.subscription.cancelled"],
		authz: "A surface acts only on its own subscriptions; an operator may list all.",
		degradation: "If the index is unreachable the in-process board keeps serving what it loaded and new subscriptions are refused as unavailable rather than accepted and lost.",
		acceptance: [
			"Given a subscription, when the server restarts, then the next brief still carries its digest.",
			"Given an operator boot seed and a surface that cancelled that subscription, when the server restarts, then it stays cancelled.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-INSIGHTS-10",
		surface: "insights",
		name: "Digest Delivery Watermarks",
		problem: "A digest is the newest 8 entries of the last 24 hours with no delivered mark, so it repeats entries on every brief and drops older unseen ones without saying so.",
		types: ["DigestWatermark", "DigestBatch"],
		states: ["current", "pending", "offered", "overflowed"],
		transitions: ["current->pending when a matching entry is newer than the watermark", "pending->offered when a brief includes a batch", "offered->current when the session records a later ledger event and nothing newer remains", "offered->pending when entries remain beyond the batch", "offered->pending when the session records no later event within the acknowledgement window", "pending->overflowed when unseen entries exceed the retained backlog", "overflowed->offered when the next batch is served with the dropped count"],
		store: "postgres:digest_watermarks",
		derived: [],
		idempotencyKey: "surface + subscription key",
		events: ["insights.watermark.advanced", "insights.watermark.overflowed"],
		authz: "A surface advances only its own watermark; memory-scope and repository grants are applied before an entry is counted or served.",
		degradation: "If the watermark cannot be read the digest falls back to the 24 hour window and says it may repeat.",
		acceptance: [
			"Given 20 unseen entries, when three acknowledged briefs are composed, then each entry is delivered once.",
			"Given a brief that never reached its session, when the window lapses, then the same entries are offered again.",
		],
		dependsOn: ["CF-INSIGHTS-09"],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-INSIGHTS-11",
		surface: "insights",
		name: "Objective Ownership Register",
		problem: "No SLO, breaker or capacity objective has a recorded owner, so a breach names no one and the gap is listed in the insights documentation as unbuildable for lack of data.",
		types: ["ObjectiveOwner", "ObjectiveOwnerGap"],
		states: ["unowned", "proposed", "owned", "lapsed"],
		transitions: [
			"unowned->proposed when a surface or operator proposes an owner for an objective the evaluators report",
			"proposed->owned when the proposed surface itself accepts",
			"proposed->unowned when the proposed surface or an operator declines",
			"owned->lapsed when the review date has passed",
			"lapsed->owned when the owner or an operator renews it",
			"lapsed->unowned when an operator releases it",
			"owned->unowned when the owner releases it",
		],
		store: "postgres:insight_objective_owners",
		derived: [],
		idempotencyKey: "objective id",
		events: ["insights.owner.accepted", "insights.owner.lapsed", "insights.owner.released"],
		authz: "Any surface proposes; only the named surface accepts for itself; an operator may release any; the server alone lapses.",
		degradation: "If the register cannot be read, breaches are announced as today with no owner and are not held.",
		acceptance: [
			"Given an owned objective, when its breach transition is on the ledger, then the owner's next brief names it.",
			"Given two proposals accepted at once, when both commit, then one owner is recorded and the other is refused.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-INSIGHTS-12",
		surface: "insights",
		name: "Rollup Refresh Runs",
		problem: "The rollup freshness, telemetry bucket and forecast tables are created and read but nothing writes them, so the rollup-stale rule can never fire and the summaries they were meant to hold do not exist.",
		types: ["RollupRefreshRun", "RollupLayerCursor"],
		states: ["due", "refreshing", "fresh", "failed"],
		transitions: [
			"due->refreshing when the hourly bucket has closed and no run holds the layer",
			"refreshing->fresh when the bucket's counts and its freshness row are stored in one transaction",
			"refreshing->failed when the source layer cannot be read in full",
			"failed->refreshing when the retry delay has passed",
			"refreshing->due when the run stops heartbeating",
			"fresh->due when the next bucket closes",
		],
		store: "postgres:insight_rollup_runs",
		derived: [],
		idempotencyKey: "layer + bucket start",
		events: ["insights.rollup.refreshed", "insights.rollup.failed"],
		authz: "Only the server runs refreshes; an operator may request a rebuild of a bounded past range; any surface reads freshness.",
		degradation: "A failed bucket writes no counts and no freshness row, so its age keeps rising and the stale rule reports it.",
		acceptance: [
			"Given a closed hour with ledger events, when the refresh runs, then the freshness row and row count for that hour exist.",
			"Given two processes start the same bucket, when both commit, then one row exists and one run is refused.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-INSIGHTS-13",
		surface: "insights",
		name: "Fabric Suggestion Follow-Through",
		problem: "Fabric optimisation suggestions are recomputed on each call and discarded, so nobody can tell how long one has stood, who took it up or whether acting on it cleared it.",
		types: ["FabricSuggestionRecord", "FabricSuggestionRuling"],
		states: ["open", "taken", "dismissed", "cleared"],
		transitions: [
			"open->taken when a surface records that it is acting on it",
			"open->dismissed when an operator records a reason and an expiry",
			"open->cleared when two consecutive evaluations with all its facts readable no longer produce it",
			"taken->cleared when two consecutive evaluations with all its facts readable no longer produce it",
			"dismissed->open when the expiry has passed and it is still produced",
			"cleared->open when a later evaluation produces it again",
		],
		store: "postgres:insight_fabric_suggestions",
		derived: [],
		idempotencyKey: "suggestion id + resource",
		events: ["insights.suggestion.opened", "insights.suggestion.cleared", "insights.suggestion.dismissed"],
		authz: "The server opens and clears from its own evaluations; any non-guest surface takes one; only an operator dismisses.",
		degradation: "A fact that cannot be read leaves the suggestion as it was; absence from a partial evaluation never clears it.",
		acceptance: [
			"Given the same suggestion across three evaluations, when listed, then one record shows its first-seen time.",
			"Given the fact behind a suggestion is unreadable, when evaluated, then the record stays open.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-INSIGHTS-14",
		surface: "insights",
		name: "Cache Efficacy by Key Class",
		problem: "Cache hit and miss totals are kept without the key class and the per-class attribute leaves only through OTLP export, so which class stopped hitting cannot be answered from the server.",
		types: ["CacheClassSample", "CacheClassEpisode"],
		states: ["observing", "effective", "ineffective", "idle"],
		transitions: [
			"observing->effective when enough lookups in the window hit at or above the class floor",
			"observing->ineffective when enough lookups hit below the floor",
			"effective->ineffective when two consecutive windows fall below the floor",
			"ineffective->effective when two consecutive windows reach the floor",
			"effective->idle when a window holds fewer than the minimum lookups",
			"ineffective->idle when a window holds fewer than the minimum lookups",
			"idle->observing when lookups return",
		],
		store: "timescale:insight_cache_class_samples",
		derived: [],
		idempotencyKey: "key class + window start",
		events: ["insights.cache.ineffective", "insights.cache.recovered"],
		authz: "The server samples its own counters; an operator sets floors; any authenticated surface reads class names and counts, never keys.",
		degradation: "With the cache off or unreachable nothing is sampled and the class reads idle, not ineffective.",
		acceptance: [
			"Given one class that only misses while others hit, when two windows close, then only that class is ineffective.",
			"Given a restart resets the counters, when the next window closes, then no negative or doubled count is stored.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-INSIGHTS-15",
		surface: "insights",
		name: "Unregistered Event Action Register",
		problem: "Event actions missing from the schema registry are counted in a capped process-memory map, so a restart forgets which were seen and there is no record of who must register or waive each before enforcement.",
		types: ["UnregisteredAction", "UnregisteredActionRuling"],
		states: ["seen", "claimed", "registered", "waived"],
		transitions: [
			"seen->claimed when the emitting surface or an operator takes it",
			"seen->registered when the running registry holds a schema for the pair",
			"claimed->registered when the running registry holds a schema for the pair",
			"seen->waived when an operator records why it needs no schema",
			"claimed->waived when an operator records why it needs no schema",
			"registered->seen when a later release no longer holds the schema and the action arrives again",
		],
		store: "postgres:insight_unregistered_actions",
		derived: [],
		idempotencyKey: "surface + kind + action",
		events: ["insights.action.discovered", "insights.action.registered", "insights.action.waived"],
		authz: "The server records discoveries from emit; the emitting surface claims its own; only an operator waives; registration is judged from the running registry.",
		degradation: "Recording never refuses or delays the emit; if the store is down the in-memory count is kept and written on the next sighting.",
		acceptance: [
			"Given an unregistered action and a restart, when the register is listed, then it is still there with its first-seen time.",
			"Given the insights discovery events themselves, when emitted, then they are not recorded as unregistered and do not loop.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-INSIGHTS-16",
		surface: "insights",
		name: "Objective Attainment History",
		problem: "Objective evaluations are not kept beyond a 14 day default metrics TTL, and lease steal and quarantine rates have no series at all, so monthly attainment cannot be answered.",
		types: ["ObjectiveDay", "ObjectiveAttainment"],
		states: ["accumulating", "sealed", "gapped"],
		transitions: ["accumulating->sealed when the UTC day has ended and samples cover the required share of it", "accumulating->gapped when the day has ended with too few samples", "gapped->sealed when late samples from the durable metrics history fill the coverage"],
		store: "timescale:objective_attainment_days",
		derived: [],
		idempotencyKey: "objective + UTC day",
		events: ["insights.attainment.sealed", "insights.attainment.gapped"],
		authz: "The server samples and seals; any authenticated surface reads, as for /slo.",
		degradation: "Missing samples lower coverage and are never counted as attained.",
		acceptance: [
			"Given a day with breaches in one tenth of samples, when sealed, then attainment reads 90 percent with its sample count.",
			"Given the server was down for most of a day, when sealed, then the day is gapped and excluded from the monthly figure.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
] as const satisfies readonly FeatureSpec<InsightsTypes>[];
