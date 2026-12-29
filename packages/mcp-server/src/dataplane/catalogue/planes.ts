/** Planes surface of the Continuum data plane catalogue: backend health, verification, reconcile and drift, retention, restore and funding of the stores. */
import type { FeatureSpec } from "./spec.ts";

export interface PlaneSuspension {
	readonly plane: string;
	readonly reason: string;
	readonly requestedBy: string;
	readonly until: string | null;
}
export interface PlaneSuspensionCatchUp {
	readonly plane: string;
	readonly suspendedSeconds: number;
	readonly skippedCalls: number;
	readonly lagSeconds: number | null;
}
export interface ReconcileDiscrepancy {
	readonly comparison: "lease" | "memory" | "generation" | "event-outbox" | "loop-snapshot" | "consumer-positions" | "seq-continuity";
	readonly key: string;
	readonly detail: string;
	readonly firstRunAt: string;
	readonly lastRunAt: string;
	readonly runsSeen: number;
}
export interface ReconcileDiscrepancyRuling {
	readonly by: string;
	readonly reason: string;
	readonly until: string | null;
}
export interface LeaseTransitionRepair {
	readonly graphId: string;
	readonly nodeId: string;
	readonly leaseEpoch: number;
	readonly indexHolder: string | null;
	readonly ledgerHolder: string | null;
	readonly correctiveEventId: string | null;
}
export interface MemoryAuditReattestation {
	readonly entryId: string;
	readonly contentHash: string;
	readonly writer: string;
	readonly entryCreatedAt: string;
	readonly attestationEventId: string | null;
}
export interface CoverageSweep {
	readonly comparison: "memory" | "lease";
	readonly pass: number;
	readonly cursor: string | null;
	readonly checked: number;
	readonly mismatched: number;
	readonly oldestUncheckedAt: string | null;
}
export interface MemoryDriftRepair {
	readonly entryId: string;
	readonly documentId: string;
	readonly bank: string;
	readonly code: "index_entry_missing_in_plane" | "forgotten_entry_in_plane" | "plane_document_orphan";
	readonly observedHash: string | null;
}
export interface DeliveryRowRetention {
	readonly table: "fabric_outbox" | "fabric_consumed";
	readonly cutoff: string;
	readonly eligible: number;
	readonly removed: number;
	readonly pendingKept: number;
}
export interface TableRetentionDeclaration {
	readonly table: string;
	readonly policy: "swept" | "bounded-by-writer" | "permanent" | "undeclared";
	readonly horizonDays: number | null;
	readonly rows: number;
	readonly oldestAt: string | null;
}
export interface LedgerRestoreRehearsal {
	readonly period: string;
	readonly manifestSha256: string;
	readonly eventsLoaded: number;
	readonly eventsExpected: number;
	readonly firstBadHash: string | null;
}
export interface ReadCopyFreshness {
	readonly store: "timescaledb-cloud" | "databend-cloud";
	readonly sourceWatermark: string;
	readonly copyWatermark: string | null;
	readonly lagSeconds: number | null;
	readonly budgetSeconds: number;
}
export interface ConsolidationEpisode {
	readonly bank: string;
	readonly openedAt: string;
	readonly failedUnits: number;
	readonly failedOperations: number;
	readonly attempts: number;
}
export interface ConsolidationRecoveryRound {
	readonly bank: string;
	readonly attempt: number;
	readonly at: string;
}
export interface ChainVerification {
	readonly graphId: string;
	readonly newestEventId: string;
	readonly firstBadEventId: string | null;
	readonly checkedAt: string;
}
export interface ChainVerificationRound {
	readonly round: number;
	readonly checked: number;
	readonly remaining: number;
}
export interface BackendVersionPin {
	readonly backend: "hindsight";
	readonly pinned: string;
}
export interface BackendVersionObservation {
	readonly backend: "hindsight";
	readonly observed: string;
	readonly observedAt: string;
}
export interface MentalModelSchedule {
	readonly bank: string;
	readonly modelId: string;
	readonly dueAt: string;
}
export interface MentalModelRefreshAttempt {
	readonly modelId: string;
	readonly at: string;
	readonly operationId: string | null;
	readonly failure: string | null;
}
export interface EmbedPlaneWindow {
	readonly plane: string;
	readonly windowStart: string;
	readonly attempts: number;
	readonly served: number;
	readonly failures: number;
	readonly fallovers: number;
	readonly p95Ms: number | null;
}
export interface EmbedPlaneEpisode {
	readonly plane: string;
	readonly since: string;
}
export interface CacheEvictionSample {
	readonly at: string;
	readonly evictedKeys: number;
	readonly usedRatio: number | null;
}
export interface CacheEvictionEpisode {
	readonly startedAt: string;
	readonly evicted: number;
}
export interface SignerBalanceSample {
	readonly chain: "solana" | "evm";
	readonly publicKey: string;
	readonly balance: string;
	readonly at: string;
}
export interface SignerFundingRunway {
	readonly chain: "solana" | "evm";
	readonly sendsLeft: number | null;
	readonly horizonSends: number;
	readonly exhaustsAt: string | null;
}

