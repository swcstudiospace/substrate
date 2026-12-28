/** Memory: the three-level bank hierarchy over Hindsight, Anda and claude-mem. */
import type { FeatureSpec } from "./spec.ts";

export type BankLevel = "top" | "area" | "leaf";
export type MemorySystem = "hindsight" | "anda" | "claude-mem" | "index";

export interface BankNode {
	readonly key: string;
	readonly level: BankLevel;
	readonly bank: string;
	readonly parent: string | null;
}

export interface BankGenerationManifest {
	readonly generation: string;
	readonly nodes: readonly BankNode[];
	readonly edges: readonly { readonly from: string; readonly to: string; readonly weight: number }[];
	readonly manifestHash: string;
}

export interface PromotionCandidate {
	readonly entryId: string;
	readonly fromBank: string;
	readonly toBank: string;
	readonly corroboratingSurfaces: readonly string[];
	readonly score: number;
}

export interface PromotionTombstone {
	readonly sourceEntryId: string;
	readonly retractedBanks: readonly string[];
	readonly cause: "superseded" | "forgotten" | "trust-drop";
}

export interface RecallWalkPlan {
	readonly startBanks: readonly string[];
	readonly maxHops: number;
	readonly maxBanks: number;
	readonly tokenBudget: number;
}

export interface RecallPathStep {
	readonly fromBank: string;
	readonly toBank: string;
	readonly weight: number;
	readonly outcome: "read" | "denied" | "budget" | "timeout";
}

export interface LevelBudget {
	readonly level: BankLevel;
	readonly share: number;
	readonly floorTokens: number;
}

export interface FusedHit {
	readonly sourceEvent: string;
	readonly banks: readonly string[];
	readonly score: number;
	readonly text: string;
}

export interface MemoryLineageRef {
	readonly documentId: string;
	readonly sourceEvent: string | null;
	readonly entryId: string | null;
	readonly system: MemorySystem;
}

export interface BankDeliveryRow {
	readonly entryId: string;
	readonly bank: string;
	readonly documentId: string;
	readonly attempts: number;
	readonly lastOutcome: "delivered" | "transient" | "permanent" | "gone";
}

export interface ForgetCoverage {
	readonly entryId: string;
	readonly layer: "leaf" | "area" | "top" | "summary" | "anda" | "claude-mem" | "context-window";
	readonly reached: boolean;
}

export interface ForgetProbe {
	readonly entryId: string;
	readonly queries: readonly string[];
	readonly leakedBanks: readonly string[];
}

export interface RedactionRewrite {
	readonly documentId: string;
	readonly ruleId: string;
	readonly oldSha256: string;
	readonly newSha256: string;
}

export interface ConsolidationJob {
	readonly areaBank: string;
	readonly memberEntryIds: readonly string[];
	readonly membersHash: string;
}

export interface ConsolidatedSummary {
	readonly summaryId: string;
	readonly membersHash: string;
	readonly staleMemberIds: readonly string[];
}

export interface TrustEvidence {
	readonly surface: string;
	readonly topic: string;
	readonly verifierSurface: string;
	readonly passed: boolean;
	readonly eventId: string;
}

export interface CorroborationRecord {
	readonly claimKey: string;
	readonly independentSources: readonly string[];
	readonly contradictingSources: readonly string[];
}

export interface CrossStoreClaim {
	readonly claimKey: string;
	readonly system: MemorySystem;
	readonly ref: string;
	readonly textSha256: string;
	readonly assertedAt: string;
}

export interface ConflictCase {
	readonly caseId: string;
	readonly claims: readonly CrossStoreClaim[];
	readonly ruling: "keep" | "supersede" | "coexist" | null;
}

export interface IdentityLink {
	readonly collectorRowId: string;
	readonly entryId: string;
	readonly matchedBy: "source_event" | "content-hash" | "operator";
}

export interface SupersessionMirror {
	readonly entryId: string;
	readonly supersededBy: string;
	readonly system: MemorySystem;
	readonly applied: boolean;
}

export interface BankCapacity {
	readonly bank: string;
	readonly documents: number;
	readonly softLimit: number;
	readonly compactable: number;
}

export interface EdgeProposal {
	readonly proposalId: string;
	readonly from: string;
	readonly to: string;
	readonly weight: number;
	readonly proposedBy: string;
}

export interface RecallOutcome {
	readonly recallId: string;
	readonly documentId: string;
	readonly path: readonly string[];
	readonly used: boolean;
}

export interface BankReplayCursor {
	readonly sourceBank: string;
	readonly targetGeneration: string;
	readonly lastEntryId: string;
	readonly replayed: number;
}

export interface BankRebuildReport {
	readonly bank: string;
	readonly expected: number;
	readonly restored: number;
	readonly missingEntryIds: readonly string[];
}

export interface BankSnapshotCut {
	readonly bank: string;
	readonly asOf: string;
	readonly documentIds: readonly string[];
}

export interface ReaderExposure {
	readonly bank: string;
	readonly reader: string;
	readonly via: "direct" | "edge" | "promotion";
	readonly allowed: boolean;
}

export interface PreActionWarning {
	readonly tool: string;
	readonly argsFingerprint: string;
	readonly warningEntryIds: readonly string[];
	readonly deliveredBeforeCall: boolean;
}

