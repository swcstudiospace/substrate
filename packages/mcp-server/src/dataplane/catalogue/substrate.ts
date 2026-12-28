/** Substrate: the server platform that every dataset and tool call passes through. */
import type { FeatureSpec } from "./spec.ts";

export type AuthoritativeStore = "greptime" | "postgres" | "timescale" | "hindsight" | "anda" | "delta";

export interface DatasetAuthority {
	readonly dataset: string;
	readonly store: AuthoritativeStore;
	readonly writer: string;
	readonly derivedCopies: readonly string[];
}

export interface PromotionEvidence {
	readonly flag: string;
	readonly comparisons: number;
	readonly mismatches: number;
	readonly windowHours: number;
}

export interface FlagChangeRecord {
	readonly flag: string;
	readonly host: string;
	readonly previousSha256: string | null;
	readonly nextSha256: string;
	readonly actor: string;
}

export interface ToolQuarantine {
	readonly tool: string;
	readonly surface: string | null;
	readonly reason: string;
	readonly expiresAt: string;
}

export interface ToolContractVersion {
	readonly tool: string;
	readonly version: number;
	readonly inputSchemaSha256: string;
	readonly removalAfter: string | null;
}

export interface ToolCallClaim {
	readonly surface: string;
	readonly tool: string;
	readonly callId: string;
	readonly argsSha256: string;
	readonly resultRef: string | null;
}

export interface DeadlineBudget {
	readonly requestId: string;
	readonly deadlineAt: string;
	readonly spentMs: Readonly<Record<string, number>>;
}

export interface DerivedWriteItem {
	readonly target: string;
	readonly sourceRef: string;
	readonly enqueuedAt: string;
	readonly attempts: number;
}

export interface MigrationStep {
	readonly id: string;
	readonly stage: "expand" | "backfill" | "contract";
	readonly minReaderRelease: string;
}

export interface ReleaseAttestation {
	readonly commit: string;
	readonly lockfileSha256: string;
	readonly host: string;
	readonly eventId: string;
}

export interface BackfillLease {
	readonly job: string;
	readonly cursor: string;
	readonly ratePerSecond: number;
	readonly fence: number;
}

export interface ResponseCompleteness {
	readonly requestId: string;
	readonly missingPlanes: readonly { readonly plane: string; readonly reason: string }[];
}

export interface SubstrateTypes {
	AuthoritativeStore: AuthoritativeStore;
	DatasetAuthority: DatasetAuthority;
	PromotionEvidence: PromotionEvidence;
	FlagChangeRecord: FlagChangeRecord;
	ToolQuarantine: ToolQuarantine;
	ToolContractVersion: ToolContractVersion;
	ToolCallClaim: ToolCallClaim;
	DeadlineBudget: DeadlineBudget;
	DerivedWriteItem: DerivedWriteItem;
	MigrationStep: MigrationStep;
	ReleaseAttestation: ReleaseAttestation;
	BackfillLease: BackfillLease;
	ResponseCompleteness: ResponseCompleteness;
}