export interface PlanesTypes {
	PlaneSuspension: PlaneSuspension;
	PlaneSuspensionCatchUp: PlaneSuspensionCatchUp;
	ReconcileDiscrepancy: ReconcileDiscrepancy;
	ReconcileDiscrepancyRuling: ReconcileDiscrepancyRuling;
	LeaseTransitionRepair: LeaseTransitionRepair;
	MemoryAuditReattestation: MemoryAuditReattestation;
	CoverageSweep: CoverageSweep;
	MemoryDriftRepair: MemoryDriftRepair;
	DeliveryRowRetention: DeliveryRowRetention;
	TableRetentionDeclaration: TableRetentionDeclaration;
	LedgerRestoreRehearsal: LedgerRestoreRehearsal;
	ReadCopyFreshness: ReadCopyFreshness;
	ConsolidationEpisode: ConsolidationEpisode;
	ConsolidationRecoveryRound: ConsolidationRecoveryRound;
	ChainVerification: ChainVerification;
	ChainVerificationRound: ChainVerificationRound;
	BackendVersionPin: BackendVersionPin;
	BackendVersionObservation: BackendVersionObservation;
	MentalModelSchedule: MentalModelSchedule;
	MentalModelRefreshAttempt: MentalModelRefreshAttempt;
	EmbedPlaneWindow: EmbedPlaneWindow;
	EmbedPlaneEpisode: EmbedPlaneEpisode;
	CacheEvictionSample: CacheEvictionSample;
	CacheEvictionEpisode: CacheEvictionEpisode;
	SignerBalanceSample: SignerBalanceSample;
	SignerFundingRunway: SignerFundingRunway;

}