export interface MemoryTypes {
	BankLevel: BankLevel;
	MemorySystem: MemorySystem;
	BankNode: BankNode;
	BankGenerationManifest: BankGenerationManifest;
	PromotionCandidate: PromotionCandidate;
	PromotionTombstone: PromotionTombstone;
	RecallWalkPlan: RecallWalkPlan;
	RecallPathStep: RecallPathStep;
	LevelBudget: LevelBudget;
	FusedHit: FusedHit;
	MemoryLineageRef: MemoryLineageRef;
	BankDeliveryRow: BankDeliveryRow;
	ForgetCoverage: ForgetCoverage;
	ForgetProbe: ForgetProbe;
	RedactionRewrite: RedactionRewrite;
	ConsolidationJob: ConsolidationJob;
	ConsolidatedSummary: ConsolidatedSummary;
	TrustEvidence: TrustEvidence;
	CorroborationRecord: CorroborationRecord;
	CrossStoreClaim: CrossStoreClaim;
	ConflictCase: ConflictCase;
	IdentityLink: IdentityLink;
	SupersessionMirror: SupersessionMirror;
	BankCapacity: BankCapacity;
	EdgeProposal: EdgeProposal;
	RecallOutcome: RecallOutcome;
	BankReplayCursor: BankReplayCursor;
	BankRebuildReport: BankRebuildReport;
	BankSnapshotCut: BankSnapshotCut;
	ReaderExposure: ReaderExposure;
	PreActionWarning: PreActionWarning;
}