export const SUBSTRATE_FEATURES = [
	{
		id: "CF-SUBSTRATE-01",
		surface: "substrate",
		name: "Enforced dataset authority manifest",
		problem: "Which component is the single writer of each dataset is prose, so a second writer can appear unnoticed.",
		types: ["DatasetAuthority", "AuthoritativeStore"],
		states: ["DECLARED", "VERIFIED", "VIOLATED"],
		transitions: ["DECLARED->VERIFIED when grants and code paths show one writer", "DECLARED->VIOLATED when a second writer is observed", "VERIFIED->VIOLATED when a second writer is observed", "VIOLATED->DECLARED when the writer or the manifest is corrected"],
		store: "postgres:dataset_authority",
		derived: ["greptime:substrate.authority"],
		idempotencyKey: "dataset + manifest version",
		events: ["substrate.authority.violated"],
		authz: "manifest changes are operator only",
		degradation: "An unreadable catalogue reports unverified and blocks nothing at runtime.",
		acceptance: [
			"Given a manifest, when verified, then every dataset has exactly one writer role",
			"Given a second role granted insert, when verified, then it is VIOLATED and named",
			"Given a new table with no entry, when verified, then it is reported undeclared",
		],
		dependsOn: [],
		phase: 156,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-SUBSTRATE-02",
		surface: "substrate",
		name: "Shadow-to-enforce promotion gate",
		problem: "Flags move from shadow to enforce on judgement, with no recorded comparison evidence or automatic fallback.",
		types: ["PromotionEvidence"],
		states: ["OFF", "SHADOWING", "ELIGIBLE", "ENFORCING", "REVERTED"],
		transitions: ["OFF->SHADOWING when the flag is set to shadow", "SHADOWING->ELIGIBLE when the window has enough comparisons under the mismatch limit", "ELIGIBLE->ENFORCING when an operator promotes", "ENFORCING->REVERTED when the mismatch or error limit is exceeded", "REVERTED->SHADOWING when the cause is fixed"],
		store: "postgres:flag_promotions",
		derived: ["greptime:substrate.flag"],
		idempotencyKey: "flag + evidence window",
		events: ["substrate.flag.promoted", "substrate.flag.reverted"],
		authz: "operator promotes; reversion is automatic and only toward less enforcement",
		degradation: "Missing evidence never counts as passing.",
		acceptance: [
			"Given zero comparisons, when eligibility is checked, then it is refused",
			"Given mismatches above the limit, when promoted, then it is refused with samples",
			"Given two operators promoting at once, when committed, then one promotion is recorded",
		],
		dependsOn: ["CF-SUBSTRATE-03"],
		phase: 165,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-SUBSTRATE-03",
		surface: "substrate",
		name: "Flag change ledger and host drift",
		problem: "A registered flag can differ between hosts or restarts with no record of when or who changed it.",
		types: ["FlagChangeRecord"],
		states: ["BASELINE", "CHANGED", "ACKNOWLEDGED", "DRIFTING"],
		transitions: ["BASELINE->CHANGED when a boot fingerprint differs", "CHANGED->ACKNOWLEDGED when an operator accepts it", "CHANGED->DRIFTING when hosts disagree past the grace period", "DRIFTING->ACKNOWLEDGED when hosts converge", "ACKNOWLEDGED->CHANGED when a later boot differs"],
		store: "greptime:substrate.flag",
		derived: ["postgres:flag_fingerprints"],
		idempotencyKey: "host + boot id + flag",
		events: ["substrate.flag.changed", "substrate.flag.drift"],
		authz: "values of secret flags are hashed, never stored",
		degradation: "Boot proceeds when the ledger is down; the record is buffered.",
		acceptance: [
			"Given a flag changed before restart, when booting, then one change event is emitted",
			"Given two hosts with different values, when compared, then both are named",
			"Given a secret value, when recorded, then only its hash appears",
		],
		dependsOn: [],
		phase: 161,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-SUBSTRATE-04",
		surface: "substrate",
		name: "Per-tool quarantine",
		problem: "A misbehaving tool can only be stopped by a redeploy or by disabling a whole plane.",
		types: ["ToolQuarantine"],
		states: ["ACTIVE", "TRIPPED", "QUARANTINED", "PROBATION"],
		transitions: ["ACTIVE->TRIPPED when the failure or abuse rate passes the limit", "TRIPPED->QUARANTINED when confirmed or set by an operator", "QUARANTINED->PROBATION when the expiry passes", "PROBATION->ACTIVE when probe calls succeed", "PROBATION->QUARANTINED when a probe fails"],
		store: "postgres:tool_quarantines",
		derived: ["dragonfly:quarantine"],
		idempotencyKey: "tool + surface + quarantine id",
		events: ["substrate.tool.quarantined", "substrate.tool.released"],
		authz: "operator only; heartbeat and release tools cannot be quarantined",
		degradation: "If the store is unreadable the last cached list applies, else all tools stay available.",
		acceptance: [
			"Given a quarantined tool, when called, then a closed reason and expiry are returned",
			"Given a quarantine scoped to one surface, when another calls, then it succeeds",
			"Given concurrent trip and release, when committed, then the higher version wins",
		],
		dependsOn: [],
		phase: 162,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-SUBSTRATE-05",
		surface: "substrate",
		name: "Tool contract versioning and deprecation",
		problem: "A tool input schema can change under running clients, which discover it only by failing calls.",
		types: ["ToolContractVersion"],
		states: ["CURRENT", "SUPERSEDED", "DEPRECATED", "REMOVED"],
		transitions: ["CURRENT->SUPERSEDED when a new schema hash is released", "SUPERSEDED->DEPRECATED when a removal date is set", "DEPRECATED->REMOVED when the date passes with no recent caller", "DEPRECATED->SUPERSEDED when the date is withdrawn"],
		store: "postgres:tool_contracts",
		derived: ["greptime:substrate.tool"],
		idempotencyKey: "tool + schema hash",
		events: ["substrate.tool.deprecated", "substrate.tool.removed"],
		authz: "releases register contracts; surfaces read",
		degradation: "An unregistered contract is served and reported, not refused.",
		acceptance: [
			"Given an older client, when it calls a superseded shape, then it works and is told the successor",
			"Given a caller seen yesterday, when the removal date passes, then removal is refused",
			"Given an incompatible schema change without a version bump, when released, then the gate fails",
		],
		dependsOn: [],
		phase: 165,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-SUBSTRATE-06",
		surface: "substrate",
		name: "Uniform tool-call idempotency",
		problem: "Some tools accept idempotency keys and others duplicate their effect when a client retries after a lost response.",
		types: ["ToolCallClaim"],
		states: ["UNCLAIMED", "IN_FLIGHT", "SETTLED", "CONFLICT"],
		transitions: ["UNCLAIMED->IN_FLIGHT when the call id is claimed", "IN_FLIGHT->SETTLED when the result is recorded", "IN_FLIGHT->UNCLAIMED when the claim expires without effect", "SETTLED->CONFLICT when the call id returns with different arguments", "CONFLICT->SETTLED when the duplicate is refused"],
		store: "postgres:tool_call_claims",
		derived: ["dragonfly:claims"],
		idempotencyKey: "surface + tool + call id",
		events: ["substrate.tool.replayed", "substrate.tool.conflict"],
		authz: "claims are scoped to the authenticated surface",
		degradation: "With the claim store down, mutating tools without native keys refuse and reads proceed.",
		acceptance: [
			"Given a retried write after a timeout, when replayed, then the first result is returned",
			"Given two concurrent identical calls, when claimed, then one executes",
			"Given the same id with other arguments, when received, then it is refused",
		],
		dependsOn: [],
		phase: 158,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-SUBSTRATE-07",
		surface: "substrate",
		name: "End-to-end deadline propagation",
		problem: "Each dependency has its own timeout, so work continues and writes land after the client has given up.",
		types: ["DeadlineBudget"],
		states: ["OPEN", "SPENDING", "COMPLETED", "EXPIRED"],
		transitions: ["OPEN->SPENDING when the first dependency call starts", "SPENDING->COMPLETED when the response is sent in time", "SPENDING->EXPIRED when the deadline passes", "OPEN->EXPIRED when the request waits past its deadline"],
		store: "greptime:substrate.request",
		derived: ["greptime:metrics"],
		idempotencyKey: "request id",
		events: ["substrate.request.expired"],
		authz: "a client may only shorten the server ceiling",
		degradation: "Calls without a deadline use the server default.",
		acceptance: [
			"Given a slow plane, when the budget runs out, then later calls are not started",
			"Given an expired request, when a write has not begun, then it is not performed",
			"Given a write already committed, when the deadline passes, then the outcome is reported unknown and replayable",
		],
		dependsOn: ["CF-SUBSTRATE-06"],
		phase: 161,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-SUBSTRATE-08",
		surface: "substrate",
		name: "Unified bounded derived-write queue",
		problem: "Each derived plane has its own retry or drop logic, so what was lost and where cannot be answered in one place.",
		types: ["DerivedWriteItem"],
		states: ["QUEUED", "SENDING", "DELIVERED", "DROPPED"],
		transitions: ["QUEUED->SENDING when a worker takes the item", "SENDING->DELIVERED when the target accepts", "SENDING->QUEUED when the failure is transient", "QUEUED->DROPPED when the bound is exceeded", "SENDING->DROPPED when attempts are exhausted"],
		store: "postgres:derived_write_queue",
		derived: ["greptime:metrics"],
		idempotencyKey: "target + source ref + content hash",
		events: ["substrate.derived.dropped"],
		authz: "internal; payloads are references, never bodies",
		degradation: "A full queue drops and counts; the authoritative request never waits.",
		acceptance: [
			"Given one target down, when others are healthy, then they keep draining",
			"Given overflow, when items drop, then the count per target equals the loss",
			"Given two workers, when they race, then an item is sent once per attempt",
		],
		dependsOn: ["CF-SUBSTRATE-01"],
		phase: 156,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-SUBSTRATE-09",
		surface: "substrate",
		name: "Expand and contract migration gate",
		problem: "A schema change can be applied while an older release still reads the old shape, breaking rollback.",
		types: ["MigrationStep"],
		states: ["PENDING", "EXPANDED", "BACKFILLED", "CONTRACTED"],
		transitions: ["PENDING->EXPANDED when additive objects exist", "EXPANDED->BACKFILLED when old rows are converted", "BACKFILLED->CONTRACTED when no running release needs the old shape", "EXPANDED->PENDING when the expansion is rolled back"],
		store: "postgres:schema_migrations",
		derived: ["greptime:substrate.migration"],
		idempotencyKey: "migration id",
		events: ["substrate.migration.stage"],
		authz: "operator applies contract steps",
		degradation: "If running releases cannot be listed, contract is refused.",
		acceptance: [
			"Given an old release still running, when contract is attempted, then it is refused",
			"Given a rollback after expand, when the old release boots, then it works",
			"Given two hosts migrating at once, when both start, then one holds the lock",
		],
		dependsOn: [],
		phase: 161,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-SUBSTRATE-10",
		surface: "substrate",
		name: "Running release provenance",
		problem: "What code a production host is running cannot be proved from the ledger.",
		types: ["ReleaseAttestation"],
		states: ["BUILT", "DEPLOYED", "ATTESTED", "MISMATCHED"],
		transitions: ["BUILT->DEPLOYED when a host boots the build", "DEPLOYED->ATTESTED when commit and lockfile match the release record", "DEPLOYED->MISMATCHED when they differ", "MISMATCHED->DEPLOYED when redeployed"],
		store: "greptime:substrate.release",
		derived: ["postgres:releases"],
		idempotencyKey: "host + boot id",
		events: ["substrate.release.attested", "substrate.release.mismatched"],
		authz: "the host signs its own record; operators register releases",
		degradation: "An unattested host serves and is shown as unattested.",
		acceptance: [
			"Given a released build, when it boots, then its commit is attested",
			"Given a hand-edited tree, when it boots, then it is MISMATCHED",
			"Given the ledger down at boot, when it returns, then the record is delivered once",
		],
		dependsOn: [],
		phase: 159,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-SUBSTRATE-11",
		surface: "substrate",
		name: "Coordinated resumable backfills",
		problem: "Backfills run as separate scripts with no shared cursor, rate limit or exclusion, competing with live traffic.",
		types: ["BackfillLease"],
		states: ["SCHEDULED", "RUNNING", "PAUSED", "DONE"],
		transitions: ["SCHEDULED->RUNNING when the lease is acquired", "RUNNING->PAUSED when live latency passes the limit", "PAUSED->RUNNING when latency recovers", "RUNNING->DONE when the cursor reaches the end", "RUNNING->SCHEDULED when the lease expires"],
		store: "postgres:backfill_jobs",
		derived: ["greptime:substrate.backfill"],
		idempotencyKey: "job + cursor",
		events: ["substrate.backfill.progress", "substrate.backfill.done"],
		authz: "operator only",
		degradation: "With latency unknown the job runs at its minimum rate.",
		acceptance: [
			"Given a killed runner, when restarted, then it resumes from the cursor",
			"Given two runners, when the second starts, then it is refused",
			"Given a stale runner waking after takeover, when it writes, then the fence rejects it",
		],
		dependsOn: ["CF-SUBSTRATE-01"],
		phase: 156,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-SUBSTRATE-12",
		surface: "substrate",
		name: "Response completeness declaration",
		problem: "A fail-open answer can omit a plane silently, so callers cannot tell empty from unavailable.",
		types: ["ResponseCompleteness"],
		states: ["COMPOSING", "COMPLETE", "PARTIAL"],
		transitions: ["COMPOSING->COMPLETE when every consulted plane answers", "COMPOSING->PARTIAL when a plane is down, skipped or timed out"],
		store: "greptime:substrate.request",
		derived: ["greptime:metrics"],
		idempotencyKey: "request id",
		events: ["substrate.response.partial"],
		authz: "reasons are a closed set with no hostnames or error text",
		degradation: "The declaration is computed in process and needs no dependency.",
		acceptance: [
			"Given a plane down, when a brief is composed, then it is named with a reason",
			"Given a plane up with no rows, when composed, then the answer is COMPLETE",
			"Given a plane answering after its deadline, when the response is sent, then it is PARTIAL",
		],
		dependsOn: [],
		phase: 156,
		priority: "P1",
		status: "catalogued",
	},
] as const satisfies readonly FeatureSpec<SubstrateTypes>[];