export const PLANES_FEATURES = [
	{
		id: "CF-PLANES-01",
		surface: "planes",
		name: "Durable Consolidation Failure Episodes",
		problem: "The Hindsight consolidation watch keeps its retry budget and alerted mark in process memory, so every restart grants a broken bank a fresh set of recovery rounds and the failure has no durable record.",
		types: ["ConsolidationEpisode", "ConsolidationRecoveryRound"],
		states: ["failing", "recovering", "exhausted", "cleared"],
		transitions: [
			"failing->recovering when a recovery round is started within the attempt budget",
			"recovering->failing when the next read still shows failed units or operations",
			"failing->exhausted when the stored attempts reach the budget",
			"recovering->cleared when a read shows no failed units or operations",
			"failing->cleared when a read shows no failed units or operations",
			"exhausted->cleared when a read shows no failed units or operations",
			"exhausted->failing when an operator grants another budget",
			"cleared->failing when a later read shows failures again",
		],
		store: "postgres:planes_consolidation_episodes",
		derived: [],
		idempotencyKey: "bank + episode start",
		events: ["planes.consolidation.failing", "planes.consolidation.exhausted", "planes.consolidation.cleared"],
		authz: "The server opens, retries and clears from its own reads; only an operator grants another budget; bank names are read by operators only.",
		degradation: "A bank that cannot be read keeps its episode unchanged; if the store is down no recovery round runs rather than one that is not counted.",
		acceptance: [
			"Given two recovery rounds then a restart, when the watch runs, then the stored count is two and the budget is not reset.",
			"Given two server processes read one failing bank, when both try to recover, then one round runs.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-PLANES-02",
		surface: "planes",
		name: "Runtime derived plane suspension",
		problem: "Plane modes are read once at boot, so stopping writes to a misbehaving derived plane takes an environment change and a restart of the server that serves every other plane.",
		types: ["PlaneSuspension", "PlaneSuspensionCatchUp"],
		states: ["requested", "suspended", "catching_up", "resumed", "rejected"],
		transitions: [
			"requested->suspended when the named plane is derived and configured",
			"requested->rejected when the plane is the ledger, the index or unconfigured",
			"suspended->catching_up when an operator resumes it or its expiry passes",
			"catching_up->suspended when a probe fails during catch-up",
			"catching_up->resumed when a probe succeeds and the plane lag reads within budget",
		],
		store: "postgres:plane_suspensions",
		derived: ["dragonfly:plane_suspensions"],
		idempotencyKey: "plane + requestId",
		events: ["planes.suspension.applied", "planes.suspension.resumed"],
		authz: "Only an operator may request, resume or extend a suspension; every surface may read which planes are suspended.",
		degradation: "A process that cannot read suspensions keeps the last set it read; with none read it uses the boot modes.",
		acceptance: [
			"Given a suspended plane, when a caller would use it, then the call settles as skipped without touching the port.",
			"Given a request naming the index, when submitted, then it is rejected and nothing changes.",
			"Given a resume while the plane is still down, when the probe fails, then the record returns to suspended and does not claim resumed.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-PLANES-03",
		surface: "planes",
		name: "Reconcile discrepancy register",
		problem: "The scheduled reconcile keeps only its last verdict in memory and reconciliation drill results are in-process since boot, so which key diverged, since when, and whether it was ever fixed is lost at the next run or restart.",
		types: ["ReconcileDiscrepancy", "ReconcileDiscrepancyRuling"],
		states: ["open", "acknowledged", "resolved", "reopened", "waived"],
		transitions: [
			"open->acknowledged when an operator takes it",
			"open->resolved when a complete later run no longer finds the key",
			"acknowledged->resolved when a complete later run no longer finds the key",
			"resolved->reopened when a later run finds the same comparison and key",
			"reopened->acknowledged when an operator takes it",
			"reopened->resolved when a complete later run no longer finds the key",
			"acknowledged->waived when an operator records a reason and an expiry",
			"waived->reopened when the expiry passes and the key is still found",
		],
		store: "postgres:reconcile_discrepancies",
		derived: [],
		idempotencyKey: "comparison + key",
		events: ["planes.discrepancy.opened", "planes.discrepancy.resolved", "planes.discrepancy.reopened"],
		authz: "The server records findings from its own reconcile and drill runs; an operator acknowledges or waives; any surface may read findings for repositories it can see.",
		degradation: "A truncated or failed run opens what it found and resolves nothing.",
		acceptance: [
			"Given a drifted lease seen by three runs, when listed, then one record shows its first run and three sightings.",
			"Given a drill divergence and then a server restart, when listed, then it is still open with its first-seen time.",
			"Given a truncated run that does not return the key, when it completes, then the record stays open.",
			"Given a resolved key that drifts again, when the next run finds it, then the same record reopens.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-PLANES-04",
		surface: "planes",
		name: "Ledger lease transition repair",
		problem: "A release or claim whose ledger emit failed leaves the ledger and the index disagreeing about a holder for good, because reconcile repair only flushes cache and never corrects the ledger or index view.",
		types: ["LeaseTransitionRepair"],
		states: ["proposed", "approved", "appended", "verified", "superseded"],
		transitions: [
			"proposed->approved when an operator other than the proposer confirms the drift still reads the same",
			"proposed->superseded when the index lease epoch has moved",
			"approved->appended when a corrective lease event naming the index holder and epoch is stored",
			"approved->superseded when the index lease epoch has moved",
			"appended->verified when a later reconcile read finds ledger and index agree for the node",
		],
		store: "postgres:lease_transition_repairs",
		derived: [],
		idempotencyKey: "graph_id + node_id + leaseEpoch",
		events: ["planes.lease_repair.appended", "planes.lease_repair.verified"],
		authz: "An operator proposes and a different operator or the owning surface's peer approves; the server alone appends the corrective event; the index is never written.",
		degradation: "With the ledger unavailable the repair stays approved and is retried by the sweep.",
		acceptance: [
			"Given an index that shows a node free while the ledger shows it held, when approved, then one corrective release is appended and the next run is clean.",
			"Given the node is claimed again between proposal and append, when the append runs, then the repair is superseded and nothing is written.",
			"Given a retried append after a lost response, when it runs, then only one corrective event exists.",
		],
		dependsOn: ["CF-PLANES-03"],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-PLANES-05",
		surface: "planes",
		name: "Unaudited memory row attestation",
		problem: "An index memory row whose audit emit failed has no ledger event, the reconcile only reports it, and once it leaves the window nothing marks that the entry was never attested.",
		types: ["MemoryAuditReattestation"],
		states: ["detected", "attested", "verified", "quarantined"],
		transitions: [
			"detected->attested when the row's content hash still matches and a late-attestation event naming entry and hash is stored",
			"detected->quarantined when the recomputed content hash differs from the row's recorded hash",
			"attested->verified when a ledger read returns the attestation for the entry id",
			"quarantined->attested when an operator rules the row genuine and the event is stored",
		],
		store: "postgres:memory_audit_reattestations",
		derived: [],
		idempotencyKey: "entryId + contentHash",
		events: ["planes.attestation.recorded", "planes.attestation.quarantined"],
		authz: "The server detects and attests matching rows; only an operator may rule on a quarantined row; the event is marked late and never presented as written at the original time.",
		degradation: "With the ledger down the record stays detected and is retried.",
		acceptance: [
			"Given a row with no accepted audit event, when swept, then one late attestation is stored and the next reconcile no longer reports it.",
			"Given a row whose content was altered in the database, when swept, then it is quarantined and no attestation is emitted.",
		],
		dependsOn: ["CF-PLANES-03"],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-PLANES-06",
		surface: "planes",
		name: "Rolling reconcile coverage beyond the window",
		problem: "The reconcile compares only rows inside a bounded recent window and counts everything older as unchecked, so drift in older history is never examined.",
		types: ["CoverageSweep"],
		states: ["scheduled", "sweeping", "stalled", "completed"],
		transitions: [
			"scheduled->sweeping when a page is read from the cursor",
			"sweeping->stalled when the ledger or index cannot answer a page",
			"stalled->sweeping when the same page is read on a later run",
			"sweeping->completed when the cursor reaches the start of the current reconcile window",
		],
		store: "postgres:reconcile_coverage",
		derived: [],
		idempotencyKey: "comparison + pass number",
		events: ["planes.coverage.completed", "planes.coverage.stalled"],
		authz: "The server drives sweeps with bounded pages; an operator may start a pass or change its rate; any surface may read progress.",
		degradation: "A page that cannot be read in full does not advance the cursor.",
		acceptance: [
			"Given an unattested row older than the window, when a pass reaches it, then it is recorded as a discrepancy.",
			"Given the ledger fails mid pass, when the next run resumes, then it rereads the same page and skips none.",
		],
		dependsOn: ["CF-PLANES-03"],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-PLANES-07",
		surface: "planes",
		name: "Rotating Ledger Chain Verification",
		problem: "A graph's hash chain and anchors are verified only when someone asks and the last verdict lives in process memory, so tampering or a broken chain in an unasked graph goes unnoticed.",
		types: ["ChainVerification", "ChainVerificationRound"],
		states: ["due", "verifying", "verified", "broken", "unprovable"],
		transitions: [
			"due->verifying when the rotation picks the graph",
			"verifying->verified when the chain and every available anchor check out",
			"verifying->broken when a hash, link or anchored root differs",
			"verifying->unprovable when the ledger or chain RPC cannot answer",
			"verified->due when new events arrive or the recheck interval passes",
			"unprovable->due when the retry delay passes",
			"broken->due when an operator requests a recheck",
		],
		store: "postgres:planes_chain_verifications",
		derived: [],
		idempotencyKey: "graph id + newest event id",
		events: ["planes.chain.broken", "planes.chain.verified"],
		authz: "The server rotates through graphs; an operator forces or rechecks one; results follow repository scope; no caller supplies a verdict.",
		degradation: "An unreadable store or RPC yields unprovable, never verified or broken.",
		acceptance: [
			"Given an event altered in the ledger store of an idle graph, when the rotation reaches it, then it is broken and a warning is emitted.",
			"Given more graphs than one run can check, when runs repeat across a restart, then each is checked before any is checked twice.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-PLANES-08",
		surface: "planes",
		name: "Online memory plane drift repair",
		problem: "Consistency repair runs in a separate process outside the server's retain queue, so it refuses unless the server and every writer are stopped, and drift waits for an outage window.",
		types: ["MemoryDriftRepair"],
		states: ["found", "queued", "applied", "skipped", "verified", "failed"],
		transitions: [
			"found->queued when the finding still holds on a fresh read",
			"found->skipped when the finding no longer holds",
			"queued->applied when the server runs the action inside the document's retain queue",
			"queued->skipped when the entry was superseded or forgotten meanwhile",
			"queued->failed when the plane refuses the write",
			"failed->queued when an operator retries",
			"applied->verified when a fresh read of the document agrees with the index",
		],
		store: "postgres:memory_drift_repairs",
		derived: [],
		idempotencyKey: "documentId + finding code + observedHash",
		events: ["planes.drift_repair.applied", "planes.drift_repair.skipped", "planes.drift_repair.failed"],
		authz: "Operators request repairs; orphan deletion additionally needs an explicit operator confirmation; only the server writes to the plane.",
		degradation: "With Hindsight down repairs stay queued; the index and ledger are never written.",
		acceptance: [
			"Given a missing document, when repaired on a live server, then it is retained through the queue and verified.",
			"Given a forget lands while the repair is queued, when it runs, then it is skipped and the forgotten text is not recreated.",
		],
		dependsOn: ["CF-PLANES-03"],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-PLANES-09",
		surface: "planes",
		name: "Delivered outbox and consumer claim retention",
		problem: "Published fabric outbox rows and consumer claim rows are never deleted and the index sweeper has no class for them, so both tables grow with every announced event.",
		types: ["DeliveryRowRetention"],
		states: ["planned", "approved", "removing", "completed", "refused"],
		transitions: [
			"planned->approved when an operator confirms the cutoff",
			"planned->refused when the cutoff is inside the redelivery and announcement lookback horizons",
			"approved->removing when the first batch starts",
			"removing->removing when a batch of published rows older than the cutoff is removed",
			"removing->completed when no eligible row remains",
		],
		store: "postgres:delivery_row_retention",
		derived: [],
		idempotencyKey: "table + cutoff",
		events: ["planes.delivery_retention.completed", "planes.delivery_retention.refused"],
		authz: "Only an operator may plan or approve; the server removes only published rows and claims older than the cutoff.",
		degradation: "A batch failure leaves the record in removing and the next run continues.",
		acceptance: [
			"Given old published rows and old pending rows, when applied, then only published rows are removed and pending ones are counted as kept.",
			"Given a cutoff shorter than the gap repair lookback, when planned, then it is refused so no event is announced twice.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-PLANES-10",
		surface: "planes",
		name: "Index table retention declaration",
		problem: "The sweeper covers a fixed set of classes, while append-only index tables such as the ordered event log and recall issue rows have no delete path and no recorded decision to keep them.",
		types: ["TableRetentionDeclaration"],
		states: ["undeclared", "proposed", "declared", "breached"],
		transitions: [
			"undeclared->proposed when an operator proposes a policy and horizon",
			"proposed->declared when a different operator accepts it",
			"proposed->undeclared when it is rejected",
			"declared->breached when the oldest row is older than the horizon",
			"breached->declared when the oldest row is inside the horizon again",
			"declared->proposed when a change is proposed",
		],
		store: "postgres:table_retention_declarations",
		derived: ["greptime:index_table_rows"],
		idempotencyKey: "table name",
		events: ["planes.table_retention.breached", "planes.table_retention.declared"],
		authz: "Operators propose and accept; the server measures rows and oldest age; any surface may read the register.",
		degradation: "A table that cannot be measured keeps its last reading marked stale and is never reported as within policy.",
		acceptance: [
			"Given a new migration adds a table, when the sweep lists tables, then it appears as undeclared.",
			"Given two operators accept different proposals at once, when both submit, then one wins and the other gets a conflict.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-PLANES-11",
		surface: "planes",
		name: "Backend Version Pin Attestation",
		problem: "The repository pins the Hindsight version but the running backend's version is compared with it only during a manual candidate canary, so a changed or rolled back image serves unnoticed.",
		types: ["BackendVersionPin", "BackendVersionObservation"],
		states: ["unobserved", "matching", "drifted", "accepted"],
		transitions: [
			"unobserved->matching when the version endpoint answers the pinned version",
			"unobserved->drifted when it answers another version",
			"matching->drifted when a later probe answers another version",
			"drifted->matching when a probe answers the pinned version",
			"drifted->accepted when an operator records why this version is expected",
			"accepted->drifted when a probe answers a version that is neither pinned nor accepted",
			"accepted->matching when a probe answers the pinned version",
		],
		store: "postgres:planes_version_attestations",
		derived: [],
		idempotencyKey: "backend + observed version",
		events: ["planes.version.drifted", "planes.version.matched"],
		authz: "The server probes and reads the pin from the running release; only an operator accepts a difference.",
		degradation: "A probe that fails leaves the last state with its age and never reports matching.",
		acceptance: [
			"Given a pin of 0.9.1 and a backend answering 0.10.0, when probed, then it is drifted once, not once per probe.",
			"Given the backend is down after matching, when probed, then the state is marked stale and no new match is recorded.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-PLANES-12",
		surface: "planes",
		name: "Restart-Proof Mental Model Refresh Schedule",
		problem: "The weekly mental model refresh counts seven days from process start in memory, so a server restarted more often than weekly never refreshes any model.",
		types: ["MentalModelSchedule", "MentalModelRefreshAttempt"],
		states: ["scheduled", "requested", "failed", "retired"],
		transitions: [
			"scheduled->requested when the stored due time has passed and Hindsight accepts the refresh",
			"scheduled->failed when the request is refused or times out",
			"failed->requested when a retry is accepted",
			"failed->failed when a retry is refused or times out",
			"failed->scheduled when the next period begins",
			"requested->scheduled when the next period begins",
			"scheduled->retired when the model is no longer configured",
			"failed->retired when the model is no longer configured",
			"requested->retired when the model is no longer configured",
			"retired->scheduled when the model is configured again",
		],
		store: "postgres:planes_mental_model_schedules",
		derived: [],
		idempotencyKey: "bank + model id + period start",
		events: ["planes.mental_model.requested", "planes.mental_model.failed"],
		authz: "The server schedules configured models only; an operator may request one early; acceptance by Hindsight is recorded as requested, not as rebuilt.",
		degradation: "With the store down the job keeps its in-process timer as today and records nothing it cannot prove.",
		acceptance: [
			"Given a model last requested eight days ago, when the server starts, then it is requested at once and only once.",
			"Given daily restarts, when seven days pass, then one refresh per period is sent.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-PLANES-13",
		surface: "planes",
		name: "Embedding Plane Usage History",
		problem: "The embedding router's attempts, failures, fallovers and latencies per plane are counted since boot and never persisted, so a plane that degraded before a restart leaves no trace.",
		types: ["EmbedPlaneWindow", "EmbedPlaneEpisode"],
		states: ["normal", "failing_over", "failing", "unobserved"],
		transitions: [
			"unobserved->normal when a window records calls served by the preferred plane",
			"normal->failing_over when a window records fallovers served by another plane",
			"normal->failing when a window records attempts and no plane served them",
			"failing_over->failing when a window records attempts and none served",
			"failing_over->normal when two consecutive windows have no fallover",
			"failing->normal when two consecutive windows are served without failure",
			"normal->unobserved when a window has no calls",
		],
		store: "timescale:planes_embed_windows",
		derived: [],
		idempotencyKey: "plane + window start",
		events: ["planes.embed.failing_over", "planes.embed.failing", "planes.embed.recovered"],
		authz: "The server writes windows from its router counters; any authenticated surface reads counts and latencies, never text.",
		degradation: "A window that cannot be written is dropped and counted; a quiet window is unobserved, never normal.",
		acceptance: [
			"Given fallovers followed by a restart, when history is read, then the failing-over window is still there.",
			"Given counters reset by a restart mid window, when the window closes, then no negative delta is stored.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-PLANES-14",
		surface: "planes",
		name: "Ledger archive restore rehearsal",
		problem: "Ledger period archives can be verified but there is no restore path, so after expiry nobody has shown that the archive can rebuild a queryable ledger.",
		types: ["LedgerRestoreRehearsal"],
		states: ["requested", "loading", "checking", "proven", "failed"],
		transitions: [
			"requested->loading when the period manifest verifies",
			"requested->failed when the manifest or a chunk digest does not verify",
			"loading->checking when every manifest event is in the scratch schema",
			"loading->failed when the load stops short",
			"checking->proven when recomputed event hashes, chain links and hourly roots match the anchors",
			"checking->failed when any hash, link or root differs",
		],
		store: "postgres:ledger_restore_rehearsals",
		derived: [],
		idempotencyKey: "period + manifestSha256",
		events: ["planes.ledger_restore.proven", "planes.ledger_restore.failed"],
		authz: "Only an operator may request a rehearsal; it loads into a scratch schema and refuses the live ledger as a target.",
		degradation: "With the archive store unreachable the rehearsal fails with that reason and the scratch schema is dropped.",
		acceptance: [
			"Given an intact archived day, when rehearsed, then every anchored hour root is reproduced from the scratch copy.",
			"Given one altered line, when rehearsed, then it fails naming the first bad hash.",
			"Given a scratch target that resolves to the live ledger, when requested, then it is refused before any write.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-PLANES-15",
		surface: "planes",
		name: "Dragonfly Eviction Pressure Episodes",
		problem: "The cache eviction baseline is kept in process memory and re-established each boot, and it is judged only when a status is read, so eviction between restarts or between reads is never reported.",
		types: ["CacheEvictionSample", "CacheEvictionEpisode"],
		states: ["calm", "evicting", "unmeasured"],
		transitions: [
			"unmeasured->calm when a scheduled probe reads the eviction counter and stores it as baseline",
			"calm->evicting when the counter has grown since the stored sample",
			"evicting->calm when consecutive samples show no growth",
			"calm->unmeasured when the probe cannot read the counter",
			"evicting->unmeasured when the probe cannot read the counter",
		],
		store: "timescale:planes_cache_evictions",
		derived: [],
		idempotencyKey: "sample window start",
		events: ["planes.eviction.started", "planes.eviction.ended"],
		authz: "Only the server probes and judges; any authenticated surface reads counts.",
		degradation: "A counter lower than the stored one means the cache restarted: a new baseline is stored and no eviction is inferred.",
		acceptance: [
			"Given evictions that happen while the server is down, when it restarts and probes, then an episode opens from the stored baseline.",
			"Given the cache restarts and the counter drops to zero, when probed, then no episode opens or goes negative.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-PLANES-16",
		surface: "planes",
		name: "Anchor Signer Funding Runway",
		problem: "The anchor job checks the signer balance only against the cost of one send, so the first signal that the key is nearly empty is an hour that could not be anchored.",
		types: ["SignerBalanceSample", "SignerFundingRunway"],
		states: ["unmeasured", "funded", "low", "exhausted"],
		transitions: [
			"unmeasured->funded when the sampled balance covers more sends than the warning horizon",
			"unmeasured->low when it covers fewer",
			"unmeasured->exhausted when it is below the cost of one send",
			"funded->low when the projected sends left fall inside the horizon",
			"low->funded when a top-up moves them beyond it",
			"low->exhausted when the balance is below one send",
			"funded->exhausted when the balance is below one send",
			"exhausted->funded when a top-up covers the horizon",
		],
		store: "timescale:planes_signer_balances",
		derived: [],
		idempotencyKey: "chain + public key + sample hour",
		events: ["planes.funding.low", "planes.funding.exhausted", "planes.funding.restored"],
		authz: "The server samples balances by public key over RPC and never reads the signing key; only an operator sets the horizon.",
		degradation: "An RPC that cannot answer leaves the last state with its age and never reports funded.",
		acceptance: [
			"Given a balance for ten more hourly sends and a horizon of 72, when sampled, then it is low with the projected hour.",
			"Given an RPC outage after a low reading, when sampled, then it stays low and no restored event is emitted.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-PLANES-17",
		surface: "planes",
		name: "Hosted read copy freshness gate",
		problem: "Reads are routed to a hosted index or warehouse copy whenever its connection is healthy, with no check of how far the copy is behind, so callers can get old answers.",
		types: ["ReadCopyFreshness"],
		states: ["unmeasured", "fresh", "stale", "excluded"],
		transitions: [
			"unmeasured->fresh when the copy watermark is within budget of the local watermark",
			"unmeasured->stale when it is beyond budget",
			"fresh->stale when a measurement exceeds the budget",
			"stale->fresh when consecutive measurements are within budget",
			"fresh->unmeasured when a watermark cannot be read",
			"stale->excluded when an operator pins reads to local",
			"excluded->unmeasured when the operator lifts the pin",
		],
		store: "postgres:read_copy_freshness",
		derived: ["greptime:read_copy_lag_seconds"],
		idempotencyKey: "store",
		events: ["planes.read_copy.stale", "planes.read_copy.recovered"],
		authz: "The server measures and routes; only an operator may exclude a copy or change its budget.",
		degradation: "Unmeasured or stale copies are not read from; the local store answers.",
		acceptance: [
			"Given a copy an hour behind a five minute budget, when a placed read runs, then the local store answers.",
			"Given the copy watermark cannot be read, when a read runs, then it is served locally and the state is unmeasured, never fresh.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
] as const satisfies readonly FeatureSpec<PlanesTypes>[];