export const MEMORY_FEATURES = [
	{
		id: "CF-MEMORY-01",
		surface: "memory",
		name: "Generational bank hierarchy provisioning",
		problem: "The three-level topic banks and their edges have no declared manifest, so a partial or drifted hierarchy is indistinguishable from a complete one.",
		types: ["BankNode", "BankGenerationManifest"],
		states: ["DECLARED", "PROVISIONING", "LIVE", "DRIFTED", "RETIRED"],
		transitions: ["DECLARED->PROVISIONING when an operator applies the manifest", "PROVISIONING->LIVE when every node and edge reads back equal", "LIVE->DRIFTED when a reconcile finds a missing or extra edge", "DRIFTED->LIVE when the reconcile repairs it", "LIVE->RETIRED when a newer generation is live"],
		store: "postgres:memory_bank_link",
		derived: ["hindsight:topic-ct2"],
		idempotencyKey: "generation + manifest hash",
		events: ["memory.bank.provisioned", "memory.bank.drift"],
		authz: "operator only",
		degradation: "Hindsight unreachable leaves the generation in PROVISIONING; recall keeps the previous generation.",
		acceptance: [
			"Given a manifest of 27 banks, when it is applied twice, then the second apply creates nothing",
			"Given one edge deleted by hand, when reconcile runs, then the generation reports DRIFTED and names the edge",
			"Given two operators applying different manifests at once, when both commit, then one is refused on manifest hash",
		],
		dependsOn: [],
		phase: 157,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-MEMORY-02",
		surface: "memory",
		name: "Evidence-gated cross-level promotion",
		problem: "A lesson proven in one leaf bank never reaches its area or the top bank except by being written there again by hand.",
		types: ["PromotionCandidate", "BankLevel"],
		states: ["OBSERVED", "NOMINATED", "PROMOTED", "REJECTED"],
		transitions: ["OBSERVED->NOMINATED when two independent surfaces corroborate the leaf entry", "NOMINATED->PROMOTED when the parent retain is accepted", "NOMINATED->REJECTED when a contradicting claim exists", "REJECTED->NOMINATED when the contradiction is ruled keep"],
		store: "postgres:memory_promotions",
		derived: ["hindsight:topic-ct2-area", "hindsight:topic-ct2-continuum"],
		idempotencyKey: "entry id + target bank",
		events: ["memory.promotion.nominated", "memory.promotion.applied"],
		authz: "substrate-mcp performs it; operators may force or veto",
		degradation: "A down Hindsight leaves the candidate NOMINATED for retry; the leaf write is unaffected.",
		acceptance: [
			"Given two surfaces confirming one lesson, when promotion runs, then the area bank holds one document naming the leaf entry",
			"Given only one surface repeating itself ten times, when promotion runs, then nothing is promoted",
			"Given a contradiction filed during promotion, when the retain lands late, then it is retracted",
		],
		dependsOn: ["CF-MEMORY-01", "CF-MEMORY-16"],
		phase: 165,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-MEMORY-03",
		surface: "memory",
		name: "Retraction cascade for promoted memory",
		problem: "Superseding or forgetting a source entry leaves any copy made from it in parent banks still being recalled.",
		types: ["PromotionTombstone"],
		states: ["CURRENT", "RETRACTING", "RETRACTED", "PARTIAL"],
		transitions: ["CURRENT->RETRACTING when the source is superseded or forgotten", "RETRACTING->RETRACTED when every descendant document is deleted", "RETRACTING->PARTIAL when a bank delete fails", "PARTIAL->RETRACTING when the retry is due"],
		store: "postgres:memory_promotions",
		derived: ["hindsight:topic-ct2"],
		idempotencyKey: "source entry id + cause",
		events: ["memory.promotion.retracted", "memory.promotion.retract_failed"],
		authz: "follows the authority of the source forget or supersede",
		degradation: "Recall filters retracted source ids from the index while a bank delete is still pending.",
		acceptance: [
			"Given a promoted entry, when its source is superseded, then neither parent bank serves the old text",
			"Given a parent delete that times out, when recall runs, then the hit is filtered by the tombstone",
			"Given a promotion racing a forget, when both finish, then no descendant survives",
		],
		dependsOn: ["CF-MEMORY-02"],
		phase: 165,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-MEMORY-04",
		surface: "memory",
		name: "Budgeted multi-hop recall walk",
		problem: "Recall follows edges exactly one hop with four neighbours, so knowledge two levels away is unreachable and there is no bounded way to go further.",
		types: ["RecallWalkPlan", "RecallPathStep"],
		states: ["PLANNED", "WALKING", "SERVED", "TRUNCATED"],
		transitions: ["PLANNED->WALKING when start banks are authorized", "WALKING->SERVED when the frontier is exhausted", "WALKING->TRUNCATED when hop, bank, token or time budget is spent"],
		store: "hindsight:banks",
		derived: ["dragonfly:recall-walk"],
		idempotencyKey: "recall request id",
		events: ["memory.recall.walk"],
		authz: "every bank on the path must list the caller among its readers",
		degradation: "A bank that times out is skipped and reported; with topology off recall is unchanged.",
		acceptance: [
			"Given a leaf query and two permitted hops, when recall walks, then a top-bank fact is returned",
			"Given a cycle of operator edges, when recall walks, then each bank is read once",
			"Given a middle bank the caller may not read, when recall walks, then nothing behind it is reached through it",
		],
		dependsOn: ["CF-MEMORY-01"],
		phase: 157,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-MEMORY-05",
		surface: "memory",
		name: "Recall path explanation",
		problem: "A served hit does not say which bank or edge produced it, so a wrong or leaked recall cannot be traced.",
		types: ["RecallPathStep", "BankNode"],
		states: ["CAPTURED", "EXPLAINED", "EXPIRED"],
		transitions: ["CAPTURED->EXPLAINED when the recall id is queried", "CAPTURED->EXPIRED when the retention window passes", "EXPLAINED->EXPIRED when the retention window passes"],
		store: "timescale:recall_paths",
		derived: ["greptime:memory.recall"],
		idempotencyKey: "recall id",
		events: ["memory.recall.explained"],
		authz: "the caller reads its own recalls; operators read all",
		degradation: "A failed path write is counted and dropped; the recall answer is still served.",
		acceptance: [
			"Given a hit from an area bank, when explain is called, then the edge chain and weights are listed",
			"Given another surface recall id, when explain is called, then it is refused",
			"Given the store down, when recall runs, then hits are served and the drop counter increases",
		],
		dependsOn: ["CF-MEMORY-04"],
		phase: 165,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-MEMORY-06",
		surface: "memory",
		name: "Per-level token budget allocation",
		problem: "Hits from broad top banks can crowd specific leaf hits out of a bounded brief, or the reverse, with no policy.",
		types: ["LevelBudget", "FusedHit"],
		states: ["UNALLOCATED", "ALLOCATED", "REBALANCED"],
		transitions: ["UNALLOCATED->ALLOCATED when a recall declares a token budget", "ALLOCATED->REBALANCED when a level underfills its share", "REBALANCED->UNALLOCATED when the answer is assembled"],
		store: "postgres:memory_recall_policy",
		derived: ["dragonfly:recall-policy"],
		idempotencyKey: "surface + policy version",
		events: ["memory.recall.budget"],
		authz: "policy edits are operator only",
		degradation: "A missing policy uses fixed shares; the total budget is never exceeded.",
		acceptance: [
			"Given forty top hits and one leaf hit, when the brief is assembled, then the leaf hit is present",
			"Given an empty leaf level, when rebalanced, then its share goes to area and top",
			"Given a budget smaller than all floors, when assembled, then leaf wins and the cut is reported",
		],
		dependsOn: ["CF-MEMORY-04"],
		phase: 160,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-MEMORY-07",
		surface: "memory",
		name: "Cross-bank hit fusion by source event",
		problem: "One fact retained to a member bank, the tools bank and a parent returns as several near-identical hits.",
		types: ["FusedHit", "MemoryLineageRef"],
		states: ["GATHERED", "FUSED", "SERVED"],
		transitions: ["GATHERED->FUSED when hits share a source event or document id", "FUSED->SERVED when ranked within budget"],
		store: "hindsight:topic-ct2 banks",
		derived: ["dragonfly:recall"],
		idempotencyKey: "recall request id",
		events: ["memory.recall.fused"],
		authz: "fusion never adds a bank the caller cannot read",
		degradation: "Hits without lineage are kept separate, never merged by text similarity.",
		acceptance: [
			"Given one event retained to three banks, when recalled, then one hit lists three banks",
			"Given two different events with identical text, when recalled, then both remain",
			"Given one of the copies forgotten mid-recall, when fused, then the forgotten copy does not revive it",
		],
		dependsOn: ["CF-MEMORY-08"],
		phase: 157,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-MEMORY-08",
		surface: "memory",
		name: "Provenance closure for every bank document",
		problem: "Writes without a source_event are blocked or undelivered in Hindsight while older documents carry none, so lineage is not total.",
		types: ["MemoryLineageRef", "BankDeliveryRow"],
		states: ["UNPROVENANCED", "RESOLVED", "QUARANTINED", "DELIVERED"],
		transitions: ["UNPROVENANCED->RESOLVED when a ledger event is matched by content hash", "UNPROVENANCED->QUARANTINED when no event matches", "RESOLVED->DELIVERED when the retain with deterministic id succeeds", "QUARANTINED->RESOLVED when an operator names the event"],
		store: "postgres:memory_entries",
		derived: ["hindsight:topic-ct2"],
		idempotencyKey: "entry id + bank",
		events: ["memory.lineage.resolved", "memory.lineage.quarantined"],
		authz: "operator only for manual resolution",
		degradation: "Unresolved documents are served marked unprovenanced and are never promoted.",
		acceptance: [
			"Given a governed write without source_event, when accepted, then an event is minted before retain",
			"Given an unmatched legacy document, when recalled, then it is labelled and excluded from promotion",
			"Given two backfill runs at once, when both resolve one entry, then one document exists",
		],
		dependsOn: [],
		phase: 157,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-MEMORY-09",
		surface: "memory",
		name: "Durable per-bank delivery ledger",
		problem: "Retry state is a locator file or memory, so which entry reached which bank cannot be asked after the fact.",
		types: ["BankDeliveryRow"],
		states: ["PENDING", "DELIVERED", "RETRYING", "DEAD"],
		transitions: ["PENDING->DELIVERED when Hindsight accepts the document", "PENDING->RETRYING when the failure is transient", "RETRYING->DELIVERED when a replay succeeds", "RETRYING->DEAD when attempts are exhausted", "DEAD->PENDING when an operator requeues"],
		store: "postgres:memory_bank_delivery",
		derived: ["greptime:memory.retain"],
		idempotencyKey: "entry id + bank + content hash",
		events: ["memory.retain.delivered", "memory.retain.dead"],
		authz: "operator only for requeue",
		degradation: "Delivery is asynchronous and bounded; an overflow is counted and repairable from the index.",
		acceptance: [
			"Given Hindsight down for an hour, when it returns, then every pending row is delivered once",
			"Given a restart mid-backoff, when the drain resumes, then no row is lost",
			"Given an entry forgotten while RETRYING, when the replay runs, then it is not sent",
		],
		dependsOn: ["CF-MEMORY-08"],
		phase: 157,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-MEMORY-10",
		surface: "memory",
		name: "Forget propagation across the whole hierarchy",
		problem: "Governed forget reports that derived summaries, warehouse rows and sibling banks are not reached.",
		types: ["ForgetCoverage", "BankDeliveryRow"],
		states: ["PLANNED", "APPLYING", "COMPLETE", "INCOMPLETE"],
		transitions: ["PLANNED->APPLYING when the operator presents the plan digest", "APPLYING->COMPLETE when every layer acknowledges", "APPLYING->INCOMPLETE when any layer fails or is unreachable", "INCOMPLETE->APPLYING when retried"],
		store: "postgres:memory_forget_jobs",
		derived: ["hindsight:topic-ct2", "anda:nexus", "databend:substrate_warehouse"],
		idempotencyKey: "plan digest",
		events: ["memory.forget.layer", "memory.forget.complete"],
		authz: "operator only",
		degradation: "The index mark takes effect first, so serving stops even while a layer is down.",
		acceptance: [
			"Given an entry copied to three banks and a summary, when forgotten, then the receipt lists each as reached",
			"Given Anda down, when committed, then the job is INCOMPLETE and names Anda",
			"Given a selection changed between plan and commit, when committed, then it answers stale-plan",
		],
		dependsOn: ["CF-MEMORY-09"],
		phase: 165,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-MEMORY-11",
		surface: "memory",
		name: "Forget verification probes",
		problem: "A forget receipt records deletes issued, not that recall can no longer surface the content.",
		types: ["ForgetProbe", "ForgetCoverage"],
		states: ["SCHEDULED", "PROBING", "CLEAN", "LEAKED"],
		transitions: ["SCHEDULED->PROBING when a forget job completes", "PROBING->CLEAN when no query returns the content", "PROBING->LEAKED when any bank returns it", "LEAKED->SCHEDULED when the leaked document is deleted"],
		store: "postgres:memory_forget_jobs",
		derived: ["greptime:memory.forget.probe"],
		idempotencyKey: "forget job id + probe round",
		events: ["memory.forget.verified", "memory.forget.leaked"],
		authz: "operator reads results; probes run with reader rights of each surface",
		degradation: "A bank that cannot be probed leaves the job unverified, never CLEAN.",
		acceptance: [
			"Given a forgotten secret phrase, when probes run, then every bank answers without it",
			"Given a sibling copy left behind, when probes run, then the job is LEAKED and names the bank",
			"Given Hindsight reindexing, when a probe times out, then the result is not CLEAN",
		],
		dependsOn: ["CF-MEMORY-10"],
		phase: 165,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-MEMORY-12",
		surface: "memory",
		name: "Retroactive redaction of retained documents",
		problem: "A secret pattern added after content was retained is never applied to the copies already in banks.",
		types: ["RedactionRewrite", "ForgetCoverage"],
		states: ["MATCHED", "REWRITING", "REWRITTEN", "FAILED"],
		transitions: ["MATCHED->REWRITING when a new rule hits a stored document", "REWRITING->REWRITTEN when the redacted document replaces it", "REWRITING->FAILED when the replace errors", "FAILED->REWRITING when retried"],
		store: "postgres:memory_redaction_runs",
		derived: ["hindsight:banks"],
		idempotencyKey: "rule id + document id",
		events: ["memory.redaction.rewritten"],
		authz: "operator only; old text is never logged",
		degradation: "While FAILED the document is filtered from recall.",
		acceptance: [
			"Given a new token rule, when a run completes, then recall never returns the token",
			"Given a crash mid-run, when rerun, then rewritten documents are skipped",
			"Given a rewrite racing a supersede, when both finish, then the superseded text is not restored",
		],
		dependsOn: ["CF-MEMORY-09"],
		phase: 165,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-MEMORY-13",
		surface: "memory",
		name: "Scheduled consolidation into area banks",
		problem: "Episodic consolidation writes only to the Cognitive Nexus, so area banks stay a pile of raw receipts.",
		types: ["ConsolidationJob", "ConsolidatedSummary"],
		states: ["QUEUED", "CLUSTERING", "SUMMARISED", "SKIPPED"],
		transitions: ["QUEUED->CLUSTERING when the area bank has new members", "CLUSTERING->SUMMARISED when a group reaches the minimum size", "CLUSTERING->SKIPPED when no group qualifies", "SKIPPED->QUEUED when new members arrive"],
		store: "postgres:memory_consolidations",
		derived: ["hindsight:topic-ct2-area", "anda:nexus"],
		idempotencyKey: "area bank + members hash",
		events: ["memory.consolidation.summarised"],
		authz: "runs as substrate-mcp; members must share a readable scope",
		degradation: "An unavailable summariser leaves the job QUEUED and raw members recallable.",
		acceptance: [
			"Given five alike leaf entries, when consolidation runs, then one summary names all five ids",
			"Given a rerun over the same members, when it runs, then no second summary is retained",
			"Given members from a private scope, when grouped, then they are not mixed with shared ones",
		],
		dependsOn: ["CF-MEMORY-01"],
		phase: 165,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-MEMORY-14",
		surface: "memory",
		name: "Consolidation staleness invalidation",
		problem: "A summary keeps asserting what a member said after that member is superseded or forgotten.",
		types: ["ConsolidatedSummary"],
		states: ["FRESH", "STALE", "REBUILDING", "WITHDRAWN"],
		transitions: ["FRESH->STALE when any member changes", "STALE->REBUILDING when enough members remain", "STALE->WITHDRAWN when too few members remain", "REBUILDING->FRESH when the new summary is retained"],
		store: "postgres:memory_consolidations",
		derived: ["hindsight:topic-ct2-area"],
		idempotencyKey: "summary id + members hash",
		events: ["memory.consolidation.stale", "memory.consolidation.withdrawn"],
		authz: "same authority as the member change",
		degradation: "A stale summary is excluded from recall until rebuilt.",
		acceptance: [
			"Given a member superseded, when recall runs before rebuild, then the old summary is not served",
			"Given only one member left, when invalidated, then the summary is withdrawn",
			"Given a member changing during rebuild, when it lands, then it is STALE again",
		],
		dependsOn: ["CF-MEMORY-13"],
		phase: 165,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-MEMORY-15",
		surface: "memory",
		name: "Independently verified topical trust",
		problem: "Trust weighting only lowers scores from self-selected verdicts, so reliable agents cannot earn weight and one topic failure taints all.",
		types: ["TrustEvidence"],
		states: ["NEUTRAL", "TRUSTED", "DOUBTED", "EXPIRED"],
		transitions: ["NEUTRAL->TRUSTED when independent verifiers pass the surface on a topic", "NEUTRAL->DOUBTED when independent verifiers fail it", "TRUSTED->DOUBTED when the rate falls below the floor", "TRUSTED->EXPIRED when evidence ages out", "DOUBTED->NEUTRAL when evidence ages out", "EXPIRED->NEUTRAL when recomputed"],
		store: "postgres:memory_trust_evidence",
		derived: ["dragonfly:trust"],
		idempotencyKey: "event id",
		events: ["memory.trust.evidence"],
		authz: "a surface can never verify itself",
		degradation: "With no evidence or a store error the factor is neutral; no hit is dropped.",
		acceptance: [
			"Given passes recorded by another surface, when ranked, then that topic hits rise within the cap",
			"Given a surface submitting its own verdict, when recorded, then it is refused",
			"Given duplicate delivery of one verdict, when counted, then it counts once",
		],
		dependsOn: [],
		phase: 165,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-MEMORY-16",
		surface: "memory",
		name: "Claim corroboration counting",
		problem: "Recall cannot tell a fact asserted by one agent once from one independently observed by several.",
		types: ["CorroborationRecord"],
		states: ["SINGLE", "CORROBORATED", "CONTESTED"],
		transitions: ["SINGLE->CORROBORATED when a second independent source asserts the claim", "SINGLE->CONTESTED when a source asserts otherwise", "CORROBORATED->CONTESTED when a source asserts otherwise", "CONTESTED->CORROBORATED when the dissent is superseded"],
		store: "postgres:memory_corroboration",
		derived: ["hindsight:banks"],
		idempotencyKey: "claim key + source",
		events: ["memory.claim.corroborated", "memory.claim.contested"],
		authz: "sources are authenticated surfaces, never body claims",
		degradation: "An uncounted claim is treated as SINGLE.",
		acceptance: [
			"Given two surfaces with separate source events, when recalled, then the hit shows two sources",
			"Given one surface copying another surface memory, when counted, then it adds no source",
			"Given simultaneous assert and dissent, when both commit, then the claim is CONTESTED",
		],
		dependsOn: ["CF-MEMORY-08"],
		phase: 165,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-MEMORY-17",
		surface: "memory",
		name: "Cross-store conflict detection",
		problem: "Contradictions are detected only inside the governed index, not between Hindsight, Anda and claude-mem.",
		types: ["CrossStoreClaim", "ConflictCase", "MemorySystem"],
		states: ["CLEAR", "SUSPECTED", "CONFIRMED", "RESOLVED"],
		transitions: ["CLEAR->SUSPECTED when two stores hold one claim key with different text", "SUSPECTED->CONFIRMED when both are still in force on re-read", "SUSPECTED->CLEAR when one side is superseded", "CONFIRMED->RESOLVED when a ruling is applied"],
		store: "postgres:memory_conflicts",
		derived: ["greptime:memory.conflict"],
		idempotencyKey: "claim key + text hashes",
		events: ["memory.conflict.suspected", "memory.conflict.confirmed"],
		authz: "detection reads each store with the narrowest scope; bodies stay in their store",
		degradation: "A store that cannot be read is reported as unchecked, not as clear.",
		acceptance: [
			"Given Anda and Hindsight disagreeing on a port, when the pass runs, then one case cites both refs",
			"Given claude-mem unreachable, when the pass runs, then the report says it was not checked",
			"Given a supersede landing between reads, when confirmed, then no case is opened",
		],
		dependsOn: ["CF-MEMORY-19"],
		phase: 165,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-MEMORY-18",
		surface: "memory",
		name: "Conflict adjudication queue",
		problem: "A detected contradiction has no owner, deadline or ruling path, so both claims keep being served.",
		types: ["ConflictCase"],
		states: ["OPEN", "ASSIGNED", "RULED", "ESCALATED"],
		transitions: ["OPEN->ASSIGNED when a reviewer takes the case", "ASSIGNED->RULED when a ruling is recorded", "ASSIGNED->ESCALATED when the deadline passes", "ESCALATED->ASSIGNED when an operator takes it", "RULED->OPEN when a new claim reopens the key"],
		store: "postgres:memory_conflicts",
		derived: ["dragonfly:attention"],
		idempotencyKey: "case id + ruling version",
		events: ["memory.conflict.ruled"],
		authz: "an author cannot rule on its own claim",
		degradation: "Unruled claims are served with a contested mark.",
		acceptance: [
			"Given a supersede ruling, when applied, then only the winner is recalled",
			"Given two reviewers ruling at once, when committed, then one loses on case version",
			"Given no reviewer, when the deadline passes, then an operator is paged",
		],
		dependsOn: ["CF-MEMORY-17"],
		phase: 165,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-MEMORY-19",
		surface: "memory",
		name: "claude-mem observation identity reconciliation",
		problem: "An observation collected from claude-mem and a governed write of the same fact are two unrelated memories.",
		types: ["IdentityLink", "MemoryLineageRef"],
		states: ["UNLINKED", "PROPOSED", "LINKED", "SEPARATED"],
		transitions: ["UNLINKED->PROPOSED when content or source event matches", "PROPOSED->LINKED when the match is exact", "PROPOSED->SEPARATED when an operator rejects it", "LINKED->SEPARATED when an operator splits it"],
		store: "postgres:memory_identity_links",
		derived: ["hindsight:banks"],
		idempotencyKey: "collector row id",
		events: ["memory.identity.linked"],
		authz: "collector rows are untrusted text and can never supersede governed entries",
		degradation: "An absent claude-mem database leaves cursors unchanged.",
		acceptance: [
			"Given the same decision from both paths, when reconciled, then recall returns it once",
			"Given a model-written observation resembling a governed fact, when linked, then the governed text wins",
			"Given a claude-mem database replaced, when recollected, then no duplicate links appear",
		],
		dependsOn: ["CF-MEMORY-08"],
		phase: 158,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-MEMORY-20",
		surface: "memory",
		name: "Supersession parity across memory systems",
		problem: "Superseding an index entry is not mirrored to the Nexus or banks, which can keep the old version in force.",
		types: ["SupersessionMirror"],
		states: ["PENDING", "MIRRORED", "DIVERGED"],
		transitions: ["PENDING->MIRRORED when every system applies the supersession", "PENDING->DIVERGED when a system refuses or lags past the limit", "DIVERGED->PENDING when repair is requested"],
		store: "postgres:memory_supersession_outbox",
		derived: ["hindsight:banks", "anda:nexus"],
		idempotencyKey: "old entry id + new entry id + system",
		events: ["memory.supersede.mirrored", "memory.supersede.diverged"],
		authz: "follows the authority of the original write",
		degradation: "Recall filters superseded ids from the index regardless of mirror state.",
		acceptance: [
			"Given a supersede, when mirrored, then neither system serves the old version",
			"Given a chain A to B to C delivered out of order, when applied, then only C is in force",
			"Given Anda down, when superseding, then the write succeeds and parity reports DIVERGED later",
		],
		dependsOn: ["CF-MEMORY-09"],
		phase: 165,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-MEMORY-21",
		surface: "memory",
		name: "Bank capacity and compaction",
		problem: "Receipt-fed banks grow without bound and no quota or compaction applies per bank.",
		types: ["BankCapacity", "ConsolidationJob"],
		states: ["NORMAL", "PRESSURED", "COMPACTING", "SATURATED"],
		transitions: ["NORMAL->PRESSURED when documents exceed the soft limit", "PRESSURED->COMPACTING when consolidated members can be dropped", "COMPACTING->NORMAL when below the limit", "COMPACTING->SATURATED when nothing more is compactable", "SATURATED->PRESSURED when the limit is raised"],
		store: "postgres:memory_bank_capacity",
		derived: ["greptime:memory.bank.capacity"],
		idempotencyKey: "bank + compaction run id",
		events: ["memory.bank.pressure", "memory.bank.compacted"],
		authz: "operator sets limits; only derived copies are removed",
		degradation: "A saturated tools bank sheds new receipts with a count; governed kinds are still delivered.",
		acceptance: [
			"Given a tools bank over limit, when compaction runs, then summarised receipts are removed and the index is untouched",
			"Given a decision entry, when compaction runs, then it is never removed",
			"Given ingest faster than compaction, when saturated, then drops are counted",
		],
		dependsOn: ["CF-MEMORY-13"],
		phase: 165,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-MEMORY-22",
		surface: "memory",
		name: "Reviewed bank edge changes",
		problem: "An edge change takes effect immediately, with no preview of which recalls and readers it would affect.",
		types: ["EdgeProposal", "ReaderExposure"],
		states: ["PROPOSED", "PREVIEWED", "APPLIED", "REJECTED"],
		transitions: ["PROPOSED->PREVIEWED when a shadow replay reports the effect", "PREVIEWED->APPLIED when an operator approves", "PREVIEWED->REJECTED when the preview shows an unwanted reader", "PROPOSED->REJECTED when the proposer lacks ownership"],
		store: "postgres:memory_bank_link",
		derived: ["greptime:memory.bank.edge"],
		idempotencyKey: "proposal id",
		events: ["memory.bank.edge_applied"],
		authz: "bank owner proposes; operator approves cross-owner edges",
		degradation: "Without recall history the preview says so and requires explicit approval.",
		acceptance: [
			"Given a new edge, when previewed, then added hits and readers are listed",
			"Given an edge widening a private bank, when proposed by a non-owner, then it is refused",
			"Given the neighbour cap exceeded, when approved, then the displaced edge is named",
		],
		dependsOn: ["CF-MEMORY-01"],
		phase: 165,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-MEMORY-23",
		surface: "memory",
		name: "Recall outcome attribution",
		problem: "Edge weights are fixed, with no signal whether a hit reached through them was ever used.",
		types: ["RecallOutcome"],
		states: ["SERVED", "USED", "IGNORED", "UNKNOWN"],
		transitions: ["SERVED->USED when a later event cites the document", "SERVED->IGNORED when the session ends without citing it", "SERVED->UNKNOWN when the session is lost", "UNKNOWN->USED when a late citation arrives"],
		store: "timescale:recall_outcomes",
		derived: ["databend:substrate_warehouse"],
		idempotencyKey: "recall id + document id",
		events: ["memory.recall.outcome"],
		authz: "a surface reports only on its own recalls",
		degradation: "Missing feedback never lowers a weight.",
		acceptance: [
			"Given a cited hit, when attributed, then its path gains one use",
			"Given a replayed citation event, when processed, then it counts once",
			"Given no feedback channel, when weights are reviewed, then they are unchanged",
		],
		dependsOn: ["CF-MEMORY-05"],
		phase: 165,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-MEMORY-24",
		surface: "memory",
		name: "Legacy bank migration by replay",
		problem: "History in legacy surface and repository banks is invisible to the hierarchy except through edges.",
		types: ["BankReplayCursor", "MemoryLineageRef"],
		states: ["IDLE", "REPLAYING", "PAUSED", "VERIFIED"],
		transitions: ["IDLE->REPLAYING when an operator starts a migration", "REPLAYING->PAUSED when the error budget is spent", "PAUSED->REPLAYING when resumed", "REPLAYING->VERIFIED when counts and samples match"],
		store: "postgres:memory_bank_replays",
		derived: ["hindsight:topic-ct2"],
		idempotencyKey: "source bank + entry id + generation",
		events: ["memory.bank.replayed"],
		authz: "operator only; readers of the target may not exceed readers of the source",
		degradation: "Legacy banks are never modified or deleted, so abandoning a replay is safe.",
		acceptance: [
			"Given a paused replay, when resumed, then no document is duplicated",
			"Given a forgotten legacy entry, when replayed, then it is skipped",
			"Given a source private to one surface, when routed to a shared leaf, then it is refused",
		],
		dependsOn: ["CF-MEMORY-08"],
		phase: 165,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-MEMORY-25",
		surface: "memory",
		name: "Bank rebuild from the authoritative index",
		problem: "A lost or corrupted bank has no procedure that restores it from governed records and proves completeness.",
		types: ["BankRebuildReport", "BankDeliveryRow"],
		states: ["REQUESTED", "REBUILDING", "VERIFIED", "SHORT"],
		transitions: ["REQUESTED->REBUILDING when an operator confirms", "REBUILDING->VERIFIED when expected equals restored", "REBUILDING->SHORT when entries cannot be reconstructed", "SHORT->REBUILDING when retried"],
		store: "postgres:memory_entries",
		derived: ["hindsight:topic-ct2"],
		idempotencyKey: "bank + rebuild id",
		events: ["memory.bank.rebuilt"],
		authz: "operator only",
		degradation: "Recall falls back to index search while a bank rebuilds.",
		acceptance: [
			"Given a wiped leaf bank, when rebuilt, then recall returns the same entry ids",
			"Given a write arriving during rebuild, when it finishes, then the write is present once",
			"Given an entry whose body expired, when rebuilt, then the report names it as missing",
		],
		dependsOn: ["CF-MEMORY-09"],
		phase: 165,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-MEMORY-26",
		surface: "memory",
		name: "As-of recall over banks",
		problem: "Time travel covers the index only, so what a bank recall would have answered at a past moment cannot be reconstructed.",
		types: ["BankSnapshotCut", "MemoryLineageRef"],
		states: ["REQUESTED", "CUT", "ANSWERED", "UNAVAILABLE"],
		transitions: ["REQUESTED->CUT when delivery history covers the instant", "REQUESTED->UNAVAILABLE when history is missing", "CUT->ANSWERED when recall is restricted to the cut"],
		store: "postgres:memory_bank_delivery",
		derived: ["dragonfly:recall-asof"],
		idempotencyKey: "bank + instant",
		events: ["memory.recall.asof"],
		authz: "reader rights are those in force now, never wider",
		degradation: "Without history it answers unavailable and does not approximate.",
		acceptance: [
			"Given a fact superseded yesterday, when asked as of last week, then the old version is returned and labelled",
			"Given content since forgotten, when asked as of before, then it is not returned",
			"Given an instant before the ledger of deliveries, when asked, then it is UNAVAILABLE",
		],
		dependsOn: ["CF-MEMORY-09"],
		phase: 165,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-MEMORY-27",
		surface: "memory",
		name: "Bank reader exposure audit",
		problem: "Edges and promotion can expose content to readers the original write never allowed, and nothing audits the closure.",
		types: ["ReaderExposure", "BankNode"],
		states: ["UNAUDITED", "CLEAN", "VIOLATING", "REMEDIATED"],
		transitions: ["UNAUDITED->CLEAN when every reachable reader is allowed", "UNAUDITED->VIOLATING when a path exceeds the source scope", "VIOLATING->REMEDIATED when the edge or copy is removed", "CLEAN->UNAUDITED when an edge or reader list changes", "REMEDIATED->UNAUDITED when an edge or reader list changes"],
		store: "postgres:memory_bank_link",
		derived: ["greptime:memory.bank.exposure"],
		idempotencyKey: "topology hash",
		events: ["memory.bank.exposure_violation"],
		authz: "operator only",
		degradation: "While an audit cannot run, changed edges stay in shadow.",
		acceptance: [
			"Given a private leaf with an edge to a shared area, when audited, then the path is VIOLATING",
			"Given a guest surface, when the closure is computed, then it reaches nothing",
			"Given a reader list edit during an audit, when it ends, then it reruns",
		],
		dependsOn: ["CF-MEMORY-04"],
		phase: 157,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-MEMORY-28",
		surface: "memory",
		name: "Pre-action warning recall",
		problem: "Warnings and teachable moments are recalled at session start, not at the moment an agent is about to repeat the mistake.",
		types: ["PreActionWarning", "FusedHit"],
		states: ["IDLE", "MATCHING", "WARNED", "SKIPPED"],
		transitions: ["IDLE->MATCHING when a pre-tool hook presents a tool and argument fingerprint", "MATCHING->WARNED when a warning scores above threshold", "MATCHING->SKIPPED when none does or the deadline passes"],
		store: "hindsight:topic-ct2-warnings",
		derived: ["dragonfly:warnings"],
		idempotencyKey: "session + tool + argument fingerprint",
		events: ["memory.warning.delivered"],
		authz: "caller must read the warnings bank; arguments are redacted before matching",
		degradation: "It is advisory: past a short deadline the tool call proceeds without it.",
		acceptance: [
			"Given a recorded warning about a command, when that command is about to run, then the warning precedes it",
			"Given Hindsight slow, when the deadline passes, then the call is not blocked",
			"Given the same call retried, when matched again, then the warning is not repeated",
		],
		dependsOn: ["CF-MEMORY-04"],
		phase: 158,
		priority: "P1",
		status: "catalogued",
	},
] as const satisfies readonly FeatureSpec<MemoryTypes>[];
